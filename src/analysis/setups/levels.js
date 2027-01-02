// Prices that the market remembers: support and resistance, round numbers, yesterday, pivots, shares of the last impulse.

import { both, crosses, each, rejects, retracement, withSwings } from '../chart.js';

export const LEVELS = [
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
