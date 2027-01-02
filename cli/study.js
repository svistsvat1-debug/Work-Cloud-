// Prepares what the bot begins its life with. It learns by itself afterwards, so this is needed only when the setups
// in src/analysis/setups.js change, or to make the first start of a new bot quicker.

import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { chanceOf, timesOf } from '../src/analysis/clock.js';
import { WALKS } from '../src/analysis/seed.js';
import { ReturnWatch } from '../src/analysis/returns.js';
import { toSeries } from '../src/analysis/series.js';
import { Chart } from '../src/analysis/setups.js';
import { FRAMES, learn } from '../src/analysis/technical.js';
import { CLOCK } from '../src/knowledge/clock.js';
import { Link } from '../src/po/link.js';
import { openNodeSocket } from '../src/po/sockets.js';
import { mergeCandles } from '../src/quotes/candles.js';
import { QuoteFeed } from '../src/quotes/feed.js';
import { PERIODS, downloadCandles } from '../src/quotes/history.js';
import { ClockCounts, ZONES, timeOf } from './clocks.js';
import { openStorage } from './sqlite.js';

const HELP = `Готує дані, з якими бот починає роботу.

  npm run study -- walks            коли кожна OTC-пара востаннє поверталась до ринку → src/analysis/seed.js (кілька хвилин)
  npm run study -- walks again      те саме, але ще раз уважно переглянути весь час від останніх повернень (чверть години)
  npm run study -- download         історія всіх пар для перевірки сетапів → data/study (півтори години, можна зупиняти)
  npm run study -- setups           як часто виграє кожен сетап на завантаженій історії → src/knowledge/measured.js
  npm run study -- clock            у які хвилини справжні пари щодня йдуть в один бік → src/knowledge/clock.js
                                    (перший раз – години дві, можна зупиняти; потім лише нові місяці)`;

const DAY = 86_400_000;
const FOLDER = process.env.STUDY_FOLDER ?? 'data/study';
const ANCHOR = Date.UTC(2027, 0, 1, 21); // blocks of history are counted back from this moment, so finished files stay valid
/** What is downloaded: months of minutes, and longer history of quarters of an hour. */
const SOURCES = {
  m1: { periodS: PERIODS.m1, blockMs: 30 * DAY, blocks: 1 },
  m15: { periodS: PERIODS.m15, blockMs: 30 * DAY, blocks: 5 },
};
const CONNECTIONS = 8;
const CLOCK_BLOCKS = 22; // months of minutes behind the clock
const CLOCK_TEST = 6; // the first months, which the blind test only learns from
const S5_BEGIN = Date.UTC(2025, 4, 15); // the broker has no candles of five seconds before
const LATE = 1; // candles of five seconds: how late a person presses the button
/** Row of a file: 5 x Int32 = [minute since the epoch, o, h, l, c], the prices multiplied by 10^digits. */
const fileOf = (source, symbol, block) => `${FOLDER}/${source}/${encodeURIComponent(symbol)}.${block}.bin`;

const commands = { walks: saveWalks, download, setups: measure, clock: studyClock };
const command = commands[process.argv[2]];
if (command) await command(); else console.log(HELP);
process.exit(0);

/** Lets the bot's own watches go through the history, each through its share of the pairs, then writes their state down. */
async function saveWalks() {
  const again = process.argv[3] === 'again';
  const seed = Object.fromEntries(Object.entries(WALKS).map(([symbol, [last, price, near, move, until, close]]) =>
    [symbol, again && until > last + 3 * DAY ? [last, price, 0, move, last + 3 * DAY, close] : [last, price, near, move, until, close]]));
  const watchOf = new Map();
  await Promise.all(Array.from({ length: again ? 5 : 1 }, async (_, part, parts = again ? 5 : 1) => {
    const feed = new QuoteFeed({ openSocket: openNodeSocket });
    await feed.start();
    const own = new Set([...feed.assets.keys()].sort().filter((_, i) => i % parts === part));
    // Pairs that are closed just now are wanted too: they will open again.
    const share = { active: () => [...feed.assets.values()].filter(({ symbol }) => own.has(symbol)), assets: feed.assets, last: symbol => feed.last(symbol), client: options => feed.client(options) };
    const watch = new ReturnWatch({ sql: openStorage(), feed: share, recorder: null, seed, log: text => console.log(`  ${text}`) });
    own.forEach(symbol => watchOf.set(symbol, watch));
    for (;;) {
      const started = Date.now();
      const requests = await watch.catchUp(110);
      feed.closeExtra();
      const { known, total } = watch.progress();
      console.log(`Запитів: ${requests}, відомо пар: ${known} з ${total}`);
      if (known === total) break;
      await new Promise(resolve => setTimeout(resolve, started + 61_000 - Date.now()));
    }
    feed.stop();
  }));
  const lines = [...watchOf.keys()].sort().flatMap(symbol => {
    const { last, price, near, move, until, close } = watchOf.get(symbol).walk(symbol);
    return last ? [`  ${JSON.stringify(symbol)}: ${JSON.stringify([last, price, near, Number(move.toPrecision(4)), until, close])},`] : [];
  });
  await save('src/analysis/seed.js', `// When every OTC pair last returned to the real price: [last, price, near, move, until, close], see sync.js.
// With it a new bot knows the walks at once instead of downloading two weeks of history for two hours.
// It is used only for the first start; older than two weeks it is useless and does no harm. Made by cli/study.js.
export const WALKS = {\n${lines.join('\n')}\n};\n`);
}

async function download() {
  const assets = await saveAssets();
  await downloadBlocks(Object.keys(SOURCES).flatMap(source => assets.flatMap(asset => Array.from({ length: SOURCES[source].blocks }, (_, block) => ({ source, asset, block })))));
}

async function saveAssets() {
  const feed = new QuoteFeed({ openSocket: openNodeSocket });
  await feed.start();
  const assets = [...feed.assets.values()];
  feed.stop();
  await mkdir(FOLDER, { recursive: true });
  await save(`${FOLDER}/assets.json`, JSON.stringify(assets.map(({ symbol, type, otc, digits }) => ({ symbol, type, otc, digits }))));
  return assets;
}

/** @param {{ source: string, asset: object, block: number }[]} blocks those on the disk already are left out */
async function downloadBlocks(blocks) {
  await inParallel(blocks.filter(({ source, asset, block }) => !existsSync(fileOf(source, asset.symbol, block))), async ({ source, asset: { symbol, digits }, block }, client) => {
    const { periodS, blockMs } = SOURCES[source];
    const candles = await downloadCandles(client, symbol, periodS, ANCHOR - (block + 1) * blockMs, ANCHOR - block * blockMs);
    await mkdir(`${FOLDER}/${source}`, { recursive: true });
    await save(fileOf(source, symbol, block), Int32Array.from(candles.flatMap(({ t, o, h, l, c }) => [t / 60_000, ...[o, h, l, c].map(x => Math.round(x * 10 ** digits))])));
  });
}

/** Does the jobs on several connections at once; one that fails is done again later. */
async function inParallel(jobs, doOne) {
  const left = [...jobs], results = [];
  console.log(`Завантажити: ${left.length}`);
  await Promise.all(Array.from({ length: CONNECTIONS }, async () => {
    const link = new Link({ client: { openSocket: openNodeSocket, answerTimeoutMs: 15_000, on: {} }, keepOpen: true });
    for (let job; (job = left.shift());) {
      try {
        results.push(await doOne(job, await link.client()));
        if (results.length % 20 === 0) console.log(`Готово ${results.length}, лишилося ${jobs.length - results.length}`);
      } catch (error) {
        console.log(`  ${error.message}, пізніше спробую ще`);
        left.push(job);
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
    link.close();
  }));
  return results;
}

/** Finds the events of the clock on candles of a minute, tests the search blindly, then measures every event by seconds. */
async function studyClock() {
  const pairs = (await saveAssets()).filter(({ otc, type }) => !otc && type === 'currency');
  const newest = -Math.floor((Date.now() - ANCHOR) / SOURCES.m1.blockMs); // months after the anchor have negative numbers
  const blocks = Array.from({ length: CLOCK_BLOCKS }, (_, i) => newest + i);
  await downloadBlocks(blocks.flatMap(block => pairs.map(asset => ({ source: 'm1', asset, block }))));

  const monthOf = t => new Date(t).getUTCFullYear() * 12 + new Date(t).getUTCMonth();
  const until = ANCHOR - newest * SOURCES.m1.blockMs, from = until - CLOCK_BLOCKS * SOURCES.m1.blockMs;
  const counts = new ClockCounts(pairs.map(({ symbol }) => symbol), monthOf(from), monthOf(until - 1) - monthOf(from) + 1);
  for (const { symbol } of pairs) for (const block of [...blocks].reverse()) counts.add(symbol, await readRows('m1', symbol, block));

  console.log('\nСліпа перевірка: події кожного місяця обрано лише за попередніми, одна угода на подію.');
  const trades = []; // [month, event, pair]
  for (let month = CLOCK_TEST; month < counts.months; month++) for (const event of counts.events(month)) {
    trades.push([counts.from + month, `${ZONES[event.zone]} ${timeOf(event.minute)}, ${event.length} хв`, event.pairs.reduce((a, b) => (chance(b) > chance(a) ? b : a))]);
  }
  const won = list => list.reduce((sum, [,, { next: [wins] }]) => sum + wins, 0), of = list => list.reduce((sum, [,, { next: [wins, losses] }]) => sum + wins + losses, 0);
  for (const [month, list] of Map.groupBy(trades, ([month]) => month)) console.log(`  ${month % 12 + 1}.${Math.floor(month / 12)}: подій ${list.length}, у плюс ${won(list)} з ${of(list)}`);
  for (const [name, list] of Map.groupBy(trades, ([, name]) => name)) console.log(`  ${name}: місяців ${list.length}, у плюс ${won(list)} з ${of(list)}`);
  const promised = trades.reduce((sum, trade) => sum + chance(trade[2]) * of([trade]), 0) / of(trades);
  console.log(`Разом у плюс ${(100 * won(trades) / of(trades)).toFixed(1)}% із ${of(trades)} угод, обіцяно ${(100 * promised).toFixed(1)}%\n`);

  const events = [];
  for (const { zone, minute, length, pairs: taking } of counts.events()) {
    const event = { zone: ZONES[zone], at: timeOf(minute), minutes: length };
    const days = timesOf(event, Math.max(from, S5_BEGIN), until);
    const results = new Map(taking.map(({ symbol }) => [symbol, []]));
    await inParallel(taking.flatMap(({ symbol, side }) => days.map(t => ({ symbol, side, t }))), async ({ symbol, side, t }, client) => {
      const candles = new Map((await downloadCandles(client, symbol, PERIODS.s5, t, t + (length * 60 + 30) * 1000)).map(candle => [candle.t, candle]));
      const first = candles.get(t + LATE * 5000), last = candles.get(t + (length * 60 + LATE * 5 - 5) * 1000);
      if (first && last && last.c !== first.o) results.get(symbol).push([t, Math.sign(last.c - first.o) * side]);
    });
    const share = list => [list.filter(([, result]) => result > 0).length, list.filter(([, result]) => result < 0).length];
    const rows = taking.map(({ symbol, side }) => {
      const all = results.get(symbol).sort(([a], [b]) => a - b), [wins, losses] = share(all), [freshWins, freshLosses] = share(all.slice(-60));
      return { symbol, row: [side, wins, losses, freshWins, freshLosses], chance: chanceOf({ wins, losses, freshWins, freshLosses }) };
    }).filter(({ row: [, wins, losses] }) => wins > losses).sort((a, b) => b.chance - a.chance);
    console.log(`${event.zone} ${event.at}, ${length} хв: ${rows.map(({ symbol, row, chance: c }) => `${symbol} ${row[0] > 0 ? 'вгору' : 'вниз'} ${row[1]}:${row[2]} (${(100 * c).toFixed(0)}%)`).join(', ')}`);
    const note = CLOCK.events.find(old => old.zone === event.zone && old.at === event.at)?.note; // written by hand
    events.push({ ...event, ...(note && { note }), pairs: Object.fromEntries(rows.map(({ symbol, row }) => [symbol, row])) });
  }
  const lines = events.sort((a, b) => a.at.localeCompare(b.at)).map(event => `    ${JSON.stringify(event)},`);
  await save('src/knowledge/clock.js', `// Minutes of the day at which real pairs keep going the same way, see src/analysis/clock.js. Made by cli/study.js; the notes are written by hand.
// pairs: symbol -> [side, wins, losses on all days since May 2025, wins, losses on the last 60 of them], for an option opened five seconds late.
export const CLOCK = {\n  until: ${until},\n  events: [\n${lines.join('\n')}\n  ],\n};\n`);
}

function chance({ all: [wins, losses], fresh: [freshWins, freshLosses] }) { return chanceOf({ wins, losses, freshWins, freshLosses }); }

async function measure() {
  const assets = JSON.parse(await readFile(`${FOLDER}/assets.json`));
  const counts = new Map();
  let candles = 0;
  for (const asset of assets) {
    const minutes = await readCandles('m1', asset), quarters = await readCandles('m15', asset);
    candles += minutes.length;
    for (const frame of FRAMES) {
      const own = frame.periodS === PERIODS.m15 && quarters.length ? quarters : mergeCandles(minutes, frame.periodS * 1000);
      if (own.length < 500) continue;
      learn(new Chart(toSeries(own)), frame, { since: -Infinity, until: Infinity }, (setup, horizon, wins, losses) => {
        const key = `${setup} ${asset.otc ? 'otc' : 'real'} ${frame.periodS} ${horizon}`;
        const [w, l] = counts.get(key) ?? [0, 0];
        counts.set(key, [w + wins, l + losses]);
      });
    }
  }
  const rows = Map.groupBy([...counts.keys()].sort(), key => key.split(' ').slice(0, 2).join(' '));
  const lines = [...rows.values()].map(keys => `  ${keys.map(key => `'${key}': [${counts.get(key)}]`).join(', ')},`);
  await save('src/knowledge/measured.js', `// How often every setup won on the broker's history: 'setup market period horizon' -> [wins, losses],
// the period in seconds, the horizon in candles. The memory of a new bot begins with these numbers. Made by cli/study.js.
export const MEASURED = {\n${lines.join('\n')}\n};\n`);
  const sum = market => [...counts].filter(([key]) => key.includes(` ${market} `)).reduce(([w, l], [, [wins, losses]]) => [w + wins, l + losses], [0, 0]);
  for (const market of ['otc', 'real']) { const [w, l] = sum(market); console.log(`${market}: ${w + l} входів, у плюс ${(100 * w / (w + l)).toFixed(2)}%`); }
  console.log(`Хвилинних свічок: ${candles}`);
}

async function readCandles(source, { symbol, digits }) {
  const name = `${encodeURIComponent(symbol)}.`, scale = 10 ** digits;
  const files = (await readdir(`${FOLDER}/${source}`).catch(() => [])).filter(file => file.startsWith(name) && file.endsWith('.bin'));
  const blocks = files.map(file => Number(file.slice(name.length, -4))).sort((a, b) => b - a);
  const candles = [];
  for (const block of blocks) {
    const rows = await readRows(source, symbol, block);
    for (let i = 0; i < rows.length; i += 5) candles.push({ t: rows[i] * 60_000, o: rows[i + 1] / scale, h: rows[i + 2] / scale, l: rows[i + 3] / scale, c: rows[i + 4] / scale });
  }
  // The broker fills the hours of a closed market with flat candles; a setup on them means nothing.
  return candles.filter(({ h, l }) => h > l);
}

async function readRows(source, symbol, block) {
  const { buffer, byteOffset, length } = await readFile(fileOf(source, symbol, block));
  return new Int32Array(buffer.slice(byteOffset, byteOffset + length));
}

/** Writes through a temporary file, so an interrupted run never leaves half a file. */
async function save(path, content) {
  await writeFile(`${path}.part`, content);
  await rename(`${path}.part`, path);
}
