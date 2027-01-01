// The broker is silent, the bot was off for a day, the broker forgets its ticks: the last candles must come through it all.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { depthOf } from '../src/quotes/book.js';
import { PERIODS } from '../src/quotes/history.js';
import { assertLastCandles, startBot } from './bot.js';
import { FakeBroker, START, assertSameTicks, during, pass, startClock } from './fake-broker.js';

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;
const PAIRS = { EURUSD_otc: 92, TNDUSD_otc: 40 }; // one is refreshed every minute, the other only recorded

beforeEach(() => startClock());
afterEach(() => mock.timers.reset());

test('поки брокер не відповідає, неповні свічки не видаються за справжні', async () => {
  const broker = new FakeBroker({ pairs: { EURUSD_otc: 92 } });
  const bot = startBot(broker);
  broker.ignores = ({ period }) => period > 1; // ticks arrive, candles do not
  await bot.run(START + 3 * MINUTE);
  assert.ok(bot.problems.length);
  await assert.rejects(during(bot.recorder.candles('EURUSD_otc', PERIODS.m5, 300)), /немає відповіді/);
  broker.ignores = () => false;
  await assertLastCandles(bot, broker, 'EURUSD_otc', PERIODS.m5, 300);
});

test('живий потік мовчки обірвався: бот не видає старе за свіже', async () => {
  const broker = new FakeBroker({ pairs: PAIRS });
  const bot = startBot(broker);
  await bot.run(START + 2 * MINUTE);
  await during(bot.feed.watch(['TNDUSD_otc']));
  await pass(5 * SECOND);
  broker.sockets.at(-1).freeze();
  for (let i = 0; i < 4; i++) {
    await assertLastCandles(bot, broker, 'TNDUSD_otc', PERIODS.s5, 300);
    await pass(4 * SECOND);
  }
  await pass(MINUTE); // enough to notice the silence and to connect again
  const until = await assertLastCandles(bot, broker, 'TNDUSD_otc', PERIODS.s5, 300);
  assert.ok(Date.now() - until < 2 * SECOND, 'зв\'язок відновлено, свічки знову свіжі');
});

test('після доби простою бот сам повертає всі свічки й рухає їх далі', async () => {
  const broker = new FakeBroker({ pairs: PAIRS });
  const sql = openStorage();
  const first = startBot(broker, sql);
  await first.run(START + 5 * MINUTE);
  first.feed.stop();
  await pass(25 * HOUR, 30 * SECOND);
  const second = startBot(broker, sql);
  const restartedAt = Date.now();
  await second.run(restartedAt + 35 * MINUTE);

  const windows = second.archive.candleWindows();
  assert.equal(windows.length, 16, 'вісім збережених періодів на кожну з двох пар');
  for (const { symbol, periodS, from, until } of windows) {
    assert.ok(until > restartedAt - 24 * HOUR, `${symbol}, період ${periodS} с: вікно не зрушило`);
    assert.ok(until - from <= depthOf(periodS) * periodS * SECOND, `${symbol}, період ${periodS} с: вікно росте без меж`);
  }
  const sent = broker.requests.length;
  for (const periodS of Object.values(PERIODS)) {
    await assertLastCandles(second, broker, 'EURUSD_otc', periodS, depthOf(periodS));
    await assertLastCandles(second, broker, 'TNDUSD_otc', periodS, 300);
  }
  assert.ok(broker.requests.length - sent <= 20, 'лише свіжі тіки пари, яку бот не оновлює щохвилини');
  assert.deepEqual([...first.problems, ...second.problems], []);
});

test('о 23:00 UTC брокер забуває всі тіки, а бот не губить жодного', async () => {
  mock.timers.reset();
  startClock(Date.UTC(2027, 0, 1, 22, 20, 20));
  const midnight = Date.UTC(2027, 0, 1, 23);
  const broker = new FakeBroker({ pairs: { ...PAIRS, GBPUSD_otc: 91 } });
  broker.quiet = (t, symbol) => symbol === 'EURUSD_otc' && t >= midnight && t < midnight + SECOND; // its last live tick is still from the old day
  const bot = startBot(broker);
  const lastBlock = [midnight - 30 * MINUTE, midnight];
  await bot.run(midnight);
  await pass(midnight + 200 - Date.now()); // the bot does not know about it yet
  await assert.rejects(during(bot.recorder.ticks('TNDUSD_otc', ...lastBlock)), RangeError);
  await pass(midnight + 600 - Date.now());
  await assertLastCandles(bot, broker, 'EURUSD_otc', PERIODS.m1, 300); // no new tick of its own yet, but others have come
  for (let minute = 0; minute < 13; minute++) {
    await bot.run(midnight + minute * MINUTE + 3 * SECOND);
    for (const periodS of [PERIODS.s5, PERIODS.s30, PERIODS.m1, PERIODS.m5, PERIODS.h1]) await assertLastCandles(bot, broker, 'EURUSD_otc', periodS, 300);
  }
  assertSameTicks(bot.archive.ticks('EURUSD_otc', ...lastBlock), broker.ticks(lastBlock[0], lastBlock[1] - 1), 'останні пів години доби');
  // The pair that pays little has lost that half-hour. It must not look like a closed market, and the candles are whole again.
  assert.ok(!bot.archive.blocks('TNDUSD_otc', 0).includes(lastBlock[0]));
  await assert.rejects(bot.recorder.ticks('TNDUSD_otc', ...lastBlock), RangeError);
  for (const periodS of Object.values(PERIODS)) await assertLastCandles(bot, broker, 'TNDUSD_otc', periodS, 300);
  assert.equal(broker.sockets.filter(socket => socket.isOpen).length, 1, 'наживо бот слухає лише останню хвилину доби');
  assert.deepEqual(bot.problems, []);
});

test('брокер забув тіки, поки бот їх завантажував: порожнє не записується як тихий ринок', async () => {
  mock.timers.reset();
  const midnight = Date.UTC(2027, 0, 1, 23);
  startClock(midnight - 500); // the border is still found in the past, the blocks are asked for after midnight
  const broker = new FakeBroker({ pairs: { EURUSD_otc: 92 } });
  const bot = startBot(broker);
  await bot.run(midnight + 3 * MINUTE);
  assert.equal(bot.feed.historyFrom, midnight);
  assert.deepEqual(bot.archive.blocks('EURUSD_otc', 0), []);
});
