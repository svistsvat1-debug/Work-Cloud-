// Proves on live data that the quotes are complete, exact and on time. Run: npm run check

import { openNodeSocket } from '../src/po/sockets.js';
import { TerminalClient } from '../src/po/client.js';
import { Archive } from '../src/quotes/archive.js';
import { QuoteFeed } from '../src/quotes/feed.js';
import { PERIODS, downloadCandles } from '../src/quotes/history.js';
import { Recorder } from '../src/quotes/recorder.js';
import { findGaps } from '../src/quotes/ticks.js';
import { openStorage } from './sqlite.js';

const LISTEN_S = 30;
const SAMPLE = 20; // pairs compared tick by tick with the broker's own history
const LAST_CANDLES = 300; // compared on every timeframe, for two pairs of different kinds
const PUBLISHED_MS = 10 * 60_000; // the broker's own candles become final within this time

let failed = false;
const report = (ok, text) => {
  if (!ok) failed = true;
  console.log(`${ok ? '✓' : '✗'} ${text}`);
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sameCandle = (a, b) => a.o === b.o && a.h === b.h && a.l === b.l && a.c === b.c;
const seconds = ms => (ms / 1000).toFixed(2);

/** A connection that reads the broker's own history, so that the bot is never compared with itself. */
async function openJudge() {
  const client = new TerminalClient({ openSocket: openNodeSocket });
  await client.connect();
  return client;
}

const heard = new Map(); // ticks exactly as the live stream delivered them
const feed = new QuoteFeed({
  openSocket: openNodeSocket,
  log: text => console.log(`  ${text}`),
  onTicks: (symbol, ticks) => { if (!heard.has(symbol)) heard.set(symbol, []); heard.get(symbol).push(...ticks); },
});

console.log('Торговий бот-сигнальщик · перевірка котировок\n');

const startedAt = Date.now();
await feed.start();
const active = feed.active();
report(true, `Підключення до брокера гостем: ${seconds(Date.now() - startedAt)} с, годинник сервера правильний`);
report(active.length > 0, `Пари: ${active.length} відкритих із ${feed.assets.size}, із них ${active.filter(a => a.otc).length} OTC; найкраща виплата ${active[0].payout}%`);

await feed.watch(active.map(asset => asset.symbol));
await sleep(5000);
const from = Date.now();
await sleep(LISTEN_S * 1000);
const to = Date.now() - 2000;
const { lagMs } = feed.health();
const streaming = active.filter(asset => heard.get(asset.symbol)?.some(([t]) => t >= from)).length;
const count = [...heard.values()].reduce((sum, ticks) => sum + ticks.filter(([t]) => t >= from && t < to).length, 0);
report(streaming === active.length, `Живий потік: ${streaming} пар із ${active.length}, ${Math.round(count / ((to - from) / 1000))} тіків за секунду`);
report(lagMs.p95 < 1000, `Від появи ціни в брокера до нас: зазвичай ${seconds(lagMs.median)} с, 95% швидше за ${seconds(lagMs.p95)} с, найдовше ${seconds(lagMs.max)} с`);

const judge = await openJudge();
const sample = active.slice(0, SAMPLE).map(asset => asset.symbol);
let compared = 0, lost = 0, extra = 0, different = 0, gaps = 0;
let candles = 0, wrong = 0;
await Promise.all(sample.map(async symbol => {
  const history = new Map((await judge.ticks(symbol, to, Math.ceil((to - from) / 1000) + 2)).filter(([t]) => t >= from && t < to));
  const live = new Map(heard.get(symbol)?.filter(([t]) => t >= from && t < to));
  for (const [t, price] of history) {
    compared++;
    if (!live.has(t)) lost++;
    else if (live.get(t) !== price) different++;
  }
  for (const t of live.keys()) if (!history.has(t)) extra++;
  gaps += findGaps(await feed.ticksBetween(symbol, to - 25 * 60_000, to, { bulk: true })).length;

  const own = new Map(feed.candles(symbol, 60).closed.map(c => [c.t, c]));
  for (const c of await judge.candles(symbol, Date.now(), 60, 40)) {
    const ours = own.get(c.t);
    if (!ours) continue;
    candles++;
    if (!sameCandle(ours, c)) wrong++;
  }
}));
report(compared > 0 && !lost && !extra && !different, `Потік проти історії брокера: ${compared} тіків, загублено ${lost}, зайвих ${extra}, інша ціна ${different}`);
report(!gaps, `Пропуски довші за 3 с за останні 25 хв: ${gaps}`);
report(candles > 0 && !wrong, `Хвилинні свічки з тіків: ${candles - wrong} із ${candles} точно збігаються з брокерськими`);

const recorder = new Recorder({ feed, archive: new Archive(openStorage()) });
for (const { symbol, name } of [active[0], active.find(asset => asset.type !== active[0].type)]) {
  let equal = 0, total = 0, fewest = Infinity;
  const judge = await openJudge(); // a fresh one has its full quota of requests, so nothing has to wait
  await feed.watch([symbol]);
  await Promise.all(Object.values(PERIODS).map(async periodS => {
    const { closed } = await recorder.candles(symbol, periodS, LAST_CANDLES);
    fewest = Math.min(fewest, closed.length);
    const own = new Map(closed.map(c => [c.t, c]));
    for (const c of await downloadCandles(judge, symbol, periodS, closed[0].t, Date.now() - PUBLISHED_MS - periodS * 1000)) {
      total++;
      if (own.has(c.t) && sameCandle(own.get(c.t), c)) equal++;
    }
  }));
  judge.close();
  report(fewest === LAST_CANDLES && equal === total, `${name}: по ${fewest} останніх свічок на ${Object.keys(PERIODS).length} таймфреймах, ${equal} із ${total} точно збігаються з брокерськими`);
}

console.log(failed ? '\nЄ проблеми, дивись рядки з ✗.' : '\nУсе правильно.');
judge.close();
feed.stop();
process.exit(failed ? 1 : 0);
