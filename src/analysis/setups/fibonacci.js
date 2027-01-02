// Fibonacci: shares of a move that the price takes back, the distances it goes afterwards, and the time it needs for that.

import { both, crosses, lineAt, rejects, retracement, swingsOf, turnsOf, withSwings } from '../chart.js';

const SHARES = [0.382, 0.5, 0.618, 0.786];
const TIMES = new Set([21, 34, 55, 89, 144]); // candles; the shorter distances are too close together to mean anything

export const FIBONACCI = [
  { id: 'fib23', family: 'fibonacci', find: x => retracement(x, 0.236) },
  { id: 'fib38', family: 'fibonacci', find: x => retracement(x, 0.382) },
  { id: 'fib50', family: 'fibonacci', find: x => retracement(x, 0.5) },
  { id: 'fib62', family: 'fibonacci', find: x => retracement(x, 0.618) },
  { id: 'fib79', family: 'fibonacci', find: x => retracement(x, 0.786) },
  { id: 'fib88', family: 'fibonacci', find: x => retracement(x, 0.886) },
  { id: 'fib127', family: 'fibonacci', find: x => extension(x, 1.272) },
  { id: 'fibTarget', family: 'fibonacci', find: x => extension(x, 1.618) },
  { id: 'fib261', family: 'fibonacci', find: x => extension(x, 2.618) },
  {
    // Cluster: shares of two rises, a short one and a longer one with the same top, fall on the same price, and it holds.
    id: 'fibCluster', family: 'fibonacci', find: both(1, x => {
      const at = swingsOf(x);
      let levels = [];
      return i => {
        const { highs: [top], lows, fresh } = at(i), near = 0.15 * x.atr[i];
        if (fresh) {
          const [short, long] = top ? lows.filter(swing => swing.at < top.at && swing.price < top.price) : [];
          levels = long?.price < short?.price ? SHARES.flatMap(a => SHARES.flatMap(b => {
            const one = top.price - a * (top.price - short.price), two = top.price - b * (top.price - long.price);
            return Math.abs(one - two) < near ? [(one + two) / 2] : [];
          })) : [];
        }
        return levels.some(level => rejects(x, i, level, near) === 1);
      };
    }),
  },
  {
    // Fan: rays from the start of a rise through its shares taken back at the time of its top. A ray holds the price.
    id: 'fibFan', family: 'fibonacci', find: both(1, x => {
      const at = turnsOf(x);
      let fan = null;
      return i => {
        const { points: [top, start], fresh } = at(i);
        if (fresh && start && top.side > 0) fan = { start, top };
        if (!fan || x.c[i] < fan.start.price || i - fan.top.at > 100) { fan = null; return false; }
        return [0.382, 0.5, 0.618].some(share => {
          const ray = lineAt(fan.start, { at: fan.top.at, price: fan.top.price - share * (fan.top.price - fan.start.price) }, i);
          return rejects(x, i, ray, 0.15 * x.atr[i]) === 1;
        });
      };
    }),
  },
  {
    // Time zones: 21, 34, 55, 89 or 144 candles after the last important turn the price makes a new low and closes green.
    id: 'fibTime', family: 'fibonacci', find: both(60, x => {
      const { swings } = x.structure, low = x.bottom(10), highest = x.top(50), lowest = x.bottom(50);
      let next = 0, turn = null;
      return i => {
        for (; next < swings.length && swings[next].known <= i; next++) {
          const { at, side, price } = swings[next];
          if (price === (side > 0 ? highest : lowest)[at]) turn = at;
        }
        return turn !== null && TIMES.has(i - turn) && Math.min(x.l[i], x.l[i - 1]) === low[i] && x.c[i] > x.o[i];
      };
    }),
  },
];

/** The third leg has grown to so many lengths of the first one: the move is usually considered complete. */
const extension = (x, share) => withSwings(x, (i, highs, lows) => {
  const end = (near, far, side) => near.length > 1 && far.length > 0 && far[0].at > near[1].at && far[0].at < near[0].at
    && crosses(x, i, near[0].price + share * (far[0].price - near[1].price), side);
  return end(lows, highs, 1) ? -1 : end(highs, lows, -1) ? 1 : 0;
});
