// Smart Money: breaks of structure, liquidity taken from under the swings, and the zones the price comes back to.

import { both, colour, each, sign, withSwings } from '../chart.js';
import { firstReturns } from '../structure.js';

export const SMART_MONEY = [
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
  // Zones that have changed their side
  { id: 'breakerRetest', family: 'smc', find: both(1, x => returnsTo(x, turnedZones(x).filter(({ swept }) => swept))) },
  { id: 'mitigationBlock', family: 'smc', find: both(1, x => returnsTo(x, turnedZones(x).filter(({ swept }) => !swept))) },
  {
    // Unicorn: a breaker that lies over a gap left by the same rise. The price returns to the part they share.
    id: 'unicorn', family: 'smc', find: both(1, x => {
      const gaps = x.gaps.zones.filter(({ side }) => side > 0), zones = [];
      let first = 0;
      for (const { bottom, top, from, known, swept } of turnedZones(x)) {
        while (first < gaps.length && gaps[first].known <= from) first++;
        for (let k = first; swept && k < gaps.length && gaps[k].known <= known; k++) {
          const shared = { side: 1, bottom: Math.max(bottom, gaps[k].bottom), top: Math.min(top, gaps[k].top), known };
          if (shared.top > shared.bottom) { zones.push(shared); break; }
        }
      }
      return returnsTo(x, zones);
    }),
  },
  { id: 'inverseFvgRetest', family: 'smc', find: x => firstReturns(x, x.gaps.failed, 50).hold },
  {
    // Balanced price range: two gaps of opposite sides within ten candles lie over each other. The side of the later one counts.
    id: 'balancedRange', family: 'smc', find: x => {
      const { zones } = x.gaps, shared = [];
      zones.forEach((gap, k) => {
        for (let j = k - 1; j >= 0 && gap.known - zones[j].known <= 10; j--) {
          const bottom = Math.max(gap.bottom, zones[j].bottom), top = Math.min(gap.top, zones[j].top);
          if (zones[j].side !== gap.side && top > bottom) { shared.push({ ...gap, bottom, top }); break; }
        }
      });
      return firstReturns(x, shared, 100).hold;
    },
  },
  {
    // Rejection block: the long wick of a swing. The price comes back into the wick, and the wick holds once more.
    id: 'rejectionBlock', family: 'smc', find: x => firstReturns(x, x.structure.swings.flatMap(({ at, known, side, price }) => {
      const edge = side > 0 ? Math.max(x.o[at], x.c[at]) : Math.min(x.o[at], x.c[at]), wick = Math.abs(price - edge);
      return wick >= 0.5 * x.atr[at] && wick >= 0.5 * (x.h[at] - x.l[at]) ? [{ side: -side, bottom: Math.min(edge, price), top: Math.max(edge, price), known }] : [];
    }), 100).hold,
  },
  {
    // Propulsion block: the candle that touched an order block and drove away from it is the next zone.
    id: 'propulsionBlock', family: 'smc', find: x => {
      const zones = [];
      x.blocks.hold.forEach((side, i) => {
        for (let k = i + 1; side && k <= i + 3 && k < x.n; k++) {
          if (side * (x.c[k] - (side > 0 ? x.h[i] : x.l[i])) > 0) { zones.push({ side, bottom: x.l[i], top: x.h[i], known: k }); break; }
        }
      });
      return firstReturns(x, zones.sort((a, b) => a.known - b.known), 100).hold;
    },
  },
  {
    // Reclaimed block: the price closed through an order block, and within twenty candles it is back on the right side.
    id: 'reclaimedBlock', family: 'smc', find: x => {
      const out = new Int8Array(x.n);
      for (const { side, bottom, top, known } of x.blocks.failed) for (let i = known + 1; i <= known + 20 && i < x.n; i++) {
        if (side < 0 ? x.c[i] > top : x.c[i] < bottom) { out[i] = -side; break; }
      }
      return out;
    },
  },
  // Supply and demand
  { id: 'supplyDemand', family: 'smc', find: x => firstReturns(x, findBases(x), 200).hold },
  { id: 'flipZone', family: 'smc', find: x => firstReturns(x, firstReturns(x, findBases(x), 200).failed, 100).hold },
  // The moment when somebody large shows up
  { id: 'cisd', family: 'smc', find: both(20, x => delivery(x, 3)) },
  {
    id: 'sweepCisd', family: 'smc', find: both(20, x => {
      const changed = delivery(x, 1), { sweep } = x.structure;
      let at = -Infinity;
      return i => {
        if (sweep[i] > 0) at = i;
        const go = changed(i) && i - at <= 10;
        if (go) at = -Infinity;
        return go;
      };
    }),
  },
  {
    // Market structure shift: stops are taken, and then the structure breaks with a move so fast that it leaves a gap.
    id: 'displacement', family: 'smc', find: both(20, x => {
      const { sweep, choch, legs } = x.structure, gaps = x.gaps.zones.filter(({ side }) => side > 0), from = new Map(legs.map(leg => [leg.to, leg.from]));
      let taken = -Infinity, gap = -Infinity, next = 0;
      return i => {
        if (sweep[i] > 0) taken = i;
        for (; next < gaps.length && gaps[next].known <= i; next++) gap = gaps[next].known;
        return choch[i] > 0 && i - taken <= 20 && gap > from.get(i) && x.c[i] - x.l[from.get(i)] > 2 * x.atr[i];
      };
    }),
  },
  {
    // Candle range theory: the second candle takes the stops under the first, a large one, and closes back inside it.
    id: 'candleRange', family: 'smc', find: both(20, x => i => x.h[i - 1] - x.l[i - 1] > 1.2 * x.atr[i] && x.l[i] < x.l[i - 1] && x.c[i] > x.l[i - 1] && x.h[i] <= x.h[i - 1] && x.c[i] < x.h[i - 1]),
  },
  {
    // Inducement: in a rise the price takes the small low in front of the last swing low, which itself stays whole.
    id: 'inducement', family: 'smc', find: both(20, x => {
      const { trend, low } = x.structure;
      let small = NaN;
      return i => {
        const taken = trend[i] > 0 && x.l[i] < small && x.c[i] > small && x.c[i] > x.o[i] && x.l[i] > low[i];
        if (x.l[i] < small) small = NaN;
        if (x.l[i - 1] < x.l[i - 2] && x.l[i - 1] < x.l[i]) small = x.l[i - 1];
        return taken;
      };
    }),
  },
  {
    // Liquidity void: the fall has left two gaps above it within ten candles. The first sign of strength, and the price goes to fill them.
    id: 'voidFill', family: 'smc', find: both(20, x => {
      const gaps = x.gaps.zones.filter(({ side }) => side < 0);
      let next = 0;
      return i => {
        while (next < gaps.length && gaps[next].known <= i) next++;
        const last = gaps[next - 1], old = gaps[next - 2];
        if (!old || i - old.known > 10 || x.c[i] >= last.bottom || x.c[i] <= x.h[i - 1]) return false;
        gaps.splice(0, next); // they have been used
        next = 0;
        return true;
      };
    }),
  },
];

const returnsTo = (x, zones) => { const { hold } = firstReturns(x, zones, 100); return i => hold[i] > 0; };

/**
 * The last green candle before the fall from a swing high that the price has broken later: what held it from above should
 * now hold it from below. `swept`: before the break the price took the low in front of that high, which makes the zone a breaker;
 * otherwise it fell short of that low, and the zone is a mitigation block. `from`: where the rise that broke the high began.
 */
function turnedZones(x) {
  const { swings, legs } = x.structure, lows = swings.filter(({ side }) => side < 0), zones = [];
  let next = 0, old = null;
  for (const { side, from, to, broken } of legs) {
    if (side < 0) continue;
    while (next < lows.length && lows[next].at < broken) old = lows[next++];
    for (let k = broken; old && k > broken - 5 && k >= 0; k--) {
      if (x.c[k] > x.o[k]) { zones.push({ side: 1, bottom: x.l[k], top: x.h[k], known: to, from, swept: x.l[from] < old.price }); break; }
    }
  }
  return zones;
}

/** Bases: one to six small candles where the price rested before it left with a big one. The far edge is a wick, the near one a body. */
function findBases({ n, o, h, l, c, atr }) {
  const zones = [];
  let rest = 0;
  for (let i = 1; i < n; i++) {
    const size = c[i] - o[i], side = sign(size);
    if (rest && rest <= 6 && Math.abs(size) > 1.5 * atr[i - 1]) {
      let far = side > 0 ? l[i - 1] : h[i - 1], near = o[i - 1];
      for (let k = i - rest; k < i; k++) {
        far = side > 0 ? Math.min(far, l[k]) : Math.max(far, h[k]);
        near = side > 0 ? Math.max(near, o[k], c[k]) : Math.min(near, o[k], c[k]);
      }
      zones.push({ side, bottom: Math.min(far, near), top: Math.max(far, near), known: i });
    }
    rest = Math.abs(size) <= 0.5 * (h[i] - l[i]) ? rest + 1 : 0;
  }
  return zones;
}

/** Change in the state of delivery: a close above the open of the first of the last red candles in a row, at least `least` of them. */
function delivery(x, least) {
  let level = Infinity, count = 0, falling = false;
  return i => {
    if (x.c[i] < x.o[i]) {
      if (!falling) [level, count] = [x.o[i], 0];
      count++;
      falling = true;
      return false;
    }
    falling = false;
    if (x.c[i] <= level) return false;
    level = Infinity;
    return count >= least;
  };
}
