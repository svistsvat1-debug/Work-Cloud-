// Market structure: swing points, breaks of structure and the zones that Smart Money traders look for.
// A swing is known only `strength` candles after it happened, and it is never used earlier than that.

/**
 * Swing points in the order in which they become known.
 * @returns {{ at: number, known: number, side: 1 | -1, price: number }[]} side 1 is a high, -1 a low
 */
export function findSwings({ n, h, l }, strength) {
  const swings = [];
  for (let i = strength; i < n - strength; i++) {
    let high = true, low = true;
    for (let j = 1; j <= strength && (high || low); j++) {
      if (h[i - j] >= h[i] || h[i + j] > h[i]) high = false;
      if (l[i - j] <= l[i] || l[i + j] < l[i]) low = false;
    }
    if (high) swings.push({ at: i, known: i + strength, side: 1, price: h[i] });
    if (low) swings.push({ at: i, known: i + strength, side: -1, price: l[i] });
  }
  return swings;
}

/**
 * Reads the structure candle by candle.
 *  - BOS: a close beyond the last swing in the direction of the trend, the trend goes on;
 *  - CHoCH: the first close beyond a swing against the trend, the trend may be turning;
 *  - sweep: a wick beyond the last swing and a close back behind it, the stops there have been taken.
 *
 * Arrays per candle: `trend` and the events `bos`, `choch`, `sweep` (1 up, -1 down, 0 nothing), and the last swing
 * levels `high` and `low`. `legs` are the impulses that ended in a break: { side, from, to, known, level, broken }, where
 * `broken` is the candle of the swing at `level` that has been broken.
 */
export function readStructure(s, strength) {
  const { n, h, l, c } = s;
  const swings = findSwings(s, strength);
  const trend = new Int8Array(n), bos = new Int8Array(n), choch = new Int8Array(n), sweep = new Int8Array(n);
  const high = new Float64Array(n).fill(NaN), low = new Float64Array(n).fill(NaN);
  const legs = [];
  const last = { 1: null, '-1': null }; // the newest swing on each side: { at, price, used }
  let now = 0;
  for (let i = 0, next = 0; i < n; i++) {
    for (; next < swings.length && swings[next].known <= i; next++) last[swings[next].side] = { ...swings[next], used: false };
    for (const side of [1, -1]) {
      const swing = last[side];
      if (!swing || swing.used) continue;
      if (side * (c[i] - swing.price) > 0) {
        swing.used = true;
        (now === -side ? choch : bos)[i] = side;
        now = side;
        legs.push({ side, from: turningPoint(side > 0 ? l : h, swing.at, i, side), to: i, known: i, level: swing.price, broken: swing.at });
      } else if (side * ((side > 0 ? h[i] : l[i]) - swing.price) > 0) {
        swing.used = true;
        sweep[i] = -side;
      }
    }
    trend[i] = now;
    high[i] = last[1]?.price ?? NaN;
    low[i] = last[-1]?.price ?? NaN;
  }
  return { swings, trend, bos, choch, sweep, high, low, legs };
}

/** Where the move that ended in a break began: the lowest low (the highest high for a fall) since the broken swing. */
function turningPoint(x, from, to, side) {
  let best = to;
  for (let i = to - 1; i > from; i--) if (side * (x[i] - x[best]) < 0) best = i;
  return best;
}

/**
 * Follows price zones until the price comes back to them.
 * `hold` marks the first return that closes inside or in front of the zone, in the direction of the zone;
 * `fail` marks a close right through it, in the opposite direction; `failed` are those zones turned over, for their own returns.
 * @param {{ side: 1 | -1, bottom: number, top: number, known: number }[]} zones ordered by `known`
 */
export function firstReturns({ n, h, l, c }, zones, maxAge) {
  const hold = new Int8Array(n), fail = new Int8Array(n), failed = [];
  let open = [];
  for (let i = 0, next = 0; i < n; i++) {
    if (open.length) {
      open = open.filter(zone => {
        if (i - zone.known > maxAge) return false;
        if (zone.side > 0 ? l[i] > zone.top : h[i] < zone.bottom) return true;
        const through = zone.side > 0 ? c[i] < zone.bottom : c[i] > zone.top;
        if (through) { fail[i] = -zone.side; failed.push({ side: -zone.side, bottom: zone.bottom, top: zone.top, known: i }); } else hold[i] = zone.side;
        return false;
      });
    }
    for (; next < zones.length && zones[next].known <= i; next++) open.push(zones[next]);
  }
  return { hold, fail, failed };
}

/** Fair value gaps: three candles where the first and the third do not touch, so the price skipped a part of the way. */
export function findGaps({ n, h, l }, range, minSize = 0.25) {
  const gaps = [];
  for (let i = 2; i < n; i++) {
    if (l[i] - h[i - 2] > minSize * range[i]) gaps.push({ side: 1, bottom: h[i - 2], top: l[i], known: i });
    else if (l[i - 2] - h[i] > minSize * range[i]) gaps.push({ side: -1, bottom: h[i], top: l[i - 2], known: i });
  }
  return gaps;
}

/** Order blocks: the last candle of the opposite colour before an impulse that broke the structure. */
export function findOrderBlocks({ o, h, l, c }, legs, range, minImpulse = 2) {
  const blocks = [];
  for (const { side, from, to } of legs) {
    if (side * (c[to] - (side > 0 ? l[from] : h[from])) < minImpulse * range[to]) continue;
    for (let i = from; i > Math.max(0, from - 4); i--) {
      if (side * (c[i] - o[i]) >= 0) continue;
      blocks.push({ side, bottom: l[i], top: h[i], known: to });
      break;
    }
  }
  return blocks;
}
