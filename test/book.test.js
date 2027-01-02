// The last candles on a good day. What happens on a bad one is in outage.test.js.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { CandleBook, depthOf } from '../src/quotes/book.js';
import { PERIODS } from '../src/quotes/history.js';
import { assertLastCandles, startBot } from './bot.js';
import { FakeBroker, START, during, pass, startClock } from './fake-broker.js';

const SECOND = 1000, MINUTE = 60 * SECOND;
const PAIRS = { EURUSD_otc: 92, TNDUSD_otc: 40 }; // one is refreshed every minute, the other only recorded

beforeEach(() => startClock());
afterEach(() => mock.timers.reset());

test('останні свічки: усі таймфрейми на повну глибину, як у брокера, щохвилини й без жодного запиту', async () => {
  const broker = new FakeBroker({ pairs: PAIRS });
  const bot = startBot(broker);
  await bot.run(START + 65 * MINUTE);
  for (let minute = 0; minute < 2; minute++) {
    const sent = broker.requests.length;
    for (const periodS of Object.values(PERIODS)) {
      const until = await assertLastCandles(bot, broker, 'EURUSD_otc', periodS, depthOf(periodS));
      assert.ok(Date.now() - until < 3 * SECOND, 'свічки свіжі до останньої секунди');
    }
    assert.equal(broker.requests.length, sent, 'усе вже є в бота');
    await bot.run(Date.now() + MINUTE);
  }
  for (const periodS of Object.values(PERIODS)) await assertLastCandles(bot, broker, 'TNDUSD_otc', periodS, 300);
  assert.equal(broker.sockets.filter(socket => socket.isOpen).length, 1, 'з\'єднання для завантажень закрите, щойно все зібрано');
  assert.deepEqual(bot.problems, []);
});

test('перше завантаження багатьох пар не затримує щохвилинного оновлення', async () => {
  const pairs = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`PAIR${i}_otc`, 92 - i]));
  const broker = new FakeBroker({ pairs });
  const bot = startBot(broker);
  await bot.run(START + 3 * MINUTE);
  assert.ok(Math.max(...bot.cycles) < 20 * SECOND, `найдовший цикл ${Math.max(...bot.cycles)} мс`);
  const loaded = bot.archive.candleWindows().filter(({ periodS }) => periodS === PERIODS.m1).length;
  assert.equal(loaded, 12, 'хвилинні свічки всіх пар завантажуються першими');
  assert.deepEqual(bot.problems, []);
});

test('перша ж просьба про свічки нової пари виконується одразу, без архіву', async () => {
  const broker = new FakeBroker({ pairs: PAIRS });
  const bot = startBot(broker);
  await during(bot.feed.start());
  for (const periodS of Object.values(PERIODS).toReversed()) await assertLastCandles(bot, broker, 'EURUSD_otc', periodS, 300);
});

test('довгі свічки оновлено раніше за хвилинні: остання не повторюється', async () => {
  mock.timers.reset();
  startClock(Date.UTC(2027, 0, 1, 22, 9, 50)); // the broker's day ended ten minutes ago, its candle is about to be published
  const broker = new FakeBroker({ pairs: PAIRS });
  const { feed, archive, recorder } = startBot(broker);
  await during(feed.start());
  const book = new CandleBook({ feed, archive, recorder });
  await during(book.load(['EURUSD_otc'], 1000, 300));
  await pass(20 * SECOND);
  await during(feed.refresh('EURUSD_otc'));
  assert.equal(await during(book.load(['EURUSD_otc'], 1000, 300, [PERIODS.d1])), 1, 'оновилася лише денна');
  await assertLastCandles({ recorder: { candles: (...what) => book.last(...what) } }, broker, 'EURUSD_otc', PERIODS.d1, 300);
});
