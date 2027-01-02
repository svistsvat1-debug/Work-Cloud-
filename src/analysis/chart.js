// A chart for the setups: closed candles, everything the setups share (computed once and only when somebody asks),
// and the small words that the rules are written with.

import { adx, atr, ema, extreme, heikinAshi, macd, meanAndDeviation, parabolic, rsi, sma, stochastic, supertrend } from './series.js';
import { findGaps, findOrderBlocks, firstReturns, readStructure } from './structure.js';

const SWING = 3; // candles on each side of a swing point
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SERVER_SHIFT = 2 * HOUR; // the broker's day begins at 22:00 UTC
const RANGE_DAYS = 5; // days that tell how far the price usually goes in one

export class Chart {
  #atr; #rsi; #bands; #adx; #macd; #stochastic; #supertrend; #parabolic; #heikinAshi; #ichimoku; #middle; #structure; #gaps; #blocks; #levels; #days; #newYork; #mirror;
  #lines = new Map();
  constructor(series) { Object.assign(this, series); }
  get atr() { return this.#atr ??= atr(this); }
  get rsi() { return this.#rsi ??= rsi(this); }
  get bands() { return this.#bands ??= meanAndDeviation(this.c, 20); }
  get adx() { return this.#adx ??= adx(this); }
  get macd() { return this.#macd ??= macd(this); }
  get stochastic() { return this.#stochastic ??= stochastic(this); }
  get supertrend() { return this.#supertrend ??= supertrend(this); }
  get parabolic() { return this.#parabolic ??= parabolic(this); }
  get heikinAshi() { return this.#heikinAshi ??= heikinAshi(this); }
  get ichimoku() { return this.#ichimoku ??= ichimoku(this); }
  get middle() { return this.#middle ??= this.h.map((v, i) => (v + this.l[i]) / 2); }
  get structure() { return this.#structure ??= readStructure(this, SWING); }
  get gaps() { return this.#gaps ??= followed(this, findGaps(this, this.atr), 100); }
  get blocks() { return this.#blocks ??= followed(this, findOrderBlocks(this, this.structure.legs, this.atr), 200); }
  get levels() { return this.#levels ??= readLevels(this); }
  get days() { return this.#days ??= readDays(this); }
  get newYork() { return this.#newYork ??= newYorkTime(this); }
  /** The same chart upside down: its rises are the falls of this one. */
  get mirror() {
    return this.#mirror ??= new Chart({ n: this.n, t: this.t, o: this.o.map(v => -v), h: this.l.map(v => -v), l: this.h.map(v => -v), c: this.c.map(v => -v) });
  }
  // Lines with a period. Take them once, before going through the candles.
  ema(period) { return this.#line(`ema${period}`, () => ema(this.c, period)); }
  sma(period) { return this.#line(`sma${period}`, () => sma(this.c, period)); }
  /** The highest high and the lowest low of the last `period` candles, this one included. */
  top(period) { return this.#line(`top${period}`, () => extreme(this.h, period, 1)); }
  bottom(period) { return this.#line(`bottom${period}`, () => extreme(this.l, period, -1)); }
  #line(key, compute) {
    if (!this.#lines.has(key)) this.#lines.set(key, compute());
    return this.#lines.get(key);
  }
}

/** Price zones together with what happened when the price came back to them, see firstReturns(). */
const followed = (x, zones, maxAge) => ({ zones, ...firstReturns(x, zones, maxAge) });

/** Calls `rule(i)` for every candle from `first` on. */
export function each(chart, first, rule) {
  const out = new Int8Array(chart.n);
  for (let i = first; i < chart.n; i++) out[i] = rule(i) || 0;
  return out;
}

/**
 * For a rule that is written only for a rise: a fall is the same thing on the chart upside down.
 * @param {number} first the first candle with enough history
 * @param {(x: Chart) => (i: number) => boolean} make gets the chart and returns the rule; it is asked about the candles one after another
 */
export const both = (first, make) => chart => {
  const up = make(chart), down = make(chart.mirror);
  return each(chart, first, i => (up(i) ? 1 : 0) - (down(i) ? 1 : 0));
};

export const sign = x => (x > 0 ? 1 : x < 0 ? -1 : 0);
export const body = ({ o, c }, i) => c[i] - o[i];
export const colour = (x, i) => sign(body(x, i));
/** Direction of the move that led to candle i, when it was noticeable. */
export const before = (x, i, candles = 4) => (Math.abs(x.c[i - 1] - x.o[i - candles]) > x.atr[i] ? sign(x.c[i - 1] - x.o[i - candles]) : 0);
/** A level that the close crosses for the first time. */
export const crosses = (x, i, level, side) => side * (x.c[i] - level) > 0 && side * (x.c[i - 1] - level) <= 0;
/** One line has just gone above another. */
export const over = (a, b, i) => a[i] > b[i] && a[i - 1] <= b[i - 1];

/** The candle touched the price level and closed on the side it came from: 1 a support held, -1 a resistance held. */
export function rejects({ h, l, c }, i, level, tolerance) {
  if (c[i - 1] > level + tolerance && l[i] <= level + tolerance && l[i] >= level - 2 * tolerance && c[i] > level + tolerance) return 1;
  if (c[i - 1] < level - tolerance && h[i] >= level - tolerance && h[i] <= level + 2 * tolerance && c[i] < level - tolerance) return -1;
  return 0;
}

/**
 * The last swings known at a candle: { highs, lows, fresh }, both lists newest first, `fresh` is the side of a swing that
 * has become known right now. Ask about the candles one after another.
 */
export function swingsOf({ structure: { swings } }) {
  const known = { highs: [], lows: [], fresh: 0 };
  let next = 0;
  return i => {
    known.fresh = 0;
    for (; next < swings.length && swings[next].known <= i; next++) {
      const list = swings[next].side > 0 ? known.highs : known.lows;
      list.unshift(swings[next]);
      if (list.length > 4) list.pop();
      known.fresh ||= swings[next].side;
    }
    return known;
  };
}

/** The same, for a rule about both directions at once: `rule(i, highs, lows, fresh)`. */
export function withSwings(x, rule) {
  const known = swingsOf(x);
  return each(x, 1, i => {
    const { highs, lows, fresh } = known(i);
    return rule(i, highs, lows, fresh);
  });
}

const TURNS = 7;
/**
 * The swings put into one zigzag where a low always follows a high: { points, fresh }, points newest first. Of several
 * highs in a row only the highest stays, so the newest point may still move. Ask about the candles one after another.
 */
export function turnsOf({ structure: { swings } }) {
  const known = { points: [], fresh: false };
  const add = swing => {
    const [last] = known.points;
    if (last?.side !== swing.side) known.points.unshift(swing);
    else if (swing.side * (swing.price - last.price) > 0) known.points[0] = swing;
    else return;
    if (known.points.length > TURNS) known.points.pop();
    known.fresh = true;
  };
  let next = 0;
  return i => {
    known.fresh = false;
    while (next < swings.length && swings[next].known <= i) {
      const one = swings[next++], other = swings[next]?.at === one.at ? swings[next++] : null; // a candle can be both a high and a low
      const order = other && known.points[0]?.side === one.side ? [other, one] : [one, other];
      for (const swing of order) if (swing) add(swing);
    }
    return known;
  };
}

/** Distance between round numbers: 1 or 5 and zeros, as large as the price can go in some forty candles. */
export function roundStep(x, i) {
  const reach = 40 * x.atr[i], power = 10 ** Math.floor(Math.log10(reach));
  return reach >= 5 * power ? 5 * power : power;
}

/** Price of the line through two swings at candle i. */
export const lineAt = (older, newer, i) => newer.price + (newer.price - older.price) / (newer.at - older.at) * (i - newer.at);

/** Support and resistance: prices where at least three swings of the last 300 candles turned around. */
function readLevels(x) {
  const { n, h, l, c, atr: range, structure: { swings } } = x;
  const bounce = new Int8Array(n), broken = new Int8Array(n), retest = new Int8Array(n);
  let recent = [], crossed = [];
  for (let i = 1, next = 0; i < n; i++) {
    for (; next < swings.length && swings[next].known <= i; next++) recent.push(swings[next]);
    if (recent.length && i - recent[0].at > 300) recent = recent.filter(swing => i - swing.at <= 300);
    const tolerance = 0.2 * range[i];
    if (!(tolerance > 0)) continue;
    const near = price => {
      let touches = 0, sum = 0;
      for (const swing of recent) if (Math.abs(swing.price - price) <= 2 * tolerance) { touches++; sum += swing.price; }
      return touches >= 3 ? sum / touches : NaN;
    };
    const support = near(l[i]), resistance = near(h[i]);
    bounce[i] = (rejects(x, i, support, tolerance) === 1) - (rejects(x, i, resistance, tolerance) === -1); // both at once say nothing
    const passed = near((c[i] + c[i - 1]) / 2);
    const side = Math.abs(c[i] - c[i - 1]) > range[i] ? sign(c[i] - c[i - 1]) : 0;
    if (side && side * (c[i] - passed) > tolerance && side * (c[i - 1] - passed) < 0) {
      broken[i] = side;
      crossed.push({ level: passed, side, at: i });
    }
    crossed = crossed.filter(({ level, side: way, at }) => {
      if (i - at > 30) return false;
      if (i - at < 3) return true;
      const held = rejects(x, i, level, tolerance);
      if (held) retest[i] = held === way ? way : retest[i];
      return !held && way * (c[i] - level) > -tolerance;
    });
  }
  return { bounce, broken, retest };
}

/**
 * Support and resistance for the eye: below and above the price, the level near which the most swings of the last
 * 300 candles turned around. A level where the price is standing right now is left out.
 */
export function strongestLevels({ n, c, atr: range, structure: { swings } }) {
  const last = n - 1, near = 0.4 * range[last];
  const recent = swings.filter(({ at }) => last - at <= 300).map(({ price }) => price);
  const levels = recent.map(price => recent.filter(other => Math.abs(other - price) <= near)).filter(({ length }) => length >= 3)
    .map(same => ({ touches: same.length, price: same.reduce((sum, x) => sum + x, 0) / same.length }));
  const strongest = side => levels.filter(({ price }) => side * (price - c[last]) > range[last] && side * (price - c[last]) < 12 * range[last]).sort((a, b) => b.touches - a.touches || side * (a.price - b.price))[0]?.price;
  return [strongest(-1), strongest(1)].filter(Number.isFinite);
}

/**
 * The days of the broker, for every candle: `high`, `low`, `close` and `begin`, the open, of the previous one, `open`, `top` and `bottom` of
 * today so far, and `range`, how far the price went on average in the last days; NaN where the candles do not reach back.
 * `start`: the candle with which today began, 0 when it is not on the chart.
 */
function readDays({ n, t, o, h, l, c }) {
  const empty = () => new Float64Array(n).fill(NaN);
  const days = { high: empty(), low: empty(), close: empty(), begin: empty(), open: empty(), top: empty(), bottom: empty(), range: empty(), start: new Int32Array(n) };
  let day = null, start = 0, top = NaN, bottom = NaN, whole = false, previous = null, ranges = [];
  for (let i = 0; i < n; i++) {
    const today = Math.floor((t[i] + SERVER_SHIFT) / DAY);
    if (today !== day) {
      if (day !== null && whole) {
        previous = { top, bottom, last: c[i - 1], first: o[start] };
        ranges = [...ranges, top - bottom].slice(-RANGE_DAYS);
      }
      whole = day !== null; // the first day in the series may have begun earlier
      day = today;
      [start, top, bottom] = [i, h[i], l[i]];
    } else {
      top = Math.max(top, h[i]);
      bottom = Math.min(bottom, l[i]);
    }
    if (whole) [days.start[i], days.open[i], days.top[i], days.bottom[i]] = [start, o[start], top, bottom];
    if (previous) [days.high[i], days.low[i], days.close[i], days.begin[i], days.range[i]] = [previous.top, previous.bottom, previous.last, previous.first, ranges.reduce((sum, x) => sum + x, 0) / ranges.length];
  }
  return days;
}

/** The clock of New York, by which the currency market lives: `minute` of the day and `day`, a number, for every candle. */
function newYorkTime({ n, t }) {
  const minute = new Int16Array(n), day = new Int32Array(n);
  let from = 0, to = 0, until = -Infinity; // summer time of the year and the end of the year
  for (let i = 0; i < n; i++) {
    if (t[i] >= until) {
      const year = new Date(t[i]).getUTCFullYear();
      const sunday = (month, which) => { const first = Date.UTC(year, month, 1); return first + ((7 - new Date(first).getUTCDay()) % 7 + 7 * (which - 1)) * DAY; };
      [from, to, until] = [sunday(2, 2) + 7 * HOUR, sunday(10, 1) + 6 * HOUR, Date.UTC(year + 1, 0, 1)];
    }
    const local = t[i] - (t[i] >= from && t[i] < to ? 4 : 5) * HOUR;
    day[i] = Math.floor(local / DAY);
    minute[i] = (local - day[i] * DAY) / MINUTE;
  }
  return { minute, day };
}

function ichimoku({ h, l }) {
  const middle = period => { const top = extreme(h, period, 1), bottom = extreme(l, period, -1); return top.map((v, i) => (v + bottom[i]) / 2); };
  return { quick: middle(9), base: middle(26), slow: middle(52) };
}

/** First touch of a share of the last impulse: the candle dips to the level and closes back in the direction of the impulse. */
export function retracement(x, share) {
  const { n, h, l, c, o, structure: { legs } } = x;
  const out = new Int8Array(n);
  let leg = null, far = 0;
  for (let i = 0, next = 0; i < n; i++) {
    if (leg) {
      const { side, start } = leg;
      const level = far - share * (far - start);
      const reached = side > 0 ? l[i] <= level : h[i] >= level;
      if (side * ((side > 0 ? l[i] : h[i]) - start) <= 0) leg = null; // the whole impulse has been taken back
      else if (reached && side * (c[i] - level) > 0 && side * (c[i] - o[i]) > 0) { out[i] = side; leg = null; }
      else if (!reached) far = side > 0 ? Math.max(far, h[i]) : Math.min(far, l[i]);
    }
    for (; next < legs.length && legs[next].known <= i; next++) {
      const { side, from, to } = legs[next];
      const start = side > 0 ? l[from] : h[from];
      far = side > 0 ? h[to] : l[to];
      leg = Math.abs(far - start) > 2 * x.atr[i] ? { side, start } : null;
    }
  }
  return out;
}
