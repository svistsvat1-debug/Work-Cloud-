// The quote engine: complete and current ticks for every pair the broker offers, with payouts.
//
// Two sources, both straight from the broker, complete each other:
//  - the live stream: every tick about 0.1 s after the broker creates it, for the pairs in watch();
//  - the history: all raw ticks up to this second, for any pair, in refresh(). It fills everything the stream missed.

import { Link } from '../po/link.js';
import { MAX_TICKS_SPAN_S } from '../po/client.js';
import { buildCandles, candleStart } from './candles.js';
import { TickSeries } from './ticks.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The very last ticks can reach the history a moment later than the stream, so they are asked for once more. */
export const SETTLE_MS = 1500;

/** The broker's ready candles are final only some minutes after they close. */
const CANDLES_SETTLE_MS = 10 * MINUTE;

export class QuoteFeed {
  /** symbol -> { symbol, name, type, otc, active, payout, expiries... }, as the broker sent it last. */
  assets = new Map();
  assetsAt = 0;

  #now; #keepMs; #log; #onTicks; #onAssets; #clientOptions;
  #history; // requests and payouts
  #stream = null; // live ticks; the server cannot unsubscribe, so it has a connection of its own
  #watched = new Set();
  #pairs = new Map();
  #streamEpoch = 0; // grows each time the stream breaks
  #lags = [];
  #oldFrames = 0;
  #assetsArrived;

  /**
   * @param {object} options
   * @param {() => Promise<WebSocket>} options.openSocket see po/sockets.js
   * @param {number} [options.keepMs] how much of the recent past stays in memory
   * @param {(symbol: string, ticks: [number, number][]) => void} [options.onTicks] live ticks of watched pairs
   * @param {(assets: object[]) => void} [options.onAssets] a new list of pairs and payouts
   */
  constructor({ openSocket, now = Date.now, keepMs = 45 * MINUTE, onTicks = () => {}, onAssets = () => {}, log = () => {} }) {
    this.#now = now;
    this.#keepMs = keepMs;
    this.#log = log;
    this.#onTicks = onTicks;
    this.#onAssets = onAssets;
    this.#clientOptions = { openSocket, now, on: { market: (event, receivedAt) => this.#receive(event, receivedAt) } };
    this.#history = new Link({ client: this.#clientOptions, log });
    const arrived = new Promise(resolve => { this.#assetsArrived = resolve; });
    this.ready = () => arrived;
  }

  /** Connects, waits for the list of pairs and makes sure that times mean what we think they mean. */
  async start() {
    await this.#history.client();
    await within(10_000, this.ready(), 'сервер не надіслав список пар');
    await this.verifyClock();
  }

  stop() {
    this.#history.close();
    this.#stream?.close();
  }

  /** The connection for direct requests, e.g. candles of past years (history.js). */
  historyClient() { return this.#history.client(); }

  /** Pairs that can be traded right now, the best payout first. */
  active() {
    return [...this.assets.values()].filter(asset => asset.active).sort((a, b) => b.payout - a.payout);
  }

  /**
   * The server clock is two hours ahead of UTC. Should the broker ever move it, we would take hour-old quotes for
   * fresh ones without noticing. So: there must be ticks for this minute and none for the next hour.
   */
  async verifyClock() {
    const pair = this.active().find(asset => asset.otc); // OTC pairs never close
    if (!pair) throw new Error('брокер не показує жодної активної OTC-пари');
    const client = await this.#history.client();
    const now = this.#now();
    const [current, future] = await Promise.all([client.ticks(pair.symbol, now, 60), client.ticks(pair.symbol, now + HOUR, MAX_TICKS_SPAN_S)]);
    if (future.length) throw new Error('годинник сервера котировок змістився: час котировок більше не збігається з UTC');
    if (!current.length) throw new Error(`немає свіжих котировок ${pair.symbol}: сервер мовчить або його годинник змістився`);
  }

  /**
   * Fetches every tick of the pair since the last moment known to be complete, at most `depthMs` back.
   * After a lost connection or a restart this is what leaves no holes. Returns how many ticks were new.
   */
  async refresh(symbol, depthMs = 30 * MINUTE) {
    const pair = this.#pair(symbol);
    const now = this.#now();
    const from = Math.max(pair.until, now - depthMs);
    const ticks = await this.#fetch(symbol, from, now);
    if (from > pair.until) pair.from = from; // the past before `from` is unknown, completeness starts here
    pair.until = Math.max(pair.until, now - SETTLE_MS);
    return ticks.length ? pair.series.merge(ticks) : 0;
  }

  /** Refreshes many pairs at once. Returns the symbols that failed; they simply catch up next time. */
  async refreshAll(symbols) {
    const results = await Promise.allSettled(symbols.map(symbol => this.refresh(symbol)));
    return symbols.filter((_, i) => results[i].status === 'rejected');
  }

  /** Switches the live stream to exactly these pairs. An empty list ends it. */
  async watch(symbols) {
    const wanted = new Set(symbols);
    const mustDrop = [...this.#watched].some(symbol => !wanted.has(symbol));
    const added = symbols.filter(symbol => !this.#watched.has(symbol));
    this.#watched = wanted;
    if (this.#stream && mustDrop) {
      this.#oldFrames += this.#stream.frames;
      this.#stream.close();
      this.#stream = null;
      this.#endLive();
    }
    if (!wanted.size) return;
    if (this.#stream) {
      const client = await this.#stream.client();
      added.forEach(symbol => client.subscribe(symbol));
      return;
    }
    this.#stream = new Link({
      client: this.#clientOptions,
      keepOpen: true,
      log: this.#log,
      onOpen: client => this.#watched.forEach(symbol => client.subscribe(symbol)),
      onLost: () => this.#endLive(),
    });
    await this.#stream.client();
  }

  /** Candles from the ticks in memory: { closed, forming }. See candles.js. */
  candles(symbol, periodS) {
    const pair = this.#pair(symbol);
    return buildCandles(pair.series.between(), periodS * 1000, { from: knownFrom(pair), until: pair.until });
  }

  /**
   * The last closed candles (150 at most), exact to this second, and the one still forming: the broker's own candles
   * for the past and ours, built from ticks, for the minutes that are not published yet. For periods up to an hour.
   */
  async recentCandles(symbol, periodS, count = 150) {
    if (periodS > 3600) throw new RangeError('довші за годину свічки бери з historyClient().candles()');
    const step = periodS * 1000;
    const until = this.#now() - SETTLE_MS;
    const ownFrom = candleStart(until - CANDLES_SETTLE_MS, step);
    const client = await this.#clientFor(symbol);
    const [older, ticks] = await Promise.all([
      client.candles(symbol, ownFrom - step, periodS, count),
      this.ticksBetween(symbol, ownFrom, until),
    ]);
    const own = buildCandles(ticks, step, { from: ownFrom, until });
    return { closed: [...older.sort((a, b) => a.t - b.t), ...own.closed].slice(-count), forming: own.forming };
  }

  /** Last known tick [UTC ms, price] of the pair. */
  last(symbol) { return this.#pairs.get(symbol)?.series.last; }

  /** Whether every tick with from <= time < to is in memory. */
  covers(symbol, from, to) {
    const pair = this.#pairs.get(symbol);
    return pair !== undefined && knownFrom(pair) <= from && pair.until >= to;
  }

  /** All ticks with from <= time < to: from memory when it has all of them, otherwise from the server. */
  async ticksBetween(symbol, from, to) {
    if (this.covers(symbol, from, to)) return this.#pair(symbol).series.between(from, to);
    const series = new TickSeries();
    const ticks = await this.#fetch(symbol, from, to);
    if (ticks.length) series.merge(ticks);
    return series.between(from, to);
  }

  health() {
    const lags = [...this.#lags].sort((a, b) => a - b);
    const at = share => lags[Math.floor((lags.length - 1) * share)];
    return {
      connected: this.#history.ready,
      streaming: this.#stream?.ready ?? false,
      watched: [...this.#watched],
      lagMs: lags.length ? { median: at(0.5), p95: at(0.95), max: at(1), ticks: lags.length } : null,
      frames: this.#oldFrames + this.#history.frames + (this.#stream?.frames ?? 0),
    };
  }

  #receive(event, receivedAt) {
    if (event.kind === 'assets') {
      for (const asset of event.assets) this.assets.set(asset.symbol, asset);
      this.assetsAt = receivedAt;
      this.#assetsArrived();
      this.#onAssets(event.assets);
    } else if (event.kind === 'opening') {
      const pair = this.#pair(event.symbol);
      if (event.ticks.length) pair.series.merge(event.ticks);
    } else if (event.kind === 'ticks') {
      for (const { symbol, t, price } of event.ticks) this.#liveTick(symbol, t, price, receivedAt);
    }
  }

  #liveTick(symbol, t, price, receivedAt) {
    if (!this.#watched.has(symbol)) return;
    if (Math.abs(receivedAt - t) > 10 * MINUTE) {
      this.#log(`Відкинуто тік ${symbol} з неможливим часом ${new Date(t).toISOString()}`);
      return;
    }
    if (this.#lags.push(receivedAt - t) > 5000) this.#lags.splice(0, 2500);

    const pair = this.#pair(symbol);
    pair.series.add(t, price);
    if (pair.live) pair.until = Math.max(pair.until, t);
    else this.#join(symbol, pair);
    this.#onTicks(symbol, [[t, price]]);
  }

  /**
   * The first live tick has come: fetch what happened before it. From then on the stream alone keeps the pair complete.
   * The pause lets the history catch up with that first tick, otherwise a tick or two could fall in between.
   */
  #join(symbol, pair) {
    const epoch = this.#streamEpoch;
    pair.joining ??= new Promise(resolve => setTimeout(resolve, SETTLE_MS + 500))
      .then(() => this.refresh(symbol))
      .then(() => { pair.live = epoch === this.#streamEpoch; })
      .catch(error => this.#log(`Не вдалося дозаповнити ${symbol}: ${error.message}`))
      .finally(() => { pair.joining = null; });
  }

  #endLive() {
    this.#streamEpoch++;
    for (const pair of this.#pairs.values()) pair.live = false;
  }

  /** Watched pairs use the connection of their stream: background work on the other one never makes them wait. */
  #clientFor(symbol) {
    return (this.#stream && this.#watched.has(symbol) ? this.#stream : this.#history).client();
  }

  async #fetch(symbol, from, to) {
    const client = await this.#clientFor(symbol);
    const pages = [];
    for (let before = to; before > from; before -= MAX_TICKS_SPAN_S * 1000) {
      pages.push(client.ticks(symbol, before, Math.ceil(Math.min(MAX_TICKS_SPAN_S, (before - from) / 1000 + 1))));
    }
    return (await Promise.all(pages)).flat();
  }

  #pair(symbol) {
    let pair = this.#pairs.get(symbol);
    if (!pair) {
      // No tick is missing between `from` and `until`. `live`: the stream is moving `until` forward by itself.
      pair = { series: new TickSeries({ keepMs: this.#keepMs }), from: Infinity, until: -Infinity, live: false, joining: null };
      this.#pairs.set(symbol, pair);
    }
    return pair;
  }
}

const knownFrom = pair => Math.max(pair.from, pair.series.trimmedTo);

function within(ms, promise, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })])
    .finally(() => clearTimeout(timer));
}
