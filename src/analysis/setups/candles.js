// Figures of one to five candles.

import { before, body, both, colour, each } from '../chart.js';

export const CANDLES = [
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
  {
    // The pin bar has been confirmed: the next candle closed above it.
    id: 'pinConfirm', family: 'candles', find: both(20, x => i => {
      const k = i - 1, size = x.h[k] - x.l[k], low = Math.min(x.o[k], x.c[k]) - x.l[k];
      return size > 0.8 * x.atr[i] && low > 0.6 * size && before(x, k) < 0 && x.c[i] > x.h[k];
    }),
  },
  {
    // Piercing line: after a fall a big red candle, and then a green one that closes above its middle, but not above its open.
    id: 'piercing', family: 'candles', find: both(20, x => i => {
      const k = i - 1, size = -body(x, k);
      return size > 0.7 * x.atr[i] && before(x, k) < 0 && x.o[i] <= x.c[k] + 0.05 * x.atr[i] && x.c[i] > (x.o[k] + x.c[k]) / 2 && x.c[i] < x.o[k];
    }),
  },
  { id: 'harami', family: 'candles', find: both(20, x => i => isHarami(x, i) && before(x, i - 1) < 0) },
  { id: 'threeInside', family: 'candles', find: both(20, x => i => isHarami(x, i - 1) && x.c[i] > x.o[i] && x.c[i] > x.o[i - 2]) },
  {
    id: 'threeOutside', family: 'candles', find: both(20, x => i => colour(x, i - 2) < 0 && colour(x, i - 1) > 0 && x.o[i - 1] <= x.c[i - 2] + 0.05 * x.atr[i]
      && x.c[i - 1] > x.o[i - 2] && before(x, i - 1) < 0 && x.c[i] > x.c[i - 1] && colour(x, i) > 0),
  },
  {
    // Rising three methods: a big green candle, two to four small ones inside its range, and a green one that closes above them all.
    id: 'threeMethods', family: 'candles', find: both(20, x => i => {
      if (x.c[i] <= x.h[i - 1] || x.c[i] <= x.o[i]) return false;
      for (let first = i - 3; first >= i - 5; first--) {
        if (!(body(x, first) > x.atr[i] && x.c[i] > x.h[first] && x.c[i - 1] < x.c[first])) continue;
        let j = first + 1;
        while (j < i && x.h[j] <= x.h[first] && x.l[j] >= x.l[first] && Math.abs(body(x, j)) < 0.5 * body(x, first)) j++;
        if (j === i) return true;
      }
      return false;
    }),
  },
  { id: 'marubozu', family: 'candles', find: both(20, x => i => x.h[i] - x.l[i] > 1.3 * x.atr[i - 1] && body(x, i) > 0.9 * (x.h[i] - x.l[i])) },
  {
    // Three line strike: three red candles, each closing lower, and a green one that takes all three back.
    id: 'lineStrike', family: 'candles', find: both(20, x => i => [1, 2, 3].every(k => colour(x, i - k) < 0) && x.c[i - 1] < x.c[i - 2] && x.c[i - 2] < x.c[i - 3] && x.c[i] > x.o[i - 3]),
  },
  {
    id: 'outsideBar', family: 'candles', find: both(20, x => i => {
      const size = x.h[i] - x.l[i];
      return x.h[i] > x.h[i - 1] && x.l[i] < x.l[i - 1] && size > x.atr[i] && x.c[i] > x.h[i] - 0.25 * size && before(x, i) < 0;
    }),
  },
  {
    // Three bar reversal: a red candle, one with a lower low and a lower high, and a close above both of them.
    id: 'threeBarReversal', family: 'candles', find: both(20, x => i => colour(x, i - 2) < 0 && x.l[i - 1] < x.l[i - 2] && x.h[i - 1] < x.h[i - 2] && x.c[i] > x.h[i - 2] && before(x, i) < 0),
  },
  {
    // Eight new lows in a row: the fall is stretched.
    id: 'recordSessions', family: 'candles', find: both(12, x => {
      let count = 0;
      return i => { count = x.l[i] < x.l[i - 1] ? count + 1 : 0; return count === 8; };
    }),
  },
  // Larry Williams and Linda Raschke: candles that catch those who came too late
  {
    // Smash day: a close below the last low, and the next candle closes above the high of that day.
    id: 'smashDay', family: 'candles', find: both(20, x => i => x.c[i - 1] < x.l[i - 2] && x.c[i] > x.h[i - 1]),
  },
  {
    // Hidden smash day: it closed up, but in the lowest quarter of its range; then the price closes above its high.
    id: 'hiddenSmash', family: 'candles', find: both(20, x => i => {
      const k = i - 1, size = x.h[k] - x.l[k];
      return size > 0.6 * x.atr[i] && x.c[k] > x.c[k - 1] && x.c[k] < x.l[k] + 0.25 * size && x.c[i] > x.h[k];
    }),
  },
  {
    // 80-20: the candle opened in the upper fifth of its range and closed in the lower one; the next pokes below and returns.
    id: 'eightyTwenty', family: 'candles', find: both(20, x => i => {
      const k = i - 1, size = x.h[k] - x.l[k];
      return size > 0.8 * x.atr[i] && x.o[k] > x.h[k] - 0.2 * size && x.c[k] < x.l[k] + 0.2 * size && x.l[i] < x.l[k] && x.c[i] > x.l[k] && x.c[i] > x.o[i];
    }),
  },
];

/** A small candle inside the body of the big red one before it. */
function isHarami(x, i) {
  const k = i - 1, big = -body(x, k);
  return big > 0.9 * x.atr[i] && body(x, i) > 0 && body(x, i) < 0.5 * big && x.c[i] < x.o[k] && x.o[i] >= x.c[k] - 0.05 * x.atr[i];
}
