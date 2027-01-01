import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { Archive, BLOCK_MS } from '../src/quotes/archive.js';
import { Recorder, nextCycle } from '../src/quotes/recorder.js';
import { startBot } from './bot.js';
import { FakeBroker, START, assertSameTicks, during, pass, startClock } from './fake-broker.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE;

beforeEach(() => startClock());
afterEach(() => mock.timers.reset());

test('наступний цикл: одразу після закриття хвилини', () => {
  const at = text => Date.parse(`2027-01-01T${text}Z`);
  assert.equal(nextCycle(at('12:00:20.000')), at('12:01:00.600'));
  assert.equal(nextCycle(at('12:00:59.999')), at('12:01:00.600'));
  assert.equal(nextCycle(at('12:01:00.599')), at('12:01:00.600'));
  assert.equal(nextCycle(at('12:01:00.600')), at('12:02:00.600'));
});

test('архів збирає кожен тік: і все, що брокер мав до запуску, і після перезапуску; зайвих запитів немає', async () => {
  const broker = new FakeBroker({ pairs: { EURUSD_otc: 92, GBPUSD_otc: 91, TNDUSD_otc: 40 } });
  const sql = openStorage();
  const from = broker.forgottenUntil;
  const first = startBot(broker, sql);
  await first.run(START + 65 * MINUTE);
  first.feed.stop();
  await pass(20 * MINUTE, 1000); // the cloud moves the bot to another machine
  const sent = broker.requests.length;
  const second = startBot(broker, sql);
  await second.run(START + 2.2 * HOUR);

  const to = START + 2 * HOUR, now = Date.now() - 2000;
  for (const symbol of broker.symbols) {
    assertSameTicks(second.archive.ticks(symbol, 0, to - 30 * MINUTE), broker.ticks(from, to - 30 * MINUTE - 1), symbol);
    assertSameTicks(await during(second.recorder.ticks(symbol, START, now)), broker.ticks(START, now - 1), 'архів разом зі свіжими тіками');
  }
  assert.deepEqual([...first.problems, ...second.problems], []);
  // What was never recorded is an error, not an empty market.
  await assert.rejects(second.recorder.ticks('EURUSD_otc', START - 20 * HOUR, START), RangeError);
  // The pair that pays little costs one request per half-hour, not one per minute.
  const cheap = broker.requests.slice(sent).filter(([, symbol]) => symbol === 'TNDUSD_otc').length;
  assert.ok(cheap <= 5, `${cheap} запитів`);
});

test('тік, який потрапив в історію брокера із запізненням, не губиться', async () => {
  const broker = new FakeBroker({ pairs: { EURUSD_otc: 92 } });
  broker.late = t => (t % MINUTE === 57_000 ? 5000 : 0); // one tick of every minute comes only after the cycle has begun
  const bot = startBot(broker);
  await bot.run(START + 65 * MINUTE);
  const from = Math.floor(START / BLOCK_MS) * BLOCK_MS;
  assertSameTicks(bot.archive.ticks('EURUSD_otc', from, from + HOUR), broker.ticks(from, from + HOUR - 1));
});

test('невдалі запити не лишають дірок: блоки дозаписуються пізніше', async () => {
  const broker = new FakeBroker({ pairs: { EURUSD_otc: 92 } });
  const bot = startBot(broker);
  broker.ignores = ({ offset }) => offset === BLOCK_MS / 1000 + 1; // only requests for half-hour blocks are lost
  await bot.run(START + 5 * MINUTE);
  assert.ok(bot.problems.length);
  assert.equal(bot.archive.blocks('EURUSD_otc', 0).length, 0);
  broker.ignores = () => false;
  await bot.run(START + 8 * MINUTE);
  const end = Math.floor(Date.now() / BLOCK_MS) * BLOCK_MS;
  assertSameTicks(bot.archive.ticks('EURUSD_otc', end - 11 * HOUR, end), broker.ticks(end - 11 * HOUR, end - 1));
});

test('виплати: записуються лише зміни, закрита пара позначається', () => {
  const archive = new Archive(openStorage());
  const recorder = new Recorder({ feed: null, archive });
  const asset = (symbol, payout, active = true) => ({ symbol, payout, active });
  recorder.savePayouts([asset('EURUSD_otc', 92), asset('GBPUSD_otc', 80), asset('EURUSD', 70, false)]);
  mock.timers.tick(1000);
  recorder.savePayouts([asset('EURUSD_otc', 92), asset('GBPUSD_otc', 80), asset('EURUSD', 70, false)]);
  mock.timers.tick(1000);
  recorder.savePayouts([asset('EURUSD_otc', 63), asset('GBPUSD_otc', 80, false), asset('EURUSD', 71)]);
  assert.deepEqual(archive.payouts(0, Infinity), [
    { t: START, changes: { EURUSD_otc: 92, GBPUSD_otc: 80, EURUSD: null } },
    { t: START + 2000, changes: { EURUSD_otc: 63, GBPUSD_otc: null, EURUSD: 71 } },
  ]);
});

test('старі тіки видаляються, решта і всі виплати лишаються', () => {
  const archive = new Archive(openStorage());
  for (const start of [0, BLOCK_MS, 2 * BLOCK_MS]) {
    archive.saveBlock('EURUSD_otc', start, [[start + 5, 1.1]]);
    archive.savePayouts(start, { EURUSD_otc: 90 });
  }
  archive.forgetTicks(['EURUSD_otc'], BLOCK_MS);
  assert.deepEqual(archive.blocks('EURUSD_otc', 0), [BLOCK_MS, 2 * BLOCK_MS]);
  assert.equal(archive.payouts(0, Infinity).length, 3);
});
