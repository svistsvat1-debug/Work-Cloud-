// Popular indicators from TradingView and from the terminal of Pocket Option itself, each with the rule its authors give.
// Where an indicator divides by the price, a plain difference is used: over a few candles it is the same thing.

import { both, crosses, each, over, rejects, sign } from '../chart.js';
import { atr, awesome, cci, ema, extreme, rsi, sma, trailing, trueRange, wma } from '../series.js';

/** Indicators begin with candles they know nothing about; averages must not see those. */
const known = (line, otherwise = 0) => line.map(v => (Number.isNaN(v) ? otherwise : v));
const change = (c, candles = 1) => c.map((v, i) => (i < candles ? 0 : v - c[i - candles]));
/** An indicator that has just changed its side. */
const flips = side => i => side[i] > 0 && side[i - 1] < 0;

export const INDICATORS = [
  // Oscillators
  {
    // The Accelerator of Bill Williams: two rising bars above zero are enough, below it three are needed.
    id: 'acceleration', family: 'oscillators', find: both(45, x => {
      const line = awesome(x.middle), slow = sma(known(line), 5), up = i => line[i] - slow[i] > line[i - 1] - slow[i - 1];
      return i => up(i) && up(i - 1) && (line[i - 1] > slow[i - 1] ? !up(i - 2) : line[i] < slow[i] && up(i - 2) && !up(i - 3));
    }),
  },
  {
    // OsMA, the histogram of MACD: it fell for three candles below zero and has turned up.
    id: 'osma', family: 'oscillators', find: both(40, x => {
      const { line, signal } = x.macd, bar = i => line[i] - signal[i];
      return i => bar(i) < 0 && bar(i) > bar(i - 1) && bar(i - 1) < bar(i - 2) && bar(i - 2) < bar(i - 3) && bar(i - 3) < bar(i - 4);
    }),
  },
  { id: 'schaff', family: 'oscillators', find: both(80, x => { const line = schaff(x); return i => line[i] > 25 && line[i - 1] <= 25; }) },
  {
    // QQE: the smoothed RSI jumps over the line that follows it, and does so above 50.
    id: 'qqe', family: 'oscillators', find: both(80, x => {
      const line = ema(known(x.rsi, 50), 5), swing = known(change(line)).map(Math.abs), gap = ema(ema(swing, 27), 27, 26).map(v => 4.236 * v);
      const jump = trailing(line, gap, 54);
      return i => jump[i] > 0 && line[i] > 50;
    }),
  },
  {
    // True Strength Index of William Blau (25, 13) crosses its average of 13 on the right side of zero.
    id: 'tsi', family: 'oscillators', find: both(70, x => {
      const move = change(x.c), smooth = line => ema(ema(line, 25, 1), 13, 25), a = smooth(move), b = smooth(move.map(Math.abs));
      const line = a.map((v, i) => (b[i] ? 100 * v / b[i] : v && 0)), signal = ema(line, 13, 37);
      return i => over(line, signal, i) && line[i] > 0;
    }),
  },
  {
    // Know Sure Thing of Martin Pring: four speeds of the price in one line, and its average of 9.
    id: 'kst', family: 'oscillators', find: both(56, x => {
      const speeds = [[10, 10, 1], [15, 10, 2], [20, 10, 3], [30, 15, 4]].map(([candles, period, weight]) => [sma(change(x.c, candles), period), weight]);
      const line = new Float64Array(x.n).map((_, i) => speeds.reduce((sum, [speed, weight]) => sum + weight * (speed[i] || 0), 0)), signal = sma(line, 9);
      return i => over(line, signal, i);
    }),
  },
  { id: 'laguerreRsi', family: 'oscillators', find: both(30, x => { const line = laguerre(x.c, 0.5); return i => line[i] > 0.2 && line[i - 1] <= 0.2; }) },
  {
    // Chande's momentum: rises less falls as a share of the whole way. It comes back from under -50.
    id: 'cmo', family: 'oscillators', find: both(16, x => {
      const move = change(x.c), net = sma(move, 14), all = sma(move.map(Math.abs), 14), value = i => (all[i] ? 100 * net[i] / all[i] : 0);
      return i => value(i) >= -50 && value(i - 1) < -50;
    }),
  },
  {
    // Relative Vigor Index of John Ehlers: in a rise candles close near their tops. Above zero it crosses its own average.
    id: 'rvi', family: 'oscillators', find: both(20, x => {
      const weighted = f => i => (f(i) + 2 * f(i - 1) + 2 * f(i - 2) + f(i - 3)) / 6, line = new Float64Array(x.n);
      const bodies = weighted(i => x.c[i] - x.o[i]), ranges = weighted(i => x.h[i] - x.l[i]);
      const all = make => sma(line.map((_, i) => (i < 3 ? 0 : make(i))), 10), a = all(bodies), b = all(ranges), value = i => (b[i] ? a[i] / b[i] : 0), signal = weighted(value);
      return i => value(i) > 0 && value(i) > signal(i) && value(i - 1) <= signal(i - 1);
    }),
  },
  {
    // Woodie's favourite, the zero line reject: CCI 14 has been above zero for six candles, comes down to it and hooks up again.
    id: 'zeroReject', family: 'oscillators', find: both(20, x => {
      const line = cci(x, 14);
      let above = 0;
      return i => {
        const was = above;
        above = line[i] > 0 ? above + 1 : 0;
        return was >= 6 && above && line[i - 1] < 50 && line[i - 1] < line[i - 2] && line[i] > line[i - 1];
      };
    }),
  },
  {
    // Williams' Vix Fix: how far the low is under the highest close of 22 candles. The fear was unusual, and it has just gone.
    id: 'vixFix', family: 'oscillators', find: both(44, x => {
      const top = extreme(x.c, 22, 1), fear = known(top.map((v, i) => v - x.l[i])), mean = sma(fear, 20), edge = known(deviationOf(fear, mean, 20));
      const great = i => fear[i] >= mean[i] + 2 * edge[i];
      return i => great(i - 1) && !great(i);
    }),
  },
  {
    // Internal bar strength: a candle larger than usual has closed in the lowest tenth of its range.
    id: 'ibs', family: 'oscillators', find: both(16, x => i => x.h[i] - x.l[i] > 1.2 * x.atr[i] && x.c[i] - x.l[i] < 0.1 * (x.h[i] - x.l[i])),
  },
  { id: 'momentum', family: 'oscillators', find: both(12, x => i => x.c[i] > x.c[i - 10] && x.c[i - 1] <= x.c[i - 11]) },
  {
    // The Coppock curve: the speed over 14 and 11 candles, smoothed by 10, turns up below zero.
    id: 'coppock', family: 'oscillators', find: both(28, x => {
      const long = change(x.c, 14), short = change(x.c, 11), line = wma(long.map((v, i) => v + short[i]), 10);
      return i => line[i] < 0 && line[i] > line[i - 1] && line[i - 1] <= line[i - 2];
    }),
  },
  {
    // LazyBear's Impulse MACD says nothing while the average of 34 stays between the averages of highs and lows. It has just left them.
    id: 'impulseMacd', family: 'oscillators', find: both(100, x => {
      const typical = x.middle.map((v, i) => (2 * v + x.c[i]) / 3), once = ema(typical, 34), twice = ema(once, 34, 33), high = ema(x.h, 67); // 67: Wilder's smoothing over 34
      const out = i => 2 * once[i] - twice[i] > high[i];
      let calm = 0;
      return i => {
        const was = calm;
        calm = out(i) ? 0 : calm + 1;
        return !calm && was >= 5;
      };
    }),
  },
  {
    // Ehlers' inverse Fisher transform of RSI 5 leaves the lower zone.
    id: 'inverseFisher', family: 'oscillators', find: both(16, x => {
      const line = wma(rsi(x, 5).map(v => (Number.isNaN(v) ? 0 : 0.1 * (v - 50))), 9).map(Math.tanh);
      return i => line[i] > -0.5 && line[i - 1] <= -0.5;
    }),
  },
  {
    // R3 of Connors and Alvarez: above the average of 200, RSI 2 falls three candles in a row, at first from below 60, and is under 10 now.
    id: 'r3', family: 'oscillators', find: both(202, x => {
      const quick = rsi(x, 2), slow = x.sma(200);
      return i => x.c[i] > slow[i] && quick[i] < 10 && quick[i] < quick[i - 1] && quick[i - 1] < quick[i - 2] && quick[i - 2] < quick[i - 3] && quick[i - 3] < 60;
    }),
  },
  {
    // Lo and MacKinlay: when four candles go further than four independent steps would, moves go on; when less far, they are taken back.
    id: 'varianceRatio', family: 'oscillators', find: x => {
      const one = change(x.c), four = change(x.c, 4), small = sma(one.map(v => v * v), 64), large = sma(four.map(v => v * v), 64);
      return each(x, 70, i => {
        const ratio = large[i] / (4 * small[i]);
        return Math.abs(four[i]) < 1.5 * x.atr[i] || Math.abs(four[i - 1]) >= 1.5 * x.atr[i - 1] ? 0 : ratio > 1.3 ? sign(four[i]) : ratio < 0.7 ? -sign(four[i]) : 0;
      });
    },
  },
  // Trend
  {
    // Kaufman's adaptive average (10, 2, 30): quick in a trend, almost still without one.
    id: 'kama', family: 'trend', find: both(32, x => { const line = kaufman(x.c); return i => x.c[i] > line[i] && x.c[i - 1] <= line[i - 1]; }),
  },
  {
    // SSL channel: the close has left the averages of the highs and the lows (10) upwards after having been below them.
    id: 'ssl', family: 'trend', find: both(12, x => {
      const high = sma(x.h, 10), low = sma(x.l, 10);
      let side = 0;
      return i => {
        const was = side;
        side = x.c[i] > high[i] ? 1 : x.c[i] < low[i] ? -1 : side;
        return was < 0 && side > 0;
      };
    }),
  },
  {
    // Range Filter (100, 3): a line that stands still until the price goes three usual steps away from it. It began to rise after a fall.
    id: 'rangeFilter', family: 'trend', find: both(302, x => {
      const range = ema(ema(change(x.c).map(Math.abs), 100, 1), 199, 100);
      let line = NaN, side = 0;
      return i => {
        const price = x.c[i], old = Number.isNaN(line) ? price : line, step = 3 * range[i], was = side;
        line = price > old ? Math.max(old, price - step) : Math.min(old, price + step);
        side = line > old ? 1 : line < old ? -1 : side;
        return was < 0 && side > 0;
      };
    }),
  },
  { id: 'halfTrend', family: 'trend', find: both(12, x => flips(halfTrend(x))) },
  { id: 'trendMagic', family: 'trend', find: both(22, x => { const line = cci(x); return i => line[i] >= 0 && line[i - 1] < 0; }) },
  {
    // The stop of Chande and Kroll (10, 1, 9): the price has closed above the stop of those who sold.
    id: 'chandeKroll', family: 'trend', find: both(22, x => {
      const range = atr(x, 10), first = known(x.top(10).map((v, i) => v - range[i]), -Infinity), stop = extreme(first, 9, 1);
      return i => x.c[i] > stop[i] && x.c[i - 1] <= stop[i - 1];
    }),
  },
  { id: 'temaCross', family: 'trend', find: both(64, x => { const quick = tripled(x.c, 8), slow = tripled(x.c, 21); return i => over(quick, slow, i); }) },
  {
    // Renko with bricks of one average range: after bricks down a whole brick up.
    id: 'renko', family: 'trend', find: x => {
      let end = NaN, side = 0;
      return each(x, 20, i => {
        const brick = x.atr[i], way = (x.c[i] - end) / brick, was = side;
        if (Number.isNaN(end)) { end = x.c[i]; return 0; }
        const needed = way * side < 0 ? 2 : 1; // the last brick has to be taken back first
        if (Math.abs(way) < needed) return 0;
        side = sign(way);
        end += Math.trunc(way) * brick;
        return was && side !== was ? side : 0;
      });
    },
  },
  {
    // Three Line Break: the close passes the far end of the last three lines.
    id: 'threeLineBreak', family: 'trend', find: x => {
      const ends = []; // where every line of the present side began, the newest last, and where the last one ended
      let side = 0;
      return each(x, 15, i => {
        const price = x.c[i];
        if (!ends.length) { ends.push(price); return 0; }
        const last = ends.at(-1);
        if (!side || side * (price - last) > 0) {
          if (price === last) return 0;
          side ||= sign(price - last);
          ends.push(price);
          if (ends.length > 4) ends.shift();
          return 0;
        }
        if (side * (price - ends[0]) >= 0) return 0;
        ends.splice(0, ends.length, ends.at(-2), price); // the new line starts where the last one did
        side = -side;
        return side;
      });
    },
  },
  {
    // Darvas: a new high of 50 candles that three candles could not pass is the top of a box, a low that three candles held is its bottom.
    id: 'darvas', family: 'trend', find: both(54, x => {
      const highest = x.top(50);
      let top = null, bottom = null; // { price, at, ready }
      return i => {
        if (top?.ready && bottom?.ready) {
          if (x.c[i] <= top.price && x.c[i] >= bottom.price) return false;
          const up = x.c[i] > top.price;
          top = bottom = null;
          if (up) return true;
        }
        if (top && !top.ready && i - top.at >= 3) { top.ready = true; bottom = { price: x.l[i], at: i }; }
        if (!top?.ready) { if (x.h[i] >= highest[i]) top = { price: x.h[i], at: i }; return false; }
        if (x.h[i] > top.price) { top = { price: x.h[i], at: i }; bottom = null; return false; }
        if (x.l[i] < bottom.price) bottom = { price: x.l[i], at: i };
        bottom.ready = i - bottom.at >= 3;
        return false;
      };
    }),
  },
  {
    // Heikin Ashi built on averages of 10 and smoothed once more: two candles of a new colour.
    id: 'smoothedHeikin', family: 'trend', find: both(30, x => {
      const [o, h, l, c] = [x.o, x.h, x.l, x.c].map(line => ema(line, 10)), open = new Float64Array(x.n), close = new Float64Array(x.n);
      for (let i = 9; i < x.n; i++) {
        close[i] = (o[i] + h[i] + l[i] + c[i]) / 4;
        open[i] = i > 9 ? (open[i - 1] + close[i - 1]) / 2 : o[i];
      }
      const from = ema(open, 10, 9), to = ema(close, 10, 9), green = i => to[i] > from[i];
      return i => green(i) && green(i - 1) && !green(i - 2);
    }),
  },
  // Volatility
  {
    // Dorsey's Mass Index: ranges swelled and calmed down again, a bulge; the average of 9 was falling, so a rise should follow.
    id: 'massIndex', family: 'volatility', find: both(50, x => {
      const size = x.h.map((v, i) => v - x.l[i]), once = ema(size, 9), twice = ema(once, 9, 8), sum = sma(known(once.map((v, i) => v / twice[i]), 1), 25), line = x.ema(9);
      let swollen = false;
      return i => {
        const value = 25 * sum[i];
        if (value > 27) swollen = true;
        const end = swollen && value < 26.5;
        if (end) swollen = false;
        return end && line[i] < line[i - 5];
      };
    }),
  },
  {
    // Choppiness Index (14): the market was going nowhere, and the price has closed above all of those candles.
    id: 'choppiness', family: 'volatility', find: both(30, x => {
      const way = sma(trueRange(x), 14), top = x.top(14), bottom = x.bottom(14), level = 14 ** 0.618; // the sum of ranges against the width at 61.8
      return i => x.c[i] > top[i - 1] && x.c[i - 1] <= top[i - 2] && 14 * way[i - 1] > level * (top[i - 1] - bottom[i - 1]);
    }),
  },
  {
    id: 'keltnerBreak', family: 'volatility', find: both(24, x => {
      const line = x.ema(20), range = atr(x, 10), above = i => x.c[i] > line[i] + 2 * range[i];
      return i => above(i) && !above(i - 1);
    }),
  },
  {
    // The envelope of Nadaraya and Watson without repainting: a bell-shaped average of the past, three usual distances away from it.
    id: 'nadarayaWatson', family: 'volatility', find: x => {
      const line = bell(x.c, 8), away = x.c.map((v, i) => v - line[i]), usual = sma(known(away).map(Math.abs), 200);
      const outside = i => (Math.abs(away[i]) > 3 * usual[i] ? sign(away[i]) : 0);
      return each(x, 234, i => (outside(i) && !outside(i - 1) ? -outside(i) : 0));
    },
  },
  // Levels
  {
    // Central Pivot Range: yesterday closed near the middle of its range, so the range is narrow, and the price leaves it upwards.
    id: 'cpr', family: 'levels', find: both(30, x => {
      const { high, low, close } = x.days;
      return i => {
        const middle = (high[i] + low[i]) / 2, pivot = (high[i] + low[i] + close[i]) / 3;
        return Math.abs(pivot - middle) < 0.05 * (high[i] - low[i]) && crosses(x, i, Math.max(middle, 2 * pivot - middle), 1);
      };
    }),
  },
  {
    id: 'fibPivot', family: 'levels', find: both(30, x => {
      const { high, low, close } = x.days;
      return i => [0.382, 0.618, 1].some(share => rejects(x, i, (high[i] + low[i] + close[i]) / 3 - share * (high[i] - low[i]), 0.15 * x.atr[i]) === 1);
    }),
  },
  {
    // Murrey's lines: 100 (1000, 10 000… for larger prices) is halved until an octave is as large as the last 64 candles.
    // Its edges 0/8 and 8/8 and its middle 4/8 turn the price around.
    id: 'murrey', family: 'levels', find: x => {
      const top = x.top(64), bottom = x.bottom(64);
      return each(x, 66, i => {
        const price = Math.abs(x.c[i - 1]), scale = price > 250 ? 10 ** Math.ceil(Math.log10(price / 2.5)) : 100;
        const half = scale * 0.5 ** Math.floor(Math.log2(scale / (top[i - 1] - bottom[i - 1]))) / 2;
        return rejects(x, i, Math.round((x.c[i] > x.c[i - 1] ? x.h[i] : x.l[i]) / half) * half, 0.1 * x.atr[i]);
      });
    },
  },
];

const deviationOf = (line, mean, period) => sma(line.map(v => v * v), period).map((v, i) => Math.sqrt(Math.max(0, v - mean[i] ** 2)));

/** Schaff Trend Cycle (23, 50, 10): where MACD is among its last values, 0-100, smoothed, and the same once more. */
function schaff(x) {
  const quick = x.ema(23), slow = x.ema(50);
  let line = known(quick.map((v, i) => v - slow[i]));
  for (let pass = 0; pass < 2; pass++) {
    const high = extreme(line, 10, 1), low = extreme(line, 10, -1), out = new Float64Array(x.n).fill(50);
    for (let i = 60, place = 50; i < x.n; i++) {
      if (high[i] > low[i]) place = 100 * (line[i] - low[i]) / (high[i] - low[i]);
      out[i] = (out[i - 1] + place) / 2;
    }
    line = out;
  }
  return line;
}

/** Ehlers' RSI on a Laguerre filter, 0-1: four smoothed prices, each a little later than the one before. */
function laguerre(c, gamma) {
  const out = new Float64Array(c.length), old = [c[0], c[0], c[0], c[0]];
  for (let i = 0; i < c.length; i++) {
    const line = [(1 - gamma) * c[i] + gamma * old[0]];
    for (let k = 1; k < 4; k++) line.push(old[k - 1] - gamma * line[k - 1] + gamma * old[k]);
    let up = 0, all = 0;
    for (let k = 0; k < 3; k++) { const step = line[k] - line[k + 1]; all += Math.abs(step); if (step > 0) up += step; }
    out[i] = all ? up / all : 0.5;
    for (let k = 0; k < 4; k++) old[k] = line[k];
  }
  return out;
}

function kaufman(c, period = 10) {
  const out = new Float64Array(c.length).fill(NaN), quick = 2 / 3, slow = 2 / 31;
  let way = 0, value = c[0];
  for (let i = 1; i < c.length; i++) {
    way += Math.abs(c[i] - c[i - 1]) - (i > period ? Math.abs(c[i - period] - c[i - period - 1]) : 0);
    if (i < period) { value = c[i]; continue; }
    const straight = way > 0 ? Math.min(1, Math.abs(c[i] - c[i - period]) / way) : 0;
    value += (straight * (quick - slow) + slow) ** 2 * (c[i] - value);
    out[i] = value;
  }
  return out;
}

/** HalfTrend with an amplitude of 2: 1 up, -1 down. */
function halfTrend({ n, h, l, c }) {
  const side = new Int8Array(n).fill(1);
  let floor = l[0], roof = h[0]; // the highest low of a rise, the lowest high of a fall
  for (let i = 2; i < n; i++) {
    const top = Math.max(h[i], h[i - 1]), bottom = Math.min(l[i], l[i - 1]);
    side[i] = side[i - 1];
    if (side[i] > 0) {
      floor = Math.max(floor, bottom);
      if ((h[i] + h[i - 1]) / 2 < floor && c[i] < l[i - 1]) { side[i] = -1; roof = top; }
    } else {
      roof = Math.min(roof, top);
      if ((l[i] + l[i - 1]) / 2 > roof && c[i] > h[i - 1]) { side[i] = 1; floor = bottom; }
    }
  }
  return side;
}

/** Mulloy's triple exponential average: almost no delay. */
function tripled(c, period) {
  const once = ema(c, period), twice = ema(once, period, period - 1), thrice = ema(twice, period, 2 * period - 2);
  return once.map((v, i) => 3 * v - 3 * twice[i] + thrice[i]);
}

/** Average of the past with weights like half a bell. */
function bell(c, width) {
  const weights = Array.from({ length: 4 * width + 1 }, (_, k) => Math.exp(-(k * k) / (2 * width * width))), all = weights.reduce((sum, w) => sum + w, 0);
  const out = new Float64Array(c.length).fill(NaN);
  for (let i = weights.length - 1; i < c.length; i++) {
    let sum = 0;
    for (let k = 0; k < weights.length; k++) sum += weights[k] * c[i - k];
    out[i] = sum / all;
  }
  return out;
}
