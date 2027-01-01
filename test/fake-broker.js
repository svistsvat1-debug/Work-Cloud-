// A stand-in for the quote server: same protocol, same limits, ticks that can be predicted, time driven by the test.

import { mock } from 'node:test';
import { SERVER_SHIFT_MS } from '../src/po/market.js';

export const START = Date.UTC(2027, 0, 1, 12, 0, 20);
const TICK_MS = 500;
const utf8 = new TextEncoder();

/** The price every pair has at a given tick. */
const priceAt = t => Math.round(100_000 + 300 * Math.sin(t / 47_000) + 20 * Math.sin(t / 1300)) / 100_000;

export class FakeBroker {
  sockets = [];
  requests = []; // [time, asset] of every history request that arrived
  loseNext = 0; // how many history requests to ignore
  online = true;

  constructor({ symbols = ['EURUSD_otc', 'GBPUSD_otc', 'AUDCAD_otc'], shiftMs = SERVER_SHIFT_MS } = {}) {
    this.symbols = symbols;
    this.shiftMs = shiftMs;
    setInterval(() => this.#stream(), TICK_MS);
  }

  openSocket = async () => {
    if (!this.online) throw new Error('сервер недоступний');
    const socket = new FakeSocket(this);
    this.sockets.push(socket);
    return socket;
  };

  /** All ticks with from <= time <= to that exist by now, as [UTC ms, price]. */
  ticks(from, to) {
    const out = [];
    const end = Math.min(to, Date.now());
    for (let t = Math.ceil(from / TICK_MS) * TICK_MS; t <= end; t += TICK_MS) out.push([t, priceAt(t)]);
    return out;
  }

  serverSeconds(t) { return (t + this.shiftMs) / 1000; }

  #stream() {
    const t = Math.floor(Date.now() / TICK_MS) * TICK_MS;
    for (const socket of this.sockets) {
      for (const symbol of socket.subscribed) socket.event('updateStream', [[symbol, this.serverSeconds(t), priceAt(t)]]);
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
      this.event('updateAssets', this.#broker.symbols.map((symbol, i) => assetRow(symbol, 92 - i)));
    } else if (name === 'changeSymbol') {
      this.subscribed.add(data.asset);
    } else if (name === 'loadHistoryPeriod') {
      this.#history(data);
    }
  }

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

  #history({ asset, index, time, offset, period }) {
    const broker = this.#broker;
    broker.requests.push([Date.now(), asset]);
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== this.#minute) [this.#minute, this.#answered] = [minute, 0];
    if (++this.#answered > 120 || broker.loseNext-- > 0) return;
    const to = time * 1000 - broker.shiftMs;
    const data = broker.ticks(to - offset * 1000, to).map(([t, price]) => ({ asset, time: broker.serverSeconds(t), price }));
    // Later requests get their answers first: the client must match them by index.
    setTimeout(() => this.event('loadHistoryPeriodFast', { asset, index, period, data }), 100 + (broker.requests.length % 3) * 40);
  }

  #deliver(data) {
    if (this.#open) this.dispatchEvent(Object.assign(new Event('message'), { data }));
  }
}

/** A row of updateAssets with the columns where the real server keeps them. */
export function assetRow(symbol, payout, active = true) {
  return [1, symbol, symbol, 'currency', 5, payout, 60, 30, 3, symbol.endsWith('_otc') ? 1 : 0, 0, 0, [], 0, active, [{ time: 60 }, { time: 300 }], 0, 5, 0];
}

export function startClock() {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START });
}

/** Lets `ms` of simulated time pass, giving promises a chance to run in between. */
export async function pass(ms, step = 50) {
  await new Promise(setImmediate);
  for (let left = ms; left > 0; left -= step) {
    mock.timers.tick(Math.min(step, left));
    await new Promise(setImmediate);
  }
}

/** Waits for a promise while simulated time passes. */
export async function during(promise, limitMs = 300_000) {
  let settled = false;
  promise.then(() => { settled = true; }, () => { settled = true; });
  for (let spent = 0; !settled && spent < limitMs; spent += 50) await pass(50);
  if (!settled) throw new Error('за відведений час нічого не сталося');
  return promise;
}
