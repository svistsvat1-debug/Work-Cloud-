// Whole strategies from the books of known traders: when to trade, what to wait for and where to enter.

import { body, both, over } from '../chart.js';
import { ema, regression, rsi, stochastic } from '../series.js';

export const BOOKS = [
  // Larry Connors: above the average of 200 buy what has just been sold
  {
    // RSI 4 falls under 25.
    id: 'rsi25', family: 'oscillators', find: both(202, x => { const quick = rsi(x, 4), slow = x.sma(200); return i => x.c[i] > slow[i] && quick[i] < 25 && quick[i - 1] >= 25; }),
  },
  {
    // TPS: RSI 2 stays under 25 for the second candle in a row.
    id: 'tps', family: 'oscillators', find: both(202, x => {
      const quick = rsi(x, 2), slow = x.sma(200);
      return i => x.c[i] > slow[i] && quick[i] < 25 && quick[i - 1] < 25 && quick[i - 2] >= 25;
    }),
  },
  {
    // %b: for the third candle in a row the close lies in the lowest fifth of the Bollinger bands.
    id: 'percentB', family: 'oscillators', find: both(202, x => {
      const { mean, deviation } = x.bands, slow = x.sma(200), low = i => x.c[i] < mean[i] - 1.2 * deviation[i]; // a fifth of four deviations up from the lower band
      return i => x.c[i] > slow[i] && low(i) && low(i - 1) && low(i - 2) && !low(i - 3);
    }),
  },
  {
    // Multiple days down: four of the last five closes were lower, and the price is under the average of 5.
    id: 'multipleDown', family: 'oscillators', find: both(202, x => {
      const slow = x.sma(200), quick = x.sma(5), many = i => [0, 1, 2, 3, 4].filter(k => x.c[i - k] < x.c[i - k - 1]).length >= 4;
      return i => x.c[i] > slow[i] && x.c[i] < quick[i] && many(i) && !many(i - 1);
    }),
  },
  // Dave Landry: pullbacks
  {
    // Bow tie: the averages of 10, 20 and 30 change their order within five candles. Then a candle with a lower high and a lower low, and a close above it.
    id: 'bowTie', family: 'trend', find: both(40, x => {
      const [a, b, c] = [x.sma(10), x.ema(20), x.ema(30)];
      let fell = -Infinity, tied = -Infinity, level = NaN;
      return i => {
        if (a[i] < b[i] && b[i] < c[i]) [fell, tied, level] = [i, -Infinity, NaN];
        const up = a[i] > b[i] && b[i] > c[i];
        if (up && i - fell <= 5 && tied < fell) { tied = i; return false; }
        if (!up || i - tied > 15) { level = NaN; return false; }
        const go = x.c[i] > level;
        if (go) [tied, level] = [-Infinity, NaN];
        else if (Number.isNaN(level) && x.h[i] < x.h[i - 1] && x.l[i] < x.l[i - 1]) level = x.h[i];
        return go;
      };
    }),
  },
  {
    // Trend knockout: in a strong rise a candle throws out the impatient, under the lows of the two before it. The rise goes on when the price closes above its high.
    id: 'knockout', family: 'trend', find: both(40, x => {
      const { strength, up, down } = x.adx;
      let level = NaN, at = -Infinity;
      return i => {
        const go = i - at <= 3 && x.c[i] > level;
        if (go) at = -Infinity;
        else if (strength[i] > 30 && up[i] > down[i] && x.l[i] < Math.min(x.l[i - 1], x.l[i - 2]) && x.h[i] - x.l[i] > x.atr[i] && body(x, i) < 0) [level, at] = [x.h[i], i];
        return go;
      };
    }),
  },
  {
    // Persistent pullback: twenty candles climb along a straight line, three to seven give something back, and one closes above the last high.
    id: 'persistentPullback', family: 'trend', find: both(40, x => {
      const { slope, deviation } = regression(x.c, 20), top = x.top(8);
      const steady = i => 20 * slope[i] > 3 * x.atr[i] && deviation[i] < 0.8 * x.atr[i];
      return i => {
        let back = 1;
        while (back <= 8 && x.h[i - back] !== top[i - 1]) back++;
        return back >= 4 && back <= 8 && steady(i - back) && x.c[i] > x.h[i - 1] && x.c[i - 1] <= x.h[i - 2];
      };
    }),
  },
  // Jeff Cooper: hit and run
  {
    // 1-2-3-4: ADX above 30, three candles of rest, each with a lower low or inside the one before it, and on the fourth a close above the last high.
    id: 'oneTwoThreeFour', family: 'trend', find: both(40, x => {
      const { strength, up, down } = x.adx, rests = i => x.l[i] < x.l[i - 1] || x.h[i] < x.h[i - 1];
      return i => strength[i] > 30 && up[i] > down[i] && rests(i - 1) && rests(i - 2) && rests(i - 3) && x.h[i - 1] < x.h[i - 4] && x.c[i] > x.h[i - 1];
    }),
  },
  // Others
  {
    // Alexander Elder's three screens: the histogram of MACD on a scale five times larger rises, the stochastic has been under 30, and the price closes above the last high.
    id: 'tripleScreen', family: 'trend', find: both(175, x => {
      const quick = x.ema(60), slow = x.ema(130), line = quick.map((v, i) => v - slow[i]), signal = ema(line, 45, 129), { k } = x.stochastic;
      return i => line[i] - signal[i] > line[i - 5] - signal[i - 5] && k[i - 1] < 30 && x.c[i] > x.h[i - 1];
    }),
  },
  {
    // Stochastic pop of Jake Bernstein: no trend yet, the slow stochastic is above 50, and the quick one jumps over 80.
    id: 'stochasticPop', family: 'oscillators', find: both(75, x => {
      const { k } = x.stochastic, slow = stochastic(x, 70).k;
      return i => x.adx.strength[i] < 20 && slow[i] > 50 && k[i] > 80 && k[i - 1] <= 80;
    }),
  },
  {
    // Cowabunga from the school of Babypips: the quick averages cross upwards, and RSI 9, the stochastic, MACD and the trend on a scale sixteen times larger agree.
    id: 'cowabunga', family: 'trend', find: both(165, x => {
      const a = x.ema(5), b = x.ema(10), quick = x.ema(80), slow = x.ema(160), strength = rsi(x, 9), { k } = stochastic(x, 10, 3, 3), { line, signal } = x.macd;
      return i => over(a, b, i) && quick[i] > slow[i] && strength[i] > 50 && k[i] > k[i - 1] && k[i] < 80 && line[i] - signal[i] > line[i - 1] - signal[i - 1];
    }),
  },
];
