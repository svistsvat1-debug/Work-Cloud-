// Figures that the swings of a chart draw, the harmonic ones among them.

import { both, crosses, each, lineAt, sign, swingsOf, turnsOf, withSwings } from '../chart.js';

export const FIGURES = [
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
  {
    // Falling wedge: both edges go down, the lower one more gently, and the price closes above the upper one.
    id: 'wedge', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      let used = null;
      return i => {
        const { highs: [b, a], lows: [d, c] } = at(i);
        if (!a || !c || b === used || !(a.price > b.price && c.price > d.price)) return false;
        const upper = (a.price - b.price) / (b.at - a.at), lower = (c.price - d.price) / (d.at - c.at);
        const out = upper > 1.2 * lower && lineAt(a, b, d.at) > d.price && x.c[i] > lineAt(a, b, i) && x.c[i - 1] <= lineAt(a, b, i - 1);
        if (out) used = b;
        return out;
      };
    }),
  },
  {
    // Rectangle: two highs on one level and two lows on another, and a close above the upper one.
    id: 'rectangle', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      return i => {
        const { highs: [b, a], lows: [d, c] } = at(i), near = 0.5 * x.atr[i];
        return a && c && Math.abs(a.price - b.price) < near && Math.abs(c.price - d.price) < near && b.price - d.price > 2 * x.atr[i]
          && crosses(x, i, Math.max(a.price, b.price), 1);
      };
    }),
  },
  {
    id: 'tripleTop', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      return i => {
        const { highs, lows: [c, b, a] } = at(i);
        if (!a || Math.max(a.price, b.price, c.price) - Math.min(a.price, b.price, c.price) > 0.8 * x.atr[i]) return false;
        const necks = highs.filter(swing => swing.at > a.at && swing.at < c.at).map(({ price }) => price), neck = Math.max(...necks);
        return necks.length > 1 && neck - c.price > 1.5 * x.atr[i] && crosses(x, i, neck, 1);
      };
    }),
  },
  {
    // 1-2-3: the lowest low of 50 candles, a high after it, a higher low, and a close above that high.
    id: 'oneTwoThree', family: 'figures', find: both(52, x => {
      const at = turnsOf(x), lowest = x.bottom(50);
      return i => {
        const { points: [three, two, one] } = at(i);
        return one?.side === -1 && three.price > one.price && x.l[one.at] <= lowest[one.at] && two.price - one.price > 1.5 * x.atr[i] && crosses(x, i, two.price, 1);
      };
    }),
  },
  {
    // Quasimodo: a low, a lower low, a higher high, and the price comes back to the first low, the left shoulder.
    id: 'quasimodo', family: 'figures', find: both(1, x => {
      const at = turnsOf(x);
      let level = null, until = 0;
      return i => {
        const { points: [high, head, neck, shoulder], fresh } = at(i);
        if (fresh && shoulder?.side === -1 && head.price < shoulder.price && high.price > neck.price) [level, until] = [shoulder.price, i + 60];
        if (level === null || i > until || x.c[i] < level - 0.5 * x.atr[i]) { level = null; return false; }
        const held = x.l[i] <= level && x.c[i] > level && x.c[i] > x.o[i];
        if (held) level = null;
        return held;
      };
    }),
  },
  {
    // Cup with a handle: two equal rims far apart, a deep round low between them, a shallow handle, and a close above the rim.
    id: 'cupHandle', family: 'figures', find: both(1, x => {
      const { swings } = x.structure, highs = [];
      let next = 0, cup = null;
      return i => {
        for (; next < swings.length && swings[next].known <= i; next++) {
          if (swings[next].side < 0) continue;
          const right = swings[next], near = 0.7 * x.atr[i];
          for (const left of highs) { // the nearest one that is not lower; what lies between them is lower than both
            if (left.price < right.price - near) continue;
            let bottom = Infinity;
            for (let k = left.at + 1; k < right.at; k++) bottom = Math.min(bottom, x.l[k]);
            if (left.price < right.price + near && right.at - left.at >= 15 && right.price - bottom > 3 * x.atr[i]) cup = { rim: Math.max(left.price, right.price), bottom, at: right.at };
            break;
          }
          highs.unshift(right);
          if (highs.length > 30) highs.pop();
        }
        if (!cup) return false;
        if (i - cup.at > 40 || x.l[i] < cup.rim - 0.5 * (cup.rim - cup.bottom)) { cup = null; return false; } // the handle is too long or too deep
        const out = crosses(x, i, cup.rim, 1);
        if (out) cup = null;
        return out;
      };
    }),
  },
  {
    // Wolfe wave: a falling wedge of five points where the fifth pokes below the line through the first and the third.
    id: 'wolfe', family: 'figures', find: both(1, x => {
      const at = turnsOf(x);
      let wave = null;
      return i => {
        const { points: [four, three, two, one], fresh } = at(i);
        if (fresh && four?.side === 1 && one && three.price < one.price && four.price < two.price && four.price > one.price) wave = { one, three, until: i + 60 };
        if (!wave || i > wave.until) return false;
        const line = lineAt(wave.one, wave.three, i);
        if (x.c[i] < line - x.atr[i]) { wave = null; return false; }
        const back = x.l[i] < line && x.c[i] > line && x.c[i] > x.o[i];
        if (back) wave = null;
        return back;
      };
    }),
  },
  // Harmonic figures: X-A-B-C and the place where D completes them, all in shares of the other legs, a little wider than in the books
  { id: 'gartley', family: 'harmonic', find: harmonic({ b: [0.55, 0.69], c: [0.35, 0.92], d: 0.786, cd: [1.1, 1.9] }) },
  { id: 'bat', family: 'harmonic', find: harmonic({ b: [0.34, 0.55], c: [0.35, 0.92], d: 0.886, cd: [1.5, 2.8] }) },
  { id: 'butterfly', family: 'harmonic', find: harmonic({ b: [0.71, 0.86], c: [0.35, 0.92], d: 1.27, cd: [1.5, 2.8] }) },
  { id: 'crab', family: 'harmonic', find: harmonic({ b: [0.34, 0.69], c: [0.35, 0.92], d: 1.618, cd: [2.1, 4] }) },
  {
    // Cypher: C goes beyond A, and D is 78.6% of the whole way from X to C.
    id: 'cypher', family: 'harmonic', find: both(1, x => completed(x, ([c, b, a, start]) => {
      const leg = a.price - start.price, deep = (a.price - b.price) / leg, far = (c.price - start.price) / leg;
      return deep > 0.35 && deep < 0.65 && far > 1.13 && far < 1.5 ? c.price - 0.786 * (c.price - start.price) : null;
    })),
  },
  {
    // AB = CD: after a fall and a pullback of 61.8-78.6% the second fall gets as long as the first one.
    id: 'abcd', family: 'harmonic', find: both(1, x => completed(x, ([c, b, a]) => {
      const leg = a.price - b.price, back = (c.price - b.price) / leg;
      return back > 0.55 && back < 0.84 && leg > 1.5 * x.atr[b.known] ? c.price - leg : null;
    })),
  },
  {
    // Three drives: each new low is 127-161.8% of the pullback before it, three times.
    id: 'threeDrives', family: 'harmonic', find: both(1, x => completed(x, ([c, two, b, one, a]) => {
      if (!a || !(two.price < one.price && c.price < b.price && b.price < a.price)) return null;
      const grew = (b.price - two.price) / (b.price - one.price);
      return grew > 1.15 && grew < 1.75 ? c.price - 1.27 * (c.price - two.price) : null;
    })),
  },
];

/**
 * Waits for the last point of a figure: the price falls to its level, turns there and closes above it.
 * `levelOf(points)` gets the zigzag, newest first, whose last point is a high, and returns that level or null.
 */
function completed(x, levelOf) {
  const at = turnsOf(x);
  let figure = null; // { level, high, until, reach }
  return i => {
    const { points, fresh } = at(i);
    if (fresh && points.length > 3 && points[0].side > 0) {
      const level = levelOf(points);
      if (level !== null && level < points[0].price) figure = { level, high: points[0].price, until: i + 80, reach: 0.25 * (points[0].price - level) };
    }
    if (!figure) return false;
    if (i > figure.until || x.h[i] > figure.high || x.c[i] < figure.level - figure.reach) { figure = null; return false; }
    const turned = x.l[i] <= figure.level && x.c[i] > figure.level && x.c[i] > x.o[i];
    if (turned) figure = null;
    return turned;
  };
}

/** `b`: how much of XA the leg AB takes back, `c`: how much of AB the leg BC does, `d`: where D is on XA, `cd`: CD in legs of BC. */
function harmonic({ b: [b0, b1], c: [c0, c1], d, cd: [e0, e1] }) {
  return both(1, x => completed(x, ([c, b, a, start]) => {
    const leg = a.price - start.price, ab = (a.price - b.price) / leg, bc = (c.price - b.price) / (a.price - b.price);
    if (!(leg > 0 && ab > b0 && ab < b1 && bc > c0 && bc < c1)) return null;
    const level = a.price - d * leg, cd = (c.price - level) / (c.price - b.price);
    return cd > e0 && cd < e1 ? level : null;
  }));
}
