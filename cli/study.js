// Prepares what the bot begins its life with. It learns by itself afterwards, so this is needed only when the setups
// in src/analysis/setups/ change, or to make the first start of a new bot quicker.

import { closeSync, existsSync, openSync, writeSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { chanceOf as boomerangChance, partOf } from '../src/analysis/boomerang.js';
import { ENTRIES, chanceOf, movesAt, newsChance, newsEvents, shareOf, timesOf } from '../src/analysis/clock.js';
import { OPENS, busyOn, emptyMemory, habitAt, isTradingDay, learnDay, movesOf, pack, pastOf } from '../src/analysis/habits.js';
import { FEATURES, LASTS, crowdOf, emptyBars, readBars } from '../src/analysis/recoil.js';
import { WALKS } from '../src/analysis/seed.js';
import { ReturnWatch } from '../src/analysis/returns.js';
import { toSeries } from '../src/analysis/series.js';
import { Chart } from '../src/analysis/chart.js';
import { FRAMES, SECONDS, learn } from '../src/analysis/technical.js';
import { RELEASES } from '../src/knowledge/calendar.js';
import { CLOCK } from '../src/knowledge/clock.js';
import { Link } from '../src/po/link.js';
import { openNodeSocket } from '../src/po/sockets.js';
import { mergeCandles } from '../src/quotes/candles.js';
import { QuoteFeed } from '../src/quotes/feed.js';
import { PERIODS, downloadCandles } from '../src/quotes/history.js';
import { countOf, findBoomerangs, fit, oneByOne, seriesAtOnce, seriesOf } from './boomerangs.js';
import { ClockCounts, EVERY_DAY, KNOWN, ZONES, isOpen, timeOf } from './clocks.js';
import { openStorage } from './sqlite.js';

const HELP = `Готує дані, з якими бот починає роботу.

  npm run study -- walks            коли кожна OTC-пара востаннє поверталась до ринку → src/analysis/seed.js (кілька хвилин)
  npm run study -- walks again      те саме, але ще раз уважно переглянути весь час від останніх повернень (чверть години)
  npm run study -- download         історія всіх пар для перевірки сетапів → data/study (півтори години, можна зупиняти)
  npm run study -- setups           як часто виграє кожен сетап на завантаженій історії → src/knowledge/measured.js
  npm run study -- clock            у які хвилини дня чи тижня справжні пари йдуть в один бік → src/knowledge/clock.js
                                    (перший раз – години дві, можна зупиняти; потім лише нові місяці)
  npm run study -- news             як ідуть справжні пари перед новинами з src/knowledge/calendar.js і після них
                                    → src/knowledge/news.js (двадцять хвилин; раз на рік, коли допишеш нові дні)
  npm run study -- boomerang        як часто ціна справжніх пар вертається після завеликої свічки → src/knowledge/boomerang.js
                                    (за ті самі місяці, що й clock; «boomerang 72» – за 72 місяці, перший раз довго)
  npm run study -- habits 74        пам'ять кожної хвилини доби справжніх пар і доля звичних хвилин → data/study/habits;
                                    далі cli/habits.py вчить на них модель → src/knowledge/habits.js
  npm run study -- recoil 74        усі різкі рухи справжніх пар у числах для моделі «Відскок» → data/study/recoil;
                                    далі cli/recoil.py вчить на них модель → src/knowledge/recoil.js`;

const DAY = 86_400_000;
const FOLDER = process.env.STUDY_FOLDER ?? 'data/study';
const ANCHOR = Date.UTC(2027, 0, 1, 21); // blocks of history are counted back from this moment, so finished files stay valid
/** What is downloaded: a month of minutes, longer history of quarters of an hour, a day of five seconds. */
const SOURCES = {
  m1: { periodS: PERIODS.m1, blockMs: 30 * DAY, blocks: 1 },
  m15: { periodS: PERIODS.m15, blockMs: 30 * DAY, blocks: 5 },
  s5: { periodS: PERIODS.s5, blockMs: DAY, blocks: 1, only: asset => asset.minExpiry < 60 }, // pairs that allow options of 15 and 30 seconds
};
const CONNECTIONS = 8;
const CLOCK_BLOCKS = 22; // months of minutes behind the clock
const CLOCK_TEST = 6; // the first months, which the blind test only learns from
const TRIALS = 6, TRIALS_FROM = 2; // the blind test of the boomerang: parts of the history, and how many of them are only learnt from
const HABIT_DAYS = 100; // how much a memory must hold before its habits are studied
const S5_BEGIN = Date.UTC(2025, 4, 15); // the broker has no candles of five seconds before
const NEWS_LEAST = 0.65; // chance of a pair that is worth keeping in the table of the news: in the blind test lower ones did not pay
const NEWS_DAYS = 5; // of a pair at such news, before anything is said about it
const NEWS_FEW = 10; // as many days of one kind of news weigh as much as what all other kinds did
const NEWS_PAIRS = 10; // at most so many of them for one event
const DAYS = { 0: 'щодня', 1: 'пн', 2: 'вт', 3: 'ср', 4: 'чт', 5: 'пт', paydays: 'дні розрахунків' };
const FROZEN = ['EURAUD', 'EURCAD']; // the broker lists them, but in the history their prices stand still most of the time
const STILL = 30 * DAY; // a pair without a move for so long is frozen: the broker lists it, but its price stands still
/** Row of a file: 5 x Int32 = [time, o, h, l, c]: the time in minutes, for shorter candles in fives of seconds, the prices multiplied by 10^digits. */
const fileOf = (source, symbol, block) => `${FOLDER}/${source}/${encodeURIComponent(symbol)}.${block}.bin`;
const unitOf = source => (SOURCES[source].periodS < 60 ? 5000 : 60_000);

const commands = { walks: saveWalks, download, setups: measure, clock: studyClock, news: studyNews, boomerang: studyBoomerang, habits: saveHabits, recoil: saveJumps };
const command = isMainThread ? commands[process.argv[2]] : count;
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
  await downloadBlocks(Object.entries(SOURCES).flatMap(([source, { blocks, only = () => true }]) =>
    assets.filter(only).flatMap(asset => Array.from({ length: blocks }, (_, block) => ({ source, asset, block })))));
}

async function saveAssets() {
  const feed = new QuoteFeed({ openSocket: openNodeSocket });
  await feed.start();
  const assets = [...feed.assets.values()];
  feed.stop();
  await mkdir(FOLDER, { recursive: true });
  await save(`${FOLDER}/assets.json`, JSON.stringify(assets.map(({ symbol, type, otc, digits, minExpiry }) => ({ symbol, type, otc, digits, minExpiry }))));
  return assets;
}

/** @param {{ source: string, asset: object, block: number }[]} blocks those on the disk already are left out */
async function downloadBlocks(blocks) {
  await inParallel(blocks.filter(({ source, asset, block }) => !existsSync(fileOf(source, asset.symbol, block))), async ({ source, asset: { symbol, digits }, block }, client) => {
    const { periodS, blockMs } = SOURCES[source];
    const candles = await downloadCandles(client, symbol, periodS, ANCHOR - (block + 1) * blockMs, ANCHOR - block * blockMs);
    await mkdir(`${FOLDER}/${source}`, { recursive: true });
    await save(fileOf(source, symbol, block), Int32Array.from(candles.flatMap(({ t, o, h, l, c }) => [t / unitOf(source), ...[o, h, l, c].map(x => Math.round(x * 10 ** digits))])));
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
        if (results.length % Math.max(20, Math.ceil(jobs.length / 2000) * 100) === 0) console.log(`Готово ${results.length}, лишилося ${jobs.length - results.length}`);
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

/**
 * Results of options, see movesAt(). They are kept on the disk, so that a study can be stopped, repeated and extended
 * without asking the broker for the same seconds again.
 * @param {{ symbol: string, t: number, minutes: number, entries: number[] }[]} options
 * @returns {Promise<object[]>} the same options with `moves`
 */
async function measureMoves(options) {
  const path = `${FOLDER}/${process.argv[2]}.json`, keyOf = ({ symbol, t, minutes, entries }) => `${symbol} ${t / 60_000} ${minutes} ${entries}`;
  const known = new Map(Object.entries(JSON.parse(await readFile(path).catch(() => '{}'))));
  const keep = () => save(path, JSON.stringify(Object.fromEntries(known)));
  let fresh = 0;
  await inParallel(options.filter(option => !known.has(keyOf(option))), async ({ symbol, t, minutes, entries, ...rest }, client) => {
    known.set(keyOf({ symbol, t, minutes, entries, ...rest }), await movesAt(client, symbol, t, minutes, entries));
    if (++fresh % 2000 === 0) await keep();
  });
  if (fresh) await keep();
  return options.map(option => ({ ...option, moves: known.get(keyOf(option)) }));
}

/**
 * Candles of a minute of the real currency pairs for so many months.
 * @returns {Promise<{ pairs: object[], blocks: number[], from: number, until: number, releases: number[] }>} blocks: the newest first; releases: when scheduled news came out
 */
async function realMinutes(months) {
  const pairs = (await saveAssets()).filter(({ otc, type }) => !otc && type === 'currency');
  const newest = -Math.floor((Date.now() - ANCHOR) / SOURCES.m1.blockMs); // months after the anchor have negative numbers
  const blocks = Array.from({ length: months }, (_, i) => newest + i);
  await downloadBlocks(blocks.flatMap(block => pairs.map(asset => ({ source: 'm1', asset, block }))));
  const until = ANCHOR - newest * SOURCES.m1.blockMs, from = until - months * SOURCES.m1.blockMs;
  const releases = Object.values(RELEASES).flatMap(({ zone, at, news }) => timesOf({ zone, at, days: new Set(Object.values(news).flat()) }, from, until));
  return { pairs, blocks, from, until, releases };
}

/** Finds the events of the clock on candles of a minute, tests the search blindly, then measures every event by seconds. */
async function studyClock() {
  const { pairs, blocks, from, until, releases } = await realMinutes(CLOCK_BLOCKS);
  const monthOf = t => new Date(t).getUTCFullYear() * 12 + new Date(t).getUTCMonth();
  const busy = new Set(releases.flatMap(t => [-3, -2, -1, 0, 1, 2].map(minute => t / 60_000 + minute)));
  const counts = new ClockCounts(pairs.map(({ symbol }) => symbol), monthOf(from), monthOf(until - 1) - monthOf(from) + 1, busy);
  for (const { symbol } of pairs) for (const block of [...blocks].reverse()) counts.add(symbol, await readRows('m1', symbol, block));

  console.log('\nСліпа перевірка: події кожного місяця обрано лише за попередніми, одна угода на подію.');
  const trades = []; // [month, event, pair]
  for (let month = CLOCK_TEST; month < counts.months; month++) for (const event of counts.events(month)) {
    trades.push([counts.from + month, `${DAYS[event.weekday]}, ${ZONES[event.zone]} ${timeOf(event.minute)}, ${event.length} хв`, event.pairs.reduce((a, b) => (chance(b) > chance(a) ? b : a))]);
  }
  const won = list => list.reduce((sum, [,, { next: [wins] }]) => sum + wins, 0), of = list => list.reduce((sum, [,, { next: [wins, losses] }]) => sum + wins + losses, 0);
  for (const [month, list] of Map.groupBy(trades, ([month]) => month)) console.log(`  ${month % 12 + 1}.${Math.floor(month / 12)}: подій ${list.length}, у плюс ${won(list)} з ${of(list)}`);
  for (const [name, list] of Map.groupBy(trades, ([, name]) => name)) console.log(`  ${name}: місяців ${list.length}, у плюс ${won(list)} з ${of(list)}`);
  for (const [kind, list] of Map.groupBy(trades, ([, name]) => (name.startsWith(DAYS[EVERY_DAY]) ? 'щоденні' : 'щотижневі'))) {
    const promised = list.reduce((sum, trade) => sum + chance(trade[2]) * of([trade]), 0) / of(list);
    console.log(`Разом ${kind}: у плюс ${(100 * won(list) / of(list)).toFixed(1)}% із ${of(list)} угод, обіцяно ${(100 * promised).toFixed(1)}%`);
  }

  const found = counts.events().map(({ zone, weekday, minute, length, pairs: taking }) => ({
    zone: ZONES[zone], ...(weekday !== EVERY_DAY && { on: weekday }), at: timeOf(minute), minutes: length, pairs: Object.fromEntries(taking.map(({ symbol, side }) => [symbol, side])),
  }));
  const events = [];
  for (const { pairs: wanted, note: remark, ...event } of [...found, ...KNOWN]) {
    const days = timesOf(event, Math.max(from, S5_BEGIN), until);
    const sides = Object.entries(wanted).map(([symbol, known]) => [symbol, ...[known].flat()]);
    const measured = await measureMoves(sides.flatMap(([symbol, side]) => days.map(t => ({ symbol, side, t, minutes: event.minutes, entries: ENTRIES.clock }))));
    const results = Map.groupBy(measured.filter(({ moves: [move] }) => move), ({ symbol }) => symbol);
    const share = list => [1, -1].map(sign => list.filter(result => result === sign).length);
    const rows = sides.filter(([symbol]) => results.get(symbol)?.at(-1).t > until - STILL).map(([symbol, side, olderWins = 0, olderLosses = 0]) => {
      const all = results.get(symbol).map(({ moves: [move] }) => move * side), [ownWins, ownLosses] = share(all), [freshWins, freshLosses] = share(all.slice(-60));
      const [wins, losses] = [olderWins + ownWins, olderLosses + ownLosses];
      if (olderWins) console.log(`  ${symbol}: до травня 2025 ${olderWins}:${olderLosses}, відтоді з входом на 5 секунд пізніше ${ownWins}:${ownLosses}`);
      return { symbol, row: [side, wins, losses, freshWins, freshLosses], chance: chanceOf({ wins, losses, freshWins, freshLosses }) };
    }).filter(({ chance }) => chance > 0.52).sort((a, b) => b.chance - a.chance); // less does not pay at any payout
    console.log(`${DAYS[event.on ?? EVERY_DAY]}, ${event.zone} ${event.at}, ${event.minutes} хв: ${rows.map(({ symbol, row, chance: c }) => `${symbol} ${row[0] > 0 ? 'вгору' : 'вниз'} ${row[1]}:${row[2]} (${(100 * c).toFixed(0)}%)`).join(', ')}`);
    const note = remark ?? CLOCK.events.find(old => old.zone === event.zone && old.on === event.on && old.at === event.at)?.note; // written by hand
    events.push({ ...event, ...(note && { note }), pairs: Object.fromEntries(rows.map(({ symbol, row }) => [symbol, row])) });
  }
  const lines = events.sort((a, b) => a.at.localeCompare(b.at)).map(event => `    ${JSON.stringify(event)},`);
  await save('src/knowledge/clock.js', `// Minutes at which real pairs keep going the same way, see src/analysis/clock.js. Made by cli/study.js; the notes are written by hand.
// on: a weekday, 1 is Monday, or the 'paydays' of Japan, see calendar.js; without it the event comes on every trading day.
// pairs: symbol -> [side, wins, losses on all such days since May 2025, wins, losses on the last 60 of them], for an option
// opened five seconds late. The weaker events, see KNOWN in cli/clocks.js, count all days since 2021.
export const CLOCK = {\n  until: ${until},\n  events: [\n${lines.join('\n')}\n  ],\n};\n`);
}

/** Finds every boomerang, tests what the bot would have promised blindly, then writes down the chances. */
async function studyBoomerang() {
  const { pairs, blocks, from, until, releases } = await realMinutes(Number(process.argv[3] ?? CLOCK_BLOCKS));
  const busy = new Set(releases.map(t => t / 60_000)), found = [];
  for (const { symbol } of pairs) found.push(...findBoomerangs(symbol, await joinRows(symbol, blocks), busy));
  const share = ([wins, losses]) => `${(100 * wins / (wins + losses)).toFixed(1)}% із ${wins + losses}`;
  const show = (name, list) => console.log(`  ${name}: одразу ${share(countOf(list))}, на хвилину пізніше ${share(countOf(list, 1))}`);
  const isDay = ({ at }) => partOf(at) !== 'night';

  console.log('\nЯк часто ціна верталась за 5 хвилин');
  for (const [rule, list] of Map.groupBy(found, ({ rule }) => rule)) {
    show(`${rule}, 08:00–20:45 UTC`, list.filter(isDay));
    for (const [part, own] of Map.groupBy(list, ({ at }) => partOf(at))) show(`${rule} ${part}`, own);
  }
  for (const [year, list] of Map.groupBy(found.filter(isDay), ({ at }) => new Date(at).getUTCFullYear())) show(year, list);

  console.log('\nСліпа перевірка: шанси обіцяно лише за тим, що було раніше');
  const length = (until - from) / TRIALS, trials = Array.from({ length: TRIALS - TRIALS_FROM }, (_, i) => from + (TRIALS_FROM + i) * length).flatMap(border => {
    const measured = fit(found.filter(({ at }) => at < border));
    return found.filter(({ at, symbol }) => at >= border && at < border + length && symbol in measured.pairs).map(one => ({ ...one, chance: boomerangChance(one, one.symbol, measured) }));
  });
  for (const [least, most] of [[0, 0.55], [0.55, 0.6], [0.6, 0.65], [0.65, 1]]) {
    const list = trials.filter(({ chance: c }) => c >= least && c < most);
    if (list.length) show(`обіцяно ${(100 * list.reduce((sum, { chance: c }) => sum + c, 0) / list.length).toFixed(1)}%`, list);
  }

  const measured = fit(found), chosen = oneByOne(found.filter(isDay), measured);
  const results = Object.fromEntries(Object.keys(measured.rules).map(rule => [rule, countOf(found.filter(one => one.rule === rule && isDay(one)))]));
  const series = { next: seriesOf(chosen), same: seriesAtOnce(found.filter(isDay)) };
  const lost = steps => steps.reduce((rest, [wins, losses]) => rest * losses / (wins + losses), 1);
  for (const [name, steps] of Object.entries(series)) console.log(`Подвоєні ставки, ${name}: ${steps.map(share).join(', ')}; програно 3 поспіль ${(100 * lost(steps.slice(0, 3))).toFixed(1)}%, 6 поспіль ${(100 * lost(steps)).toFixed(2)}%`);
  const block = (name, rows) => `  ${name}: {\n${Object.entries(rows).map(([key, value]) => `    ${key}: ${JSON.stringify(value).replaceAll('"', '').replace('{', '{ ').replace('}', ' }').replaceAll(':', ': ').replaceAll(',', ', ')},`).join('\n')}\n  },`;
  await save('src/knowledge/boomerang.js', `// How often the price of a real pair comes back after a candle too big for its chart, see src/analysis/boomerang.js. Made by cli/study.js.
// rules, pairs: what the chance is put together from, in log-odds: the kind of the candle and the part of the day, how much
// bigger than necessary it was, the pair. results, series: wins and losses between 08:00 and 20:45 UTC, for the texts;
// series: of the first, second, … option of a row of doubled stakes, each on the next boomerang or on the same pair at once.
export const BOOMERANG = {\n  from: ${from},\n  until: ${until},\n${block('rules', measured.rules)}\n${block('pairs', measured.pairs)}\n${block('results', results)}\n${block('series', series)}\n};\n`);
}

/** The days of a pair, one after another: the same that the bot learns every evening. */
function* daysOf({ n, start, o, c }, releases) {
  const near = Map.groupBy(releases.map(t => t / 60_000), t => Math.floor(t / 1440));
  for (let day = start / 1440; (day + 1) * 1440 <= start + n; day++) {
    const from = day * 1440 - start, busy = busyOn(day, [day - 1, day, day + 1].flatMap(other => near.get(other) ?? []));
    yield { day, busy, bars: { o: o.subarray(from, from + 1440), c: c.subarray(from, from + 1440) } };
  }
}

/**
 * Lets the memory of every real pair live through the years, for cli/habits.py. Files: `x` – Float32, the number of the pair
 * and a row of habitAt() for every minute that stood out on the morning of its day; `y` – Int8, how an option that follows
 * the habit ended, opened at once and a minute late; `t` – Int32, the minute it opens; `json` – the memories at the end.
 */
async function saveHabits() {
  const { pairs, blocks, from, until, releases } = await realMinutes(Number(process.argv[3] ?? CLOCK_BLOCKS));
  const symbols = pairs.map(({ symbol }) => symbol).filter(symbol => !FROZEN.includes(symbol)), start = Math.floor(from / DAY) * 1440, n = until / 60_000 - start;
  const files = Object.fromEntries(['x', 'y', 't'].map(name => [name, openSync(`${FOLDER}/habits.${name}`, 'w')])), memories = {};
  for (const [pair, symbol] of symbols.entries()) {
    const memory = emptyMemory(), x = [], y = [], t = [], opens = OPENS[symbol] ?? 0;
    for (const { day, busy, bars } of daysOf(await readMinutes(symbol, blocks, start, n), releases)) {
      if (isTradingDay(day) && memory.weights[1] > HABIT_DAYS) {
        const moves = movesOf(bars, opens);
        for (let i = opens; i < 1440; i++) {
          const habit = moves[i] && !busy[i] ? habitAt(memory, day, i) : null;
          if (habit) { x.push(pair, ...habit.row); y.push(moves[i] * habit.side, moves[i + 1] * habit.side); t.push(day * 1440 + i); }
        }
      }
      learnDay(memory, day, bars, { busy, opens });
    }
    writeSync(files.x, new Float32Array(x)); writeSync(files.y, new Int8Array(y)); writeSync(files.t, new Int32Array(t));
    memories[symbol] = pack(memory);
    console.log(`${symbol}: ${t.length}`);
  }
  Object.values(files).forEach(closeSync);
  await save(`${FOLDER}/habits.json`, JSON.stringify({ from, until, pairs: memories }));
}

/**
 * Every jump of the real pairs as the bot would have seen it, for cli/recoil.py. Files: `x` – Float32, a row of FEATURES
 * for every jump; `y` – Int8, how an option against the move ended, opened at once and a minute late; `t` – Int32, the minute it opens.
 */
async function saveJumps() {
  const { pairs, blocks, from, until, releases } = await realMinutes(Number(process.argv[3] ?? CLOCK_BLOCKS));
  const symbols = pairs.map(({ symbol }) => symbol).filter(symbol => !FROZEN.includes(symbol)), start = Math.floor(from / DAY) * 1440, n = until / 60_000 - start;
  const busy = new Uint8Array(n + 10), crowd = new Uint8Array(n), all = [];
  for (const t of releases) for (let minute = -7; minute <= 2; minute++) busy[t / 60_000 - start + minute] = 1;
  for (const symbol of symbols) {
    const bars = await readMinutes(symbol, blocks, start, n);
    all.push(bars);
    crowdOf(bars).forEach((jumps, i) => { crowd[i] += jumps; });
  }
  const files = Object.fromEntries(['x', 'y', 't'].map(name => [name, openSync(`${FOLDER}/recoil.${name}`, 'w')]));
  for (const [pair, symbol] of symbols.entries()) {
    const memory = emptyMemory(), { side, jump, row } = readBars(all[pair], pair, crowd, (t, s) => pastOf(memory, Math.floor(t / 1440), t % 1440, s)), { o, c } = all[pair], found = [], rows = [];
    for (const { day, busy: atNews, bars } of daysOf(all[pair], releases)) { // the memory knows only the days before
      const first = day * 1440 - start;
      for (let i = Math.max(9000, first); i < Math.min(first + 1440, n - LASTS - 1); i++) if (jump[i] && !busy[i] && isOpen(symbol, start + i + 1, LASTS)) { found.push(i); rows.push(...row(i)); }
      learnDay(memory, day, bars, { busy: atNews, opens: OPENS[symbol] });
    }
    writeSync(files.x, new Float32Array(rows));
    writeSync(files.y, new Int8Array(found.flatMap(i => [0, 1].map(late => -side[i] * Math.sign(c[i + LASTS + late] - o[i + 1 + late])))));
    writeSync(files.t, new Int32Array(found.map(i => start + i + 1)));
    console.log(`${symbol}: ${found.length}`);
    all[pair] = null;
  }
  Object.values(files).forEach(closeSync);
  await save(`${FOLDER}/recoil.json`, JSON.stringify({ features: FEATURES, pairs: symbols, digits: symbols.map(symbol => pairs.find(pair => pair.symbol === symbol).digits), from, until }));
}

/** The candles of a minute of one pair on an axis without holes, see toBars(). */
async function readMinutes(symbol, blocks, start, n) {
  const rows = await joinRows(symbol, blocks), bars = emptyBars(n, start), { o, h, l, c, real } = bars;
  for (let i = 0, k = 0, last = rows[1]; i < n; i++) {
    if (rows[k] === start + i) { [o[i], h[i], l[i], c[i]] = [rows[k + 1], rows[k + 2], rows[k + 3], last = rows[k + 4]]; real[i] = h[i] > l[i] ? 1 : 0; k += 5; } else o[i] = h[i] = l[i] = c[i] = last;
  }
  return bars;
}

/** All candles of a minute of one pair, the oldest first. */
async function joinRows(symbol, blocks) {
  const parts = [];
  for (const block of [...blocks].reverse()) if (existsSync(fileOf('m1', symbol, block))) parts.push(await readRows('m1', symbol, block));
  const all = new Int32Array(parts.reduce((sum, { length }) => sum + length, 0));
  parts.reduce((at, part) => { all.set(part, at); return at + part.length; }, 0);
  return all;
}

/** Measures the minute before and the minute after every release of the calendar and tests the choice of the pair blindly. */
async function studyNews() {
  const symbols = (await saveAssets()).filter(({ otc, type }) => !otc && type === 'currency').map(({ symbol }) => symbol);
  const until = Math.floor(Date.now() / DAY) * DAY;
  const unknown = { before: { pairs: {} }, after: { pairs: {} } };
  const events = newsEvents(RELEASES, { until, groups: Object.fromEntries(Object.keys(RELEASES).map(id => [id, unknown])) });
  const measured = await measureMoves(events.flatMap(event => timesOf(event, S5_BEGIN, until).flatMap(t => symbols.map(symbol => ({ event, symbol, t, minutes: event.minutes, entries: ENTRIES.news })))));
  const traded = measured.filter(({ moves }) => moves.some(Boolean)).map(({ event, symbol, t, moves }) => ({ event, symbol, t, results: moves.map(move => move * event.side || 0) }));
  const rowsOf = Map.groupBy(traded, ({ event }) => event);
  const frozen = new Set(symbols.filter(symbol => !traded.some(row => row.symbol === symbol && row.t > until - STILL)));
  if (frozen.size) console.log(`Котировки стоять на місці: ${[...frozen].join(', ')}`);

  /** Wins and losses for every entry, one after another. */
  const sumUp = rows => ENTRIES.news.flatMap((_, entry) => [1, -1].map(sign => rows.filter(({ results }) => results[entry] === sign).length));
  const daysIn = rows => new Set(rows.map(({ t }) => t)).size;
  const past = (event, before) => (rowsOf.get(event) ?? []).filter(({ t }) => t < before);
  const mean = list => list.reduce((sum, x) => sum + x, 0) / list.length;
  /** What was known about an event at a moment: `usual` leans on the other kinds of news while its own days are few. */
  const known = (event, before = Infinity) => {
    const rows = past(event, before), days = daysIn(rows), own = shareOf(sumUp(rows));
    const others = events.filter(other => other !== event && other.phase === event.phase).map(other => past(other, before)).filter(list => daysIn(list) >= NEWS_DAYS).map(list => shareOf(sumUp(list)));
    const usual = others.length ? (own * days + mean(others) * NEWS_FEW) / (days + NEWS_FEW) : own;
    return { usual, pairs: [...Map.groupBy(rows, ({ symbol }) => symbol)].filter(([symbol, list]) => list.length >= NEWS_DAYS && !frozen.has(symbol))
      .map(([symbol, list]) => ({ symbol, row: sumUp(list), chance: newsChance(sumUp(list), usual) })).filter(({ chance: c }) => c >= NEWS_LEAST).sort((x, y) => y.chance - x.chance) };
  };

  console.log('\nСліпа перевірка: пару на кожну новину обрано лише за попередніми новинами тієї ж групи.');
  const all = { before: [], after: [] };
  for (const event of events) {
    const { id, phase } = event, rows = rowsOf.get(event) ?? [], trades = [];
    for (const t of [...new Set(rows.map(row => row.t))].sort((a, b) => a - b)) {
      const open = rows.filter(row => row.t === t);
      const best = known(event, t).pairs.find(({ symbol }) => open.some(row => row.symbol === symbol));
      if (best) trades.push({ chance: best.chance, results: open.find(({ symbol }) => symbol === best.symbol).results });
    }
    all[phase].push(...trades);
    report(id, trades);
  }
  for (const [phase, trades] of Object.entries(all)) report(`разом ${phase}`, trades);

  function report(name, trades) {
    if (!trades.length) return console.log(`  ${name}: угод немає`);
    const row = sumUp(trades), promised = trades.reduce((sum, { chance: c }) => sum + c, 0) / trades.length;
    const [early, inTime, late] = [0, 2, 4].map(i => `${row[i]}:${row[i + 1]}`);
    console.log(`  ${name}: угод ${trades.length}, вчасно ${inTime}, на 5 с раніше ${early}, на 5 с пізніше ${late}; обіцяно ${(100 * promised).toFixed(0)}%, вийшло ${(100 * shareOf(row)).toFixed(0)}%`);
  }

  const groups = Object.keys(RELEASES).map(id => {
    const phases = events.filter(event => event.id.startsWith(`${id} `)).map(event => {
      const { usual, pairs } = known(event);
      return [event.phase, { usual: Number(usual.toFixed(3)), pairs: Object.fromEntries(pairs.slice(0, NEWS_PAIRS).map(({ symbol, row }) => [symbol, row])) }];
    }).filter(([, { pairs }]) => Object.keys(pairs).length);
    return `    ${id}: {\n${phases.map(([phase, data]) => `      ${phase}: ${JSON.stringify(data)},`).join('\n')}\n    },`;
  });
  await save('src/knowledge/news.js', `// How real pairs went right before and right after the news of calendar.js, see src/analysis/clock.js. Made by cli/study.js.
// usual: share of wins of all pairs together; pairs: symbol -> wins and losses of an option for a minute that was opened five seconds early, in time, five seconds late.
export const NEWS = {\n  until: ${until},\n  groups: {\n${groups.join('\n')}\n  },\n};\n`);
}

function chance({ all: [wins, losses], fresh: [freshWins, freshLosses] }) { return chanceOf({ wins, losses, freshWins, freshLosses }); }

/** Counts how every setup ended on the whole history, every processor core its own share of the pairs. */
async function measure() {
  const assets = JSON.parse(await readFile(`${FOLDER}/assets.json`)), parts = availableParallelism();
  const shares = await Promise.all(Array.from({ length: parts }, (_, part) => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: assets.filter((_, i) => i % parts === part) });
    worker.once('message', resolve).once('error', reject);
  })));
  const counts = new Map(); // 'setup market period' -> horizon -> [wins, losses]
  for (const [key, horizon, wins, losses] of shares.flat()) {
    if (!counts.has(key)) counts.set(key, new Map());
    const [w, l] = counts.get(key).get(horizon) ?? [0, 0];
    counts.get(key).set(horizon, [w + wins, l + losses]);
  }
  const lines = [...counts].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .map(([key, rows]) => `  '${key}': ${JSON.stringify([...rows].sort(([a], [b]) => a - b).map(([horizon, row]) => [horizon, ...row]))},`);
  await save('src/knowledge/measured.js', `// How often every setup won on the broker's history: 'setup market period' -> [horizon, wins, losses] for every expiry,
// the period in seconds, the horizon in candles. The memory of a new bot begins with these numbers. Made by cli/study.js.
export const MEASURED = {\n${lines.join('\n')}\n};\n`);
  for (const [name, rows] of Map.groupBy(counts, ([key]) => key.split(' ').slice(1).join(' '))) {
    const [w, l] = rows.flatMap(([, own]) => [...own.values()]).reduce(([w, l], [wins, losses]) => [w + wins, l + losses], [0, 0]);
    console.log(`${name}: ${w + l} входів, у плюс ${(100 * w / (w + l)).toFixed(2)}%`);
  }
}

/** The share of one core: [key, horizon, wins, losses] of every setup on the pairs it was given. */
async function count() {
  const results = [];
  for (const asset of workerData) {
    const [seconds, minutes, quarters] = [await readCandles('s5', asset), await readCandles('m1', asset), await readCandles('m15', asset)];
    for (const frame of [SECONDS, ...FRAMES]) {
      const candles = mergeCandles(frame === SECONDS ? seconds : frame.periodS < PERIODS.m15 ? minutes : quarters, frame.periodS * 1000);
      if (candles.length < 500) continue;
      learn(new Chart(toSeries(candles)), frame, { since: -Infinity, until: Infinity },
        (setup, horizon, wins, losses) => results.push([`${setup} ${asset.otc ? 'otc' : 'real'} ${frame.periodS}`, horizon, wins, losses]));
    }
  }
  parentPort.postMessage(results);
}

async function readCandles(source, { symbol, digits }) {
  const name = `${encodeURIComponent(symbol)}.`, scale = 10 ** digits;
  const files = (await readdir(`${FOLDER}/${source}`).catch(() => [])).filter(file => file.startsWith(name) && file.endsWith('.bin'));
  const blocks = files.map(file => Number(file.slice(name.length, -4))).sort((a, b) => b - a);
  const candles = [];
  for (const block of blocks) {
    const rows = await readRows(source, symbol, block);
    for (let i = 0; i < rows.length; i += 5) candles.push({ t: rows[i] * unitOf(source), o: rows[i + 1] / scale, h: rows[i + 2] / scale, l: rows[i + 3] / scale, c: rows[i + 4] / scale });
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
