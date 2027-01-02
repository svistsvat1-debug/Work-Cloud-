// Technical analysis of one pair on all timeframes at once: where the price is going on each of them, which setups have
// just appeared, how the same setups ended on this very pair before, and for how long an option should be opened.

import { PERIODS } from '../quotes/history.js';
import { bestTime, marketTime, windowOf } from './expiry.js';
import { SETUPS } from './setups.js';

const DAY = 86_400_000;

/** Timeframes where setups are looked for, and after how many candles an option on them may end. */
export const FRAMES = [
  { periodS: PERIODS.m1, name: 'M1', horizons: [1, 2, 3, 5, 10, 15] },
  { periodS: PERIODS.m5, name: 'M5', horizons: [1, 2, 3, 6, 9, 12] },
  { periodS: PERIODS.m15, name: 'M15', horizons: [1, 2, 3, 4, 8, 12, 16] },
  { periodS: PERIODS.h1, name: 'H1', horizons: [1, 2, 3, 4] },
];
/** Five seconds, for options of 15 and 30 seconds. Looked at only when such an option is asked for. */
export const SECONDS = { periodS: PERIODS.s5, name: 'S5', horizons: [3, 6] };
/** What is looked at for a signal; a timeframe without horizons only tells where the price is going. */
export const LOOK = {
  usual: [...FRAMES, { periodS: PERIODS.h4, name: 'H4', horizons: [] }],
  turbo: [SECONDS, ...FRAMES.slice(0, 3)],
};
/** Everything that must be at hand before a pair can be analysed. */
export const ANALYSED = LOOK.usual.map(({ periodS }) => periodS);

/** Candles before this one only warm the indicators up. */
export const FIRST = 250;
const HIGHER = 0.001; // of the chance for every doubling of the timeframe: of two equal setups the one on the longer candles counts

/**
 * What one timeframe shows at its last closed candle: { periodS, name, t, trend, time, setups }. It stays true until the
 * next candle closes, whoever asks and for whatever option.
 */
export function survey(chart, { periodS, name, horizons }) {
  const last = chart.n - 1, time = marketTime(chart), setups = [];
  if (horizons.length) {
    for (const { id, family, find } of SETUPS) {
      const sides = find(chart);
      if (sides[last]) setups.push({ id, family, side: sides[last], past: horizons.map(horizon => ({ horizon, ...record(chart, sides, horizon, last) })) });
    }
  }
  return { periodS, name, t: chart.t[last], trend: trendOf(chart), time, setups };
}

/**
 * Puts the timeframes of a pair together: { side, main, agree, against, trends, chance, points }. `main`, the first of `agree`,
 * is the setup the option is opened on, with its `expiry`; it is null when nothing on the charts fits the wanted `expiries`.
 * @param {object[]} views what survey() says about every timeframe, the shortest first
 * @param {{ now: number, expiries: number[], market: string, memory: import('./memory.js').Memory }} options
 */
export function examine(views, { now, expiries, market, memory }) {
  const trends = views.map(({ name, trend }) => ({ name, side: trend }));
  const found = [];
  for (const { periodS, name, t, time, setups } of views) {
    const step = periodS * 1000;
    if (now - (t + step) > Math.max(step / 3, Math.min(60_000, 3 * step))) continue; // the last candle is no news any more
    for (const { id, family, side, past } of setups) {
      const options = past.map(one => ({ ...one, chance: memory.chance(id, market, periodS, one.horizon, one) }));
      const offered = options.filter(({ horizon }) => expiries.includes(horizon * periodS));
      const window = windowOf({ id, family }, side, time);
      const best = bestTime(offered.length ? offered : options, window);
      found.push({ id, family, frame: name, periodS, side, ...best, expiry: offered.length ? best.horizon * periodS : null, window });
    }
  }
  const sides = [1, -1].map(side => judge(side, found, trends)).filter(({ main }) => main);
  return sides.length ? sides.reduce((a, b) => (b.points > a.points ? b : a)) : { main: null, trends };
}

/** How the setup ended on this chart before: over the whole window and over the last two days. */
function record({ n, t, o, c }, sides, horizon, before) {
  let wins = 0, losses = 0, freshWins = 0, freshLosses = 0;
  const fresh = t[n - 1] - 2 * DAY, step = t[n - 1] - t[n - 2];
  for (let i = FIRST; i < before && i + horizon < n; i++) {
    if (!sides[i] || t[i + horizon] - t[i] > horizon * step) continue;
    const result = sides[i] * (c[i + horizon] - o[i + 1]);
    if (result > 0) { wins++; if (t[i] > fresh) freshWins++; } else if (result < 0) { losses++; if (t[i] > fresh) freshLosses++; }
  }
  return { wins, losses, freshWins, freshLosses };
}

/** 1 up, -1 down, 0 without a direction: the structure and the averages must agree. */
export function trendOf(chart) {
  const last = chart.n - 1;
  const slow = chart.ema(50)[last], slower = chart.ema(200)[last];
  const average = chart.c[last] > slow && slow > slower ? 1 : chart.c[last] < slow && slow < slower ? -1 : 0;
  return average === chart.structure.trend[last] ? average : 0;
}

/**
 * Everything that speaks for one direction and against it. points: how many things agree. Five oscillators are one opinion,
 * not five, so families of setups are counted, and timeframes: those with a setup this way and those with a trend this way.
 */
function judge(side, found, trends) {
  const agree = found.filter(one => one.side === side), against = found.filter(one => one.side !== side);
  const different = (items, key) => new Set(items.map(one => one[key])).size;
  const along = trends.filter(trend => trend.side === side).length - trends.filter(trend => trend.side === -side).length;
  const edge = [...agree.map(one => one.chance - 0.5), ...against.map(one => 0.5 - one.chance)].reduce((sum, x) => sum + x, 0) / Math.sqrt(found.length);
  const weight = ({ fit, periodS }) => fit + HIGHER * Math.log2(periodS / 60);
  const main = agree.filter(({ expiry }) => expiry).reduce((a, b) => (a && weight(a) >= weight(b) ? a : b), null);
  const points = different(agree, 'family') + different(agree, 'frame') + along - different(against, 'family');
  return { side, main, agree: agree.sort((a, b) => (b === main) - (a === main) || weight(b) - weight(a)), against, trends, chance: 0.5 + edge, points };
}

/** Counts how the setups on a chart ended, for the options that closed at since < time <= until. Used by the daily lesson. */
export function learn(chart, frame, { since, until }, add) {
  const step = frame.periodS * 1000;
  for (const setup of SETUPS) {
    const sides = setup.find(chart);
    for (const horizon of frame.horizons) {
      let wins = 0, losses = 0;
      for (let i = FIRST; i + horizon < chart.n; i++) {
        const closes = chart.t[i + horizon] + step;
        if (!sides[i] || closes <= since || closes > until || chart.t[i + horizon] - chart.t[i] !== horizon * step) continue;
        const result = sides[i] * (chart.c[i + horizon] - chart.o[i + 1]);
        if (result > 0) wins++; else if (result < 0) losses++;
      }
      if (wins + losses) add(setup.id, horizon, wins, losses);
    }
  }
}
