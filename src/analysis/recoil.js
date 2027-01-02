// The recoil: a real pair that has just jumped gives a part of the jump back.
//
// Every minute the bot looks at the last moves of the real currency pairs. When one of them is far too big for the last
// two hours, a model says how likely the price is to be on the other side of the entry five minutes later. The model is
// six hundred small decision trees over the numbers below; they have learnt from every such move since 2021. It knows
// the same things as the boomerang, at any minute and finer: what matters most is the clock (the jumps around a full
// hour and around the London fixing come back, those of a trending afternoon do not), then the pair and how stretched
// it is. What the pair did at this very minute of earlier days, see habits.js, tells it still more.
// Measured and trained by `npm run study -- recoil` and cli/recoil.py, see docs/SIGNALS.md.

import { extreme } from './series.js';
import { shiftOf } from './zones.js';

export const DAY = 1440; // minutes
export const EXPIRY = 300; // seconds
export const LASTS = EXPIRY / 60;
export const HISTORY = 3060; // minutes that are enough for every number below; the book keeps as many
export const GRACE = 60_000; // after the close of the minute; being a minute late has cost nothing
const BEFORE_NEWS = 7, AFTER_NEWS = 2; // minutes: news that comes out during the option or has just come out

const USUAL = 120, AGO = 5; // the usual step: the average of so many minutes, without the last ones, which are the jump itself
const JUMP = 2.2; // usual moves
const CROWD = 3; // the same for other pairs that jump at the same time

/**
 * Minutes without candles are filled with the last price, those before the first candle with its opening: the axis has no holes.
 * `until`: the last minute of it. `digits`: prices become whole numbers, so sums stay exact.
 */
export function toBars(candles, digits, until, count = HISTORY) {
  const scale = 10 ** digits, start = until - count + 1, whole = price => Math.round(price * scale);
  const first = candles.findIndex(({ t }) => t / 60_000 >= start), bars = emptyBars(count, start);
  let k = first < 0 ? candles.length : first, last = candles[k - 1] ? whole(candles[k - 1].c) : whole(candles[k]?.o ?? 0);
  for (let i = 0; i < count; i++) {
    if (candles[k]?.t / 60_000 === start + i) {
      const candle = candles[k++];
      for (const name of ['o', 'h', 'l', 'c']) bars[name][i] = whole(candle[name]);
      bars.real[i] = candle.h > candle.l ? 1 : 0;
      last = bars.c[i];
    } else bars.o[i] = bars.h[i] = bars.l[i] = bars.c[i] = last;
  }
  return bars;
}

/** @returns {{ n: number, start: number, o: Float64Array, h: Float64Array, l: Float64Array, c: Float64Array, real: Uint8Array }} start: the first minute since the epoch */
export const emptyBars = (n, start) => ({ n, start, ...Object.fromEntries(['o', 'h', 'l', 'c'].map(name => [name, new Float64Array(n)])), real: new Uint8Array(n) });

/** The step of every minute, its size, and the usual size: NaN while the price stands still. */
function stepsOf({ n, c }) {
  const step = new Float64Array(n), size = new Float64Array(n);
  for (let i = 1; i < n; i++) { step[i] = c[i] - c[i - 1]; size[i] = Math.abs(step[i]); }
  const mean = average(size, USUAL), usual = mean.map((_, i) => mean[Math.max(0, i - AGO)] || NaN);
  return { step, size, usual };
}

/** The move of so many minutes in usual ones. */
function movesOf({ n, c }, usual, minutes) {
  const out = new Float64Array(n), root = Math.sqrt(minutes);
  for (let i = minutes; i < n; i++) out[i] = (c[i] - c[i - minutes]) / (usual[i] * root);
  return out;
}

/** Where a pair stands for the count of pairs that jump together: 1 at the minutes of a jump. */
export function crowdOf(bars) { return movesOf(bars, stepsOf(bars).usual, 3).map(x => (Math.abs(x) > CROWD ? 1 : 0)); }

/** What the model is told, in this order. `pair` is a number of the list in src/knowledge/recoil.js. */
export const FEATURES = ['pair', 'ny', 'mh', 'ldn', 'rsi14', 'rsi7', 'cost', 'from_high', 'vol30', 'from_low', 'dayopen', 'round', 'z10', 'z5', 'z3', 'z30', 'z120', 'ema10', 'eff10', 'pos15', 'pos60', 'run', 'vol5', 'crowd', 'wd', 'm15', 'next15', 'back15', 'next60', 'back60', 'next250', 'back250'];

/**
 * All numbers of a pair at every minute, each seen from the side of the last move: a jump up and the same jump down look alike.
 * @param {ReturnType<typeof emptyBars>} bars
 * @param {number} pair
 * @param {ArrayLike<number>} crowd how many of the measured pairs jump at every minute, this one included
 * @param {(t: number, side: number) => number[]} past what the pair did at the same minute of earlier days, see pastOf() in habits.js
 * @returns {{ side: Float64Array, jump: Uint8Array, row: (i: number) => number[] }} side: of the last move; jump: whether it is worth asking
 */
export function readBars(bars, pair, crowd, past) {
  const { n, start, o, h, l, c, real } = bars, { step, size, usual } = stepsOf(bars), z = Object.fromEntries([1, 3, 5, 10, 30, 120].map(minutes => [minutes, movesOf(bars, usual, minutes)]));
  const side = z[3].map((x, i) => Math.sign(x) || Math.sign(z[5][i]) || 0), jump = new Uint8Array(n);
  for (let i = 0; i < n; i++) jump[i] = real[i] && side[i] && Math.max(Math.abs(z[1][i]), Math.abs(z[3][i]), Math.abs(z[5][i]), Math.abs(z[10][i])) >= JUMP ? 1 : 0;
  const strength = { 7: strengthOf(step, 7), 14: strengthOf(step, 14) }, line = smooth(c, 10), ten = average(size, 10), volume = { 5: average(size, 5), 30: average(size, 30) };
  const range = Object.fromEntries([15, 60, DAY].map(minutes => [minutes, [extreme(h, minutes, 1), extreme(l, minutes, -1)]])), run = runsOf(step);
  const place = (minutes, i) => { const [high, low] = range[minutes].map(x => x[i]); return high > low ? 2 * (c[i] - low) / (high - low) - 1 : 0; };
  const row = i => {
    const s = side[i], v = usual[i], t = start + i, [high, low] = range[DAY].map(x => x[i]), day = i - t % DAY, over = (c[i] % 1000) / 1000;
    return [
      pair, hourIn('America/New_York', t), t % 60, hourIn('Europe/London', t), strength[14][i] * s, strength[7][i] * s, v / c[i] * 1e4, (s > 0 ? high - c[i] : c[i] - low) / (v * 8), volume[30][i] / v,
      (s > 0 ? c[i] - low : high - c[i]) / (v * 8), (c[i] - o[Math.max(0, day)]) / (v * Math.sqrt(300)) * s, (over > 0.5 ? over - 1 : over) * 1000 / (v * 4) * s, z[10][i] * s, z[5][i] * s, z[3][i] * s, z[30][i] * s, z[120][i] * s,
      (c[i] - line[i]) / (v * Math.sqrt(10)) * s, i < 10 ? 0 : Math.abs(c[i] - c[i - 10]) / Math.max(ten[i] * 10, 1e-9), place(15, i) * s, place(60, i) * s, run[i] * s, volume[5][i] / v, crowd[i], (Math.floor(t / DAY) + 4) % 7, (t + 1) % 15, ...past(t, s),
    ];
  };
  return { side, jump, row };
}

/** The last move of readBars() in words: which of the lengths was the most unusual and by how much. */
export function jumpOf(row) {
  const [minutes, size] = [[3, 'z3'], [5, 'z5'], [10, 'z10']].map(([length, name]) => [length, row[FEATURES.indexOf(name)]]).reduce((a, b) => (b[1] > a[1] ? b : a));
  return { minutes, size };
}

/** The chance that the price is on the other side of the entry when the option ends. */
export function chanceOf(row, { trees }) {
  let sum = 0;
  for (let node of trees) {
    while (Array.isArray(node)) {
      const [feature, border, yes, no] = node;
      node = (feature === 0 ? border >> row[0] & 1 : row[feature] <= border) ? yes : no; // the border of the pair is a set of pairs
    }
    sum += node;
  }
  return 1 / (1 + Math.exp(-sum));
}

/** Whether scheduled news is too close to an option that opens at a minute. */
export const isBusy = (opens, releases) => releases.some(release => opens - 1 >= release - BEFORE_NEWS && opens - 1 <= release + AFTER_NEWS);

/** The hour of the day with its fraction by the clock of a place. */
const hours = new Map();
function hourIn(zone, t) {
  const whole = Math.floor(t / 60), key = `${zone} ${whole}`;
  if (!hours.has(key)) {
    if (hours.size > 200_000) hours.clear();
    hours.set(key, ((whole + shiftOf(zone, whole * 3_600_000) / 3_600_000) % 24 + 24) % 24);
  }
  return hours.get(key) + t % 60 / 60;
}

/** Mean of the last `count` values, of fewer at the beginning. */
function average(x, count) {
  const out = new Float64Array(x.length);
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i] - (i >= count ? x[i - count] : 0);
    out[i] = sum / Math.min(count, i + 1);
  }
  return out;
}

function smooth(x, period) {
  const out = new Float64Array(x.length);
  let mean = x[0];
  for (let i = 0; i < x.length; i++) out[i] = mean += 2 / (period + 1) * (x[i] - mean);
  return out;
}

/** RSI from -1 to 1. */
function strengthOf(step, period) {
  const out = new Float64Array(step.length);
  let up = 0, down = 0;
  for (let i = 0; i < step.length; i++) {
    up += (Math.max(step[i], 0) - up) / period;
    down += (Math.max(-step[i], 0) - down) / period;
    out[i] = up + down ? (up - down) / (up + down) : 0;
  }
  return out;
}

/** Minutes in a row with the same sign, below zero when they fall. */
function runsOf(step) {
  const out = new Float64Array(step.length);
  let run = 0;
  for (let i = 0; i < step.length; i++) {
    const sign = Math.sign(step[i]);
    out[i] = run = !sign ? 0 : run * sign > 0 ? run + sign : sign;
  }
  return out;
}
