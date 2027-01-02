// Averages that try to be quick and smooth at once, filters borrowed from radio engineers, and the channels drawn around them.
// A turn of such a line, or the price on its other side, is where their authors see a new trend.

import { both, each, over } from '../chart.js';
import { atr, change, ema, known, sma, trueRange } from '../series.js';

export const AVERAGES = [
  // The close passes the line
  { id: 'vidya', family: 'trend', find: both(40, x => passes(x, vidya(x.c, 12, 9))) },
  { id: 'frama', family: 'trend', find: both(40, x => passes(x, frama(x, 16))) },
  { id: 'trama', family: 'trend', find: both(40, x => passes(x, trama(x, 20))) },
  // The line itself turns up
  { id: 'tThree', family: 'trend', find: both(40, x => turns(tillson(x.c, 5, 0.7))) },
  { id: 'superSmoother', family: 'trend', find: both(60, x => turns(superSmoother(x.c, 20))) },
  // A quick line passes a slow one
  { id: 'zlema', family: 'trend', find: both(60, x => { const quick = hurried(x.c, 8), slow = hurried(x.c, 21); return i => over(quick, slow, i); }) },
  { id: 'alma', family: 'trend', find: both(60, x => { const quick = arnaud(x.c, 9), slow = arnaud(x.c, 30); return i => over(quick, slow, i); }) },
  {
    // Ehlers' instantaneous trendline has risen above its own value of two candles ago.
    id: 'instantTrend', family: 'trend', find: both(60, x => { const line = instantTrend(x.middle); return i => line[i] > line[i - 2] && line[i - 1] <= line[i - 3]; }),
  },
  {
    // The Alligator of Bill Williams wakes up: after five candles of sleep lips, teeth and jaws lie in order, and the price is above them.
    id: 'alligator', family: 'trend', find: both(60, x => {
      const [jaws, teeth, lips] = [25, 15, 9].map(period => ema(x.middle, period)); // Wilder's smoothing over 13, 8 and 5 candles
      let asleep = 0;
      return i => {
        const [j, t, l] = [jaws[i - 8], teeth[i - 5], lips[i - 3]], was = asleep;
        asleep = (l > t && t > j) || (l < t && t < j) ? 0 : asleep + 1;
        return !asleep && was >= 5 && l > t && x.c[i] > l;
      };
    }),
  },
  {
    // The tunnel of Vegas: the averages of 144 and 169 as one wide support. The quick one is above it, the price dips in and closes above.
    id: 'vegasTunnel', family: 'trend', find: both(200, x => {
      const a = x.ema(144), b = x.ema(169), quick = x.ema(12);
      return i => {
        const top = Math.max(a[i], b[i]);
        return a[i] > b[i] && quick[i] > top && x.l[i] <= top && x.c[i] > top && x.c[i] > x.o[i] && x.c[i - 1] > Math.max(a[i - 1], b[i - 1]);
      };
    }),
  },
  // Channels
  {
    // Gaussian channel (4 poles, 144): a very smooth line that rises, and a close above the band of 1.414 ranges around it.
    id: 'gaussianChannel', family: 'trend', find: both(150, x => {
      const line = gaussian(x.middle, 4, 144), range = gaussian(trueRange(x), 4, 144), above = i => x.c[i] > line[i] + 1.414 * range[i];
      return i => above(i) && !above(i - 1) && line[i] > line[i - 1];
    }),
  },
  { id: 'gChannel', family: 'trend', find: gChannel },
  {
    // The average true range as a channel: the price comes back from three ranges below the average of 50.
    id: 'rangeBands', family: 'volatility', find: both(60, x => {
      const line = x.ema(50), range = atr(x, 14), under = i => x.c[i] < line[i] - 3 * range[i];
      return i => under(i - 1) && !under(i);
    }),
  },
];

const passes = (x, line) => i => x.c[i] > line[i] && x.c[i - 1] <= line[i - 1];
const turns = line => i => line[i] > line[i - 1] && line[i - 1] <= line[i - 2];

/** Chande's VIDYA: an exponential average, the quicker the more one-sided the last candles were. */
function vidya(c, period, look) {
  const move = change(c), net = known(sma(move, look)), all = known(sma(move.map(Math.abs), look));
  let value = c[0];
  return c.map((price, i) => (value += 2 / (period + 1) * (all[i] ? Math.abs(net[i]) / all[i] : 0) * (price - value)));
}

/** Ehlers' fractal average: how much of its room the price fills twice, in halves, tells how crooked its way is. */
function frama({ n, h, l, c }, period) {
  const out = new Float64Array(n).fill(NaN), half = period / 2;
  const room = (from, to) => { let top = -Infinity, bottom = Infinity; for (let k = from; k < to; k++) { top = Math.max(top, h[k]); bottom = Math.min(bottom, l[k]); } return top - bottom; };
  let value = c[0];
  for (let i = period; i < n; i++) {
    const parts = (room(i - period + 1, i - half + 1) + room(i - half + 1, i + 1)) / half, whole = room(i - period + 1, i + 1) / period;
    const dimension = parts > 0 && whole > 0 ? Math.log2(parts / whole) : 1;
    value += Math.min(1, Math.max(0.01, Math.exp(-4.6 * (dimension - 1)))) * (c[i] - value);
    out[i] = value;
  }
  return out;
}

/** TRAMA of LuxAlgo: it moves only as far as the market makes new highs and lows, and lies flat in a range. */
function trama(x, period) {
  const top = x.top(period), bottom = x.bottom(period), fresh = x.c.map((_, i) => (i > period && (top[i] > top[i - 1] || bottom[i] < bottom[i - 1]) ? 1 : 0)), share = known(sma(fresh, period));
  let value = x.c[0];
  return x.c.map((price, i) => (value += share[i] ** 2 * (price - value)));
}

/** T3 of Tim Tillson: an average smoothed six times and pulled back to the price by `volume`. */
function tillson(c, period, volume) {
  const e = [c];
  for (let k = 0; k < 6; k++) e.push(ema(e[k], period, k * (period - 1)));
  const v = volume, [a, b, d, f] = [-(v ** 3), 3 * v ** 2 + 3 * v ** 3, -6 * v ** 2 - 3 * v - 3 * v ** 3, 1 + 3 * v + v ** 3 + 3 * v ** 2];
  return c.map((_, i) => a * e[6][i] + b * e[5][i] + d * e[4][i] + f * e[3][i]);
}

/** Ehlers' SuperSmoother: a filter of two poles that lets through nothing shorter than `period` candles. */
function superSmoother(c, period) {
  const a = Math.exp(-1.414 * Math.PI / period), two = 2 * a * Math.cos(1.414 * Math.PI / period), three = -a * a, one = 1 - two - three, out = Float64Array.from(c);
  for (let i = 2; i < c.length; i++) out[i] = one * (c[i] + c[i - 1]) / 2 + two * out[i - 1] + three * out[i - 2];
  return out;
}

/** An average without a lag: it gets the price plus what the price has gained in half of the period. */
function hurried(c, period) {
  const lag = Math.round((period - 1) / 2);
  return ema(c.map((v, i) => (i < lag ? v : 2 * v - c[i - lag])), period);
}

/** The average of Arnaud Legoux: weights like a bell whose top is near the newest candles (offset 0.85, sigma 6). */
function arnaud(c, period) {
  const top = 0.85 * (period - 1), width = period / 6, weights = Array.from({ length: period }, (_, k) => Math.exp(-((k - top) ** 2) / (2 * width * width)));
  const all = weights.reduce((sum, w) => sum + w, 0), out = new Float64Array(c.length).fill(NaN);
  for (let i = period - 1; i < c.length; i++) {
    let sum = 0;
    for (let k = 0; k < period; k++) sum += weights[k] * (c[i - period + 1 + k] - c[i]);
    out[i] = c[i] + sum / all;
  }
  return out;
}

function instantTrend(p, alpha = 0.07) {
  const out = Float64Array.from(p, (v, i) => (i > 1 ? (v + 2 * p[i - 1] + p[i - 2]) / 4 : v));
  for (let i = 7; i < p.length; i++) {
    out[i] = (alpha - alpha * alpha / 4) * p[i] + 0.5 * alpha * alpha * p[i - 1] - (alpha - 0.75 * alpha * alpha) * p[i - 2] + 2 * (1 - alpha) * out[i - 1] - (1 - alpha) ** 2 * out[i - 2];
  }
  return out;
}

/** A filter of several equal poles one after another. */
function gaussian(x, poles, period) {
  const beta = (1 - Math.cos(2 * Math.PI / period)) / (1.414 ** (2 / poles) - 1), alpha = -beta + Math.sqrt(beta * beta + 2 * beta);
  let line = x;
  for (let pole = 0; pole < poles; pole++) { let value = line[0]; line = line.map(v => (value += alpha * (v - value))); }
  return line;
}

/** G-Channel of Alex Grover (100): two edges that the price pushes apart and time draws together. The edge that was left last shows the trend. */
function gChannel(x) {
  const { c } = x;
  let top = c[0], bottom = c[0], side = 0;
  return each(x, 1, i => {
    const width = (top - bottom) / 100, [high, low] = [top, bottom], was = side;
    top = Math.max(c[i], high) - width;
    bottom = Math.min(c[i], low) + width;
    if (high < c[i - 1] && top > c[i]) side = 1;
    if (low > c[i - 1] && bottom < c[i]) side = -1;
    return i > 100 && was && side !== was ? side : 0;
  });
}
