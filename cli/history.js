// Downloads quotes history into data/ as CSV files. Can be stopped and started again at any moment.

import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { openNodeSocket } from '../src/po/sockets.js';
import { candleStart } from '../src/quotes/candles.js';
import { QuoteFeed } from '../src/quotes/feed.js';
import { PERIODS, downloadCandles, findHistoryStart } from '../src/quotes/history.js';
import { TickSeries } from '../src/quotes/ticks.js';

const HOUR = 3_600_000;
const HELP = `Завантажує історію котировок у папку data/ (файли CSV, час UTC).

  npm run history -- EURUSD_otc                 хвилинні свічки за всю історію пари
  npm run history -- EURUSD_otc h1              годинні свічки за всю історію
  npm run history -- EURUSD_otc m1 2026-10-01   хвилинні свічки з жовтня 2026
  npm run history -- EURUSD_otc ticks           усі тіки за останні 12 годин (давніших брокер не має)

Періоди: ${Object.keys(PERIODS).join(', ')}.
Брокер віддає близько 17 000 свічок за хвилину: рік хвилинних свічок однієї пари ≈ 30 хв, рік годинних ≈ 30 с.`;

const [symbol, period = 'm1', since] = process.argv.slice(2);
if (!symbol || (period !== 'ticks' && !PERIODS[period]) || (since && Number.isNaN(Date.parse(since)))) {
  console.log(HELP);
  process.exit(symbol ? 1 : 0);
}

const day = t => new Date(t).toISOString().slice(0, 10);
const directory = `data/${symbol.replace(/[^\w.-]/g, '')}/${period}`; // "#AAPL" becomes "AAPL"

const feed = new QuoteFeed({ openSocket: openNodeSocket, log: text => console.log(`  ${text}`) });
await feed.start();
if (!feed.assets.has(symbol)) {
  const similar = [...feed.assets.keys()].filter(name => name.toLowerCase().includes(symbol.toLowerCase().replace('_otc', '')));
  console.log(`Немає пари ${symbol}.${similar.length ? ` Схожі: ${similar.join(', ')}` : ''}`);
  process.exit(1);
}
await mkdir(directory, { recursive: true });
if (period === 'ticks') await saveTicks(); else await saveCandles(PERIODS[period]);
process.exit(0);

async function saveTicks() {
  const now = Date.now();
  const fresh = await feed.ticksBetween(symbol, now - 12 * HOUR, now);
  for (const [name, ticks] of Map.groupBy(fresh, ([t]) => day(t))) {
    const path = `${directory}/${name}.csv`;
    const series = new TickSeries();
    series.merge([...(await readRows(path)).map(([time, price]) => [Date.parse(time), Number(price)]), ...ticks]);
    await writeWhole(path, 'time,price\n' + series.between().map(([t, price]) => `${new Date(t).toISOString()},${price}\n`).join(''));
    console.log(`${path}: ${series.length} тіків`);
  }
}

async function saveCandles(periodS) {
  const step = periodS * 1000;
  const start = await findHistoryStart(await feed.historyClient(), symbol);
  if (start === null) return console.log(`Брокер не має історії ${symbol}.`);
  // The newest candle is still moving, and the history of finished ones settles within minutes.
  const end = candleStart(Date.now() - 10 * 60_000, step);
  const files = splitByFile(Math.max(start, since ? Date.parse(since) : 0), end, periodS);
  console.log(`${symbol} ${period}: історія брокера починається ${day(start)}, файлів: ${files.length}`);

  for (const { name, from, to } of files.reverse()) {
    const path = `${directory}/${name}.csv`;
    const saved = await readRows(path);
    const next = saved.length ? Date.parse(saved.at(-1)[0]) + step : Math.max(from, start);
    const until = Math.min(to, end);
    if (next >= until) continue;
    const candles = await persistently(async () => downloadCandles(await feed.historyClient(), symbol, periodS, next, until));
    const rows = candles.map(c => `${new Date(c.t).toISOString().slice(0, 19)}Z,${c.o},${c.h},${c.l},${c.c},${c.changes}\n`).join('');
    if (saved.length) await appendFile(path, rows); else await writeWhole(path, `time,open,high,low,close,changes\n${rows}`);
    const expected = (candleStart(until - 1, step) - candleStart(next - 1, step)) / step;
    console.log(`${path}: +${candles.length} свічок (${(100 * candles.length / expected).toFixed(1)}% можливих)`);
  }
}

/** One file per month, or per year for hourly and longer candles. */
function splitByFile(from, to, periodS) {
  const yearly = periodS >= PERIODS.h1;
  const files = [];
  const date = new Date(from);
  let begin = Date.UTC(date.getUTCFullYear(), yearly ? 0 : date.getUTCMonth());
  while (begin < to) {
    const d = new Date(begin);
    const end = yearly ? Date.UTC(d.getUTCFullYear() + 1, 0) : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1);
    files.push({ name: d.toISOString().slice(0, yearly ? 4 : 7), from: begin, to: end });
    begin = end;
  }
  return files;
}

async function persistently(task) {
  for (let attempt = 1; ; attempt++) {
    try { return await task(); } catch (error) {
      if (attempt === 5) throw error;
      console.log(`  ${error.message}, пробую ще раз`);
    }
  }
}

async function readRows(path) {
  const text = await readFile(path, 'utf8').catch(() => '');
  return text.split('\n').slice(1, -1).map(line => line.split(','));
}

/** Writes through a temporary file, so an interrupted run never leaves half a file. */
async function writeWhole(path, text) {
  await writeFile(`${path}.part`, text);
  await rename(`${path}.part`, path);
}
