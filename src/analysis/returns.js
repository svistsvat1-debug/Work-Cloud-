// Keeps the state of every OTC pair's walk: when it last returned to the real price, and what that promises now.
// The state is carried on minute by minute and survives restarts; a gap is filled from the broker's history.

import { PERIODS, downloadCandles } from '../quotes/history.js';
import { LONGEST, follow, outlook, returnChance } from './sync.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LOOK_BACK = 200; // earlier minutes that show what an ordinary move of the pair is
const PAGE = 150; // candles in one answer of the broker
const SHORTEST_EXPIRY = 4 * 3600; // a return is rare: only pairs with options of four hours are worth following
const HEALTH_DAYS = 9;

export class ReturnWatch {
  #sql; #feed; #recorder; #now; #log;
  #walks = new Map(); // symbol -> { last, price, near, move, until }, see sync.js
  #real = new Map(); // symbol of a real pair -> { at, candles }: its hours of the last two weeks

  /**
   * @param {object} options
   * @param {Record<string, [number, number, number, number, number]>} [options.seed] walks known in advance:
   *   symbol -> [last, price, near, move, until]. It saves the first start two hours of downloads.
   */
  constructor({ sql, feed, recorder, seed = {}, now = Date.now, log = () => {} }) {
    this.#sql = sql;
    this.#feed = feed;
    this.#recorder = recorder;
    this.#now = now;
    this.#log = log;
    sql.exec('CREATE TABLE IF NOT EXISTS walks (symbol TEXT PRIMARY KEY, last INTEGER, price REAL, near INTEGER, move REAL, until INTEGER) WITHOUT ROWID');
    sql.exec('CREATE TABLE IF NOT EXISTS returns (symbol TEXT, t INTEGER, before REAL, after REAL, size REAL, PRIMARY KEY (symbol, t)) WITHOUT ROWID');
    sql.exec('CREATE TABLE IF NOT EXISTS return_days (day INTEGER PRIMARY KEY, expected REAL, seen INTEGER)');
    for (const [symbol, [last, price, near, move, until]] of Object.entries(seed)) this.#walks.set(symbol, { last, price, near, move, until });
    for (const { symbol, ...walk } of sql.exec('SELECT * FROM walks')) {
      if (!(this.#walks.get(symbol)?.until > walk.until)) this.#walks.set(symbol, walk);
    }
  }

  /** Every minute, right after the quotes have been refreshed: carries the walks on as far as the quotes at hand allow. */
  update() {
    let expected = 0, seen = 0;
    for (const asset of this.#pairs()) {
      const { symbol } = asset;
      const before = this.#walks.get(symbol);
      if (!before) continue;
      const memory = this.#feed.candles(symbol, PERIODS.m1).closed;
      const stored = memory[0]?.t <= before.until ? null : this.#recorder.storedCandles(symbol, PERIODS.m1, before.until);
      let returns = 0;
      for (const candles of [stored?.candles ?? [], memory]) {
        const walk = this.#walks.get(symbol);
        if (!(candles[0]?.t <= walk.until) || !(candles.at(-1).t >= walk.until)) continue;
        returns += this.#carryOn(symbol, candles.filter(({ t }) => t >= walk.until - LOOK_BACK * MINUTE));
      }
      const { until } = this.#walks.get(symbol);
      if (until === before.until || before.last === null) continue;
      expected += returnChance(before, before.until, until - before.until);
      seen += returns;
    }
    if (expected || seen) this.#count(expected, seen);
  }

  /**
   * Downloads what no quotes at hand can tell: the last two weeks of pairs seen for the first time or after a long break.
   * Returns how many requests it took, at most `maxRequests`; the rest waits for the next call.
   */
  async catchUp(maxRequests) {
    const now = Math.floor(this.#now() / MINUTE) * MINUTE;
    let left = maxRequests;
    await this.#refreshReal();
    for (const { symbol } of this.#pairs()) {
      const walk = this.#walks.get(symbol);
      const from = walk?.until ?? now - LONGEST - DAY;
      if (walk && now - from < 2 * HOUR) continue; // the quotes at hand are about to close this gap
      const pages = Math.min(left, Math.ceil((now - 10 * MINUTE - from) / MINUTE / PAGE));
      if (pages < 1) break;
      left -= pages;
      const client = await this.#feed.client({ bulk: true });
      const to = Math.min(now - 10 * MINUTE, from + pages * PAGE * MINUTE);
      const candles = await downloadCandles(client, symbol, PERIODS.m1, from, to);
      if (!candles.length) this.#save(symbol, { last: null, price: null, near: 0, move: 0, ...walk, until: to }); // closed all the time
      else if (walk && candles.length < 20) this.#save(symbol, { ...walk, until: to });
      else this.#carryOn(symbol, candles);
    }
    return maxRequests - left;
  }

  /** What an option on this pair promises, or null while the walk of the pair is not known. See outlook(). */
  outlook(asset, duration, at = this.#now()) {
    const walk = this.#walks.get(asset.symbol);
    const price = this.#feed.last(asset.symbol)?.[1];
    if (!price || !walk?.last || this.#now() - walk.until > 10 * MINUTE) return null;
    const real = this.#realPrice(asset.symbol);
    if (real === undefined) return null; // the pair has a real price, but we do not know it yet
    const view = outlook(walk, { now: at, price, real, duration });
    const health = this.health().factor;
    return { ...view, back: view.back * health, chance: 0.5 + (view.chance - 0.5) * health, last: walk.last };
  }

  /** The state of a pair's walk, and its returns on record, the newest first. */
  walk(symbol) {
    const returns = [...this.#sql.exec('SELECT t, before, after, size FROM returns WHERE symbol = ? ORDER BY t DESC LIMIT 10', symbol)];
    return { ...this.#walks.get(symbol), returns };
  }

  /** How many pairs are followed already, out of how many. */
  progress() {
    const pairs = this.#pairs();
    return { known: pairs.filter(({ symbol }) => this.#walks.get(symbol)?.last).length, total: pairs.length };
  }

  /**
   * Does the broker still bring the prices back as often as the rule says? Should it stop, the factor falls within a few
   * days and the signals built on the rule fade away by themselves.
   */
  health() {
    const since = Math.floor(this.#now() / DAY) - HEALTH_DAYS;
    const [{ expected, seen }] = [...this.#sql.exec('SELECT COALESCE(SUM(expected), 0) AS expected, COALESCE(SUM(seen), 0) AS seen FROM return_days WHERE day > ?', since)];
    return { expected, seen, factor: Math.min(1, (seen + 8) / (expected + 8)) };
  }

  #pairs() { return this.#feed.active().filter(asset => asset.otc && asset.expiries.at(-1) >= SHORTEST_EXPIRY); }

  #carryOn(symbol, candles) {
    const known = this.#walks.get(symbol) ?? null;
    const { walk, returns } = follow(known, candles, t => this.#realPrice(symbol, t) ?? null);
    for (const { t, before, price, size } of returns) {
      this.#sql.exec('INSERT OR REPLACE INTO returns VALUES (?, ?, ?, ?, ?)', symbol, t, before, price, size);
      this.#log(`${symbol}: повернення до ринкової ціни ${before} → ${price}`);
    }
    this.#save(symbol, walk, returns.length > 0);
    return returns.length;
  }

  /** The state is written every half an hour: between two writes it can be worked out again from the stored candles. */
  #save(symbol, walk, now = false) {
    const before = this.#walks.get(symbol);
    this.#walks.set(symbol, walk);
    walk.saved = before?.saved ?? 0;
    if (!now && walk.until - walk.saved < 30 * MINUTE) return;
    walk.saved = walk.until;
    this.#sql.exec('INSERT OR REPLACE INTO walks VALUES (?, ?, ?, ?, ?, ?)', symbol, walk.last, walk.price, walk.near, walk.move, walk.until);
  }

  #count(expected, seen) {
    this.#sql.exec('INSERT INTO return_days VALUES (?, ?, ?) ON CONFLICT (day) DO UPDATE SET expected = expected + excluded.expected, seen = seen + excluded.seen', Math.floor(this.#now() / DAY), expected, seen);
  }

  /** Price of the same pair in the real market, null when it does not exist there, undefined while we do not know it. */
  #realPrice(symbol, t = Infinity) {
    const real = symbol.replace(/_otc$/, '');
    if (!this.#feed.assets.has(real)) return null;
    const [at, price] = this.#feed.last(real) ?? [];
    if (at > this.#now() - 5 * MINUTE && t > at - HOUR) return price;
    const candles = this.#real.get(real)?.candles ?? [];
    let i = candles.length - 1;
    while (i > 0 && candles[i].t + HOUR > t) i--;
    return candles[i]?.c;
  }

  /** The real prices move slowly compared with the walks, so their hours are enough, renewed once an hour. */
  async #refreshReal() {
    const now = this.#now();
    const stale = this.#pairs().map(({ symbol }) => symbol.replace(/_otc$/, ''))
      .filter(real => this.#feed.assets.has(real) && !(now - this.#real.get(real)?.at < HOUR)).slice(0, 20);
    if (!stale.length) return;
    const client = await this.#feed.client({ bulk: true });
    await Promise.allSettled(stale.map(async real => {
      const old = this.#real.get(real)?.candles ?? [];
      const from = old.length ? old.at(-1).t : now - LONGEST - 2 * DAY;
      const fresh = await downloadCandles(client, real, PERIODS.h1, from, now);
      const candles = [...old.filter(({ t }) => t < from && t > now - LONGEST - 3 * DAY), ...fresh];
      this.#real.set(real, { at: now, candles: candles.length ? candles : old });
    }));
  }
}
