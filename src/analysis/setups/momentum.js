// More indicators of strength: how far, how straight and how willingly the price goes. Each with the rule its author gives.

import { both, each, over, sign } from '../chart.js';
import { atr, cci, change, ema, known, regression, sma, trueRange } from '../series.js';

/** A line leaves the zone under some level upwards. */
const leaves = (line, level) => i => line[i] >= level && line[i - 1] < level;

export const MOMENTUM = [
  {
    // Stochastic Momentum Index of William Blau (10, 3, 3): how far the close is from the middle of ten candles. It leaves the zone under -40.
    id: 'smi', family: 'oscillators', find: both(20, x => {
      const high = x.top(10), low = x.bottom(10), smooth = line => ema(ema(line, 3, 9), 3, 11);
      const near = smooth(x.c.map((v, i) => v - (high[i] + low[i]) / 2)), room = smooth(high.map((v, i) => v - low[i]));
      return leaves(near.map((v, i) => (room[i] ? 200 * v / room[i] : 0)), -40);
    }),
  },
  {
    // Relative Momentum Index of Roger Altman: RSI that compares the price with five candles ago. It leaves the zone under 20.
    id: 'rmi', family: 'oscillators', find: both(40, x => {
      const move = change(x.c, 5), smooth = line => ema(line, 27, 5), up = smooth(move.map(v => Math.max(0, v))), all = smooth(move.map(Math.abs)); // 27: Wilder's smoothing over 14
      return leaves(up.map((v, i) => (all[i] ? 100 * v / all[i] : 50)), 20);
    }),
  },
  {
    // Detrended price (21): the price of eleven candles ago has passed the average of 21 after three candles below it.
    id: 'dpo', family: 'oscillators', find: both(36, x => { const line = x.sma(21), above = i => x.c[i - 11] > line[i]; return i => above(i) && !above(i - 1) && !above(i - 2) && !above(i - 3); }),
  },
  {
    // Psychological line (12): more than three quarters of the candles fell, and the share of those that rose is growing again.
    id: 'psychological', family: 'oscillators', find: both(14, x => leaves(sma(change(x.c).map(v => (v > 0 ? 100 : 0)), 12).map(v => Math.round(10 * v) / 10), 25.1)),
  },
  {
    // Pretty Good Oscillator of Mark Johnson: the close is three ranges above the average of 14, and he buys there.
    id: 'prettyGood', family: 'oscillators', find: both(16, x => { const line = x.sma(14), range = ema(trueRange(x), 14); return leaves(x.c.map((v, i) => (v - line[i]) / range[i]), 3); }),
  },
  {
    // Chande's forecast oscillator: three closes lay below the line that regression over 14 candles had drawn for them, and this one lies above.
    id: 'forecast', family: 'oscillators', find: both(20, x => {
      const { value, slope } = regression(x.c, 14), above = i => x.c[i] > value[i - 1] + slope[i - 1];
      return i => above(i) && !above(i - 1) && !above(i - 2) && !above(i - 3);
    }),
  },
  {
    // Chande's Qstick: the average body of eight candles becomes green.
    id: 'qstick', family: 'oscillators', find: both(12, x => { const line = ema(x.c.map((v, i) => v - x.o[i]), 8); return i => line[i] > 0 && line[i - 1] <= 0; }),
  },
  {
    // Random Walk Index of Michael Poulos: the price has gone further up than chance would carry it, and not so far down.
    id: 'randomWalk', family: 'trend', find: both(32, x => {
      const { up, down } = randomWalk(x);
      return i => up[i] > 1 && down[i] < 1 && !(up[i - 1] > 1 && down[i - 1] < 1);
    }),
  },
  {
    // Polarized Fractal Efficiency of Hans Hannula (10, 5): the way of the last ten candles is nearly straight. It passes 60.
    id: 'fractalEfficiency', family: 'trend', find: both(30, x => {
      const one = x.c.map((v, i) => (i && x.atr[i] ? Math.hypot((v - x.c[i - 1]) / x.atr[i], 1) : 1)), way = sma(one, 10);
      const value = x.c.map((v, i) => { const far = i < 24 ? 0 : (v - x.c[i - 10]) / x.atr[i]; return far ? 10 * sign(far) * Math.hypot(far, 10) / way[i] : 0; });
      const line = ema(value, 5);
      return leaves(line, 60);
    }),
  },
  {
    // Trend Intensity Index: more than four fifths of what the last 30 candles were away from the average of 60 was above it.
    id: 'trendIntensity', family: 'trend', find: both(92, x => {
      const line = x.sma(60), away = known(x.c.map((v, i) => v - line[i])), up = sma(away.map(v => Math.max(0, v)), 30), all = sma(away.map(Math.abs), 30);
      return leaves(up.map((v, i) => (all[i] ? 100 * v / all[i] : 50)), 80);
    }),
  },
  {
    // Kaufman's efficiency ratio (10) passes 0.6: the price has stopped wandering about and goes one way.
    id: 'efficiencyRatio', family: 'trend', find: x => {
      const far = change(x.c, 10), way = sma(change(x.c).map(Math.abs), 10), straight = i => Math.abs(far[i]) / (10 * way[i]);
      return each(x, 14, i => (straight(i) > 0.6 && straight(i - 1) <= 0.6 ? sign(far[i]) : 0));
    },
  },
  {
    // Ehlers' cyber cycle turns up below zero.
    id: 'cyberCycle', family: 'oscillators', find: both(40, x => { const line = cyberCycle(x.middle); return i => line[i - 1] < 0 && line[i] > line[i - 1] && line[i - 1] <= line[i - 2]; }),
  },
  // Patterns of Woodie's club on CCI 14
  {
    // Hook from the extreme: CCI was under -200 and turns up.
    id: 'hookExtreme', family: 'oscillators', find: both(20, x => { const line = cci(x, 14); return i => line[i - 1] < -200 && line[i] > line[i - 1] && line[i - 1] <= line[i - 2]; }),
  },
  {
    // GB 100: in a rise (six candles above zero) CCI falls through zero and under -100, but not for long, and comes back over -100.
    id: 'gbHundred', family: 'oscillators', find: both(22, x => {
      const line = cci(x, 14);
      let above = 0, below = 0, rising = false;
      return i => {
        above = line[i] > 0 ? above + 1 : 0;
        below = line[i] < 0 ? below + 1 : 0;
        if (above >= 6) rising = true;
        if (below >= 6) rising = false;
        return rising && line[i - 1] < -100 && line[i] >= -100;
      };
    }),
  },
  {
    // DeMark's range expansion index: the last candles against those two places earlier. It returns over -45 after no more than six candles there.
    id: 'tdRei', family: 'oscillators', find: both(12, x => {
      const line = rangeExpansion(x);
      let under = 0;
      return i => {
        const was = under;
        under = line[i] < -45 ? under + 1 : 0;
        return !under && was > 0 && was < 6;
      };
    }),
  },
  {
    // The Directional Movement of Welles Wilder by his own rule: +DI rises above -DI, and the price then passes the high of that very candle.
    id: 'extremePoint', family: 'trend', find: both(30, x => {
      const { up, down } = x.adx;
      let level = NaN;
      return i => {
        if (up[i] < down[i]) level = NaN;
        else if (over(up, down, i)) { level = x.h[i]; return false; }
        const go = x.c[i] > level;
        if (go) level = NaN;
        return go;
      };
    }),
  },
];

/** For each of 2 to 9 candles back: how far the price has gone since, in the steps that chance would make; the largest of them. */
function randomWalk({ n, h, l, ...x }) {
  const range = atr({ n, h, l, c: x.c }, 14), up = new Float64Array(n), down = new Float64Array(n);
  for (let i = 15; i < n; i++) for (let k = 2; k < 10; k++) {
    const step = range[i - 1] * Math.sqrt(k);
    up[i] = Math.max(up[i], (h[i] - l[i - k]) / step);
    down[i] = Math.max(down[i], (h[i - k] - l[i]) / step);
  }
  return { up, down };
}

function cyberCycle(p, alpha = 0.07) {
  const smooth = p.map((v, i) => (i < 3 ? v : (v + 2 * p[i - 1] + 2 * p[i - 2] + p[i - 3]) / 6)), out = new Float64Array(p.length);
  for (let i = 5; i < p.length; i++) out[i] = (1 - alpha / 2) ** 2 * (smooth[i] - 2 * smooth[i - 1] + smooth[i - 2]) + 2 * (1 - alpha) * out[i - 1] - (1 - alpha) ** 2 * out[i - 2];
  return out;
}

function rangeExpansion({ n, h, l }) {
  const net = new Float64Array(n), all = new Float64Array(n);
  for (let i = 2; i < n; i++) {
    const high = h[i] - h[i - 2], low = l[i] - l[i - 2];
    net[i] = high + low;
    all[i] = Math.abs(high) + Math.abs(low);
  }
  const a = sma(net, 5), b = sma(all, 5);
  return a.map((v, i) => (b[i] ? 100 * v / b[i] : 0));
}
