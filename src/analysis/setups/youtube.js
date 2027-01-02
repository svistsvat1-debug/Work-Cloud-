// Popular strategies from YouTube and from the blog of Pocket Option, exactly as their authors describe them.

import { body, colour, each, rejects, sign } from '../chart.js';
import { atr, cci, demarker, meanAndDeviation, rsi, sma, stochastic, vortex } from '../series.js';

export const YOUTUBE = [
  {
    id: 'ytTwoCandles', family: 'youtube', find: x => each(x, 20, i => {
      // A big candle and then one of the opposite colour: trade with the second one. Not after five of one colour.
      const side = colour(x, i), trigger = i - 1;
      const size = Math.abs(body(x, trigger)), wicks = x.h[trigger] - x.l[trigger] - size;
      const biggest = [2, 3, 4, 5].every(k => Math.abs(body(x, i - k)) < size);
      const run = [1, 2, 3, 4, 5].every(k => colour(x, i - k) === -side);
      return side && colour(x, trigger) === -side && biggest && !run && wicks < size && size > 0.8 * x.atr[i] && Math.abs(body(x, i)) > 0.2 * x.atr[i] ? side : 0;
    }),
  },
  {
    id: 'ytEnvelopes', family: 'youtube', find: x => {
      const middle = sma(x.c, 10), { k, d } = stochastic(x, 5, 3, 3);
      return each(x, 20, i => {
        const width = 0.0005 * middle[i];
        if (x.l[i] < middle[i] - width && k[i] < 20 && k[i] > d[i]) return 1;
        return x.h[i] > middle[i] + width && k[i] > 80 && k[i] < d[i] ? -1 : 0;
      });
    },
  },
  {
    id: 'ytBandsRsi', family: 'youtube', find: x => {
      // "Reverse logic": outside the band with an extreme RSI the move is expected to go on.
      const { mean, deviation } = meanAndDeviation(x.c, 14), quick = rsi(x, 7);
      return each(x, 20, i => (x.c[i] > mean[i] + 2 * deviation[i] && quick[i] > 70 ? 1 : x.c[i] < mean[i] - 2 * deviation[i] && quick[i] < 30 ? -1 : 0));
    },
  },
  {
    id: 'ytCrossFractal', family: 'youtube', find: x => {
      const fast = x.ema(5), slow = x.ema(13), calm = rsi(x, 20);
      let fractal = 0, at = -Infinity;
      return each(x, 30, i => {
        const k = i - 2;
        if (x.l[k] < Math.min(x.l[k - 1], x.l[k - 2], x.l[k + 1], x.l[k + 2])) [fractal, at] = [1, i];
        if (x.h[k] > Math.max(x.h[k - 1], x.h[k - 2], x.h[k + 1], x.h[k + 2])) [fractal, at] = [-1, i];
        const side = sign(fast[i] - slow[i]);
        return side !== sign(fast[i - 1] - slow[i - 1]) && fractal === side && i - at <= 5 && side * (calm[i] - 50) > 0 ? side : 0;
      });
    },
  },
  {
    id: 'ytThreeAverages', family: 'youtube', find: x => {
      const a = sma(x.c, 7), b = sma(x.c, 9), c = sma(x.c, 14);
      const order = i => (a[i] > b[i] && b[i] > c[i] ? 1 : a[i] < b[i] && b[i] < c[i] ? -1 : 0);
      return each(x, 20, i => (order(i) && order(i) !== order(i - 1) ? order(i) : 0));
    },
  },
  {
    id: 'ytAlligator', family: 'youtube', find: x => {
      const { middle } = x;
      const jaws = sma(middle, 15), teeth = sma(middle, 10), lips = sma(middle, 5), power = demarker(x, 10);
      const order = i => {
        const [j, t, l] = [jaws[i - 7], teeth[i - 6], lips[i - 4]];
        return l > t && t > j ? 1 : l < t && t < j ? -1 : 0;
      };
      return each(x, 40, i => {
        const side = order(i);
        return side && side !== order(i - 1) && side * (x.c[i] - x.c[i - 12]) > 0 && side * (power[i] - 50) > 0 ? side : 0;
      });
    },
  },
  {
    id: 'ytDirections', family: 'youtube', find: x => {
      const { up, down } = x.adx;
      return each(x, 30, i => (sign(up[i] - down[i]) !== sign(up[i - 1] - down[i - 1]) ? sign(up[i] - down[i]) : 0));
    },
  },
  {
    id: 'ytMacdRsi', family: 'youtube', find: x => {
      const { line, signal } = x.macd;
      return each(x, 40, i => {
        const side = sign(line[i] - signal[i]);
        return side !== sign(line[i - 1] - signal[i - 1]) && side * (x.rsi[i] - 50) > 0 && side * (x.rsi[i] - 50) < 20 ? side : 0;
      });
    },
  },
  {
    id: 'ytBandsCci', family: 'youtube', find: x => {
      const { mean, deviation } = meanAndDeviation(x.c, 13), value = cci(x, 23), { close } = x.heikinAshi;
      return each(x, 30, i => {
        if (x.l[i] <= mean[i] - 3 * deviation[i] && value[i] < -100 && close[i] > x.l[i]) return 1;
        return x.h[i] >= mean[i] + 3 * deviation[i] && value[i] > 100 && close[i] < x.h[i] ? -1 : 0;
      });
    },
  },
  {
    id: 'ytVortex', family: 'youtube', find: x => {
      const average = x.ema(20), { up, down } = vortex(x);
      return each(x, 30, i => {
        const side = sign(up[i] - down[i]);
        return side !== sign(up[i - 1] - down[i - 1]) && side * (x.c[i] - average[i]) > 0 ? side : 0;
      });
    },
  },
  {
    id: 'ytKeltner', family: 'youtube', find: x => {
      const middle = x.ema(30), range = atr(x, 15);
      const outside = i => (x.c[i] > middle[i] + 2 * range[i] ? 1 : x.c[i] < middle[i] - 2 * range[i] ? -1 : 0);
      return each(x, 32, i => (outside(i - 1) && !outside(i) ? -outside(i - 1) : 0));
    },
  },
  {
    // The price comes back to the Supertrend line, and the candle closes away from it.
    id: 'ytSupertrendRetest', family: 'youtube', find: x => {
      const { side, line } = x.supertrend;
      return each(x, 20, i => (side[i] === side[i - 1] && side[i] === side[i - 3] && rejects(x, i, line[i], 0.25 * x.atr[i]) === side[i] ? side[i] : 0));
    },
  },
  {
    // The dots of Parabolic SAR and a fresh fractal say the same.
    id: 'ytSarFractal', family: 'youtube', find: x => each(x, 20, i => {
      const k = i - 2, low = x.l[k] < Math.min(x.l[k - 1], x.l[k - 2], x.l[k + 1], x.l[k + 2]), high = x.h[k] > Math.max(x.h[k - 1], x.h[k - 2], x.h[k + 1], x.h[k + 2]);
      return low === high ? 0 : low && x.parabolic[i] > 0 ? 1 : high && x.parabolic[i] < 0 ? -1 : 0;
    }),
  },
  {
    // A level holds, and the stochastic turns in its extreme zone.
    id: 'ytLevelStochastic', family: 'youtube', find: x => each(x, 22, i => {
      const side = x.levels.bounce[i], { k, d } = x.stochastic;
      return side && side * (k[i] - d[i]) > 0 && side * (50 - Math.min(side * k[i - 1], side * k[i - 2]) * side) > 20 ? side : 0;
    }),
  },
  {
    // From the channel of Pocket Option itself: the price is outside the channel of Keltner with three ranges, RSI beyond 30 or 70.
    id: 'ytKeltnerRsi', family: 'youtube', find: x => {
      const middle = x.ema(20);
      const outside = i => (x.rsi[i] > 70 && x.h[i] > middle[i] + 3 * x.atr[i] ? 1 : x.rsi[i] < 30 && x.l[i] < middle[i] - 3 * x.atr[i] ? -1 : 0);
      return each(x, 32, i => (outside(i) && !outside(i - 1) ? -outside(i) : 0));
    },
  },
  {
    // From the channel of Pocket Option: the arrow of the indicator Fractal with the period of 2, the option goes away from it.
    id: 'poFractal', family: 'youtube', find: x => each(x, 20, i => {
      const k = i - 2, low = [1, 2].every(n => x.l[k] < x.l[k - n] && x.l[k] < x.l[k + n]), high = [1, 2].every(n => x.h[k] > x.h[k - n] && x.h[k] > x.h[k + n]);
      return low === high ? 0 : low ? 1 : -1;
    }),
  },
  {
    // The same channel: a quick RSI that breaks out of 30-70 is a sign of strength.
    id: 'poRsiBreak', family: 'youtube', find: x => {
      const quick = rsi(x, 5);
      return each(x, 20, i => (quick[i] > 70 && quick[i - 1] <= 70 ? 1 : quick[i] < 30 && quick[i - 1] >= 30 ? -1 : 0));
    },
  },
  {
    // The same channel: the price has touched a side of the channel of Keltner, and the candle already goes back.
    id: 'poKeltnerTouch', family: 'youtube', find: x => {
      const middle = x.ema(20), range = atr(x, 10);
      return each(x, 32, i => (x.l[i] <= middle[i] - 2 * range[i] && colour(x, i) > 0 ? 1 : x.h[i] >= middle[i] + 2 * range[i] && colour(x, i) < 0 ? -1 : 0));
    },
  },
  {
    // The blog of Pocket Option, for options of a minute: EMA 21 of this chart and of one five times longer, a short pullback of RSI 9.
    id: 'poEmaRsi', family: 'youtube', find: x => {
      const own = x.ema(21), longer = x.ema(105), quick = rsi(x, 9);
      return each(x, 110, i => {
        const side = sign(own[i] - longer[i]);
        return side * (x.c[i] - longer[i]) > 0 && side * (quick[i] - 50) > -20 && side * (quick[i - 1] - 50) <= -20 ? side : 0;
      });
    },
  },
  {
    // The same blog: EMA 5 crosses EMA 20, RSI 9 and the middle of the bands of Bollinger agree.
    id: 'poEmaBands', family: 'youtube', find: x => {
      const fast = x.ema(5), slow = x.ema(20), quick = rsi(x, 9), middle = sma(x.c, 20);
      return each(x, 30, i => {
        const side = sign(fast[i] - slow[i]);
        return side !== sign(fast[i - 1] - slow[i - 1]) && side * (quick[i] - 50) > 0 && side * (x.c[i] - middle[i]) > 0 ? side : 0;
      });
    },
  },
  {
    // For a minute: EMA 5 crosses EMA 13 soon after RSI 7 has been in its extreme zone.
    id: 'poEmaZone', family: 'youtube', find: x => {
      const fast = x.ema(5), slow = x.ema(13), quick = rsi(x, 7);
      return each(x, 30, i => {
        const side = sign(fast[i] - slow[i]);
        return side !== sign(fast[i - 1] - slow[i - 1]) && [1, 2, 3, 4, 5].some(k => side * (quick[i - k] - 50) < -20) ? side : 0;
      });
    },
  },
  {
    // For a minute: the price at a band of Bollinger, and the stochastic turns beyond 20 or 80.
    id: 'poBandsStochastic', family: 'youtube', find: x => {
      const { mean, deviation } = meanAndDeviation(x.c, 20), { k, d } = x.stochastic;
      return each(x, 30, i => {
        const turn = sign(k[i] - d[i]);
        if (turn === sign(k[i - 1] - d[i - 1])) return 0;
        if (turn > 0 && k[i] < 20 && Math.min(x.l[i], x.l[i - 1]) <= mean[i] - 2 * deviation[i]) return 1;
        return turn < 0 && k[i] > 80 && Math.max(x.h[i], x.h[i - 1]) >= mean[i] + 2 * deviation[i] ? -1 : 0;
      });
    },
  },
];
