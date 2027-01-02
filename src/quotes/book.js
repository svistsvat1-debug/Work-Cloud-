// The last candles of every pair on every timeframe, equal to the broker's own and current to this second.
//
// From a minute up, they are the broker's own candles: downloaded once, kept in the archive, renewed as new ones come out.
// The broker publishes a candle only minutes after it closes, so the newest minutes are built from our ticks
// and, for the longer periods, put together. Candles shorter than a minute are built from our record of ticks.

import { MAX_CANDLES } from '../po/client.js';
import { buildCandles, candleStart, mergeCandles } from './candles.js';
import { SETTLE_MS } from './feed.js';
import { PERIODS, downloadCandles } from './history.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Periods that are stored, in the order of loading. m2 and m3 are put together from the minutes. */
const STORED = [PERIODS.m1, PERIODS.m5, PERIODS.m15, PERIODS.h1, PERIODS.h4, PERIODS.d1, PERIODS.m30, PERIODS.m10];

/** How many candles of a period are always at hand. Minutes: for more than two days, because all the longer ones end with them. */
export const depthOf = periodS => (periodS === PERIODS.m1 ? 3060 : 1000);

const PUBLISHED_MS = 10 * MINUTE; // by then a closed candle of the broker is certainly final

/** How far a stored window may fall behind: the background renews it after this time, a reader only when the background has failed. */
const renewAfter = (periodS, reading) => (periodS === PERIODS.m1 ? (reading ? 50 : 30) * MINUTE : (reading ? 40 : 24) * HOUR);

export class CandleBook {
  #feed; #archive; #recorder; #now; #log;
  #windows = new Map(); // `${symbol} ${periodS}` -> { from, until } of what is stored

  /** @param {{ recorder: { ticks: Function, unbrokenSince: Function } }} options recorder: see recorder.js, it owns the record of ticks */
  constructor({ feed, archive, recorder, now = Date.now, log = () => {} }) {
    this.#feed = feed;
    this.#archive = archive;
    this.#recorder = recorder;
    this.#now = now;
    this.#log = log;
    for (const { symbol, periodS, from, until } of archive.candleWindows()) this.#windows.set(key(symbol, periodS), { from, until });
  }

  /**
   * The last `count` closed candles of any of PERIODS, the one still forming, and the moment they are complete up to.
   * Whatever is not stored yet is downloaded first, so the very first call for a pair may take a second.
   * When exact candles cannot be had, this fails instead of returning something similar.
   */
  async last(symbol, periodS, count = 300) {
    const step = periodS * 1000;
    const until = this.#completeUntil(symbol);
    const start = candleStart(until, step) - Math.min(count, depthOf(periodS)) * step;
    const candles = step < MINUTE ? await this.#fromTicks(symbol, periodS, start, until) : await this.#fromMinutes(symbol, periodS, start, until);
    const forming = candles.length && candles.at(-1).t + step > until ? candles.pop() : null;
    return { closed: candles, forming, until };
  }

  /** How many of the last candles can be had without asking the broker; 0 while the period has not been loaded at all. */
  atHand(symbol, periodS) {
    const window = this.#windows.get(key(symbol, periodS));
    return window ? Math.min(depthOf(periodS), Math.floor((this.#now() - window.from) / (periodS * 1000))) : 0;
  }

  /** What is stored of a period, without asking the broker: { from, until, candles }, or null when nothing in it is newer than `since`. */
  stored(symbol, periodS, since = -Infinity) {
    return this.#windows.get(key(symbol, periodS))?.until > since ? this.#archive.candles(symbol, periodS) : null;
  }

  /**
   * Downloads what the stored windows still lack, minutes first, at most `count` candles of each period.
   * Returns how many requests it took, never more than `maxRequests`; the rest waits for the next call.
   */
  async load(symbols, maxRequests, count = Infinity, periods = STORED) {
    const jobs = [];
    let requests = 0;
    collecting: for (const periodS of periods) {
      const step = periodS * 1000;
      const start = this.#publishedUntil(step) - Math.min(count, depthOf(periodS)) * step;
      for (const symbol of symbols) {
        const ranges = this.#missing(symbol, periodS, start);
        const pages = ranges.reduce((sum, { from, to }) => sum + Math.ceil((to - from) / step / MAX_CANDLES), 0);
        if (requests + pages > maxRequests) break collecting;
        requests += pages;
        if (pages) jobs.push(this.#download(symbol, periodS, ranges, { bulk: true }));
      }
    }
    const error = (await Promise.allSettled(jobs)).find(result => result.status === 'rejected')?.reason;
    if (error) this.#log(`Частину свічок відкладено: ${error.message}`);
    return requests;
  }

  /** Right after a minute cycle the ticks in memory are enough for every closed candle, so nothing has to be asked for. */
  #completeUntil(symbol) {
    const settled = this.#now() - SETTLE_MS;
    const known = this.#feed.knownUntil(symbol);
    return known >= settled - settled % MINUTE ? known : settled;
  }

  /** The stored window, then our own minutes put together. The last candle may still be forming. */
  async #fromMinutes(symbol, periodS, start, until) {
    if (periodS === PERIODS.m1 || !STORED.includes(periodS)) return mergeCandles(await this.#minutes(symbol, start, until), periodS * 1000);
    const window = await this.#window(symbol, periodS, start);
    return [...window.candles.filter(candle => candle.t >= start), ...mergeCandles(await this.#minutes(symbol, window.until, until), periodS * 1000)];
  }

  async #minutes(symbol, start, until) {
    const window = await this.#window(symbol, PERIODS.m1, start);
    const from = Math.max(start, window.until); // `start` is later when a longer window has been renewed since the minutes were
    const ticks = await this.#recorder.ticks(symbol, from, until);
    return [...window.candles.filter(candle => candle.t >= start), ...inOneRow(buildCandles(ticks, MINUTE, { from, until }))];
  }

  /** The part that our record of ticks does not cover yet comes from the broker. */
  async #fromTicks(symbol, periodS, start, until) {
    const recordedSince = Math.max(start, this.#recorder.unbrokenSince(symbol, this.#now() - PUBLISHED_MS));
    const [older, ticks] = await Promise.all([
      recordedSince > start ? downloadCandles(await this.#feed.client({ symbol }), symbol, periodS, start, recordedSince) : [],
      this.#recorder.ticks(symbol, recordedSince, until),
    ]);
    return [...mergeCandles(older, periodS * 1000), ...inOneRow(buildCandles(ticks, periodS * 1000, { from: recordedSince, until }))];
  }

  /** The stored window, after making sure that it holds every candle since `start`. */
  async #window(symbol, periodS, start) {
    const ranges = this.#missing(symbol, periodS, start, true);
    if (ranges.length) await this.#download(symbol, periodS, ranges, { symbol });
    return this.#archive.candles(symbol, periodS);
  }

  /** What has to be downloaded so that the window reaches from `start` almost to the present. */
  #missing(symbol, periodS, start, reading = false) {
    const step = periodS * 1000;
    const end = this.#publishedUntil(step);
    const window = this.#windows.get(key(symbol, periodS));
    if (!window || end - window.until > depthOf(periodS) * step) return [{ from: Math.min(start, end - step), to: end }];
    // Ticks carry the minutes on from here. Once the broker has forgotten some of them, its candles are safer.
    const cutOff = periodS === PERIODS.m1 && window.until < this.#feed.historyFrom && end >= this.#feed.historyFrom;
    return [
      ...(end > window.until && (cutOff || end - window.until >= renewAfter(periodS, reading)) ? [{ from: window.until, to: end }] : []),
      ...(start < window.from ? [{ from: start, to: window.from }] : []),
    ];
  }

  async #download(symbol, periodS, ranges, connection) {
    const client = await this.#feed.client(connection);
    await Promise.all(ranges.map(async ({ from, to }) => {
      this.#add(symbol, periodS, from, to, await downloadCandles(client, symbol, periodS, from, to));
    }));
  }

  /** Joins candles to the stored window when they touch it, otherwise starts a new one. */
  #add(symbol, periodS, from, until, candles) {
    const stored = this.#archive.candles(symbol, periodS);
    if (stored && from <= stored.until && until >= stored.from) {
      candles = [...candles.filter(c => c.t < stored.from), ...stored.candles, ...candles.filter(c => c.t >= stored.until)];
      from = Math.min(from, stored.from);
      until = Math.max(until, stored.until);
    }
    from = Math.max(from, until - depthOf(periodS) * periodS * 1000);
    this.#archive.saveCandles(symbol, periodS, { from, until, candles: candles.filter(c => c.t >= from) });
    this.#windows.set(key(symbol, periodS), { from, until });
  }

  /** Candles that close by this moment are final in the broker's history. */
  #publishedUntil(step) { return candleStart(this.#now() - PUBLISHED_MS, step); }
}

const key = (symbol, periodS) => `${symbol} ${periodS}`;
const inOneRow = ({ closed, forming }) => (forming ? [...closed, forming] : closed);
