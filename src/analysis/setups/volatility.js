// Calm and storm: narrow ranges that end in a jump, bands that squeeze and open, days that have gone their usual way.

import { both, crosses, each, sign, swingsOf } from '../chart.js';
import { atr, ema, extreme, known, trueRange } from '../series.js';

export const VOLATILITY = [
  {
    id: 'bandBreak', family: 'volatility', find: x => {
      const { mean, deviation } = x.bands;
      const narrowest = extreme(deviation.map(v => (Number.isNaN(v) ? Infinity : v)), 100, -1);
      return each(x, 121, i => (deviation[i - 1] < 1.25 * narrowest[i - 1] && Math.abs(x.c[i] - mean[i]) > 2 * deviation[i] ? sign(x.c[i] - mean[i]) : 0));
    },
  },
  {
    // Crabel: the candle before was the narrowest of seven, and now the price closes beyond it.
    id: 'nr7', family: 'volatility', find: both(8, x => {
      const size = i => x.h[i] - x.l[i];
      return i => x.c[i] > x.h[i - 1] && [2, 3, 4, 5, 6, 7].every(k => size(i - k) > size(i - 1));
    }),
  },
  {
    id: 'nr4inside', family: 'volatility', find: both(6, x => {
      const size = i => x.h[i] - x.l[i];
      return i => x.c[i] > x.h[i - 1] && x.h[i - 1] < x.h[i - 2] && x.l[i - 1] > x.l[i - 2] && size(i - 3) > size(i - 1) && size(i - 4) > size(i - 1);
    }),
  },
  {
    // The squeeze of John Carter: the Bollinger bands lay inside the channel of Keltner for six candles and have just come out.
    id: 'squeezeFire', family: 'volatility', find: both(40, x => {
      const tight = squeezed(x), { mean } = x.bands, top = x.top(20), bottom = x.bottom(20);
      let calm = 0;
      return i => {
        const was = calm;
        calm = tight(i) ? calm + 1 : 0;
        return !calm && was >= 6 && x.c[i] > ((top[i] + bottom[i]) / 2 + mean[i]) / 2;
      };
    }),
  },
  {
    // Bollinger's head fake: the first break out of a squeeze goes the wrong way and is taken back within three candles.
    id: 'squeezeFake', family: 'volatility', find: both(121, x => {
      const { mean, deviation } = x.bands, narrowest = extreme(deviation.map(v => (Number.isNaN(v) ? Infinity : v)), 100, -1);
      const under = i => x.c[i] < mean[i] - 2 * deviation[i];
      let at = -Infinity;
      return i => {
        if (under(i) && !under(i - 1) && deviation[i - 1] < 1.25 * narrowest[i - 1]) at = i;
        const back = i > at && i - at <= 3 && !under(i) && x.c[i] > x.h[at];
        if (back) at = -Infinity;
        return back;
      };
    }),
  },
  {
    // Walking the band: three closes in a row above the upper one are strength, not a reason to sell.
    id: 'bandWalk', family: 'volatility', find: both(24, x => {
      const { mean, deviation } = x.bands, above = i => x.c[i] > mean[i] + 2 * deviation[i];
      return i => above(i) && above(i - 1) && above(i - 2) && !above(i - 3);
    }),
  },
  {
    // Bollinger's W: the first low under the lower band, the second one inside the bands, and a close above the peak between them.
    id: 'wBottom', family: 'volatility', find: both(24, x => {
      const at = swingsOf(x), { mean, deviation } = x.bands, edge = i => mean[i] - 2 * deviation[i];
      return i => {
        const { lows: [b, a], highs } = at(i), neck = highs.find(swing => swing.at > a?.at && swing.at < b.at);
        return neck && a.price < edge(a.at) && b.price > edge(b.at) && Math.abs(a.price - b.price) < 1.5 * x.atr[i] && crosses(x, i, neck.price, 1);
      };
    }),
  },
  {
    // The middle of the bands as a support: it rises, the upper band was touched not long ago, the price dips to it and closes above.
    id: 'bandMiddle', family: 'volatility', find: both(42, x => {
      const { mean, deviation } = x.bands;
      let touched = -Infinity;
      return i => {
        if (x.h[i] > mean[i] + 2 * deviation[i]) touched = i;
        return i - touched <= 20 && mean[i] > mean[i - 5] && x.l[i] <= mean[i] && x.c[i] > mean[i] && x.c[i] > x.o[i] && x.c[i - 1] > mean[i - 1];
      };
    }),
  },
  {
    // Larry Williams: the day's open plus half of yesterday's range, passed for the first time today.
    id: 'volatilityBreak', family: 'volatility', find: both(30, x => {
      const { high, low, open, top } = x.days, level = i => open[i] + 0.5 * (high[i] - low[i]);
      return i => crosses(x, i, level(i), 1) && top[i - 1] <= level(i);
    }),
  },
  {
    // The price has already fallen today as far as it usually goes in a whole day.
    id: 'dayRange', family: 'volatility', find: both(30, x => {
      const { open, range, bottom } = x.days, level = i => open[i] - range[i];
      return i => x.c[i] <= level(i) && bottom[i - 1] > level(i);
    }),
  },
  {
    // Crabel: two candles together took less room than any two of the last twenty, and now the price closes above both.
    id: 'twoBarNr', family: 'volatility', find: both(24, x => {
      const size = i => Math.max(x.h[i], x.h[i - 1]) - Math.min(x.l[i], x.l[i - 1]);
      return i => {
        if (x.c[i] <= Math.max(x.h[i - 1], x.h[i - 2])) return false;
        for (let k = 2; k <= 20; k++) if (size(i - k) <= size(i - 1)) return false;
        return true;
      };
    }),
  },
  {
    // The bulge: the bands were wider than in all of the last 125 candles and begin to narrow. The fall that opened them is over.
    id: 'bulge', family: 'volatility', find: both(146, x => {
      const { mean, deviation } = x.bands, widest = extreme(known(deviation), 125, 1);
      return i => deviation[i - 1] === widest[i - 1] && deviation[i] < deviation[i - 1] && x.c[i] < mean[i];
    }),
  },
  {
    // Kathy Lien's double bands: trends live between one and two deviations. Two closes were below that zone, and this one is in it.
    id: 'doubleBands', family: 'volatility', find: both(24, x => {
      const { mean, deviation } = x.bands, over = i => x.c[i] - mean[i] - deviation[i];
      return i => over(i) > 0 && over(i) < deviation[i] && over(i - 1) < 0 && over(i - 2) < 0;
    }),
  },
  {
    // STARC bands: two ranges of 15 candles around the average of 6. The low went through the lower one, and the close is back above it.
    id: 'starc', family: 'volatility', find: both(22, x => {
      const line = x.sma(6), range = atr(x, 15), edge = i => line[i] - 2 * range[i];
      return i => x.l[i] < edge(i) && x.c[i] > edge(i) && x.l[i - 1] >= edge(i - 1);
    }),
  },
  {
    // Cooper's expansion breakout: a new high of sixty candles on the widest candle of ten.
    id: 'expansionBreak', family: 'volatility', find: both(62, x => {
      const top = x.top(60), wide = widestOf(x);
      return i => x.h[i] === top[i] && wide(i) && x.c[i] > (x.h[i] + x.l[i]) / 2;
    }),
  },
  {
    // The widest candle of ten leaves the average of 50 upwards.
    id: 'fiftyExpansion', family: 'volatility', find: both(62, x => {
      const line = x.ema(50), wide = widestOf(x);
      return i => wide(i) && x.l[i] < line[i] + 0.2 * x.atr[i] && x.c[i] > line[i] + 0.5 * x.atr[i] && x.c[i] > x.o[i] && x.c[i - 1] < line[i] + 0.5 * x.atr[i];
    }),
  },
];

/** Whether a candle is wider than each of the nine before it. */
function widestOf({ h, l }) {
  return i => { for (let k = 1; k < 10; k++) if (h[i - k] - l[i - k] >= h[i] - l[i]) return false; return true; };
}

/** Whether the Bollinger bands (20, 2) lie inside the channel of Keltner (20, 1.5 ranges). */
function squeezed(x) {
  const { mean, deviation } = x.bands, middle = x.ema(20), range = ema(trueRange(x), 20);
  return i => mean[i] + 2 * deviation[i] < middle[i] + 1.5 * range[i] && mean[i] - 2 * deviation[i] > middle[i] - 1.5 * range[i];
}
