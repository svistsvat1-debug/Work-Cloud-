// The trend: where it starts, and where to join it after a pullback.

import { both, colour, crosses, each, over, rejects, sign } from '../chart.js';
import { aroon, atr, ema, extreme, hull, regression, trailing } from '../series.js';

export const TREND = [
  {
    id: 'emaPullback', family: 'trend', find: x => {
      const fast = x.ema(20), middle = x.ema(50), slow = x.ema(200);
      return each(x, 200, i => {
        const side = fast[i] > middle[i] && middle[i] > slow[i] ? 1 : fast[i] < middle[i] && middle[i] < slow[i] ? -1 : 0;
        return side && side * ((side > 0 ? x.l[i] : x.h[i]) - fast[i]) <= 0 && side * (x.c[i] - fast[i]) > 0 && colour(x, i) === side ? side : 0;
      });
    },
  },
  {
    id: 'emaCross', family: 'trend', find: x => {
      const fast = x.ema(9), slow = x.ema(21);
      return each(x, 22, i => (sign(fast[i] - slow[i]) !== sign(fast[i - 1] - slow[i - 1]) ? sign(fast[i] - slow[i]) : 0));
    },
  },
  {
    id: 'adxTrend', family: 'trend', find: x => {
      const { strength, up, down } = x.adx;
      return each(x, 30, i => (strength[i] > 25 && strength[i - 1] <= 25 ? sign(up[i] - down[i]) : 0));
    },
  },
  {
    id: 'donchian', family: 'trend', find: x => {
      const top = extreme(x.h, 20, 1), bottom = extreme(x.l, 20, -1);
      return each(x, 22, i => (x.c[i] > top[i - 1] && x.c[i - 1] <= top[i - 2] ? 1 : x.c[i] < bottom[i - 1] && x.c[i - 1] >= bottom[i - 2] ? -1 : 0));
    },
  },
  {
    id: 'supertrend', family: 'trend', find: x => {
      const { side } = x.supertrend;
      return each(x, 20, i => (side[i] !== side[i - 1] ? side[i] : 0));
    },
  },
  {
    id: 'parabolic', family: 'trend', find: x => {
      const side = x.parabolic;
      return each(x, 20, i => (side[i] !== side[i - 1] ? side[i] : 0));
    },
  },
  {
    id: 'macdCross', family: 'trend', find: x => {
      const { line, signal } = x.macd;
      return each(x, 40, i => {
        const side = sign(line[i] - signal[i]);
        return side !== sign(line[i - 1] - signal[i - 1]) && side * line[i] < 0 ? side : 0; // up only from below zero
      });
    },
  },
  {
    id: 'ichimoku', family: 'trend', find: x => {
      const { quick, base, slow } = x.ichimoku;
      return each(x, 80, i => {
        const side = sign(quick[i] - base[i]);
        if (!side || side === sign(quick[i - 1] - base[i - 1])) return 0;
        const cloud = [(quick[i - 26] + base[i - 26]) / 2, slow[i - 26]];
        return cloud.every(edge => side * (x.c[i] - edge) > 0) ? side : 0;
      });
    },
  },
  { id: 'goldenCross', family: 'trend', find: both(201, x => { const quick = x.ema(50), slow = x.ema(200); return i => over(quick, slow, i); }) },
  {
    id: 'ema200Bounce', family: 'trend', find: both(221, x => {
      const slow = x.ema(200);
      return i => slow[i] > slow[i - 20] && rejects(x, i, slow[i], 0.2 * x.atr[i]) === 1;
    }),
  },
  {
    // Guppy: the slowest of the six quick averages has risen above the fastest of the six slow ones.
    id: 'guppy', family: 'trend', find: both(62, x => {
      const traders = [15, 12, 10, 8, 5, 3].map(period => x.ema(period)), investors = [30, 35, 40, 45, 50, 60].map(period => x.ema(period));
      const apart = i => {
        let lowest = Infinity;
        for (const line of traders) if (line[i] < lowest) lowest = line[i];
        for (const line of investors) if (line[i] >= lowest) return false;
        return true;
      };
      let was = true;
      return i => { const now = apart(i), fresh = now && !was; was = now; return fresh; };
    }),
  },
  {
    id: 'hullTurn', family: 'trend', find: both(64, x => {
      const line = hull(x.c, 55);
      return i => line[i] > line[i - 1] && line[i - 1] <= line[i - 2];
    }),
  },
  {
    id: 'trix', family: 'trend', find: both(50, x => {
      const line = ema(ema(x.ema(15), 15, 14), 15, 28); // smoothed three times; TRIX is its change
      return i => line[i] > line[i - 1] && line[i - 1] <= line[i - 2];
    }),
  },
  {
    id: 'aroon', family: 'trend', find: both(28, x => {
      const { up, down } = aroon(x, 25);
      const rising = i => up[i] > 70 && down[i] < 30;
      return i => rising(i) && !rising(i - 1);
    }),
  },
  {
    id: 'turtle55', family: 'trend', find: both(57, x => {
      const top = x.top(55);
      return i => x.c[i] > top[i - 1] && x.c[i - 1] <= top[i - 2];
    }),
  },
  {
    // Elder's impulse: the average and the histogram of MACD began to rise together, and the slow trend is up as well.
    id: 'elderImpulse', family: 'trend', find: both(60, x => {
      const line = x.ema(13), slow = x.ema(50), { line: quick, signal } = x.macd;
      const green = i => line[i] > line[i - 1] && quick[i] - signal[i] > quick[i - 1] - signal[i - 1];
      return i => green(i) && !green(i - 1) && slow[i] > slow[i - 5] && x.c[i] > slow[i];
    }),
  },
  {
    // Elder-ray: the average rises, the bears still push the lows below it, but weaker and weaker.
    id: 'elderRay', family: 'trend', find: both(30, x => {
      const line = x.ema(13), bears = i => x.l[i] - line[i];
      return i => line[i] > line[i - 3] && bears(i) < 0 && bears(i) > bears(i - 1) && bears(i - 1) < bears(i - 2) && colour(x, i) > 0;
    }),
  },
  {
    // Chandelier exit: a stop three ranges below the top of 22 candles; it turned from above the price to below it.
    id: 'chandelier', family: 'trend', find: x => {
      const top = x.top(22), bottom = x.bottom(22), range = atr(x, 22);
      let side = 0;
      return each(x, 24, i => {
        const was = side;
        if (x.c[i] > bottom[i - 1] + 3 * range[i - 1]) side = 1;
        if (x.c[i] < top[i - 1] - 3 * range[i - 1]) side = was === 1 || !was ? -1 : side;
        return was && side !== was ? side : 0;
      });
    },
  },
  {
    // UT Bot: a stop that follows the price two ranges behind and jumps to the other side when the close crosses it.
    id: 'utBot', family: 'trend', find: x => trailing(x.c, atr(x, 10).map(v => 2 * v), 12),
  },
  {
    // A channel of two deviations around the straight line through the last 50 closes: the channel goes up, and the price
    // has just come back from under its lower edge.
    id: 'regressionChannel', family: 'trend', find: both(52, x => {
      const { value, slope, deviation } = regression(x.c, 50);
      const below = i => x.c[i] < value[i] - 2 * deviation[i];
      return i => slope[i] * 50 > 2 * x.atr[i] && below(i - 1) && !below(i);
    }),
  },
  {
    // The average price of the day, as VWAP without volumes: the price stayed above it, dipped to it and bounced.
    id: 'dayAverage', family: 'trend', find: both(30, x => {
      const { start } = x.days;
      let sum = 0, count = 0;
      return i => {
        if (!start[i]) return false; // nobody knows when the first day on the chart began
        if (start[i] === i) [sum, count] = [0, 0];
        sum += (x.h[i] + x.l[i] + x.c[i]) / 3;
        count++;
        return count > 20 && x.c[i - 10] > sum / count && rejects(x, i, sum / count, 0.15 * x.atr[i]) === 1;
      };
    }),
  },
  {
    // Heikin Ashi: after three red candles the first green one without a lower wick.
    id: 'heikinTurn', family: 'trend', find: both(20, x => {
      const { open, close } = x.heikinAshi, red = i => close[i] < open[i];
      return i => red(i - 1) && red(i - 2) && red(i - 3) && close[i] > open[i] && x.l[i] >= open[i] - 0.05 * x.atr[i];
    }),
  },
  {
    // The Alligator of Bill Williams is awake, and the price passes the last fractal above its teeth.
    id: 'fractalBreak', family: 'trend', find: both(40, x => {
      const teeth = ema(x.middle, 15); // the same smoothing as Wilder's over 8 candles
      let level = NaN;
      return i => {
        const k = i - 2;
        if (x.h[k] > Math.max(x.h[k - 1], x.h[k - 2]) && x.h[k] >= Math.max(x.h[k + 1], x.h[k + 2])) level = x.h[k];
        const broken = level > teeth[i - 5] && crosses(x, i, level, 1);
        if (broken) level = NaN;
        return broken;
      };
    }),
  },
  {
    // Ichimoku: the price leaves the cloud upwards, Tenkan is above Kijun, and the price of 26 candles ago is below.
    id: 'kumoBreak', family: 'trend', find: both(80, x => {
      const { quick, base } = x.ichimoku, out = i => x.c[i] > cloud(x, i)[1];
      return i => out(i) && !out(i - 1) && quick[i] > base[i] && x.c[i] > x.h[i - 26];
    }),
  },
  {
    id: 'kijunBounce', family: 'trend', find: both(80, x => {
      const { base } = x.ichimoku;
      return i => x.c[i] > cloud(x, i)[1] && base[i] > cloud(x, i)[1] && rejects(x, i, base[i], 0.15 * x.atr[i]) === 1;
    }),
  },
  {
    // The cloud of the future changes its colour while the price is already on the right side.
    id: 'kumoTwist', family: 'trend', find: both(80, x => {
      const { quick, base, slow } = x.ichimoku, green = i => (quick[i] + base[i]) / 2 > slow[i];
      return i => green(i) && !green(i - 1) && x.c[i] > cloud(x, i)[1];
    }),
  },
  {
    // Holy Grail of Linda Raschke: a strong trend, the first dip to the average of 20, and a close above the last high.
    id: 'holyGrail', family: 'trend', find: both(40, x => {
      const { strength, up, down } = x.adx, line = x.ema(20);
      let touched = -Infinity;
      return i => {
        if (!(strength[i] > 30 && up[i] > down[i])) { touched = -Infinity; return false; }
        const go = i - touched <= 3 && x.c[i] > x.h[i - 1] && x.c[i] > line[i];
        if (x.l[i] <= line[i]) touched = i;
        if (go) touched = -Infinity;
        return go;
      };
    }),
  },
  {
    // Connors: above the average of 200, below the average of 5, and three candles in a row with lower highs and lower lows.
    id: 'threeDown', family: 'trend', find: both(202, x => {
      const slow = x.sma(200), quick = x.sma(5), lower = i => x.h[i] < x.h[i - 1] && x.l[i] < x.l[i - 1];
      return i => lower(i) && lower(i - 1) && lower(i - 2) && !lower(i - 3) && x.c[i] > slow[i] && x.c[i] < quick[i];
    }),
  },
  {
    // Connors' Double 7: the lowest close of seven candles above the average of 200.
    id: 'doubleSevens', family: 'trend', find: both(202, x => {
      const slow = x.sma(200), low = extreme(x.c, 7, -1);
      return i => x.c[i] > slow[i] && x.c[i] <= low[i] && x.c[i - 1] > low[i - 1];
    }),
  },
];

/** The edges of the Ichimoku cloud over candle i: [lower, upper]. It was drawn 26 candles ago. */
function cloud({ ichimoku: { quick, base, slow } }, i) {
  const a = (quick[i - 26] + base[i - 26]) / 2, b = slow[i - 26];
  return a < b ? [a, b] : [b, a];
}
