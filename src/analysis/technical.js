// Technical analysis of one pair on all timeframes at once: what every chart shows, which setups have just appeared and how
// the same setups ended on this very pair before. What a trader makes of it all is in trader.js.

import { PERIODS } from '../quotes/history.js';
import { bestTime, marketTime, moveOf, windowOf } from './expiry.js';
import { readFrame } from './map.js';
import { SETUPS } from './setups.js';
import { decide } from './trader.js';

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
const [M1, M5, M15, H1] = FRAMES;
/** Timeframes where only the structure is read: the map of the market, without setups. */
const [M3, M30, H4, D1] = ['m3', 'm30', 'h4', 'd1'].map(name => ({ periodS: PERIODS[name], name: name.toUpperCase(), horizons: [] }));
/** What is looked at for a signal, the shortest first. */
export const LOOK = { usual: [M1, M3, M5, M15, M30, H1, H4, D1], turbo: [SECONDS, M1, M5, M15] };
/** What must be at hand before a pair can be analysed; the others are added as soon as they are loaded. */
export const ANALYSED = [M1, M5, M15, H1, H4].map(({ periodS }) => periodS);

/** Candles before this one only warm the indicators up. */
export const FIRST = 250;
/** So many are enough to read the structure of a chart. */
export const FEWEST = 60;
const HIGHER = 0.001; // of the chance for every doubling of the timeframe: of two equal setups the one on the longer candles counts

/**
 * What one timeframe shows at its last closed candle: { periodS, name, t, trend, map, time, setups }, `map`: see readFrame().
 * It stays true until the next candle closes, whoever asks and for whatever option.
 */
export function survey(chart, frame) {
  const { periodS, name, horizons } = frame, last = chart.n - 1, time = marketTime(chart), setups = [];
  if (horizons.length && chart.n > FIRST) {
    for (const { id, family, find } of SETUPS) {
      const sides = find(chart);
      if (sides[last]) setups.push({ id, family, side: sides[last], past: horizons.map(horizon => ({ horizon, ...record(chart, sides, horizon, last) })) });
    }
  }
  return { periodS, name, t: chart.t[last], trend: trendOf(chart), map: readFrame(chart, frame), time, setups };
}

const trendsOf = views => views.map(({ name, trend }) => ({ name, side: trend }));

/**
 * What a trader sees when he goes through all the charts of a pair: the plan of decide() with `trends`, and the setups
 * `agree` and `against`, the weightiest first. null while there are too few charts.
 * @param {object[]} views what survey() says about every timeframe, the shortest first
 * @param {{ now: number, expiries: number[], market: string, memory: import('./memory.js').Memory }} options
 */
export function examine(views, options) {
  const found = freshSetups(views, options), plan = decide(Object.fromEntries(views.map(({ name, map }) => [name, map])), found);
  return plan && { ...plan, trends: trendsOf(views), ...sidesOf(found, plan.side) };
}

/**
 * The same for the shortest options, where the structure of long charts says nothing: { side, main, agree, against, trends, chance, points }.
 * `main`, the first of `agree`, is the setup the option is opened on, with its `expiry`; it is null when nothing on the charts
 * fits the wanted `expiries`.
 */
export function examineQuick(views, options) {
  const trends = trendsOf(views), found = freshSetups(views, options);
  const sides = [1, -1].map(side => judge(side, found, trends)).filter(({ main }) => main);
  return sides.length ? sides.reduce((a, b) => (b.points > a.points ? b : a)) : { main: null, trends };
}

/** Setups that have just appeared on any timeframe, each with the best time for it out of the `expiries`. */
function freshSetups(views, { now, expiries, market, memory }) {
  const found = [];
  for (const { periodS, name, t, time, setups } of views) {
    const step = periodS * 1000;
    if (now - (t + step) > Math.max(step / 3, Math.min(60_000, 3 * step))) continue; // the last candle is no news any more
    for (const { id, family, side, past } of setups) {
      const options = past.map(one => ({ ...one, chance: memory.chance(id, market, periodS, one.horizon, one) }));
      const offered = options.filter(({ horizon }) => expiries.includes(horizon * periodS));
      const window = windowOf(moveOf({ id, family }), side, time);
      const best = bestTime(offered.length ? offered : options, window);
      found.push({ id, family, frame: name, periodS, side, ...best, expiry: offered.length ? best.horizon * periodS : null, window });
    }
  }
  return found;
}

const weight = ({ fit, periodS }) => fit + HIGHER * Math.log2(periodS / 60);
/** Who speaks for a side and who against it, the weightiest first. */
const sidesOf = (found, side) => {
  const sorted = found.toSorted((a, b) => weight(b) - weight(a));
  return { agree: sorted.filter(one => one.side === side), against: sorted.filter(one => one.side !== side) };
};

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
  const { agree, against } = sidesOf(found, side);
  const different = (items, key) => new Set(items.map(one => one[key])).size;
  const along = trends.filter(trend => trend.side === side).length - trends.filter(trend => trend.side === -side).length;
  const edge = [...agree.map(one => one.chance - 0.5), ...against.map(one => 0.5 - one.chance)].reduce((sum, x) => sum + x, 0) / Math.sqrt(found.length);
  const main = agree.find(({ expiry }) => expiry) ?? null;
  const points = different(agree, 'family') + different(agree, 'frame') + along - different(against, 'family');
  return { side, main, agree: [main, ...agree.filter(one => one !== main)], against, trends, chance: 0.5 + edge, points };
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
