// The setups the bot knows. Each one reads closed candles and answers for every candle: 1 the price should go up,
// -1 it should go down, 0 nothing to say. The rules in words, their sources and how they really performed
// on the quotes of Pocket Option are in the knowledge base (src/knowledge).

import {
  adx, atr, cci, demarker, ema, extreme, heikinAshi, macd, meanAndDeviation, parabolic, rsi, sma, stochastic, supertrend, vortex,
} from './series.js';
import { findGaps, findOrderBlocks, firstReturns, readStructure } from './structure.js';

const SWING = 3; // candles on each side of a swing point
const DAY = 86_400_000;
const SERVER_SHIFT = 7_200_000; // the broker's day begins at 22:00 UTC

/** Everything the setups share, computed once for a series and only when somebody asks. */
export class Chart {
  #cache = new Map();
  constructor(series) { Object.assign(this, series); }
  #once(key, compute) {
    if (!this.#cache.has(key)) this.#cache.set(key, compute());
    return this.#cache.get(key);
  }
  get atr() { return this.#once('atr', () => atr(this)); }
  get rsi() { return this.#once('rsi', () => rsi(this)); }
  get bands() { return this.#once('bands', () => meanAndDeviation(this.c, 20)); }
  get adx() { return this.#once('adx', () => adx(this)); }
  get structure() { return this.#once('structure', () => readStructure(this, SWING)); }
  get gaps() { return this.#once('gaps', () => firstReturns(this, findGaps(this, this.atr), 100)); }
  get blocks() { return this.#once('blocks', () => firstReturns(this, findOrderBlocks(this, this.structure.legs, this.atr), 200)); }
  get levels() { return this.#once('levels', () => readLevels(this)); }
  get days() { return this.#once('days', () => previousDays(this)); }
  ema(period) { return this.#once(`ema${period}`, () => ema(this.c, period)); }
}

/** Calls `rule(i)` for every candle from `first` on. */
function each(chart, first, rule) {
  const out = new Int8Array(chart.n);
  for (let i = first; i < chart.n; i++) out[i] = rule(i) || 0;
  return out;
}

const sign = x => (x > 0 ? 1 : x < 0 ? -1 : 0);
const body = ({ o, c }, i) => c[i] - o[i];
const colour = (x, i) => sign(body(x, i));
/** Direction of the move that led to candle i, when it was noticeable. */
const before = (x, i, candles = 4) => (Math.abs(x.c[i - 1] - x.o[i - candles]) > x.atr[i] ? sign(x.c[i - 1] - x.o[i - candles]) : 0);

/** The candle touched the price level and closed on the side it came from: 1 a support held, -1 a resistance held. */
function rejects({ h, l, c }, i, level, tolerance) {
  if (c[i - 1] > level + tolerance && l[i] <= level + tolerance && l[i] >= level - 2 * tolerance && c[i] > level + tolerance) return 1;
  if (c[i - 1] < level - tolerance && h[i] >= level - tolerance && h[i] <= level + 2 * tolerance && c[i] < level - tolerance) return -1;
  return 0;
}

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

/** High, low and close of the previous day of the broker, for every candle; NaN during the first day. */
function previousDays({ n, t, h, l, c }) {
  const high = new Float64Array(n).fill(NaN), low = new Float64Array(n).fill(NaN), close = new Float64Array(n).fill(NaN);
  let day = null, top = NaN, bottom = NaN, whole = false, previous = null;
  for (let i = 0; i < n; i++) {
    const today = Math.floor((t[i] + SERVER_SHIFT) / DAY);
    if (today !== day) {
      if (day !== null && whole) previous = { top, bottom, last: c[i - 1] };
      whole = day !== null; // the first day in the series may have begun earlier
      day = today;
      top = h[i];
      bottom = l[i];
    } else {
      top = Math.max(top, h[i]);
      bottom = Math.min(bottom, l[i]);
    }
    if (previous) [high[i], low[i], close[i]] = [previous.top, previous.bottom, previous.last];
  }
  return { high, low, close };
}

/** First touch of a share of the last impulse: the candle dips to the level and closes back in the direction of the impulse. */
function retracement(x, share) {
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

/** The last swings known at every candle, handed to `rule(i, highs, lows)`; both lists newest first. */
function withSwings(x, rule) {
  const { swings } = x.structure;
  const out = new Int8Array(x.n);
  const highs = [], lows = [];
  for (let i = 1, next = 0; i < x.n; i++) {
    let fresh = 0;
    for (; next < swings.length && swings[next].known <= i; next++) {
      const list = swings[next].side > 0 ? highs : lows;
      list.unshift(swings[next]);
      if (list.length > 4) list.pop();
      fresh ||= swings[next].side;
    }
    out[i] = rule(i, highs, lows, fresh) || 0;
  }
  return out;
}

/** A level that the close crosses for the first time. */
const crosses = (x, i, level, side) => side * (x.c[i] - level) > 0 && side * (x.c[i - 1] - level) <= 0;

export const SETUPS = [
  // Smart Money
  { id: 'bos', family: 'smc', find: x => x.structure.bos },
  { id: 'choch', family: 'smc', find: x => x.structure.choch },
  { id: 'sweep', family: 'smc', find: x => x.structure.sweep },
  {
    id: 'equalSweep', family: 'smc', find: x => withSwings(x, (i, highs, lows) => {
      const close = 0.15 * x.atr[i];
      const pool = (list, side) => list.length > 1 && Math.abs(list[0].price - list[1].price) < close && x.structure.sweep[i] === -side;
      return pool(highs, 1) ? -1 : pool(lows, -1) ? 1 : 0;
    }),
  },
  { id: 'orderBlock', family: 'smc', find: x => x.blocks.hold },
  { id: 'breaker', family: 'smc', find: x => x.blocks.fail },
  { id: 'fvg', family: 'smc', find: x => x.gaps.hold },
  { id: 'inverseFvg', family: 'smc', find: x => x.gaps.fail },
  {
    id: 'sweepChoch', family: 'smc', find: x => {
      const { sweep, choch } = x.structure;
      let side = 0, at = -Infinity;
      return each(x, 0, i => {
        if (sweep[i]) [side, at] = [sweep[i], i];
        return choch[i] && choch[i] === side && i - at <= 15 ? side : 0;
      });
    },
  },
  {
    id: 'discount', family: 'smc', find: x => each(x, 30, i => {
      const { trend, high, low } = x.structure;
      const place = (x.c[i] - low[i]) / (high[i] - low[i]);
      const turned = colour(x, i) === trend[i] && colour(x, i - 1) === -trend[i];
      return turned && high[i] > low[i] && (trend[i] > 0 ? place < 0.35 && place > 0 : place > 0.65 && place < 1) ? trend[i] : 0;
    }),
  },
  // Levels
  { id: 'levelBounce', family: 'levels', find: x => x.levels.bounce },
  { id: 'levelBreak', family: 'levels', find: x => x.levels.broken },
  { id: 'levelRetest', family: 'levels', find: x => x.levels.retest },
  {
    id: 'roundNumber', family: 'levels', find: x => each(x, 30, i => {
      const reach = 40 * x.atr[i];
      const power = 10 ** Math.floor(Math.log10(reach));
      const step = reach >= 5 * power ? 5 * power : power;
      return rejects(x, i, Math.round((x.c[i] > x.c[i - 1] ? x.h[i] : x.l[i]) / step) * step, 0.1 * x.atr[i]);
    }),
  },
  { id: 'yesterday', family: 'levels', find: x => each(x, 30, i => rejects(x, i, x.days.high[i], 0.2 * x.atr[i]) || rejects(x, i, x.days.low[i], 0.2 * x.atr[i])) },
  {
    id: 'pivotPoint', family: 'levels', find: x => each(x, 30, i => {
      const { high, low, close } = x.days;
      const middle = (high[i] + low[i] + close[i]) / 3;
      for (const level of [middle, 2 * middle - low[i], 2 * middle - high[i]]) {
        const held = rejects(x, i, level, 0.2 * x.atr[i]);
        if (held) return held;
      }
      return 0;
    }),
  },
  // Fibonacci
  { id: 'fib38', family: 'fibonacci', find: x => retracement(x, 0.382) },
  { id: 'fib50', family: 'fibonacci', find: x => retracement(x, 0.5) },
  { id: 'fib62', family: 'fibonacci', find: x => retracement(x, 0.618) },
  { id: 'fib79', family: 'fibonacci', find: x => retracement(x, 0.786) },
  {
    id: 'fibTarget', family: 'fibonacci', find: x => withSwings(x, (i, highs, lows) => {
      // The third leg has grown to 161.8% of the first one: the move is usually considered complete.
      const end = (near, far, side) => near.length > 1 && far.length > 0 && far[0].at > near[1].at && far[0].at < near[0].at
        && crosses(x, i, near[0].price + 1.618 * (far[0].price - near[1].price), side);
      return end(lows, highs, 1) ? -1 : end(highs, lows, -1) ? 1 : 0;
    }),
  },
  // Trend
  {
    id: 'emaPullback', family: 'trend', find: x => {
      const fast = x.ema(20), middle = x.ema(50), slow = x.ema(200);
      return each(x, 200, i => {
        const side = fast[i] > middle[i] && middle[i] > slow[i] ? 1 : fast[i] < middle[i] && middle[i] < slow[i] ? -1 : 0;
        return side && side * ((side > 0 ? x.l[i] : x.h[i]) - fast[i]) <= 0 && side * (x.c[i] - fast[i]) > 0 && colour(x, i) === side ? side : 0;
      });
    },
  },
  {
    id: 'emaCross', family: 'trend', find: x => {
      const fast = x.ema(9), slow = x.ema(21);
      return each(x, 22, i => (sign(fast[i] - slow[i]) !== sign(fast[i - 1] - slow[i - 1]) ? sign(fast[i] - slow[i]) : 0));
    },
  },
  {
    id: 'adxTrend', family: 'trend', find: x => {
      const { strength, up, down } = x.adx;
      return each(x, 30, i => (strength[i] > 25 && strength[i - 1] <= 25 ? sign(up[i] - down[i]) : 0));
    },
  },
  {
    id: 'donchian', family: 'trend', find: x => {
      const top = extreme(x.h, 20, 1), bottom = extreme(x.l, 20, -1);
      return each(x, 22, i => (x.c[i] > top[i - 1] && x.c[i - 1] <= top[i - 2] ? 1 : x.c[i] < bottom[i - 1] && x.c[i - 1] >= bottom[i - 2] ? -1 : 0));
    },
  },
  {
    id: 'supertrend', family: 'trend', find: x => {
      const side = supertrend(x);
      return each(x, 20, i => (side[i] !== side[i - 1] ? side[i] : 0));
    },
  },
  {
    id: 'parabolic', family: 'trend', find: x => {
      const side = parabolic(x);
      return each(x, 20, i => (side[i] !== side[i - 1] ? side[i] : 0));
    },
  },
  {
    id: 'macdCross', family: 'trend', find: x => {
      const { line, signal } = macd(x);
      return each(x, 40, i => {
        const side = sign(line[i] - signal[i]);
        return side !== sign(line[i - 1] - signal[i - 1]) && side * line[i] < 0 ? side : 0; // up only from below zero
      });
    },
  },
  {
    id: 'ichimoku', family: 'trend', find: x => {
      const middle = period => { const a = extreme(x.h, period, 1), b = extreme(x.l, period, -1); return a.map((v, i) => (v + b[i]) / 2); };
      const quick = middle(9), base = middle(26), slow = middle(52);
      return each(x, 80, i => {
        const side = sign(quick[i] - base[i]);
        if (!side || side === sign(quick[i - 1] - base[i - 1])) return 0;
        const cloud = [(quick[i - 26] + base[i - 26]) / 2, slow[i - 26]];
        return cloud.every(edge => side * (x.c[i] - edge) > 0) ? side : 0;
      });
    },
  },
  // Oscillators and bands
  { id: 'rsiReturn', family: 'oscillators', find: x => each(x, 16, i => (x.rsi[i - 1] < 30 && x.rsi[i] >= 30 ? 1 : x.rsi[i - 1] > 70 && x.rsi[i] <= 70 ? -1 : 0)) },
  {
    id: 'rsi2', family: 'oscillators', find: x => {
      const quick = rsi(x, 2);
      return each(x, 10, i => (quick[i] < 5 && quick[i - 1] >= 5 ? 1 : quick[i] > 95 && quick[i - 1] <= 95 ? -1 : 0));
    },
  },
  {
    id: 'stochastic', family: 'oscillators', find: x => {
      const { k, d } = stochastic(x);
      return each(x, 22, i => (k[i] > d[i] && k[i - 1] <= d[i - 1] && k[i - 1] < 20 ? 1 : k[i] < d[i] && k[i - 1] >= d[i - 1] && k[i - 1] > 80 ? -1 : 0));
    },
  },
  {
    id: 'cci', family: 'oscillators', find: x => {
      const value = cci(x);
      return each(x, 22, i => (value[i - 1] < -100 && value[i] >= -100 ? 1 : value[i - 1] > 100 && value[i] <= 100 ? -1 : 0));
    },
  },
  {
    id: 'bandReturn', family: 'oscillators', find: x => {
      const { mean, deviation } = x.bands;
      const outside = i => (x.c[i] > mean[i] + 2 * deviation[i] ? 1 : x.c[i] < mean[i] - 2 * deviation[i] ? -1 : 0);
      return each(x, 21, i => (outside(i - 1) && !outside(i) ? -outside(i - 1) : 0));
    },
  },
  {
    id: 'bandBreak', family: 'oscillators', find: x => {
      const { mean, deviation } = x.bands;
      const narrowest = extreme(deviation.map(v => (Number.isNaN(v) ? Infinity : v)), 100, -1);
      return each(x, 121, i => (deviation[i - 1] < 1.25 * narrowest[i - 1] && Math.abs(x.c[i] - mean[i]) > 2 * deviation[i] ? sign(x.c[i] - mean[i]) : 0));
    },
  },
  {
    id: 'divergence', family: 'oscillators', find: x => withSwings(x, (i, highs, lows, fresh) => {
      const [a, b] = fresh > 0 ? highs : lows;
      if (!fresh || !b || a.at - b.at > 60) return 0;
      const higher = fresh * (a.price - b.price) > 0, weaker = fresh * (x.rsi[a.at] - x.rsi[b.at]) < -3;
      return higher && weaker && fresh * (x.rsi[b.at] - 50) > 10 ? -fresh : 0;
    }),
  },
  // Candles
  {
    id: 'pinBar', family: 'candles', find: x => each(x, 20, i => {
      const size = x.h[i] - x.l[i], b = Math.abs(body(x, i));
      const up = x.h[i] - Math.max(x.o[i], x.c[i]), down = Math.min(x.o[i], x.c[i]) - x.l[i];
      if (size < 0.8 * x.atr[i]) return 0;
      if (down > 2 * b && down > 0.6 * size && before(x, i) < 0) return 1;
      return up > 2 * b && up > 0.6 * size && before(x, i) > 0 ? -1 : 0;
    }),
  },
  {
    id: 'engulfing', family: 'candles', find: x => each(x, 20, i => {
      const side = colour(x, i);
      return side && colour(x, i - 1) === -side && Math.abs(body(x, i)) > 0.6 * x.atr[i] && side * (x.c[i] - x.o[i - 1]) > 0
        && side * (x.o[i] - x.c[i - 1]) <= 0.05 * x.atr[i] && before(x, i) === -side ? side : 0;
    }),
  },
  {
    id: 'star', family: 'candles', find: x => each(x, 20, i => {
      const side = colour(x, i);
      const big = k => Math.abs(body(x, k)) > 0.7 * x.atr[i];
      return side && big(i) && big(i - 2) && colour(x, i - 2) === -side && Math.abs(body(x, i - 1)) < 0.3 * x.atr[i]
        && side * (x.c[i] - (x.o[i - 2] + x.c[i - 2]) / 2) > 0 ? side : 0;
    }),
  },
  {
    id: 'soldiers', family: 'candles', find: x => each(x, 20, i => {
      const side = colour(x, i);
      const strong = k => colour(x, k) === side && Math.abs(body(x, k)) > 0.5 * x.atr[i];
      return side && strong(i) && strong(i - 1) && strong(i - 2) && colour(x, i - 3) !== side ? side : 0;
    }),
  },
  {
    id: 'insideBar', family: 'candles', find: x => each(x, 20, i => {
      const inside = x.h[i - 1] < x.h[i - 2] && x.l[i - 1] > x.l[i - 2] && x.h[i - 2] - x.l[i - 2] > x.atr[i];
      return inside ? (x.c[i] > x.h[i - 2] ? 1 : x.c[i] < x.l[i - 2] ? -1 : 0) : 0;
    }),
  },
  {
    id: 'doji', family: 'candles', find: x => each(x, 20, i => {
      const size = x.h[i] - x.l[i], side = colour(x, i - 1);
      return size > 0.8 * x.atr[i] && Math.abs(body(x, i)) < 0.1 * size && side && colour(x, i - 2) === side && colour(x, i - 3) === side ? -side : 0;
    }),
  },
  {
    id: 'tweezer', family: 'candles', find: x => each(x, 20, i => {
      const side = colour(x, i), edge = side > 0 ? x.l : x.h;
      return side && colour(x, i - 1) === -side && Math.abs(edge[i] - edge[i - 1]) < 0.05 * x.atr[i] && before(x, i) === -side ? side : 0;
    }),
  },
  { id: 'impulse', family: 'candles', find: x => each(x, 20, i => (Math.abs(body(x, i)) > 2 * x.atr[i - 1] ? colour(x, i) : 0)) },
  {
    id: 'streak', family: 'candles', find: x => {
      let length = 0;
      return each(x, 1, i => {
        length = colour(x, i) && colour(x, i) === colour(x, i - 1) ? length + 1 : 1;
        return length === 5 ? -colour(x, i) : 0;
      });
    },
  },
  // Chart figures
  {
    id: 'doubleTop', family: 'figures', find: x => withSwings(x, (i, highs, lows) => {
      const figure = (peaks, [neck], side) => peaks.length > 1 && neck && neck.at < peaks[0].at && neck.at > peaks[1].at
        && Math.abs(peaks[0].price - peaks[1].price) < 0.5 * x.atr[i] && side * (peaks[0].price - neck.price) > 2 * x.atr[i] && crosses(x, i, neck.price, -side);
      return figure(highs, lows, 1) ? -1 : figure(lows, highs, -1) ? 1 : 0;
    }),
  },
  {
    id: 'headShoulders', family: 'figures', find: x => withSwings(x, (i, highs, lows) => {
      const figure = ([right, head, left], [a, b], side) => {
        if (!left || !b || !(b.at > left.at && b.at < head.at && a.at > head.at && a.at < right.at)) return false;
        const shoulders = Math.abs(right.price - left.price) < x.atr[i] && side * (head.price - Math.max(side * right.price, side * left.price) * side) > 0.7 * x.atr[i];
        return shoulders && crosses(x, i, side > 0 ? Math.min(a.price, b.price) : Math.max(a.price, b.price), -side);
      };
      return figure(highs, lows, 1) ? -1 : figure(lows, highs, -1) ? 1 : 0;
    }),
  },
  {
    id: 'triangle', family: 'figures', find: x => withSwings(x, (i, highs, lows) => {
      if (highs.length < 2 || lows.length < 2 || highs[0].price >= highs[1].price || lows[0].price <= lows[1].price) return 0;
      return crosses(x, i, highs[0].price, 1) ? 1 : crosses(x, i, lows[0].price, -1) ? -1 : 0;
    }),
  },
  {
    id: 'flag', family: 'figures', find: x => {
      let pole = null;
      return each(x, 20, i => {
        const move = x.c[i] - x.o[i - 4];
        if (Math.abs(move) > 3.5 * x.atr[i - 5]) {
          const side = sign(move);
          pole = { side, at: i, top: side > 0 ? x.h[i] : x.l[i], start: x.o[i - 4] };
          return 0;
        }
        if (!pole) return 0;
        const { side, at, top, start } = pole;
        const age = i - at, deep = side * (x.c[i] - (top + start) / 2) < 0;
        if (age > 15 || deep) { pole = null; return 0; }
        if (side * (x.c[i] - top) > 0) { pole = null; return age >= 3 ? side : 0; }
        return 0;
      });
    },
  },
  // Popular strategies from YouTube, exactly as their authors describe them
  {
    id: 'ytTwoCandles', family: 'youtube', find: x => each(x, 20, i => {
      // A big candle and then one of the opposite colour: trade with the second one. Not after five of one colour.
      const side = colour(x, i), trigger = i - 1;
      const size = Math.abs(body(x, trigger)), wicks = x.h[trigger] - x.l[trigger] - size;
      const biggest = [2, 3, 4, 5].every(k => Math.abs(body(x, i - k)) < size);
      const run = [1, 2, 3, 4, 5].every(k => colour(x, i - k) === -side);
      return side && colour(x, trigger) === -side && biggest && !run && wicks < size && size > 0.8 * x.atr[i] && Math.abs(body(x, i)) > 0.2 * x.atr[i] ? side : 0;
    }),
  },
  {
    id: 'ytEnvelopes', family: 'youtube', find: x => {
      const middle = sma(x.c, 10), { k, d } = stochastic(x, 5, 3, 3);
      return each(x, 20, i => {
        const width = 0.0005 * middle[i];
        if (x.l[i] < middle[i] - width && k[i] < 20 && k[i] > d[i]) return 1;
        return x.h[i] > middle[i] + width && k[i] > 80 && k[i] < d[i] ? -1 : 0;
      });
    },
  },
  {
    id: 'ytBandsRsi', family: 'youtube', find: x => {
      // "Reverse logic": outside the band with an extreme RSI the move is expected to go on.
      const { mean, deviation } = meanAndDeviation(x.c, 14), quick = rsi(x, 7);
      return each(x, 20, i => (x.c[i] > mean[i] + 2 * deviation[i] && quick[i] > 70 ? 1 : x.c[i] < mean[i] - 2 * deviation[i] && quick[i] < 30 ? -1 : 0));
    },
  },
  {
    id: 'ytCrossFractal', family: 'youtube', find: x => {
      const fast = x.ema(5), slow = x.ema(13), calm = rsi(x, 20);
      let fractal = 0, at = -Infinity;
      return each(x, 30, i => {
        const k = i - 2;
        if (x.l[k] < Math.min(x.l[k - 1], x.l[k - 2], x.l[k + 1], x.l[k + 2])) [fractal, at] = [1, i];
        if (x.h[k] > Math.max(x.h[k - 1], x.h[k - 2], x.h[k + 1], x.h[k + 2])) [fractal, at] = [-1, i];
        const side = sign(fast[i] - slow[i]);
        return side !== sign(fast[i - 1] - slow[i - 1]) && fractal === side && i - at <= 5 && side * (calm[i] - 50) > 0 ? side : 0;
      });
    },
  },
  {
    id: 'ytThreeAverages', family: 'youtube', find: x => {
      const a = sma(x.c, 7), b = sma(x.c, 9), c = sma(x.c, 14);
      const order = i => (a[i] > b[i] && b[i] > c[i] ? 1 : a[i] < b[i] && b[i] < c[i] ? -1 : 0);
      return each(x, 20, i => (order(i) && order(i) !== order(i - 1) ? order(i) : 0));
    },
  },
  {
    id: 'ytAlligator', family: 'youtube', find: x => {
      const middle = x.h.map((v, i) => (v + x.l[i]) / 2);
      const jaws = sma(middle, 15), teeth = sma(middle, 10), lips = sma(middle, 5), power = demarker(x, 10);
      const order = i => {
        const [j, t, l] = [jaws[i - 7], teeth[i - 6], lips[i - 4]];
        return l > t && t > j ? 1 : l < t && t < j ? -1 : 0;
      };
      return each(x, 40, i => {
        const side = order(i);
        return side && side !== order(i - 1) && side * (x.c[i] - x.c[i - 12]) > 0 && side * (power[i] - 50) > 0 ? side : 0;
      });
    },
  },
  {
    id: 'ytDirections', family: 'youtube', find: x => {
      const { up, down } = x.adx;
      return each(x, 30, i => (sign(up[i] - down[i]) !== sign(up[i - 1] - down[i - 1]) ? sign(up[i] - down[i]) : 0));
    },
  },
  {
    id: 'ytMacdRsi', family: 'youtube', find: x => {
      const { line, signal } = macd(x);
      return each(x, 40, i => {
        const side = sign(line[i] - signal[i]);
        return side !== sign(line[i - 1] - signal[i - 1]) && side * (x.rsi[i] - 50) > 0 && side * (x.rsi[i] - 50) < 20 ? side : 0;
      });
    },
  },
  {
    id: 'ytBandsCci', family: 'youtube', find: x => {
      const { mean, deviation } = meanAndDeviation(x.c, 13), value = cci(x, 23), { close } = heikinAshi(x);
      return each(x, 30, i => {
        if (x.l[i] <= mean[i] - 3 * deviation[i] && value[i] < -100 && close[i] > x.l[i]) return 1;
        return x.h[i] >= mean[i] + 3 * deviation[i] && value[i] > 100 && close[i] < x.h[i] ? -1 : 0;
      });
    },
  },
  {
    id: 'ytVortex', family: 'youtube', find: x => {
      const average = x.ema(20), { up, down } = vortex(x);
      return each(x, 30, i => {
        const side = sign(up[i] - down[i]);
        return side !== sign(up[i - 1] - down[i - 1]) && side * (x.c[i] - average[i]) > 0 ? side : 0;
      });
    },
  },
  {
    id: 'ytKeltner', family: 'youtube', find: x => {
      const middle = x.ema(30), range = atr(x, 15);
      const outside = i => (x.c[i] > middle[i] + 2 * range[i] ? 1 : x.c[i] < middle[i] - 2 * range[i] ? -1 : 0);
      return each(x, 32, i => (outside(i - 1) && !outside(i) ? -outside(i - 1) : 0));
    },
  },
];
