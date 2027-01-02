// Prices that the market remembers: support and resistance, round numbers, yesterday and last week, pivots, forks.

import { both, crosses, each, rejects, turnsOf } from '../chart.js';

const HOUR = 3_600_000, WEEK = 7 * 24 * HOUR;
const WEEK_BEGINS = (3 * 24 + 22) * HOUR; // Sunday 22:00 UTC, counted from the first Thursday of 1970

export const LEVELS = [
  { id: 'levelBounce', family: 'levels', find: x => x.levels.bounce },
  { id: 'levelBreak', family: 'levels', find: x => x.levels.broken },
  { id: 'levelRetest', family: 'levels', find: x => x.levels.retest },
  {
    id: 'roundNumber', family: 'levels', find: x => each(x, 30, i => {
      const step = roundStep(x, i);
      return rejects(x, i, Math.round((x.c[i] > x.c[i - 1] ? x.h[i] : x.l[i]) / step) * step, 0.1 * x.atr[i]);
    }),
  },
  {
    // Stops stand right behind round numbers, so a close beyond one of them sets them off.
    id: 'roundBreak', family: 'levels', find: both(30, x => i => {
      const step = roundStep(x, i), level = Math.floor(x.c[i] / step) * step;
      return crosses(x, i, level, 1) && x.c[i] > level + 0.1 * x.atr[i] && x.c[i - 5] < level;
    }),
  },
  {
    // The Quarters Theory of Ilian Yotov: between two round thousands the price of a currency goes by quarters, 250 points
    // each, and inside them by steps of 25. Steps that are no larger than a few candles say nothing.
    id: 'quarters', family: 'levels', find: x => each(x, 30, i => {
      const price = x.c[i] > x.c[i - 1] ? x.h[i] : x.l[i], point = 10 ** (Math.floor(Math.log10(Math.abs(price))) - 4);
      const step = (25 * point > 8 * x.atr[i] ? 25 : 250) * point;
      return rejects(x, i, Math.round(price / step) * step, 0.1 * x.atr[i]);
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
  {
    id: 'yesterdayBreak', family: 'levels', find: both(30, x => i => crosses(x, i, x.days.high[i], 1) && x.days.top[i - 1] <= x.days.high[i]), // for the first time today
  },
  {
    id: 'dayOpen', family: 'levels', find: x => each(x, 30, i => rejects(x, i, x.days.open[i], 0.15 * x.atr[i])),
  },
  {
    id: 'camarilla', family: 'levels', find: both(30, x => i => rejects(x, i, camarilla(x, i, -1, 4), 0.2 * x.atr[i]) === 1),
  },
  { id: 'camarillaBreak', family: 'levels', find: both(30, x => i => crosses(x, i, camarilla(x, i, 1, 2), 1)) },
  {
    // A new low of 20 candles pokes below the old one, at least four candles older, and the price closes back above it.
    id: 'turtleSoup', family: 'levels', find: both(22, x => {
      const at = lowestAt(x, 20);
      return i => i - at[i - 1] >= 4 && x.l[i] < x.l[at[i - 1]] && x.c[i] > x.l[at[i - 1]];
    }),
  },
  {
    id: 'turtleSoupPlus', family: 'levels', find: both(23, x => {
      const at = lowestAt(x, 20);
      return i => i - at[i - 2] >= 5 && x.l[i - 1] < x.l[at[i - 2]] && x.c[i - 1] <= x.l[at[i - 2]] && x.c[i] > x.l[at[i - 2]];
    }),
  },
  // Other pivots: each school weighs yesterday in its own way
  {
    id: 'woodiePivot', family: 'levels', find: both(30, x => i => {
      const { high, low, close } = x.days, pivot = (high[i] + low[i] + 2 * close[i]) / 4;
      return [pivot, 2 * pivot - high[i], 2 * pivot - low[i]].some(level => rejects(x, i, level, 0.15 * x.atr[i]) === 1);
    }),
  },
  {
    // DeMark weighs the side on which yesterday closed twice, and from that gets one line above the price and one below.
    id: 'demarkPivot', family: 'levels', find: both(30, x => i => {
      const { high, low, close, begin } = x.days;
      const sum = high[i] + low[i] + close[i] + (close[i] > begin[i] ? high[i] : close[i] < begin[i] ? low[i] : close[i]);
      return [sum / 2 - high[i], sum / 2 - low[i]].some(level => rejects(x, i, level, 0.15 * x.atr[i]) === 1);
    }),
  },
  {
    // The far pivots S2 and S3: the day has already gone further than usual.
    id: 'pivotFar', family: 'levels', find: both(30, x => i => {
      const { high, low, close } = x.days, pivot = (high[i] + low[i] + close[i]) / 3;
      return [pivot - high[i] + low[i], low[i] - 2 * (high[i] - pivot)].some(level => rejects(x, i, level, 0.2 * x.atr[i]) === 1);
    }),
  },
  { id: 'dayHalf', family: 'levels', find: x => each(x, 30, i => rejects(x, i, (x.days.high[i] + x.days.low[i]) / 2, 0.15 * x.atr[i])) },
  {
    id: 'lastWeek', family: 'levels', find: both(30, x => {
      const week = partsOf(x, WEEK, WEEK_BEGINS);
      return i => { const { last } = week(i); return last !== null && [last.low, last.high].some(level => rejects(x, i, level, 0.2 * x.atr[i]) === 1); };
    }),
  },
  {
    id: 'weekOpen', family: 'levels', find: both(30, x => {
      const week = partsOf(x, WEEK, WEEK_BEGINS);
      return i => { const { now } = week(i); return now.whole && rejects(x, i, now.open, 0.15 * x.atr[i]) === 1; };
    }),
  },
  {
    // The stops under the low of the last hour are taken, and the price closes back above it. Charts of an hour and longer have nothing to say here.
    id: 'lastHour', family: 'levels', find: both(30, x => {
      const hour = partsOf(x, HOUR, 0);
      let done = null;
      return i => {
        const { last, now } = hour(i);
        if (!last || last.count < 4 || now === done) return false;
        const swept = x.l[i] < last.low && x.c[i] > last.low;
        if (swept || x.c[i] < last.low) done = now;
        return swept;
      };
    }),
  },
  // Andrews' pitchfork on the last three turns of the chart
  {
    // Its lower edge holds the price: the line through the last low, parallel to the middle one.
    id: 'pitchfork', family: 'levels', find: both(1, x => {
      const at = turnsOf(x);
      return i => {
        const { points: [c, b, a] } = at(i);
        return a && c.side < 0 && i - c.at <= 100 && rejects(x, i, c.price + slopeOf(a, b, c) * (i - c.at), 0.2 * x.atr[i]) === 1;
      };
    }),
  },
  {
    // A falling fork: the price has come down to its middle line, where it is drawn, and turns there.
    id: 'medianLine', family: 'levels', find: both(1, x => {
      const at = turnsOf(x);
      return i => {
        const { points: [c, b, a] } = at(i);
        return a && c.side > 0 && i - c.at <= 100 && rejects(x, i, a.price + slopeOf(a, b, c) * (i - a.at), 0.2 * x.atr[i]) === 1;
      };
    }),
  },
];

/** Camarilla pivots: the close of yesterday and a part of its range, 1.1 / `share`, above it or below. */
const camarilla = ({ days: { high, low, close } }, i, side, share) => close[i] + side * (high[i] - low[i]) * 1.1 / share;

/** Where the lowest of the last `period` candles is. */
function lowestAt({ n, l }, period) {
  const out = new Int32Array(n);
  for (let i = 1; i < n; i++) {
    let best = out[i - 1];
    if (l[i] <= l[best]) best = i;
    else if (best <= i - period) { best = i; for (let k = i - 1; k > i - period; k--) if (l[k] < l[best]) best = k; }
    out[i] = best;
  }
  return out;
}

/** Distance between round numbers: 1 or 5 and zeros, as large as the price can go in some forty candles. */
function roundStep(x, i) {
  const reach = 40 * x.atr[i], power = 10 ** Math.floor(Math.log10(reach));
  return reach >= 5 * power ? 5 * power : power;
}

/** The middle line of a pitchfork goes from the oldest of three turns to the point halfway between the other two. */
const slopeOf = (a, b, c) => ((b.price + c.price) / 2 - a.price) / ((b.at + c.at) / 2 - a.at);

/**
 * Hours or weeks: { now, last }, each { open, high, low, count }, `last` is null until the chart shows a whole one, and
 * `now.whole` says that its beginning is on the chart. Ask candle by candle.
 */
function partsOf({ t, o, h, l }, length, begins) {
  const parts = { now: null, last: null };
  let number = null;
  return i => {
    const today = Math.floor((t[i] - begins) / length);
    if (today !== number) {
      parts.last = parts.now?.whole ? parts.now : null;
      parts.now = { open: o[i], high: h[i], low: l[i], count: 0, whole: number !== null };
      number = today;
    }
    parts.now.high = Math.max(parts.now.high, h[i]);
    parts.now.low = Math.min(parts.now.low, l[i]);
    parts.now.count++;
    return parts;
  };
}
