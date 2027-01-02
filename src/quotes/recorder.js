// The minute cycle: keeps the pairs worth trading current and the whole market on record,
// within the limits of the broker (120 requests a minute per connection) and of Cloudflare's free plan.

import { BLOCK_MS } from './archive.js';
import { CandleBook } from './book.js';
import { SETTLE_MS } from './feed.js';
import { PERIODS } from './history.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Pairs paying less are only recorded: at 70% a signal has to win 58.8% of the time just to break even. */
export const GOOD_PAYOUT = 70;
/** Real currencies are worth more attention: several kinds of signals win there more often than that. */
const REAL_PAYOUT = 50;

const MAX_CURRENT = 90; // pairs refreshed every minute, real currencies first, then the best payouts; the rest of the limit is for the page
const MAX_BACKGROUND = 100; // requests a minute for the record, on a connection that lives only as long as they last
const FIRST_CANDLES = 300; // after the very first start every pair gets that many on all periods before anything deeper
const FIRST_PAIRS = [10, 20]; // and these, the best payouts, before all others: the first ten can be analysed seconds after the start
const ANALYSED = [PERIODS.m1, PERIODS.m5, PERIODS.m15, PERIODS.h1, PERIODS.h4];
const BACKLOG_MS = DAY; // how far back the record is completed after a start, as far as the broker still has the ticks
const KEEP_MS = 30 * DAY; // ticks: up to 3 GB even if all 182 pairs are open; the free plan stores 5 GB

/** When to run next: just after a minute closes, as soon as its last ticks are certainly there. */
const START_MS = SETTLE_MS + 100;
export const nextCycle = now => (Math.floor((now - START_MS) / MINUTE) + 1) * MINUTE + START_MS;

export class Recorder {
  #feed; #archive; #book; #now; #log;
  #saved = new Map(); // symbol -> see #savedBlocks()
  #payouts = new Map(); // symbol -> last recorded payout
  #cleanedAt = 0;

  constructor({ feed, archive, now = Date.now, log = () => {} }) {
    this.#feed = feed;
    this.#archive = archive;
    this.#now = now;
    this.#log = log;
    this.#book = new CandleBook({ feed, archive, recorder: this, now, log });
  }

  /** The urgent part of a minute: brings every pair worth trading up to this second. */
  async update() {
    await this.#feed.start();
    const isReal = ({ otc, type }) => !otc && type === 'currency';
    const good = this.#feed.active().filter(asset => asset.payout >= (isReal(asset) ? REAL_PAYOUT : GOOD_PAYOUT));
    const current = [...good.filter(isReal), ...good.filter(asset => !isReal(asset))].slice(0, MAX_CURRENT);
    const failed = await this.#feed.refreshAll(current.map(({ symbol }) => symbol));
    if (failed.length) this.#log(`Не оновилися: ${failed.join(', ')}`);
  }

  /**
   * The rest of the minute: stores what is finished, downloads what is missing. What fails is done in one of the next minutes.
   * @param {(maxRequests: number) => Promise<number>} [first] downloads that are more urgent than the record; returns how many requests they took
   */
  async record(first = async () => 0) {
    const symbols = this.#feed.active().map(asset => asset.symbol);
    let left = MAX_BACKGROUND;
    try {
      for (const count of FIRST_PAIRS) left -= await this.#book.load(symbols.slice(0, count), left, FIRST_CANDLES, ANALYSED);
      left -= await first(left).catch(error => { this.#log(`Відкладено: ${error.message}`); return left; });
      left -= await this.#book.load(symbols, left, FIRST_CANDLES);
      left -= await this.#saveBlocks(symbols, left);
      left -= await this.#book.load(symbols, left);
    } finally {
      this.#feed.closeExtra(); // the next ones start with a full quota and never have to wait for it
    }
    this.#clean();
  }

  /** The last candles of a pair: { closed, forming, until }. See CandleBook.last(). */
  candles(symbol, periodS, count) { return this.#book.last(symbol, periodS, count); }

  /** How many of them can be had without asking the broker. */
  atHand(symbol, periodS) { return this.#book.atHand(symbol, periodS); }

  /** What is stored of them, without asking the broker. See CandleBook.stored(). */
  storedCandles(symbol, periodS, since) { return this.#book.stored(symbol, periodS, since); }

  /** Records what has changed since the last list of payouts. */
  savePayouts(assets) {
    const changes = {};
    for (const asset of assets) {
      const payout = asset.active ? asset.payout : null;
      if (this.#payouts.get(asset.symbol) === payout) continue;
      this.#payouts.set(asset.symbol, payout);
      changes[asset.symbol] = payout;
    }
    if (Object.keys(changes).length) this.#archive.savePayouts(this.#now(), changes);
  }

  /**
   * All ticks with from <= time < to: from memory, from the record and, where it has none yet, from the broker.
   * A time nobody has any more is a RangeError.
   */
  async ticks(symbol, from, to) {
    const first = Math.floor(from / BLOCK_MS) * BLOCK_MS;
    const saved = first >= this.#now() - DAY ? this.#savedBlocks(symbol) : new Set(this.#archive.blocks(symbol, first));
    const parts = [];
    for (let start = first; start < to; start += BLOCK_MS) {
      const range = [symbol, Math.max(from, start), Math.min(to, start + BLOCK_MS)];
      const stored = saved.has(start) && !this.#feed.covers(...range);
      parts.push(stored ? this.#archive.ticks(...range) : this.#feed.ticksBetween(...range));
    }
    return (await Promise.all(parts)).flat();
  }

  /** The record since `from` as far as it has no hole: { ticks, from, until }. Less than a minute is not worth reading: no ticks then. */
  recorded(symbol, from) {
    const saved = this.#savedBlocks(symbol);
    let until = Math.floor(from / BLOCK_MS) * BLOCK_MS;
    while (saved.has(until)) until += BLOCK_MS;
    return { ticks: until > from + MINUTE ? this.#archive.ticks(symbol, from, until) : [], from, until };
  }

  /** Since when the record has every half-hour up to the one with the moment `t`, within the last day. */
  unbrokenSince(symbol, t) {
    const saved = this.#savedBlocks(symbol);
    let since = Math.floor(t / BLOCK_MS) * BLOCK_MS;
    while (saved.has(since - BLOCK_MS)) since -= BLOCK_MS;
    return since;
  }

  /**
   * Saves every finished half-hour that is not on record. Blocks in memory cost nothing, the others one request each.
   * Returns how many requests it took.
   */
  async #saveBlocks(symbols, maxRequests) {
    const end = Math.floor((this.#now() - MINUTE) / BLOCK_MS) * BLOCK_MS; // a minute later nothing can be late any more
    const saved = new Map(symbols.map(symbol => [symbol, this.#savedBlocks(symbol)]));
    const asked = [];
    for (let start = end - BLOCK_MS; start >= end - BACKLOG_MS; start -= BLOCK_MS) { // the freshest are needed first
      for (const symbol of symbols) {
        if (saved.get(symbol).has(start)) continue;
        if (this.#feed.covers(symbol, start, start + BLOCK_MS)) {
          this.#saveBlock(symbol, start, await this.#feed.ticksBetween(symbol, start, start + BLOCK_MS));
        } else if (start >= this.#feed.historyFrom && asked.length < maxRequests) {
          asked.push({ symbol, start });
        }
      }
    }
    if (!asked.length) return 0;
    const answers = await Promise.allSettled(asked.map(({ symbol, start }) => this.#feed.ticksBetween(symbol, start, start + BLOCK_MS, { bulk: true })));
    await this.#feed.checkHistory(); // had the broker forgotten something meanwhile, a full block would have looked empty
    asked.forEach(({ symbol, start }, i) => {
      if (answers[i].status === 'fulfilled' && start >= this.#feed.historyFrom) this.#saveBlock(symbol, start, answers[i].value);
    });
    const error = answers.find(answer => answer.status === 'rejected')?.reason;
    if (error) this.#log(`Частину архіву відкладено: ${error.message}`);
    return asked.length;
  }

  #saveBlock(symbol, start, ticks) {
    this.#archive.saveBlock(symbol, start, ticks);
    this.#savedBlocks(symbol).add(start);
  }

  /** Starts of the blocks on record, for the last day. */
  #savedBlocks(symbol) {
    const since = this.#now() - DAY - BLOCK_MS;
    let saved = this.#saved.get(symbol);
    if (!saved) this.#saved.set(symbol, saved = new Set(this.#archive.blocks(symbol, since)));
    for (const start of saved) if (start < since) saved.delete(start);
    return saved;
  }

  #clean() {
    if (this.#now() - this.#cleanedAt < DAY) return;
    this.#cleanedAt = this.#now();
    this.#archive.forgetTicks(this.#feed.assets.keys(), this.#now() - KEEP_MS);
  }
}
