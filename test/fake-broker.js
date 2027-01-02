// A stand-in for the quote server: same protocol, same limits, ticks that can be predicted, time driven by the test.

import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { deflateSync } from 'node:zlib';
import { SERVER_SHIFT_MS } from '../src/po/market.js';
import { buildCandles } from '../src/quotes/candles.js';

export const START = Date.UTC(2027, 0, 1, 12, 0, 20);
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const TICK_MS = 500;
/** Ticks are rarer in the distant past: otherwise a thousand daily candles would take for ever. [how long before the start, step] */
const ERAS = [[Infinity, 5 * MINUTE], [4.5 * DAY, 20 * SECOND], [14 * HOUR, TICK_MS]];
const utf8 = new TextEncoder();

/** The price every pair has at a given tick. */
const priceAt = t => Math.round(100_000 + 300 * Math.sin(t / 47_000) + 20 * Math.sin(t / 1300)) / 100_000;

export class FakeBroker {
  sockets = [];
  requests = []; // [time, asset] of every history request that arrived
  ignores = () => false; // (request) => true: this history request stays without an answer
  late = () => 0; // (t) => ms: how long after its birth a tick appears in the history
  quiet = () => false; // (t, symbol) => true: this pair has no tick at this moment
  shift = () => 0; // (t, symbol) => how far the price is from the usual one
  frozen = () => false; // (symbol) => true: the price of this pair never changes
  hours = {}; // symbol -> { active, closesAt, opensAt } of a pair that is not open all the time; { long: true }: a real one with options of hours, like gold
  online = true;

  /** @param {{ pairs?: Record<string, number>, shiftMs?: number }} options pairs: symbol -> payout; shiftMs: server clock minus UTC */
  constructor({ pairs = { EURUSD_otc: 92, GBPUSD_otc: 91, AUDCAD_otc: 90 }, shiftMs = SERVER_SHIFT_MS } = {}) {
    this.pairs = pairs;
    this.symbols = Object.keys(pairs);
    this.shiftMs = shiftMs;
    const noon = Date.now() - (Date.now() % HOUR);
    this.eras = ERAS.map(([before, step]) => [noon - before, step]);
    setInterval(() => this.#stream(), TICK_MS);
  }

  openSocket = async () => {
    if (!this.online) throw new Error('сервер недоступний');
    const socket = new FakeSocket(this);
    this.sockets.push(socket);
    return socket;
  };

  /** The broker changes a payout and tells everybody who is connected. */
  setPayout(symbol, payout) {
    this.pairs[symbol] = payout;
    for (const socket of this.sockets) socket.event('updateAssets', this.assetRows());
  }

  assetRows() { return Object.entries(this.pairs).map(([symbol, payout]) => assetRow(symbol, payout, this.hours[symbol])); }

  /** All ticks with from <= time <= to that exist by now, as [UTC ms, price]. */
  ticks(from, to, symbol = this.symbols[0]) {
    const out = [];
    this.eras.forEach(([since, step], i) => {
      const end = Math.min(to, Date.now(), (this.eras[i + 1]?.[0] ?? Infinity) - 1);
      for (let t = Math.ceil(Math.max(from, since) / step) * step; t <= end; t += step) if (!this.quiet(t, symbol)) out.push([t, this.price(t, symbol)]);
    });
    return out;
  }

  /** All older ticks are forgotten: an hour of them in the middle of every hour. */
  get forgottenUntil() { return Math.floor((Date.now() - 18.5 * HOUR) / HOUR) * HOUR; }

  /** What one request for ticks returns: whole seconds strictly between its two ends. */
  tickPage(before, seconds, symbol) {
    const from = (Math.floor(before / SECOND - seconds) + 1) * SECOND;
    return this.ticks(Math.max(from, this.forgottenUntil), Math.ceil(before / SECOND) * SECOND - 1, symbol).filter(([t]) => t + this.late(t) <= Date.now());
  }

  /** Candles the way the server publishes them: minutes late, and the last one looks finished although it is not. */
  candles(from, to, periodMs, symbol) {
    const known = Date.now() - 4 * MINUTE;
    const { closed, forming } = buildCandles(this.ticks(from, Math.min(to, known), symbol), periodMs, { from, until: known });
    return forming ? [...closed, forming] : closed;
  }

  price(t, symbol) { return this.frozen(symbol) ? 1 : Math.round(1e5 * (priceAt(t) + this.shift(t, symbol))) / 1e5; }

  serverSeconds(t) { return (t + this.shiftMs) / 1000; }

  #stream() {
    const t = Math.floor(Date.now() / TICK_MS) * TICK_MS;
    for (const socket of this.sockets) {
      for (const symbol of socket.subscribed) if (!this.quiet(t, symbol)) socket.event('updateStream', [[symbol, this.serverSeconds(t), this.price(t, symbol)]]);
    }
  }
}

class FakeSocket extends EventTarget {
  subscribed = new Set();
  #broker; #open = true; #minute = 0; #answered = 0;

  constructor(broker) {
    super();
    this.#broker = broker;
    setTimeout(() => this.#deliver('0{"sid":"a","pingInterval":25000,"pingTimeout":20000}'), 10);
    setInterval(() => this.#deliver('2'), 25_000);
  }

  send(text) {
    if (!this.#open) throw new Error('сокет закритий');
    if (text === '40') return this.#deliver('40{"sid":"b"}');
    if (!text.startsWith('42')) return;
    const [name, data] = JSON.parse(text.slice(2));
    if (name === 'auth') {
      this.event('successauth', { id: 1 });
      this.event('updateAssets', this.#broker.assetRows());
    } else if (name === 'changeSymbol') {
      this.subscribed.add(data.asset);
    } else if (name === 'loadHistoryPeriod') {
      this.#history(data);
    }
  }

  get isOpen() { return this.#open; }

  /** The line goes dead without a word, as when a phone loses its network. */
  freeze() { this.#open = false; }

  close(code = 1005) {
    if (!this.#open) return;
    this.#open = false;
    this.subscribed.clear();
    this.dispatchEvent(Object.assign(new Event('close'), { code }));
  }

  event(name, data) {
    this.#deliver(`451-${JSON.stringify([name, { _placeholder: true, num: 0 }])}`);
    this.#deliver(utf8.encode(JSON.stringify(data)).buffer);
  }

  #history(request) {
    const { asset, index, time, offset, period } = request;
    const broker = this.#broker;
    broker.requests.push([Date.now(), asset]);
    const minute = Math.floor((Date.now() + broker.shiftMs) / MINUTE);
    if (minute !== this.#minute) [this.#minute, this.#answered] = [minute, 0];
    if (++this.#answered > 120 || broker.ignores(request)) return;
    const before = time * SECOND - broker.shiftMs;
    const data = period === 1
      ? broker.tickPage(before, offset, asset).map(([t, price]) => ({ asset, time: broker.serverSeconds(t), price }))
      : broker.candles(before - (offset - period) * SECOND, before + period * SECOND - 1, period * SECOND, asset)
        .map(c => ({ time: broker.serverSeconds(c.t), open: c.o, high: c.h, low: c.l, close: c.c, volume: 0 }));
    // Later requests get their answers first: the client must match them by index.
    setTimeout(() => this.event('loadHistoryPeriodFast', { asset, index, period, data }), 100 + (broker.requests.length % 3) * 40);
  }

  #deliver(data) {
    if (this.#open) this.dispatchEvent(Object.assign(new Event('message'), { data }));
  }
}

/** A row of updateAssets with the columns where the real server keeps them. */
export function assetRow(symbol, payout, { active = true, closesAt = null, opensAt = null, long = symbol.endsWith('_otc') } = {}) {
  const otc = symbol.endsWith('_otc');
  const expiries = [60, 120, 180, 300, ...(long ? [600, 900, 1800, 2700, 3600, 7200, 10_800, 14_400] : [])].map(time => ({ time }));
  const closes = closesAt ? (closesAt + SERVER_SHIFT_MS) / SECOND : active ? 0 : -1, opens = opensAt ? (opensAt + SERVER_SHIFT_MS) / SECOND : -1;
  return [1, symbol, symbol.replace('_otc', ' OTC'), 'currency', 5, payout, 60, 30, 3, otc ? 1 : 0, 0, 0, [], 0, active, expiries, closes, 5, opens];
}

export function startClock(now = START) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now });
  globalThis.CompressionStream = QuickCompression;
}

/** The real one works in another thread, and the simulated time would run far ahead while a picture is being packed. */
class QuickCompression extends TransformStream {
  constructor() {
    const parts = [];
    super({ transform: part => { parts.push(part); }, flush: out => out.enqueue(new Uint8Array(deflateSync(Buffer.concat(parts)))) });
  }
}

/** Lets `ms` of simulated time pass, giving promises a chance to run in between. */
export async function pass(ms, step = 50) {
  await new Promise(setImmediate);
  for (let left = ms; left > 0; left -= step) {
    mock.timers.tick(Math.min(step, left));
    await new Promise(setImmediate);
  }
}

/** Compares long rows of ticks: assert.deepEqual would need gigabytes to describe a difference between them. */
export function assertSameTicks(actual, expected, what = 'тіки') {
  const i = expected.findIndex(([t, price], k) => actual[k]?.[0] !== t || actual[k][1] !== price);
  assert.equal(i, -1, `${what}: №${i} має бути ${expected[i]}, а є ${actual[i]}`);
  assert.equal(actual.length, expected.length, `${what}: кількість`);
}

/** Waits for a promise while simulated time passes. */
export async function during(promise, limitMs = 300_000) {
  let settled = false;
  promise.then(() => { settled = true; }, () => { settled = true; });
  for (let spent = 0; !settled && spent < limitMs; spent += 50) await pass(50);
  if (!settled) throw new Error('за відведений час нічого не сталося');
  return promise;
}
