// The minute cycle: keeps the pairs worth trading current and the whole market on record,
// within the limits of the broker (120 requests a minute) and of Cloudflare's free plan.

import { BLOCK_MS } from './archive.js';
import { SETTLE_MS } from './feed.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Pairs paying less are only recorded: at 70% a signal has to win 58.8% of the time just to break even. */
export const GOOD_PAYOUT = 70;

const MAX_REQUESTS = 100; // per cycle; the rest is a reserve for repeated requests and for the page
const MAX_CURRENT = 90; // pairs refreshed every minute, the best payouts first
const BROKER_KEEPS_MS = 12 * HOUR; // raw ticks; older ones exist only in our record
const BACKLOG_MS = 11 * HOUR; // how far back the record is completed after a start
const KEEP_MS = 30 * DAY; // ticks: up to 3 GB even if all 182 pairs are open; the free plan stores 5 GB

/** When to run next: just after a minute closes, as soon as its last ticks are certainly there. */
export const nextCycle = now => (Math.floor((now - SETTLE_MS - 500) / MINUTE) + 1) * MINUTE + SETTLE_MS + 500;

export class Recorder {
  #feed; #archive; #now; #log;
  #saved = new Map(); // symbol -> starts of the blocks on record, for the last hours
  #payouts = new Map(); // symbol -> last recorded payout
  #cleanedAt = 0;

  constructor({ feed, archive, now = Date.now, log = () => {} }) {
    this.#feed = feed;
    this.#archive = archive;
    this.#now = now;
    this.#log = log;
  }

  /** One minute of work. Whatever fails is simply done in one of the next cycles. */
  async cycle() {
    await this.#feed.start();
    const active = this.#feed.active();
    const current = active.filter(asset => asset.payout >= GOOD_PAYOUT).slice(0, MAX_CURRENT).map(asset => asset.symbol);
    const failed = await this.#feed.refreshAll(current);
    if (failed.length) this.#log(`Не оновилися: ${failed.join(', ')}`);
    await this.#saveBlocks(active.map(asset => asset.symbol), MAX_REQUESTS - current.length);
    this.#clean();
  }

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
   * All ticks with from <= time < to, from the record and, where it has none yet, from the feed.
   * A time nobody has any more is a RangeError: a hole must never look like a quiet market.
   */
  async ticks(symbol, from, to) {
    const first = Math.floor(from / BLOCK_MS) * BLOCK_MS;
    const saved = new Set(this.#archive.blocks(symbol, first));
    const parts = [];
    for (let start = first; start < to; start += BLOCK_MS) {
      const range = [symbol, Math.max(from, start), Math.min(to, start + BLOCK_MS)];
      if (saved.has(start)) parts.push(this.#archive.ticks(...range));
      else if (start > this.#now() - BROKER_KEEPS_MS) parts.push(this.#feed.ticksBetween(...range));
      else throw new RangeError(`${symbol}: немає запису за пів години від ${new Date(start).toISOString()}`);
    }
    return (await Promise.all(parts)).flat();
  }

  /** Saves every finished half-hour that is not on record. Blocks in memory cost nothing, the others one request each. */
  async #saveBlocks(symbols, maxRequests) {
    const end = Math.floor((this.#now() - SETTLE_MS) / BLOCK_MS) * BLOCK_MS;
    const missing = symbols.flatMap(symbol => {
      const saved = this.#savedBlocks(symbol, end - BACKLOG_MS);
      const starts = [];
      for (let start = end - BACKLOG_MS; start < end; start += BLOCK_MS) if (!saved.has(start)) starts.push({ symbol, start });
      return starts;
    });
    missing.sort((a, b) => a.start - b.start); // the oldest are the first that the broker will forget
    const inMemory = ({ symbol, start }) => this.#feed.covers(symbol, start, start + BLOCK_MS);
    const chosen = [...missing.filter(inMemory), ...missing.filter(block => !inMemory(block)).slice(0, maxRequests)];
    const results = await Promise.allSettled(chosen.map(async ({ symbol, start }) => {
      this.#archive.saveBlock(symbol, start, await this.#feed.ticksBetween(symbol, start, start + BLOCK_MS));
      this.#saved.get(symbol).add(start);
    }));
    const error = results.find(result => result.status === 'rejected')?.reason;
    if (error) this.#log(`Частину архіву відкладено: ${error.message}`);
  }

  #savedBlocks(symbol, since) {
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
