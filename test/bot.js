// The whole quote engine as it runs in the cloud: memory, SQLite and the minute cycle, connected to a fake broker.

import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { Archive } from '../src/quotes/archive.js';
import { buildCandles, candleStart } from '../src/quotes/candles.js';
import { QuoteFeed } from '../src/quotes/feed.js';
import { Recorder, nextCycle } from '../src/quotes/recorder.js';
import { during, pass } from './fake-broker.js';

export function startBot(broker, sql = openStorage()) {
  const archive = new Archive(sql);
  const problems = [];
  const feed = new QuoteFeed({ openSocket: broker.openSocket, onAssets: assets => recorder.savePayouts(assets) });
  const recorder = new Recorder({ feed, archive, log: text => problems.push(text) });
  const cycles = []; // how long each of them took
  const cycle = async () => {
    const startedAt = Date.now();
    await during(recorder.update().then(() => recorder.record()).catch(error => problems.push(error.message)));
    cycles.push(Date.now() - startedAt);
  };
  /** What the alarm does in the cloud: a cycle at once after the start and then just after every minute. */
  const run = async until => {
    if (!cycles.length) await cycle();
    while (nextCycle(Date.now()) < until) {
      await pass(nextCycle(Date.now()) - Date.now(), 500);
      await cycle();
    }
  };
  return { archive, feed, recorder, run, cycles, problems };
}

/** The last candles of the bot must be the very candles that the ticks of the broker make, up to the latest second. */
export async function assertLastCandles(bot, broker, symbol, periodS, count) {
  const { closed, forming, until } = await during(bot.recorder.candles(symbol, periodS, count));
  const step = periodS * 1000;
  const start = candleStart(until, step) - count * step;
  const truth = buildCandles(broker.ticks(start, until - 1, symbol), step, { from: start, until });
  const what = `${symbol}, період ${periodS} с`;
  const wrong = truth.closed.findIndex((candle, i) => ['t', 'o', 'h', 'l', 'c'].some(field => candle[field] !== closed[i]?.[field]));
  assert.equal(wrong, -1, `${what}: №${wrong} має бути ${JSON.stringify(truth.closed[wrong])}, а є ${JSON.stringify(closed[wrong])}`);
  assert.equal(closed.length, count, `${what}: кількість`);
  assert.deepEqual(forming, truth.forming, `${what}: незакрита`);
  return until;
}
