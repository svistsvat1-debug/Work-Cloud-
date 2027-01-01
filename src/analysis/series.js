// Candles as typed arrays, and the classic indicators on them.
// Every indicator returns one value per candle and uses only that candle and the ones before it, so the same code
// serves the live signal and the test on history without ever looking into the future.

/** @param {{t,o,h,l,c}[]} candles closed, ordered */
export function toSeries(candles) {
  const n = candles.length;
  const s = { n, t: new Float64Array(n), o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n) };
  candles.forEach((candle, i) => { s.t[i] = candle.t; s.o[i] = candle.o; s.h[i] = candle.h; s.l[i] = candle.l; s.c[i] = candle.c; });
  return s;
}

export function ema(x, period, from = 0) {
  const out = new Float64Array(x.length).fill(NaN);
  const k = 2 / (period + 1);
  let value = 0;
  for (let i = from, seen = 1; i < x.length; i++, seen++) {
    value = seen <= period ? value + (x[i] - value) / seen : value + k * (x[i] - value); // starts as a plain average
    if (seen >= period) out[i] = value;
  }
  return out;
}

/** Wilder's smoothing, as in RSI, ATR and ADX. */
function wilder(x, period, from = 0) {
  const out = new Float64Array(x.length).fill(NaN);
  let value = 0;
  for (let i = from, seen = 1; i < x.length; i++, seen++) {
    value += (x[i] - value) / Math.min(seen, period);
    if (seen >= period) out[i] = value;
  }
  return out;
}

/** Moving average and standard deviation over `period` candles. */
export function meanAndDeviation(x, period) {
  const mean = new Float64Array(x.length).fill(NaN);
  const deviation = new Float64Array(x.length).fill(NaN);
  const base = x[0]; // keeps the sums small, so that rounding does not spoil them
  let sum = 0, squares = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i] - base;
    sum += v;
    squares += v * v;
    if (i >= period) {
      const old = x[i - period] - base;
      sum -= old;
      squares -= old * old;
    }
    if (i >= period - 1) {
      mean[i] = base + sum / period;
      deviation[i] = Math.sqrt(Math.max(0, squares / period - (sum / period) ** 2));
    }
  }
  return { mean, deviation };
}

/** The highest (sign 1) or the lowest (sign -1) value of the last `period` candles, this one included. */
export function extreme(x, period, sign) {
  const out = new Float64Array(x.length).fill(NaN);
  const queue = new Int32Array(x.length); // indexes, from the most extreme value on
  let head = 0, tail = 0;
  for (let i = 0; i < x.length; i++) {
    while (tail > head && sign * x[queue[tail - 1]] <= sign * x[i]) tail--;
    queue[tail++] = i;
    if (queue[head] <= i - period) head++;
    if (i >= period - 1) out[i] = x[queue[head]];
  }
  return out;
}

export function trueRange({ n, h, l, c }) {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = i ? Math.max(h[i], c[i - 1]) - Math.min(l[i], c[i - 1]) : h[i] - l[i];
  return out;
}

export const atr = (s, period = 14) => wilder(trueRange(s), period);

export function rsi({ n, c }, period = 14) {
  const up = new Float64Array(n), down = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const change = c[i] - c[i - 1];
    if (change > 0) up[i] = change; else down[i] = -change;
  }
  const gain = wilder(up, period, 1), loss = wilder(down, period, 1);
  return gain.map((g, i) => (g + loss[i] === 0 ? 50 : 100 * g / (g + loss[i])));
}

/** Slow stochastic: %K smoothed over `smooth` candles, and %D, its average over `signal`. */
export function stochastic({ n, h, l, c }, period = 14, smooth = 3, signal = 3) {
  const high = extreme(h, period, 1), low = extreme(l, period, -1);
  const raw = new Float64Array(n).fill(50);
  for (let i = period - 1; i < n; i++) if (high[i] > low[i]) raw[i] = 100 * (c[i] - low[i]) / (high[i] - low[i]);
  const k = meanAndDeviation(raw, smooth).mean;
  const d = meanAndDeviation(k.map(v => (Number.isNaN(v) ? 50 : v)), signal).mean;
  return { k, d };
}

export function macd({ c }, fast = 12, slow = 26, signal = 9) {
  const quick = ema(c, fast), calm = ema(c, slow);
  const line = quick.map((v, i) => v - calm[i]);
  return { line, signal: ema(line, signal, slow - 1) };
}

/** Strength of the trend (0-100) and its two sides. */
export function adx(s, period = 14) {
  const { n, h, l } = s;
  const plus = new Float64Array(n), minus = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const up = h[i] - h[i - 1], down = l[i - 1] - l[i];
    if (up > down && up > 0) plus[i] = up;
    if (down > up && down > 0) minus[i] = down;
  }
  const range = wilder(trueRange(s), period, 1), p = wilder(plus, period, 1), m = wilder(minus, period, 1);
  const up = p.map((v, i) => (range[i] ? 100 * v / range[i] : 0)), down = m.map((v, i) => (range[i] ? 100 * v / range[i] : 0));
  const strength = wilder(up.map((v, i) => (v + down[i] ? 100 * Math.abs(v - down[i]) / (v + down[i]) : 0)), period, period);
  return { strength, up, down };
}

/** Distance of the typical price from its average, in units of its usual distance. */
export function cci({ n, h, l, c }, period = 20) {
  const typical = new Float64Array(n);
  for (let i = 0; i < n; i++) typical[i] = (h[i] + l[i] + c[i]) / 3;
  const { mean } = meanAndDeviation(typical, period);
  const out = new Float64Array(n).fill(NaN);
  for (let i = period - 1; i < n; i++) {
    let distance = 0;
    for (let j = i - period + 1; j <= i; j++) distance += Math.abs(typical[j] - mean[i]);
    out[i] = distance ? (typical[i] - mean[i]) / (0.015 * distance / period) : 0;
  }
  return out;
}

/** Side of the Supertrend line: 1 below the price (up), -1 above it (down), 0 while it is unknown. */
export function supertrend(s, period = 10, multiplier = 3) {
  const { n, h, l, c } = s;
  const range = atr(s, period);
  const side = new Int8Array(n);
  let upper = Infinity, lower = -Infinity;
  for (let i = period; i < n; i++) {
    const middle = (h[i] + l[i]) / 2;
    const top = middle + multiplier * range[i], bottom = middle - multiplier * range[i];
    upper = top < upper || c[i - 1] > upper ? top : upper;
    lower = bottom > lower || c[i - 1] < lower ? bottom : lower;
    side[i] = c[i] > upper ? 1 : c[i] < lower ? -1 : side[i - 1];
  }
  return side;
}

/** Side of the parabolic SAR: 1 up, -1 down. */
export function parabolic({ n, h, l }, step = 0.02, most = 0.2) {
  const side = new Int8Array(n);
  if (n < 2) return side;
  let up = h[1] >= h[0], stop = up ? l[0] : h[0], best = up ? h[1] : l[1], speed = step;
  for (let i = 1; i < n; i++) {
    stop += speed * (best - stop);
    if (up) stop = Math.min(stop, l[i - 1], l[Math.max(0, i - 2)]); else stop = Math.max(stop, h[i - 1], h[Math.max(0, i - 2)]);
    if (up ? l[i] < stop : h[i] > stop) {
      up = !up;
      stop = best;
      best = up ? h[i] : l[i];
      speed = step;
    } else if (up ? h[i] > best : l[i] < best) {
      best = up ? h[i] : l[i];
      speed = Math.min(most, speed + step);
    }
    side[i] = up ? 1 : -1;
  }
  return side;
}

/** Simple moving average. */
export const sma = (x, period) => meanAndDeviation(x, period).mean;

/** Vortex: which side moves more, up or down. */
export function vortex(s, period = 14) {
  const { n, h, l } = s;
  const up = new Float64Array(n), down = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    up[i] = Math.abs(h[i] - l[i - 1]);
    down[i] = Math.abs(l[i] - h[i - 1]);
  }
  const range = sma(trueRange(s), period), plus = sma(up, period), minus = sma(down, period);
  return { up: plus.map((v, i) => v / range[i]), down: minus.map((v, i) => v / range[i]) };
}

/** DeMarker: share of the new highs among the new highs and lows, 0-100. */
export function demarker({ n, h, l }, period = 14) {
  const up = new Float64Array(n), down = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    up[i] = Math.max(0, h[i] - h[i - 1]);
    down[i] = Math.max(0, l[i - 1] - l[i]);
  }
  const rise = sma(up, period), fall = sma(down, period);
  return rise.map((v, i) => (v + fall[i] ? 100 * v / (v + fall[i]) : 50));
}

/** Smoothed candles of Heikin Ashi: only open and close. */
export function heikinAshi({ n, o, h, l, c }) {
  const open = new Float64Array(n), close = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    close[i] = (o[i] + h[i] + l[i] + c[i]) / 4;
    open[i] = i ? (open[i - 1] + close[i - 1]) / 2 : (o[i] + c[i]) / 2;
  }
  return { open, close };
}
