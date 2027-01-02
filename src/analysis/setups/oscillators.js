// Indicators that swing between two edges: where the price has gone too far, and where its strength runs out.

import { both, colour, each, over, sign, swingsOf, withSwings } from '../chart.js';
import { awesome, cci, ema, extreme, rsi, sma, stochastic } from '../series.js';

const SAME = 1e-6; // both lines of a stochastic often rest on the same value, and rounding must not look like a crossing

export const OSCILLATORS = [
  { id: 'rsiReturn', family: 'oscillators', find: x => each(x, 16, i => (x.rsi[i - 1] < 30 && x.rsi[i] >= 30 ? 1 : x.rsi[i - 1] > 70 && x.rsi[i] <= 70 ? -1 : 0)) },
  {
    id: 'rsi2', family: 'oscillators', find: x => {
      const quick = rsi(x, 2);
      return each(x, 10, i => (quick[i] < 5 && quick[i - 1] >= 5 ? 1 : quick[i] > 95 && quick[i - 1] <= 95 ? -1 : 0));
    },
  },
  {
    id: 'stochastic', family: 'oscillators', find: x => {
      const { k, d } = x.stochastic;
      const above = (a, b, i) => a[i] > b[i] + SAME && a[i - 1] <= b[i - 1] + SAME;
      return each(x, 22, i => (above(k, d, i) && k[i - 1] < 20 ? 1 : above(d, k, i) && k[i - 1] > 80 ? -1 : 0));
    },
  },
  {
    id: 'cci', family: 'oscillators', find: x => {
      const value = cci(x);
      return each(x, 22, i => (value[i - 1] < -100 && value[i] >= -100 ? 1 : value[i - 1] > 100 && value[i] <= 100 ? -1 : 0));
    },
  },
  {
    id: 'bandReturn', family: 'oscillators', find: x => {
      const { mean, deviation } = x.bands;
      const outside = i => (x.c[i] > mean[i] + 2 * deviation[i] ? 1 : x.c[i] < mean[i] - 2 * deviation[i] ? -1 : 0);
      return each(x, 21, i => (outside(i - 1) && !outside(i) ? -outside(i - 1) : 0));
    },
  },
  {
    id: 'divergence', family: 'oscillators', find: x => withSwings(x, (i, highs, lows, fresh) => {
      const [a, b] = fresh > 0 ? highs : lows;
      if (!fresh || !b || a.at - b.at > 60) return 0;
      const higher = fresh * (a.price - b.price) > 0, weaker = fresh * (x.rsi[a.at] - x.rsi[b.at]) < -3;
      return higher && weaker && fresh * (x.rsi[b.at] - 50) > 10 ? -fresh : 0;
    }),
  },
  {
    // Wilder's failure swing: RSI leaves the zone below 30, dips again without reaching it and passes its last peak.
    id: 'rsiFailure', family: 'oscillators', find: both(16, x => {
      let step = 0, peak = 0;
      return i => {
        const now = x.rsi[i];
        if (now < 30) { step = 1; peak = 0; return false; }
        if (now > 70) step = 0;
        if (step === 1) { peak = Math.max(peak, now); if (now < peak - 4) step = 2; return false; }
        if (step === 2 && now > peak) { step = 0; return true; }
        return false;
      };
    }),
  },
  {
    // Hidden divergence: the price makes a higher low while RSI makes a lower one, so the trend goes on.
    id: 'hiddenDivergence', family: 'oscillators', find: both(1, x => {
      const at = swingsOf(x);
      return i => {
        const { lows: [a, b], fresh } = at(i);
        return fresh < 0 && b && a.at - b.at <= 60 && a.price > b.price && x.rsi[a.at] < x.rsi[b.at] - 3 && x.structure.trend[i] > 0;
      };
    }),
  },
  {
    // Cardwell: in a rise RSI lives between 40 and 80. A dip to 40-50 that turns up is a place to join.
    id: 'rsiRange', family: 'oscillators', find: both(64, x => {
      const low = extreme(x.rsi, 30, -1), high = extreme(x.rsi, 30, 1); // the first values of RSI are unknown, so the rule starts late
      return i => low[i] >= 38 && high[i] >= 65 && x.rsi[i - 1] <= 50 && x.rsi[i] > x.rsi[i - 1] && x.rsi[i - 1] < x.rsi[i - 2];
    }),
  },
  {
    id: 'rsi50', family: 'oscillators', find: both(202, x => {
      const quick = x.ema(50), slow = x.ema(200);
      return i => x.rsi[i] > 50 && x.rsi[i - 1] <= 50 && x.c[i] > slow[i] && quick[i] > slow[i];
    }),
  },
  {
    // Stochastic RSI (14, 14, 3, 3): the quick line crosses the slow one below 20.
    id: 'stochRsi', family: 'oscillators', find: both(36, x => {
      const value = x.rsi.map(v => (Number.isNaN(v) ? 50 : v)), { k, d } = stochastic({ n: x.n, h: value, l: value, c: value });
      return i => k[i - 1] < 20 && k[i] > d[i] + SAME && k[i - 1] <= d[i - 1] + SAME;
    }),
  },
  {
    // Larry Williams on his own %R: it touched the very bottom, five candles have passed since, and it leaves the zone.
    id: 'williamsR', family: 'oscillators', find: both(16, x => {
      const top = x.top(14), bottom = x.bottom(14), value = i => (top[i] > bottom[i] ? 100 * (x.c[i] - top[i]) / (top[i] - bottom[i]) : -50);
      let touched = Infinity;
      return i => {
        const now = value(i);
        if (now <= -98) touched = i;
        const go = i - touched >= 5 && now > -85 && value(i - 1) <= -85;
        if (go || now > -50) touched = Infinity;
        return go;
      };
    }),
  },
  { id: 'aoZero', family: 'oscillators', find: both(40, x => { const line = awesome(x.middle); return i => line[i] > 0 && line[i - 1] <= 0; }) },
  {
    id: 'aoSaucer', family: 'oscillators', find: both(40, x => {
      const line = awesome(x.middle);
      return i => line[i] > 0 && line[i - 1] > 0 && line[i] > line[i - 1] && line[i - 1] < line[i - 2] && line[i - 2] < line[i - 3];
    }),
  },
  {
    // Twin peaks: two dips below zero, the second one shallower, and the histogram has not risen above zero between them.
    id: 'aoTwinPeaks', family: 'oscillators', find: both(40, x => {
      const line = awesome(x.middle);
      let first = null;
      return i => {
        if (line[i] >= 0) { first = null; return false; }
        const dip = line[i - 1] < line[i - 2] && line[i] > line[i - 1] ? line[i - 1] : null;
        if (dip === null) return false;
        const twins = first !== null && dip > first;
        first = first === null ? dip : Math.min(first, dip);
        return twins;
      };
    }),
  },
  {
    // The Anti of Linda Raschke: the slow line of the stochastic (7, 4, 10) rises, the quick one dips and hooks back up.
    id: 'anti', family: 'oscillators', find: both(30, x => {
      const { k, d } = stochastic(x, 7, 4, 10);
      return i => d[i] > d[i - 1] && d[i - 1] > d[i - 2] && k[i] > k[i - 1] && k[i - 1] < k[i - 2] && k[i - 2] < k[i - 3] && k[i - 1] < 60;
    }),
  },
  {
    // Momentum pinball of Linda Raschke: RSI 3 of the change of one candle is under 30, and then the price passes the last high.
    id: 'momentumPinball', family: 'oscillators', find: both(10, x => {
      const quick = rsi({ n: x.n, c: x.c.map((v, i) => (i ? v - x.c[i - 1] : 0)) }, 3);
      return i => quick[i - 1] < 30 && x.c[i] > x.h[i - 1];
    }),
  },
  {
    // Ehlers' Fisher transform: it was far below zero and turns up across its value of one candle ago.
    id: 'fisher', family: 'oscillators', find: both(14, x => {
      const line = fisher(x, 10);
      return i => line[i] > line[i - 1] && line[i - 1] <= line[i - 2] && line[i - 1] < -1.5;
    }),
  },
  {
    // WaveTrend: the quick wave crosses the slow one under -53.
    id: 'waveTrend', family: 'oscillators', find: both(45, x => {
      const typical = x.middle.map((v, i) => (2 * v + x.c[i]) / 3), base = ema(typical, 10);
      const distance = ema(typical.map((v, i) => Math.abs(v - base[i])), 10, 9);
      const quick = ema(typical.map((v, i) => (distance[i] ? (v - base[i]) / (0.015 * distance[i]) : 0)), 21, 18);
      const slow = sma(quick.map(v => (Number.isNaN(v) ? 0 : v)), 4);
      return i => over(quick, slow, i) && quick[i - 1] < -53;
    }),
  },
  {
    // ConnorsRSI: the average of RSI 3, RSI 2 of the run of candles and the place of the last change among 100 falls under 10.
    id: 'connorsRsi', family: 'oscillators', find: x => {
      const value = connors(x);
      return each(x, 103, i => (value[i] < 10 && value[i - 1] >= 10 ? 1 : value[i] > 90 && value[i - 1] <= 90 ? -1 : 0));
    },
  },
  {
    // The Ultimate Oscillator of Larry Williams (7, 14, 28) comes back from under 30.
    id: 'ultimate', family: 'oscillators', find: both(30, x => {
      const value = ultimate(x);
      return i => value[i] >= 30 && value[i - 1] < 30;
    }),
  },
  {
    // The rubber band: the close was more than 2.5 ranges below the average of 20 and turns back.
    id: 'stretch', family: 'oscillators', find: both(22, x => {
      const line = x.ema(20), far = i => x.c[i] < line[i] - 2.5 * x.atr[i];
      return i => far(i - 1) && colour(x, i) > 0 && x.c[i] > x.c[i - 1];
    }),
  },
  {
    // Connors: RSI 2 falls under 10 while the price is above the average of 200.
    id: 'rsi2Trend', family: 'oscillators', find: both(202, x => {
      const quick = rsi(x, 2), slow = x.sma(200);
      return i => quick[i] < 10 && quick[i - 1] >= 10 && x.c[i] > slow[i];
    }),
  },
  {
    // Elder's favourite: a lower low of the price with a shallower dip of the MACD histogram, and zero was crossed between them.
    id: 'macdDivergence', family: 'oscillators', find: both(40, x => {
      const { line, signal } = x.macd, bar = i => line[i] - signal[i];
      let old = null, now = null; // dips of the histogram: how deep they were and the lowest price of each
      return i => {
        if (bar(i) >= 0) { if (now) old = now; now = null; return false; }
        now ??= { deep: 0, price: Infinity, told: false };
        const turned = bar(i) > bar(i - 1) && bar(i - 1) <= now.deep && !now.told;
        now.deep = Math.min(now.deep, bar(i));
        now.price = Math.min(now.price, x.l[i]);
        const weaker = old && turned && now.price < old.price && now.deep > 0.7 * old.deep;
        if (weaker) now.told = true;
        return weaker;
      };
    }),
  },
  {
    // DeMark's setup: nine closes in a row, each below the close four candles earlier, and the last low is the deepest.
    id: 'tdNine', family: 'oscillators', find: both(15, x => {
      let count = 0;
      return i => {
        count = x.c[i] < x.c[i - 4] ? count + 1 : 0;
        return count === 9 && Math.min(x.l[i], x.l[i - 1]) < Math.min(x.l[i - 2], x.l[i - 3]);
      };
    }),
  },
  {
    // DeMark's countdown: after a finished nine, thirteen closes at or below the low two candles earlier, not always in a row.
    id: 'tdThirteen', family: 'oscillators', find: both(15, x => {
      let falling = 0, rising = 0, left = 0;
      return i => {
        falling = x.c[i] < x.c[i - 4] ? falling + 1 : 0;
        rising = x.c[i] > x.c[i - 4] ? rising + 1 : 0;
        if (rising === 9) left = 0; // the opposite setup cancels everything
        if (left && x.c[i] <= x.l[i - 2] && --left === 0) return true;
        if (falling === 9 && !left) left = 13;
        return false;
      };
    }),
  },
];

function fisher({ n, middle }, period) {
  const high = extreme(middle, period, 1), low = extreme(middle, period, -1), out = new Float64Array(n);
  for (let i = period, value = 0; i < n; i++) {
    const place = high[i] > low[i] ? (middle[i] - low[i]) / (high[i] - low[i]) - 0.5 : 0;
    value = Math.max(-0.999, Math.min(0.999, 0.66 * place + 0.67 * value));
    out[i] = 0.5 * Math.log((1 + value) / (1 - value)) + 0.5 * out[i - 1];
  }
  return out;
}

function connors(x) {
  const { n, c } = x, PERIOD = 100;
  const run = new Float64Array(n), change = new Float64Array(n), out = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    change[i] = c[i] - c[i - 1];
    const side = sign(change[i]);
    run[i] = side && side === sign(run[i - 1]) ? run[i - 1] + side : side;
  }
  const quick = rsi(x, 3), streak = rsi({ n, c: run }, 2);
  for (let i = PERIOD + 1; i < n; i++) {
    let below = 0;
    for (let k = 1; k <= PERIOD; k++) below += change[i - k] < change[i] ? 1 : change[i - k] === change[i] ? 0.5 : 0;
    out[i] = (quick[i] + streak[i] + 100 * below / PERIOD) / 3;
  }
  return out;
}

function ultimate({ n, h, l, c }) {
  const bought = new Float64Array(n), range = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    bought[i] = c[i] - Math.min(l[i], c[i - 1]);
    range[i] = Math.max(h[i], c[i - 1]) - Math.min(l[i], c[i - 1]);
  }
  const shares = [7, 14, 28].map(period => { const a = sma(bought, period), b = sma(range, period); return a.map((v, i) => (b[i] ? v / b[i] : 0.5)); });
  return shares[0].map((v, i) => 100 * (4 * v + 2 * shares[1][i] + shares[2][i]) / 7);
}
