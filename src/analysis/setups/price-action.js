// Reading the bare price: second entries, false breaks, trend lines, and the trading range as Wyckoff saw it.

import { body, both, colour, lineAt, rejects, swingsOf } from '../chart.js';

export const PRICE_ACTION = [
  {
    // High 2 of Al Brooks: in a rise the pullback has made two attempts to fall, and the second one fails as well.
    id: 'highTwo', family: 'priceaction', find: both(52, x => {
      const quick = x.ema(20), slow = x.ema(50), top = x.top(20);
      let attempts = 0, falling = false;
      return i => {
        if (!(quick[i] > slow[i] && x.c[i] > slow[i]) || x.h[i] >= top[i]) { attempts = 0; falling = false; return false; }
        if (falling && x.h[i] > x.h[i - 1]) { falling = false; return ++attempts === 2; }
        if (x.h[i] < x.h[i - 1]) falling = true;
        return false;
      };
    }),
  },
  {
    // Three pushes down, each one shorter than the last: a wedge, after which the price usually turns.
    id: 'threePushes', family: 'priceaction', find: both(1, x => {
      const at = swingsOf(x);
      return i => {
        const { lows: [c, b, a], highs: [d, e], fresh } = at(i);
        return fresh < 0 && a && e && c.price < b.price && b.price < a.price && b.price - c.price < a.price - b.price && d.price < e.price;
      };
    }),
  },
  {
    // A false break: the close fell out of the range of 20 candles and came back within three.
    id: 'failedBreak', family: 'priceaction', find: both(22, x => {
      const bottom = x.bottom(20);
      let level = NaN, at = -Infinity;
      return i => {
        if (i - at <= 3 && x.c[i] > level) { at = -Infinity; return true; }
        if (x.c[i] < bottom[i - 1] && x.c[i - 1] >= bottom[i - 2]) [level, at] = [bottom[i - 1], i];
        return false;
      };
    }),
  },
  {
    // Hikkake: an inside candle breaks downwards, and within three candles the price closes above it.
    id: 'hikkake', family: 'priceaction', find: both(20, x => {
      let level = NaN, at = -Infinity;
      return i => {
        if (i - at <= 3 && x.c[i] > level) { at = -Infinity; return true; }
        const inside = x.h[i - 1] < x.h[i - 2] && x.l[i - 1] > x.l[i - 2];
        if (inside && x.l[i] < x.l[i - 1] && x.h[i] < x.h[i - 1]) [level, at] = [x.h[i - 1], i];
        return false;
      };
    }),
  },
  {
    // Fakey: inside candles, then one that pokes below the mother candle and closes back in it.
    id: 'fakey', family: 'priceaction', find: both(20, x => {
      let mother = 19;
      return i => {
        const caught = i - mother > 1 && x.l[i] < x.l[mother] && x.c[i] > x.l[mother] && x.c[i] > x.o[i];
        if (x.h[i] > x.h[mother] || x.l[i] < x.l[mother]) mother = i;
        return caught;
      };
    }),
  },
  {
    // The line through the last two falling highs, broken by a close.
    id: 'trendlineBreak', family: 'priceaction', find: both(1, x => {
      const at = swingsOf(x);
      let used = null;
      return i => {
        const { highs: [b, a] } = at(i);
        if (!a || a.price <= b.price || b === used || !(x.c[i] > lineAt(a, b, i) && x.c[i - 1] <= lineAt(a, b, i - 1))) return false;
        used = b;
        return true;
      };
    }),
  },
  {
    // The line through the last two rising lows holds the price for the third time.
    id: 'trendlineBounce', family: 'priceaction', find: both(1, x => {
      const at = swingsOf(x);
      return i => {
        const { lows: [b, a] } = at(i);
        return a && a.price < b.price && i - b.at >= 5 && rejects(x, i, lineAt(a, b, i), 0.15 * x.atr[i]) === 1;
      };
    }),
  },
  {
    // The rule of four: a line along three falling highs is broken by a close, the fourth touch of it.
    id: 'trendlineThree', family: 'priceaction', find: both(1, x => {
      const at = swingsOf(x);
      let used = null;
      return i => {
        const { highs: [c, b, a] } = at(i);
        if (!a || c === used || !(a.price > b.price && b.price > c.price) || Math.abs(b.price - lineAt(a, c, b.at)) > 0.5 * x.atr[i]) return false;
        const out = x.c[i] > lineAt(a, c, i) && x.c[i - 1] <= lineAt(a, c, i - 1);
        if (out) used = c;
        return out;
      };
    }),
  },
  {
    // The simplest reading of structure: in a rise one more swing low has turned out higher than the last one.
    id: 'higherLow', family: 'priceaction', find: both(1, x => {
      const at = swingsOf(x);
      return i => { const { lows: [b, a], fresh } = at(i); return fresh < 0 && a && b.price > a.price && x.structure.trend[i] > 0; };
    }),
  },
  {
    // Wammie of "Naked Forex": two lows at least six candles apart, the second one a little higher, and a close above the candle that made it.
    id: 'wammie', family: 'priceaction', find: both(1, x => {
      const at = swingsOf(x);
      let used = null;
      return i => {
        const { lows: [b, a] } = at(i);
        if (!a || b === used || b.at - a.at < 6 || i - b.at > 10 || b.price <= a.price || b.price > a.price + x.atr[i] || x.c[i] <= x.h[b.at]) return false;
        used = b;
        return true;
      };
    }),
  },
  {
    // Ross hook: after a turn of the structure the price stops for the first time, and then it closes beyond the place where it stopped.
    id: 'rossHook', family: 'priceaction', find: both(2, x => {
      const { choch, legs } = x.structure, levels = new Map(legs.map(({ to, level }) => [to, level]));
      let level = NaN, top = -Infinity, hook = NaN, at = -Infinity;
      return i => {
        if (choch[i] > 0) { [level, top, hook, at] = [levels.get(i), x.h[i], NaN, i]; return false; }
        if (Number.isNaN(level)) return false;
        if (x.c[i] < level || i - at > 30) { level = NaN; return false; }
        if (Number.isNaN(hook)) { if (x.h[i] < top) hook = top; top = Math.max(top, x.h[i]); return false; }
        const go = x.c[i] > hook;
        if (go) level = NaN;
        return go;
      };
    }),
  },
  // Al Brooks on the average of 20
  {
    // Twenty gap bars: for twenty candles and more the price has not come down to the average. The first touch is bought.
    id: 'gapBars', family: 'priceaction', find: both(42, x => {
      const line = x.ema(20);
      let apart = 0;
      return i => {
        const was = apart;
        apart = x.l[i] > line[i] ? apart + 1 : 0;
        return was >= 20 && !apart && x.c[i] > line[i] - 0.5 * x.atr[i];
      };
    }),
  },
  {
    // Moving average gap bar: a strong rise, and the first candle in forty that lies below the average as a whole. The top is usually tested again.
    id: 'averageGapBar', family: 'priceaction', find: both(62, x => {
      const line = x.ema(20);
      let since = 0;
      return i => {
        const was = since, below = x.h[i] < line[i];
        since = below ? 0 : since + 1;
        return below && was >= 40 && line[i] > line[i - 20] + x.atr[i];
      };
    }),
  },
  {
    // Micro double bottom: in a rise two candles side by side stop at the same low, and the next one closes above both.
    id: 'microDouble', family: 'priceaction', find: both(52, x => {
      const slow = x.ema(50);
      return i => x.c[i] > slow[i] && colour(x, i - 2) < 0 && Math.abs(x.l[i - 1] - x.l[i - 2]) < 0.05 * x.atr[i] && x.c[i] > Math.max(x.h[i - 1], x.h[i - 2]);
    }),
  },
  // Wyckoff: a flat range, its false edges and the way out of it
  {
    // Spring: the price pokes below a flat range and closes back in it.
    id: 'spring', family: 'wyckoff', find: both(44, x => {
      const flat = flatRange(x), bottom = x.bottom(RANGE);
      return i => flat(i - 1) && x.l[i] < bottom[i - 1] && x.c[i] > bottom[i - 1];
    }),
  },
  {
    // The test of a spring: within 15 candles the price dips to the same edge, no longer as deep, and closes up.
    id: 'springTest', family: 'wyckoff', find: both(44, x => {
      const flat = flatRange(x), bottom = x.bottom(RANGE);
      let edge = NaN, deep = NaN, at = -Infinity;
      return i => {
        const held = i - at >= 3 && i - at <= 15 && x.l[i] > deep && x.l[i] < edge + 0.5 * x.atr[i] && x.c[i] > edge && x.c[i] > x.o[i] && x.c[i] > x.c[i - 1];
        if (held || x.c[i] < deep) at = -Infinity;
        if (flat(i - 1) && x.l[i] < bottom[i - 1] && x.c[i] > bottom[i - 1]) [edge, deep, at] = [bottom[i - 1], x.l[i], i];
        return held;
      };
    }),
  },
  {
    // Sign of strength: a big candle leaves the flat range for good.
    id: 'strength', family: 'wyckoff', find: both(44, x => {
      const flat = flatRange(x), top = x.top(RANGE);
      return i => flat(i - 1) && x.c[i] > top[i - 1] && body(x, i) > 1.2 * x.atr[i - 1];
    }),
  },
  {
    // Last point of support: after leaving the range the price comes back to its edge, and the edge holds.
    id: 'lastSupport', family: 'wyckoff', find: both(44, x => {
      const flat = flatRange(x), top = x.top(RANGE);
      let edge = NaN, at = -Infinity;
      return i => {
        const held = i - at >= 2 && i - at <= 20 && x.l[i] < edge + 0.3 * x.atr[i] && x.c[i] > edge && x.c[i] > x.o[i];
        if (held || x.c[i] < edge - 0.5 * x.atr[i]) at = -Infinity;
        if (flat(i - 1) && x.c[i] > top[i - 1]) [edge, at] = [top[i - 1], i];
        return held;
      };
    }),
  },
];

const RANGE = 40; // candles of a trading range
/** Whether the last candles moved sideways: all of them fit into five usual ranges of one candle. */
function flatRange(x) {
  const top = x.top(RANGE), bottom = x.bottom(RANGE);
  return i => top[i] - bottom[i] < 5 * x.atr[i];
}
