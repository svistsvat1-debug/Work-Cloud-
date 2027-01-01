import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Archive, BLOCK_MS } from '../src/quotes/archive.js';
import { QuoteFeed } from '../src/quotes/feed.js';
import { Recorder, nextCycle } from '../src/quotes/recorder.js';
import { FakeBroker, START, assertSameTicks, during, pass, startClock } from './fake-broker.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE;

beforeEach(startClock);
afterEach(() => mock.timers.reset());

/** SQLite with the interface of a Durable Object. */
function storage() {
  const db = new DatabaseSync(':memory:');
  return { exec: (query, ...params) => db.prepare(query).all(...params) };
}

function startBot(broker, sql) {
  const archive = new Archive(sql);
  const problems = [];
  const feed = new QuoteFeed({ openSocket: broker.openSocket, onAssets: assets => recorder.savePayouts(assets) });
  const recorder = new Recorder({ feed, archive, log: text => problems.push(text) });
  /** What the alarm does in the cloud: a cycle just after every minute. */
  const run = async until => {
    while (nextCycle(Date.now()) < until) {
      await pass(nextCycle(Date.now()) - Date.now(), 500);
      await during(recorder.cycle().catch(error => problems.push(error.message)));
    }
  };
  return { archive, feed, recorder, run, problems };
}

test('наступний цикл: одразу після закриття хвилини', () => {
  const at = text => Date.parse(`2027-01-01T${text}Z`);
  assert.equal(nextCycle(at('12:00:20.000')), at('12:01:02.000'));
  assert.equal(nextCycle(at('12:00:59.999')), at('12:01:02.000'));
  assert.equal(nextCycle(at('12:01:01.999')), at('12:01:02.000'));
  assert.equal(nextCycle(at('12:01:02.000')), at('12:02:02.000'));
});

test('архів збирає кожен тік: і 11 годин до запуску, і після перезапуску; зайвих запитів немає', async () => {
  const broker = new FakeBroker({ pairs: { EURUSD_otc: 92, TNDUSD_otc: 40 } });
  const sql = storage();
  const first = startBot(broker, sql);
  await first.run(START + 65 * MINUTE);
  first.feed.stop();
  await pass(20 * MINUTE, 1000); // the cloud moves the bot to another machine
  const sent = broker.requests.length;
  const second = startBot(broker, sql);
  await second.run(START + 2.2 * HOUR);

  const from = Math.floor(START / BLOCK_MS) * BLOCK_MS - 10 * HOUR, to = START + 2 * HOUR;
  for (const symbol of broker.symbols) {
    assertSameTicks(second.archive.ticks(symbol, from, to - 30 * MINUTE), broker.ticks(from, to - 30 * MINUTE - 1), symbol);
    assertSameTicks(await during(second.recorder.ticks(symbol, START, Date.now() - 2000)), broker.ticks(START, Date.now() - 2001), 'архів разом зі свіжими тіками');
  }
  assert.deepEqual([...first.problems, ...second.problems], []);
  // What was never recorded is an error, not an empty market.
  await assert.rejects(second.recorder.ticks('EURUSD_otc', START - 20 * HOUR, START), RangeError);
  // The pair that pays little costs one request per half-hour, not one per minute.
  const cheap = broker.requests.slice(sent).filter(([, symbol]) => symbol === 'TNDUSD_otc').length;
  assert.ok(cheap <= 5, `${cheap} запитів`);
});

test('невдалі запити не лишають дірок: блоки дозаписуються пізніше', async () => {
  const broker = new FakeBroker({ pairs: { EURUSD_otc: 92 } });
  const bot = startBot(broker, storage());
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
  const archive = new Archive(storage());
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
  const archive = new Archive(storage());
  for (const start of [0, BLOCK_MS, 2 * BLOCK_MS]) {
    archive.saveBlock('EURUSD_otc', start, [[start + 5, 1.1]]);
    archive.savePayouts(start, { EURUSD_otc: 90 });
  }
  archive.forgetTicks(['EURUSD_otc'], BLOCK_MS);
  assert.deepEqual(archive.blocks('EURUSD_otc', 0), [BLOCK_MS, 2 * BLOCK_MS]);
  assert.equal(archive.payouts(0, Infinity).length, 3);
});
