// Keeps the state of every OTC pair's walk: when it last returned to the real price, and what that promises now.
// The state is carried on minute by minute and survives restarts; a gap is filled from the broker's history.

import { PERIODS, downloadCandles } from '../quotes/history.js';
import { LONGEST, follow, minutesOf, outlook, returnChance, sharpen } from './sync.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LOOK_BACK = 200; // earlier minutes that show what an ordinary move of the pair is
const NO_TICKS = 70 * MINUTE; // after this time without ticks the walk is carried on by candles, which see less
const PAGE = 150; // candles in one answer of the broker
const SHORT_PAGE = PAGE * PERIODS.s5 * 1000;
const SHORTEST_EXPIRY = 4 * 3600; // a return is rare: only pairs with options of four hours are worth following
const HEALTH_DAYS = 9;
const REAL_PAGES = 3; // requests for the hours of one real pair over two weeks

export class ReturnWatch {
  #sql; #feed; #recorder; #now; #log;
  #walks = new Map(); // symbol -> { last, price, near, move, until, close }, see sync.js
  #real = new Map(); // symbol of a real pair -> { at, candles }: its hours of the last two weeks
  #factor = 1; // see health()

  /**
   * @param {object} options
   * @param {Record<string, number[]>} [options.seed] walks known in advance:
   *   symbol -> [last, price, near, move, until, close]. It saves the first start two hours of downloads.
   */
  constructor({ sql, feed, recorder, seed = {}, now = Date.now, log = () => {} }) {
    this.#sql = sql;
    this.#feed = feed;
    this.#recorder = recorder;
    this.#now = now;
    this.#log = log;
    sql.exec('CREATE TABLE IF NOT EXISTS walks (symbol TEXT PRIMARY KEY, last INTEGER, price REAL, near INTEGER, move REAL, until INTEGER, close REAL) WITHOUT ROWID');
    sql.exec('CREATE TABLE IF NOT EXISTS returns (symbol TEXT, t INTEGER, before REAL, after REAL, size REAL, PRIMARY KEY (symbol, t)) WITHOUT ROWID');
    sql.exec('CREATE TABLE IF NOT EXISTS return_days (day INTEGER PRIMARY KEY, expected REAL, seen INTEGER)');
    for (const [symbol, [last, price, near, move, until, close]] of Object.entries(seed)) this.#walks.set(symbol, { last, price, near, move, until, close });
    for (const { symbol, ...walk } of sql.exec('SELECT * FROM walks')) {
      if (!(this.#walks.get(symbol)?.until > walk.until)) this.#walks.set(symbol, walk);
    }
    this.#factor = this.health().factor;
  }

  /** Every minute, right after the quotes have been refreshed: carries the walks on as far as the quotes at hand allow. */
  update() { this.#carryAllOn(this.#pairs().map(({ symbol }) => symbol)); }

  /** @param {object} [more] ticks of the time before those at hand: { ticks, from, until } */
  #carryAllOn(symbols, more = null) {
    let expected = 0, seen = 0;
    for (const symbol of symbols) {
      const before = this.#walks.get(symbol);
      if (!before) continue;
      const since = () => this.#walks.get(symbol).until - MINUTE;
      let returns = more ? this.#goThrough(symbol, more) : 0;
      returns += this.#goThrough(symbol, this.#feed.memory(symbol, since()));
      if (this.#walks.get(symbol).until === before.until) {
        returns += this.#goThrough(symbol, this.#recorder.recorded(symbol, since())) + this.#goThrough(symbol, this.#feed.memory(symbol, since()));
      }
      if (this.#now() - this.#walks.get(symbol).until > NO_TICKS) returns += this.#goThroughCandles(symbol);
      const { until } = this.#walks.get(symbol);
      if (until === before.until || before.last === null) continue;
      expected += returnChance(before, before.until, until - before.until);
      seen += returns;
    }
    if (!expected && !seen) return;
    this.#count(expected, seen);
    this.#factor = this.health().factor;
  }

  /**
   * Downloads what no quotes at hand can tell: the last two weeks of pairs seen for the first time or after a long break.
   * Returns how many requests it took, at most `maxRequests`; the rest waits for the next call.
   */
  async catchUp(maxRequests) {
    const now = Math.floor(this.#now() / MINUTE) * MINUTE;
    let left = maxRequests - await this.#refreshReal(maxRequests);
    for (const { symbol } of this.#pairs()) {
      const walk = this.#walks.get(symbol);
      const from = walk?.until ?? now - LONGEST - DAY;
      if (walk && now - from < 2 * HOUR) continue; // the quotes at hand are about to close this gap
      if (left < 2) break;
      // Half of the requests are kept for the closer look.
      const begin = from - MINUTE; // one known minute more: a return shows itself as a move from the minute before
      const pages = Math.min(Math.ceil(left / 2), Math.ceil((now - 10 * MINUTE - begin) / MINUTE / PAGE));
      left -= pages;
      const client = await this.#feed.client({ bulk: true });
      const to = Math.min(now - 10 * MINUTE, begin + pages * PAGE * MINUTE);
      const minutes = await downloadCandles(client, symbol, PERIODS.m1, begin, to);
      if (!minutes.length) { // closed all the time
        this.#save(symbol, { last: null, price: null, near: 0, move: 0, close: null, ...walk, until: to });
        continue;
      }
      const closer = await this.#lookCloser(client, symbol, minutes, left);
      left -= closer.requests;
      if (closer.minutes.length) this.#carryOn(symbol, closer.minutes, closer.minutes.length === minutes.length ? to : undefined);
    }
    return maxRequests - left;
  }

  /**
   * Where the price was so close to the real one that candles of a minute could have hidden a return, candles of five
   * seconds are asked. When the requests run out, the minutes after that are left for the next time.
   */
  async #lookCloser(client, symbol, minutes, maxRequests) {
    const starts = [];
    for (const t of follow(this.#walks.get(symbol) ?? null, minutes, this.#realPrices(symbol)).near) {
      if (!(t < starts.at(-1) + SHORT_PAGE)) starts.push(t);
    }
    const pages = await Promise.all(starts.slice(0, maxRequests).map(from => downloadCandles(client, symbol, PERIODS.s5, from, from + SHORT_PAGE)));
    const known = minutes.filter(({ t }) => !(t >= starts[maxRequests]));
    return { minutes: sharpen(known, pages.flat()), requests: pages.length };
  }

  /**
   * What an option on this pair promises, or null while the walk of the pair is not known. See outlook() in sync.js.
   * The quotes behind it may be up to two hours old (see `until`): before a signal the pair must be refreshed.
   */
  outlook(asset, duration, at = this.#now()) {
    const walk = this.#current(asset.symbol);
    if (!walk) return null;
    const real = this.#realPrice(asset.symbol);
    if (real === undefined) return null; // the pair has a real price, but we do not know it yet
    const view = outlook(walk, { now: at, price: walk.close, real, duration });
    return { ...view, back: view.back * this.#factor, chance: 0.5 + (view.chance - 0.5) * this.#factor, last: walk.last, until: walk.until, price: walk.close, real };
  }

  /** Brings one pair up to this minute, so that a return of a moment ago cannot be overlooked. */
  async refresh(symbol) {
    await this.#feed.refresh(symbol);
    const since = (this.#walks.get(symbol)?.until ?? 0) - MINUTE, { from } = this.#feed.memory(symbol);
    const more = from > since && this.#now() - since < 2 * HOUR ? { ticks: await this.#recorder.ticks(symbol, since, from + MINUTE), from: since, until: from + MINUTE } : null;
    this.#carryAllOn([symbol], more);
  }

  /** The state of a pair's walk, and its returns on record, the newest first. */
  walk(symbol) {
    const returns = [...this.#sql.exec('SELECT t, before, after, size FROM returns WHERE symbol = ? ORDER BY t DESC LIMIT 10', symbol)];
    return { ...this.#walks.get(symbol), returns };
  }

  /** How many pairs are followed up to the present, out of how many. */
  progress() {
    const pairs = this.#pairs();
    return { known: pairs.filter(({ symbol }) => this.#current(symbol)).length, total: pairs.length };
  }

  /** The walk of a pair, unless it is unknown or behind the time. */
  #current(symbol) {
    const walk = this.#walks.get(symbol);
    return walk?.last && this.#now() - walk.until <= 2 * HOUR ? walk : null;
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

  /** Carries the walk on by ticks, if they begin before it ends. Returns how many returns there were. */
  #goThrough(symbol, { ticks, from, until }) {
    const known = this.#walks.get(symbol).until;
    if (from > known || until < known + MINUTE) return 0;
    const minutes = minutesOf(ticks, { from: known, until });
    return minutes.length ? this.#carryOn(symbol, minutes) : 0;
  }

  #goThroughCandles(symbol) {
    const { until } = this.#walks.get(symbol);
    const candles = this.#recorder.storedCandles(symbol, PERIODS.m1, until)?.candles;
    return candles?.[0]?.t <= until && candles.at(-1).t >= until ? this.#carryOn(symbol, candles.filter(({ t }) => t >= until - LOOK_BACK * MINUTE)) : 0;
  }

  #carryOn(symbol, candles, until = 0) {
    const { walk, returns } = follow(this.#walks.get(symbol) ?? null, candles, this.#realPrices(symbol));
    walk.until = Math.max(walk.until, until);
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
    this.#sql.exec('INSERT OR REPLACE INTO walks VALUES (?, ?, ?, ?, ?, ?, ?)', symbol, walk.last, walk.price, walk.near, walk.move, walk.until, walk.close);
  }

  #count(expected, seen) {
    this.#sql.exec('INSERT INTO return_days VALUES (?, ?, ?) ON CONFLICT (day) DO UPDATE SET expected = expected + excluded.expected, seen = seen + excluded.seen', Math.floor(this.#now() / DAY), expected, seen);
  }

  #realPrices(symbol) { return t => this.#realPrice(symbol, t) ?? null; }

  /** Price of the same pair in the real market, null when it does not exist there, undefined while we do not know it. */
  #realPrice(symbol, t = Infinity) {
    const real = symbol.replace(/_otc$/, '');
    if (!this.#feed.assets.has(real)) return null;
    const [at, price] = this.#feed.last(real) ?? [];
    if (at > this.#now() - 5 * MINUTE && t > at - HOUR) return price;
    const hour = this.#real.get(real)?.candles.findLast(candle => candle.t <= t);
    return hour && hour.o + (hour.c - hour.o) * Math.min(1, (t - hour.t) / HOUR); // somewhere on the way from its open to its close
  }

  /**
   * The real prices move slowly compared with the walks, so their hours are enough, renewed once an hour.
   * Returns how many requests it took.
   */
  async #refreshReal(maxRequests) {
    const now = this.#now();
    const stale = this.#pairs().map(({ symbol }) => symbol.replace(/_otc$/, ''))
      .filter(real => this.#feed.assets.has(real) && !(now - this.#real.get(real)?.at < HOUR)).slice(0, Math.floor(maxRequests / REAL_PAGES));
    if (!stale.length) return 0;
    const client = await this.#feed.client({ bulk: true });
    await Promise.allSettled(stale.map(async real => {
      const old = this.#real.get(real)?.candles ?? [];
      const from = old.length ? old.at(-1).t : now - LONGEST - 2 * DAY;
      const fresh = await downloadCandles(client, real, PERIODS.h1, from, now);
      const candles = [...old.filter(({ t }) => t < from && t > now - LONGEST - 3 * DAY), ...fresh];
      this.#real.set(real, { at: now, candles: candles.length ? candles : old });
    }));
    return stale.length * REAL_PAGES;
  }
}
