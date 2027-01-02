// Harmonic figures: X-A-B-C and the place where D completes them, all in shares of the other legs, a little wider than in the books.

import { both, turnsOf } from '../chart.js';

export const HARMONIC = [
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
  // Later finds of Scott Carney
  { id: 'deepCrab', family: 'harmonic', find: harmonic({ b: [0.86, 0.95], c: [0.35, 0.92], d: 1.618, cd: [1.9, 3.8] }) },
  { id: 'altBat', family: 'harmonic', find: harmonic({ b: [0.28, 0.42], c: [0.35, 0.92], d: 1.13, cd: [1.9, 4.5] }) },
  {
    // Shark: C goes beyond A, 113-161.8% of AB, and D is 88.6% of the whole way from X to C.
    id: 'shark', family: 'harmonic', find: both(1, x => completed(x, ([c, b, a, start]) => {
      const leg = a.price - start.price, deep = (a.price - b.price) / leg, out = (c.price - b.price) / (a.price - b.price);
      return leg > 0 && deep > 0.35 && deep < 0.9 && out > 1.13 && out < 1.618 ? c.price - 0.886 * (c.price - start.price) : null;
    })),
  },
  {
    // 5-0: B goes below X, C takes back 161.8-224% of AB, and the price falls by half of BC.
    id: 'fiveZero', family: 'harmonic', find: both(1, x => completed(x, ([c, b, a, start]) => {
      const ab = (a.price - b.price) / (a.price - start.price), bc = (c.price - b.price) / (a.price - b.price);
      return ab > 1.13 && ab < 1.618 && bc > 1.618 && bc < 2.24 ? (c.price + b.price) / 2 : null;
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
