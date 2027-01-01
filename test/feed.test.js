import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { TerminalClient } from '../src/po/client.js';
import { QuoteFeed } from '../src/quotes/feed.js';
import { SERVER_SHIFT_MS } from '../src/po/market.js';
import { downloadCandles, findHistoryStart } from '../src/quotes/history.js';
import { FakeBroker, START, assertSameTicks, during, pass, startClock } from './fake-broker.js';

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;

beforeEach(() => startClock());
afterEach(() => mock.timers.reset());

const connectClient = async (broker, options) => {
  const client = new TerminalClient({ openSocket: broker.openSocket, ...options });
  await during(client.connect());
  return client;
};
const startFeed = async (broker, options) => {
  const feed = new QuoteFeed({ openSocket: broker.openSocket, ...options });
  await during(feed.start());
  return feed;
};

test('відповіді історії потрапляють до своїх запитів, навіть якщо приходять в іншому порядку', async () => {
  const broker = new FakeBroker();
  const client = await connectClient(broker);
  const now = Date.now();
  const answers = await during(Promise.all([5, 6, 7, 8].map(n => client.ticks('EURUSD_otc', now - n * MINUTE, 10 + n))));
  answers.forEach((ticks, i) => assertSameTicks(ticks, broker.tickPage(now - (i + 5) * MINUTE, 15 + i)));
});

test('ліміт сервера (120 запитів за хвилину) не перевищується, навіть якщо його годинник трохи інший', async () => {
  for (const clockMs of [-200, 200]) {
    const broker = new FakeBroker({ shiftMs: SERVER_SHIFT_MS + clockMs });
    const client = await connectClient(broker);
    await pass(MINUTE - Date.now() % MINUTE - 500); // the worst moment to begin: just before the turn of a minute
    const startedAt = Date.now();
    const answers = await during(Promise.all(Array.from({ length: 300 }, () => client.ticks('EURUSD_otc', Date.now() - MINUTE, 2))));
    assert.equal(answers.filter(ticks => ticks.length).length, 300);
    assert.equal(broker.requests.length, 300, 'жодного повторного запиту');
    assert.ok(Date.now() - startedAt < 65 * SECOND, 'чекати довше, ніж треба, теж не можна');
  }
});

test('коли запити хвилини вичерпано, термінове не чекає наступної, а йде окремим з\'єднанням', async () => {
  const broker = new FakeBroker();
  const feed = await startFeed(broker);
  const startedAt = Date.now(), from = startedAt - 20 * MINUTE;
  const ask = n => during(Promise.all(Array.from({ length: n }, () => feed.ticksBetween('EURUSD_otc', from, from + MINUTE))));
  for (const ticks of await ask(200)) assertSameTicks(ticks, broker.ticks(from, from + MINUTE - 1));
  assert.ok(Date.now() - startedAt < 15 * SECOND, `відповідь прийшла через ${(Date.now() - startedAt) / SECOND} с`);
  assert.equal(broker.sockets.length, 2);

  const answers = ask(50);
  feed.closeExtra(); // the minute cycle does this whenever it has finished, even if somebody else is still waiting
  for (const ticks of await answers) assertSameTicks(ticks, broker.ticks(from, from + MINUTE - 1));
  broker.online = false; // no second connection now: the main one has to do it all
  assert.equal((await ask(150)).length, 150);
});

test('втрачена відповідь запитується ще раз', async () => {
  const broker = new FakeBroker();
  const client = await connectClient(broker);
  let left = 2;
  broker.ignores = () => left-- > 0;
  assert.ok((await during(client.ticks('EURUSD_otc', Date.now(), 10))).length);
  left = 3;
  await assert.rejects(during(client.ticks('EURUSD_otc', Date.now(), 10)), /немає відповіді/);
});

test('мертве з\'єднання помічається, хоча сервер його не закривав', async () => {
  const broker = new FakeBroker();
  let reason;
  const client = await connectClient(broker, { on: { close: text => { reason = text; } } });
  broker.sockets[0].freeze();
  await pass(40 * SECOND);
  assert.equal(reason, undefined);
  await pass(20 * SECOND);
  assert.equal(reason, 'сервер замовк');
  await assert.rejects(client.ticks('EURUSD_otc', Date.now(), 10), /немає з'єднання/);
});

test('живий потік: кожен тік доходить, свічки закриваються вчасно', async () => {
  const broker = new FakeBroker();
  const heard = [];
  const feed = await startFeed(broker, { onTicks: (symbol, ticks) => heard.push(symbol, ...ticks) });
  await during(feed.watch(['EURUSD_otc']));
  await pass(3 * MINUTE);
  const now = Date.now();
  assertSameTicks(await feed.ticksBetween('EURUSD_otc', now - 30 * MINUTE, now - SECOND), broker.ticks(now - 30 * MINUTE, now - SECOND - 1));
  assert.ok(heard.length > 600 && !heard.includes('GBPUSD_otc'));
  const { closed, forming } = feed.candles('EURUSD_otc', 60);
  assert.equal(closed.at(-1).t, Math.floor(now / MINUTE) * MINUTE - MINUTE);
  assert.equal(forming.t, Math.floor(now / MINUTE) * MINUTE);
  assert.equal(feed.health().lagMs.max, 0);
});

test('після обриву зв\'язку в котировках не лишається дірок', async () => {
  const broker = new FakeBroker();
  const feed = await startFeed(broker);
  const startedAt = Date.now();
  await during(feed.watch(broker.symbols));
  await pass(30 * SECOND);

  broker.online = false;
  broker.sockets.forEach(socket => socket.close(1006));
  await pass(70 * SECOND);
  assert.equal(feed.health().streaming, false);
  const beforeBreak = feed.candles('EURUSD_otc', 60).closed.at(-1).t;
  assert.ok(beforeBreak <= startedAt, 'поки зв\'язку немає, неповні свічки не видаються за закриті');

  broker.online = true;
  await pass(45 * SECOND);
  assert.equal(feed.health().streaming, true);
  const to = Date.now() - SECOND;
  for (const symbol of broker.symbols) {
    const sent = broker.requests.length;
    assertSameTicks(await feed.ticksBetween(symbol, startedAt, to), broker.ticks(startedAt, to - 1), symbol);
    assert.equal(broker.requests.length, sent, 'усе вже в пам\'яті');
  }
});

test('без потоку пара оновлюється запитами, свічка закривається лише з повними даними', async () => {
  const broker = new FakeBroker();
  const feed = await startFeed(broker);
  assert.deepEqual(await during(feed.refreshAll(broker.symbols)), []);
  const knownAt = Date.now();
  await pass(5 * MINUTE);
  assert.ok(feed.candles('GBPUSD_otc', 60).closed.at(-1).t + MINUTE <= knownAt);
  await during(feed.refreshAll(broker.symbols));
  const minute = Math.floor(Date.now() / MINUTE) * MINUTE;
  assert.equal(feed.candles('GBPUSD_otc', 60).closed.at(-1).t, minute - MINUTE);
});

test('довгий відрізок тіків: на стиках запитів нічого не губиться', async () => {
  const broker = new FakeBroker();
  const feed = await startFeed(broker);
  for (const to of [START - MINUTE, START - MINUTE + 250]) { // the server cuts a page at whole seconds
    const from = to - 3 * HOUR;
    assertSameTicks(await during(feed.ticksBetween('EURUSD_otc', from, to)), broker.ticks(from, to - 1));
  }
});

test('перемикання потоку: попередня пара більше не витрачає трафік', async () => {
  const broker = new FakeBroker();
  const heard = new Set();
  const feed = await startFeed(broker, { onTicks: symbol => heard.add(symbol) });
  await during(feed.watch(['EURUSD_otc', 'GBPUSD_otc']));
  await pass(5 * SECOND);
  heard.clear();
  await during(feed.watch(['AUDCAD_otc']));
  await pass(5 * SECOND);
  assert.deepEqual([...heard], ['AUDCAD_otc']);
  assert.equal(broker.sockets.filter(socket => socket.subscribed.size).length, 1);
  await feed.watch([]);
  assert.equal(broker.sockets.filter(socket => socket.subscribed.size).length, 0);
});

test('якщо брокер змінить годинник, рушій зупиниться, а не покаже старі котировки як свіжі', async () => {
  for (const hours of [3, 1]) {
    const feed = new QuoteFeed({ openSocket: new FakeBroker({ shiftMs: hours * HOUR }).openSocket });
    await assert.rejects(during(feed.start()), /годинник/);
  }
});

test('завантаження свічок: кожна рівно один раз, початок історії знаходиться через порожні сторінки', async () => {
  const DAY = 24 * HOUR, first = Date.UTC(2024, 0, 1, 22), now = Date.UTC(2027, 0, 1, 12);
  const client = { // like the server: at most 150 candles, the newest opens at or before the requested moment
    async candles(symbol, before, periodS, count = 150) {
      const step = periodS * 1000, out = [];
      for (let t = Math.floor((before + 2 * HOUR) / step) * step - 2 * HOUR; out.length < count; t -= step) {
        const closedForAYear = t > Date.UTC(2025, 1, 1) && t < Date.UTC(2025, 7, 1);
        if (t >= first && t < now && !closedForAYear) out.push({ t, o: 1, h: 1, l: 1, c: 1, changes: 0 });
        if (before - t > count * step) break;
      }
      return out;
    },
  };
  assert.equal(await findHistoryStart(client, 'EURUSD_otc', now), first);
  const from = Date.UTC(2026, 10, 1, 0, 0, 30), to = Date.UTC(2026, 10, 2, 0, 0, 30);
  const candles = await downloadCandles(client, 'EURUSD_otc', 60, from, to);
  assert.equal(candles.length, 1440);
  assert.ok(candles.every((c, i) => c.t === Date.UTC(2026, 10, 1, 0, 1 + i)));
});
