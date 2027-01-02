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
  // From the catalogues of Nison and Bulkowski. Figures that need a real gap between two candles are left out: quotes that never stop have none.
  {
    // Belt hold: after a fall a big green candle that has opened at its very low.
    id: 'beltHold', family: 'candles', find: both(20, x => i => before(x, i) < 0 && body(x, i) > x.atr[i] && x.o[i] - x.l[i] < 0.05 * x.atr[i]),
  },
  {
    // Descending advance block: three red candles, each smaller than the last, with longer and longer lower wicks.
    id: 'advanceBlock', family: 'candles', find: both(20, x => i => {
      const [a, b, c] = [i - 2, i - 1, i].map(k => -body(x, k));
      return c > 0 && b > c && a > b && a > 0.6 * x.atr[i] && lowerWick(x, i) > 0.5 * c && lowerWick(x, i) > lowerWick(x, i - 2);
    }),
  },
  {
    // Descending deliberation: two big red candles, and the third one hardly moves.
    id: 'deliberation', family: 'candles', find: both(20, x => i => -body(x, i - 2) > 0.6 * x.atr[i] && -body(x, i - 1) > 0.6 * x.atr[i] && -body(x, i) > 0 && -body(x, i) < 0.25 * x.atr[i]),
  },
  {
    // Ladder bottom: three falling red candles, a fourth with a wick above, and a green one that closes above all of the fourth.
    id: 'ladderBottom', family: 'candles', find: both(20, x => i => [1, 2, 3, 4].every(k => colour(x, i - k) < 0) && upperWick(x, i - 1) > 0.25 * (x.h[i - 1] - x.l[i - 1]) && x.c[i] > x.h[i - 1]),
  },
  {
    // Stick sandwich: red, green, and red again, which closes exactly where the first one did.
    id: 'stickSandwich', family: 'candles', find: both(20, x => i => colour(x, i - 2) < 0 && colour(x, i - 1) > 0 && colour(x, i) < 0 && Math.abs(x.c[i] - x.c[i - 2]) < 0.05 * x.atr[i] && body(x, i - 1) > 0.4 * x.atr[i]),
  },
  {
    // Dragonfly doji, or takuri: after a fall open and close are both at the very top of a candle with a long wick below.
    id: 'dragonfly', family: 'candles', find: both(20, x => i => { const size = x.h[i] - x.l[i]; return size > 0.8 * x.atr[i] && lowerWick(x, i) > 0.8 * size && upperWick(x, i) < 0.1 * size && before(x, i) < 0; }),
  },
  {
    // Tri-star: three candles in a row without a body, the middle one lower than the others.
    id: 'triStar', family: 'candles', find: both(20, x => i => [i, i - 1, i - 2].every(k => isSmall(x, k, 0.25)) && x.l[i - 1] < Math.min(x.l[i], x.l[i - 2]) && x.c[i] > x.c[i - 1]),
  },
  {
    // Three stars in the south: three red candles, each one inside less space than the last, the first with a long wick below.
    id: 'starsInSouth', family: 'candles', find: both(20, x => i => [i, i - 1, i - 2].every(k => colour(x, k) < 0) && lowerWick(x, i - 2) > 0.2 * (x.h[i - 2] - x.l[i - 2])
      && x.l[i - 1] > x.l[i - 2] && x.l[i] >= x.l[i - 1] - 0.1 * x.atr[i] && x.h[i] <= x.h[i - 1]),
  },
  {
    // High wave: after a fall a candle with long wicks on both sides of a small body. Nobody has won.
    id: 'highWave', family: 'candles', find: both(20, x => i => { const b = Math.abs(body(x, i)); return x.h[i] - x.l[i] > 1.3 * x.atr[i] && Math.min(lowerWick(x, i), upperWick(x, i)) > Math.max(1.5 * b, 0.25 * x.atr[i]) && before(x, i) < 0; }),
  },
  {
    id: 'invertedHammer', family: 'candles', find: both(20, x => i => {
      const size = x.h[i] - x.l[i];
      return size > 0.8 * x.atr[i] && upperWick(x, i) > 0.6 * size && lowerWick(x, i) < 0.1 * size && Math.abs(body(x, i)) > 0.05 * size && before(x, i) < 0;
    }),
  },
  {
    // Harami cross: a big red candle, and then one without a body that stays within it.
    id: 'haramiCross', family: 'candles', find: both(20, x => i => -body(x, i - 1) > 0.9 * x.atr[i] && isSmall(x, i, 0.15) && x.h[i] < x.o[i - 1] && x.l[i] > x.c[i - 1] - 0.15 * x.atr[i]),
  },
  {
    // Thrusting, for a rise: a red candle could not reach the middle of the big green one before it, and the rise goes on.
    id: 'thrusting', family: 'candles', find: both(20, x => i => body(x, i - 1) > 0.8 * x.atr[i] && colour(x, i) < 0 && -body(x, i) > 0.15 * x.atr[i] && x.c[i] > (x.o[i - 1] + x.c[i - 1]) / 2 && before(x, i - 1) > 0),
  },
  {
    // Railway tracks: two big candles of opposite colours and nearly the same size.
    id: 'railwayTracks', family: 'candles', find: both(20, x => i => { const a = -body(x, i - 1), b = body(x, i); return a > x.atr[i - 1] && Math.abs(a - b) < 0.15 * a; }),
  },
  // Bars, as price action traders in the West call them
  {
    // Key reversal: the lowest low of 20 candles, and a close above the last one, near the top of a large range.
    id: 'keyReversal', family: 'candles', find: both(22, x => {
      const lowest = x.bottom(20);
      return i => x.l[i] < lowest[i - 1] && x.c[i] > x.c[i - 1] && x.h[i] - x.l[i] > x.atr[i] && x.c[i] > x.l[i] + 0.67 * (x.h[i] - x.l[i]);
    }),
  },
  { id: 'dojiBreak', family: 'candles', find: both(20, x => i => isSmall(x, i - 1, 0.1) && x.h[i - 1] - x.l[i - 1] > 0.5 * x.atr[i] && x.c[i] > x.h[i - 1]) },
  { id: 'insideDouble', family: 'candles', find: both(20, x => i => isInside(x, i - 1) && isInside(x, i - 2) && x.c[i] > x.h[i - 1]) },
  { id: 'insideOutside', family: 'candles', find: both(20, x => i => isInside(x, i - 1) && isOutside(x, i - 2) && isInside(x, i - 3) && x.c[i] > x.h[i - 1]) },
  {
    // Three bar play: a wide green candle, one or two narrow ones that stop at the same high and give back less than half, and the way up.
    id: 'threeBarPlay', family: 'candles', find: both(20, x => i => [2, 3].some(back => {
      const wide = i - back;
      if (body(x, wide) < 1.5 * x.atr[wide - 1]) return false;
      let top = x.h[wide];
      for (let k = wide + 1; k < i; k++) {
        if (Math.abs(x.h[k] - x.h[wide]) > 0.3 * x.atr[wide] || x.l[k] < (x.o[wide] + x.c[wide]) / 2) return false;
        top = Math.max(top, x.h[k]);
      }
      return x.c[i] > top;
    })),
  },
  {
    // Kangaroo tail: the lowest low of 20 candles under a candle larger than the last five, whose body is all in its upper third.
    id: 'kangarooTail', family: 'candles', find: both(22, x => {
      const lowest = x.bottom(20), size = k => x.h[k] - x.l[k];
      return i => x.l[i] === lowest[i] && size(i) > 1.2 * x.atr[i] && lowerWick(x, i) > 0.67 * size(i) && [1, 2, 3, 4, 5].every(k => size(i - k) < size(i));
    }),
  },
  {
    // Big shadow: the largest candle of ten stands at their lowest low, covers the one before it and closes at its own top.
    id: 'bigShadow', family: 'candles', find: both(22, x => {
      const lowest = x.bottom(10), size = k => x.h[k] - x.l[k];
      return i => x.l[i] === lowest[i] && x.h[i] > x.h[i - 1] && x.c[i] > x.h[i] - 0.2 * size(i) && [1, 2, 3, 4, 5, 6, 7, 8, 9].every(k => size(i - k) < size(i));
    }),
  },
  {
    // DeMark's TD Differential: the second lower close in a row, but there was more buying and less selling in this candle than in the last one.
    id: 'tdDifferential', family: 'candles', find: both(20, x => {
      const bought = i => x.c[i] - Math.min(x.l[i], x.c[i - 1]), sold = i => Math.max(x.h[i], x.c[i - 1]) - x.c[i];
      return i => x.c[i] < x.c[i - 1] && x.c[i - 1] < x.c[i - 2] && bought(i) > bought(i - 1) && sold(i) < sold(i - 1);
    }),
  },
  // The Strat of Rob Smith numbers the candles: 1 is inside the last one, 2 goes beyond it on one side, 3 on both
  {
    id: 'strat212', family: 'candles', find: both(20, x => i => x.l[i - 2] < x.l[i - 3] && x.h[i - 2] <= x.h[i - 3] && isInside(x, i - 1) && x.c[i] > x.h[i - 1]),
  },
  { id: 'strat312', family: 'candles', find: both(20, x => i => isOutside(x, i - 2) && isInside(x, i - 1) && x.c[i] > x.h[i - 1]) },
];

const lowerWick = (x, i) => Math.min(x.o[i], x.c[i]) - x.l[i];
const upperWick = (x, i) => x.h[i] - Math.max(x.o[i], x.c[i]);
const isSmall = (x, i, share) => Math.abs(body(x, i)) < share * (x.h[i] - x.l[i]);
const isInside = (x, i) => x.h[i] < x.h[i - 1] && x.l[i] > x.l[i - 1];
const isOutside = (x, i) => x.h[i] > x.h[i - 1] && x.l[i] < x.l[i - 1];

/** A small candle inside the body of the big red one before it. */
function isHarami(x, i) {
  const k = i - 1, big = -body(x, k);
  return big > 0.9 * x.atr[i] && body(x, i) > 0 && body(x, i) < 0.5 * big && x.c[i] < x.o[k] && x.o[i] >= x.c[k] - 0.05 * x.atr[i];
}
