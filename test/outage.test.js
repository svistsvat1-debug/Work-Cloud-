// The broker is silent, the bot was off for a day, the broker forgets its ticks: the last candles must come through it all.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { BLOCK_MS } from '../src/quotes/archive.js';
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

test('брокер забуває тіки година за годиною, а бот не губить жодного', async () => {
  const broker = new FakeBroker({ pairs: PAIRS });
  const bot = startBot(broker);
  await bot.run(START + 5 * MINUTE);
  const first = broker.forgottenUntil;
  await bot.run(START + 65 * MINUTE);
  assert.equal(broker.forgottenUntil, first + HOUR);
  const until = Math.floor((Date.now() - MINUTE) / BLOCK_MS) * BLOCK_MS;
  for (const symbol of broker.symbols) {
    assertSameTicks(bot.archive.ticks(symbol, 0, until), broker.ticks(first, until - 1, symbol), symbol);
    assertSameTicks(await bot.recorder.ticks(symbol, first, first + 90 * MINUTE), broker.ticks(first, first + 90 * MINUTE - 1, symbol), 'забуте брокером – з архіву');
    await assert.rejects(bot.recorder.ticks(symbol, first - HOUR, first), RangeError);
  }
  assert.deepEqual(bot.problems, []);
});

test('брокер забув тіки, поки бот їх завантажував: порожнє не записується як тихий ринок', async () => {
  mock.timers.reset();
  const border = Date.UTC(2027, 0, 1, 12, 30); // the moment when the hour from 17:00 to 18:00 is forgotten
  startClock(border - 500); // the border is still found in the past, the blocks are asked for afterwards
  const broker = new FakeBroker({ pairs: { EURUSD_otc: 92 } });
  const [before, after] = [broker.forgottenUntil, broker.forgottenUntil + HOUR];
  const bot = startBot(broker);
  await bot.run(border + 3 * MINUTE);
  assert.equal(broker.forgottenUntil, after);
  assert.equal(bot.feed.historyFrom, after);
  const blocks = bot.archive.blocks('EURUSD_otc', 0);
  assert.ok(blocks.length > 30 && blocks.every(start => start >= after), `блоки від ${new Date(Math.min(...blocks)).toISOString()}, а забуто від ${new Date(before).toISOString()}`);
});
