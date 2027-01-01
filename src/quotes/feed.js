// The quote engine: complete and current ticks for every pair the broker offers, with payouts.
//
// Two sources, both straight from the broker, complete each other:
//  - the live stream: every tick about 0.1 s after the broker creates it, for the pairs in watch();
//  - the history: all raw ticks up to this second, for any pair, in refresh(). It fills everything the stream missed.

import { Link } from '../po/link.js';
import { MAX_TICKS_SPAN_S } from '../po/client.js';
import { buildCandles } from './candles.js';
import { MAX_STEP_MS, TickSeries } from './ticks.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The history holds every tick a moment after it was made. This is a safe allowance for that moment. */
export const SETTLE_MS = 500;
/** Every refresh asks for this much of the known past once more, should a tick ever come later than that. */
const OVERLAP_MS = MINUTE;

const WITNESSES = 2; // pairs that are asked whether the server is all right: a single one could be having a break

export class QuoteFeed {
  /** symbol -> { symbol, name, type, otc, active, payout, expiries... }, as the broker sent it last. */
  assets = new Map();
  assetsAt = 0;
  /** The broker still has every raw tick since this moment. See checkHistory(). */
  historyFrom = -Infinity;

  #now; #keepMs; #log; #onTicks; #onAssets; #clientOptions;
  #history; // requests and payouts
  #stream = null; // live ticks; the server cannot unsubscribe, so it has a connection of its own
  #bulk = null; // long downloads, opened when there is something to download
  #spare = null; // what exceeds the quota of the first one: nobody should wait for the next minute
  #watched = new Set();
  #pairs = new Map();
  #streamEpoch = 0; // grows each time the stream breaks
  #streamAt = -Infinity; // when the stream brought its last tick, of any pair
  #lags = [];
  #oldFrames = 0; // frames of the connections that we have closed
  #assets = signal();
  #ready = signal();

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
    const overflow = () => (this.#spare ??= new Link({ client: this.#clientOptions, log })).client();
    this.#history = new Link({ client: { ...this.#clientOptions, overflow }, log });
  }

  /** Connects, waits for the list of pairs and makes sure that the quotes can be trusted. */
  async start() {
    await this.#history.client();
    await within(10_000, this.#assets.promise, 'сервер не надіслав список пар');
    await Promise.all([this.#verifyClock(), this.checkHistory()]);
    this.#ready.fire();
  }

  /** Waits for the first successful start(). */
  ready() { return this.#ready.promise; }

  stop() {
    this.#history.close();
    this.#stream?.close();
    this.closeExtra();
  }

  /**
   * A connection for direct requests. The server limits every connection separately, so nothing urgent has to wait:
   * long downloads use the bulk one, watched pairs the one of their stream, everything else the main one, whose
   * surplus goes to a spare one.
   */
  client({ symbol, bulk = false } = {}) {
    if (bulk) return (this.#bulk ??= new Link({ client: this.#clientOptions, log: this.#log })).client();
    return (this.#stream && this.#watched.has(symbol) ? this.#stream : this.#history).client();
  }

  /** Closes the connections that are not always needed; whoever needs one again opens a new one. */
  closeExtra() {
    for (const link of [this.#bulk, this.#spare]) {
      link?.close();
      this.#oldFrames += link?.frames ?? 0;
    }
    this.#bulk = this.#spare = null;
  }

  /** Pairs that can be traded right now, the best payout first. */
  active() {
    return [...this.assets.values()].filter(asset => asset.active).sort((a, b) => b.payout - a.payout);
  }

  /**
   * The server clock is two hours ahead of UTC. Should the broker ever move it, we would take hour-old quotes for
   * fresh ones without noticing. So: there must be ticks for this minute and none for the next hour.
   */
  async #verifyClock() {
    const now = this.#now();
    const [current, future] = await Promise.all([this.#firstTick(now, 60), this.#firstTick(now + HOUR, MAX_TICKS_SPAN_S)]);
    if (future < Infinity) throw new Error('годинник сервера котировок змістився: час котировок більше не збігається з UTC');
    if (current === Infinity) throw new Error('немає свіжих котировок: сервер мовчить або його годинник змістився');
  }

  /**
   * The broker keeps the raw ticks of about the last 19 hours and forgets them by the hour, those of all pairs at once.
   * What it has forgotten looks just like a closed market, so we must always know since when it remembers.
   */
  async checkHistory() {
    let kept = this.#now();
    let gone = Math.max(this.historyFrom, kept - DAY);
    if (await this.#firstTick(gone + MINUTE, 61) - gone <= MAX_STEP_MS) {
      this.historyFrom = gone;
      return;
    }
    while (kept - gone > (MAX_TICKS_SPAN_S - 1) * 1000) {
      const middle = (gone + kept) / 2;
      if (await this.#firstTick(middle, 60) < Infinity) kept = middle; else gone = middle;
    }
    this.historyFrom = Math.floor(Math.min(kept, await this.#firstTick(kept, MAX_TICKS_SPAN_S)) / 1000) * 1000;
  }

  /** The earliest tick on a page of the history, in any of a few pairs that hardly ever close. */
  async #firstTick(before, seconds) {
    const pairs = this.active().filter(asset => asset.otc).slice(0, WITNESSES);
    if (!pairs.length) throw new Error('брокер не показує жодної активної OTC-пари');
    const client = await this.#history.client();
    const pages = await Promise.all(pairs.map(pair => client.ticks(pair.symbol, before, seconds)));
    return pages.flat().reduce((first, [t]) => Math.min(first, t), Infinity);
  }

  /**
   * Fetches every tick of the pair since the last moment known to be complete, at most `depthMs` back.
   * After a lost connection or a restart this is what leaves no holes. Returns how many ticks were new.
   */
  async refresh(symbol, depthMs = 30 * MINUTE) {
    const pair = this.#pair(symbol);
    const now = this.#now();
    const known = this.#completeUntil(pair);
    const from = Math.max(known, now - depthMs, this.historyFrom);
    const ticks = await this.#fetch(symbol, from - OVERLAP_MS, now);
    if (from > known) pair.from = from; // the past before `from` is unknown, completeness starts here
    pair.until = Math.max(pair.until, now - SETTLE_MS);
    return ticks.length ? pair.series.merge(ticks) : 0;
  }

  /** Brings many pairs up to date at once. Returns the symbols that failed; they simply catch up next time. */
  async refreshAll(symbols) {
    const results = await Promise.allSettled(symbols.map(symbol => this.refresh(symbol)));
    return symbols.filter((_, i) => results[i].status === 'rejected');
  }

  /** Switches the live stream to these pairs; an empty list ends it. */
  async watch(symbols) {
    const wanted = new Set(symbols);
    const mustDrop = [...this.#watched].some(symbol => !wanted.has(symbol));
    const added = [...wanted].filter(symbol => !this.#watched.has(symbol));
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
    const { ticks, from, until } = this.memory(symbol);
    return buildCandles(ticks, periodS * 1000, { from, until });
  }

  /** The ticks in memory, those after `since`: { ticks, from, until }. None is missing between `from` and `until`. */
  memory(symbol, since = -Infinity) {
    const pair = this.#pair(symbol), from = Math.max(since, knownFrom(pair));
    return { ticks: pair.series.between(from), from, until: this.#completeUntil(pair) };
  }

  /** Last known tick [UTC ms, price] of the pair. */
  last(symbol) { return this.#pairs.get(symbol)?.series.last; }

  /** The moment up to which no tick of the pair is missing in memory. */
  knownUntil(symbol) {
    const pair = this.#pairs.get(symbol);
    return pair ? this.#completeUntil(pair) : -Infinity;
  }

  /** Whether every tick with from <= time < to is in memory. */
  covers(symbol, from, to) {
    const pair = this.#pairs.get(symbol);
    return pair !== undefined && knownFrom(pair) <= from && this.#completeUntil(pair) >= to;
  }

  /**
   * All ticks with from <= time < to: from memory when it has all of them, otherwise from the server.
   * A time that the server has already forgotten is a RangeError: a hole must never look like a quiet market.
   * After bulk downloads the caller does the last check, once for all of them: see checkHistory().
   */
  async ticksBetween(symbol, from, to, { bulk = false } = {}) {
    if (this.covers(symbol, from, to)) return this.#pair(symbol).series.between(from, to);
    this.#mustRemember(symbol, from);
    const ticks = await this.#fetch(symbol, from, to, bulk);
    if (!bulk && !ticks.some(([t]) => t < from + MAX_STEP_MS)) { // a quiet market, or has the broker forgotten it just now?
      await this.checkHistory();
      this.#mustRemember(symbol, from);
    }
    const series = new TickSeries();
    if (ticks.length) series.merge(ticks);
    return series.between(from, to);
  }

  #mustRemember(symbol, from) {
    if (from < this.historyFrom) throw new RangeError(`${symbol}: немає тіків від ${new Date(from).toISOString()}, брокер їх уже не зберігає`);
  }

  health() {
    const lags = [...this.#lags].sort((a, b) => a - b);
    const at = share => lags[Math.floor((lags.length - 1) * share)];
    return {
      connected: this.#history.ready,
      streaming: this.#stream?.ready ?? false,
      watched: [...this.#watched],
      lagMs: lags.length ? { median: at(0.5), p95: at(0.95), max: at(1), ticks: lags.length } : null,
      frames: this.#oldFrames + this.#history.frames + (this.#stream?.frames ?? 0) + (this.#bulk?.frames ?? 0) + (this.#spare?.frames ?? 0),
    };
  }

  #receive(event, receivedAt) {
    if (event.kind === 'assets') {
      for (const asset of event.assets) this.assets.set(asset.symbol, asset);
      this.assetsAt = receivedAt;
      this.#assets.fire();
      this.#onAssets(event.assets);
    } else if (event.kind === 'opening') {
      const pair = this.#pair(event.symbol);
      if (event.ticks.length) pair.series.merge(event.ticks);
    } else if (event.kind === 'ticks') {
      this.#streamAt = receivedAt;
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
      .catch(error => { if (epoch === this.#streamEpoch) this.#log(`Не вдалося дозаповнити ${symbol}: ${error.message}`); })
      .finally(() => { pair.joining = null; });
  }

  #endLive() {
    this.#streamEpoch++;
    for (const pair of this.#pairs.values()) pair.live = false;
  }

  async #fetch(symbol, from, to, bulk = false) {
    const client = await this.client({ symbol, bulk });
    const pages = [];
    // A page holds only the whole seconds strictly between its two ends, so neighbours must overlap by one.
    for (let before = to; before > from; before -= (MAX_TICKS_SPAN_S - 1) * 1000) {
      pages.push(client.ticks(symbol, before, Math.ceil(Math.min(MAX_TICKS_SPAN_S, (before - from) / 1000 + 1))));
    }
    return (await Promise.all(pages)).flat();
  }

  /**
   * No tick of the pair before this moment is missing. All live pairs share one connection, so a tick of any of them
   * proves that the older ones have arrived too. When the connection dies silently, this moment stands still.
   */
  #completeUntil(pair) { return pair.live ? Math.max(pair.until, this.#streamAt - SETTLE_MS) : pair.until; }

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

/** A promise that somebody else fulfils later. */
function signal() {
  const { promise, resolve: fire } = Promise.withResolvers();
  return { promise, fire };
}

function within(ms, promise, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })])
    .finally(() => clearTimeout(timer));
}
