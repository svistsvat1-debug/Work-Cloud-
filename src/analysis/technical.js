// Technical analysis of one pair on several timeframes at once: the trend on the higher ones, fresh setups on the lower
// ones, and how the same setups ended on this very pair before.

import { PERIODS } from '../quotes/history.js';
import { toSeries } from './series.js';
import { Chart, SETUPS } from './setups.js';

const DAY = 86_400_000;

/**
 * Timeframes where setups are looked for, and after how many candles an option on them may end.
 * Nothing under three minutes: the owner needs time to open the trade by hand.
 */
export const FRAMES = [
  { periodS: PERIODS.m1, name: 'M1', horizons: [3, 5, 10, 15] },
  { periodS: PERIODS.m5, name: 'M5', horizons: [1, 2, 3, 6, 9, 12] },
  { periodS: PERIODS.m15, name: 'M15', horizons: [1, 2, 3, 4, 8, 12, 16] },
];
/** Timeframes that only tell where the price is going. */
const CONTEXT = [{ periodS: PERIODS.h1, name: 'H1' }, { periodS: PERIODS.h4, name: 'H4' }];
/** Everything that must be at hand before a pair can be analysed. */
export const ANALYSED = [...FRAMES, ...CONTEXT].map(({ periodS }) => periodS);

const FIRST = 250; // candles before this one only warm the indicators up

/**
 * Looks at a pair: { side, main, agree, against, trends, chance, points }. `main` is the most convincing setup of the side
 * that has more in its favour; it is null when the last candles show no setup at all.
 * @param {(periodS: number) => Promise<{ closed: object[] }>} candles the last candles of the pair
 * @param {{ now: number, expiries: number[], market: string, memory: import('./memory.js').Memory }} options
 */
export async function examine(candles, { now, expiries, market, memory }) {
  const charts = new Map();
  for (const { periodS } of [...FRAMES, ...CONTEXT]) {
    const { closed } = await candles(periodS);
    if (closed.length > FIRST) charts.set(periodS, new Chart(toSeries(closed)));
  }
  const trends = [...FRAMES, ...CONTEXT].filter(({ periodS }) => charts.has(periodS)).map(({ periodS, name }) => ({ name, side: trendOf(charts.get(periodS)) }));
  const found = [];
  for (const frame of FRAMES) {
    const chart = charts.get(frame.periodS);
    if (!chart) continue;
    const step = frame.periodS * 1000, last = chart.n - 1;
    if (now - (chart.t[last] + step) > Math.max(step / 3, 30_000)) continue; // the last candle is no news any more
    const horizons = frame.horizons.filter(candles => expiries.includes(candles * frame.periodS));
    if (!horizons.length) continue;
    for (const setup of SETUPS) {
      const sides = setup.find(chart);
      if (!sides[last]) continue;
      const past = horizons.map(horizon => ({ horizon, ...record(chart, sides, horizon, last) }));
      const best = past.map(one => ({ ...one, chance: memory.chance(setup.id, market, frame.periodS, one.horizon, one) }))
        .reduce((a, b) => (b.chance > a.chance ? b : a));
      found.push({ id: setup.id, family: setup.family, frame: frame.name, periodS: frame.periodS, side: sides[last], ...best, expiry: best.horizon * frame.periodS });
    }
  }
  if (!found.length) return { main: null, trends };
  return [1, -1].map(side => judge(side, found, trends)).reduce((a, b) => (b.points > a.points ? b : a));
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

/** Puts together everything that speaks for one direction and against it. */
function judge(side, found, trends) {
  const agree = found.filter(one => one.side === side), against = found.filter(one => one.side !== side);
  const along = trends.filter(trend => trend.side === side).length - trends.filter(trend => trend.side === -side).length;
  const edge = [...agree.map(one => one.chance - 0.5), ...against.map(one => 0.5 - one.chance)].reduce((sum, x) => sum + x, 0) / Math.sqrt(found.length);
  const families = new Set(agree.map(one => one.family)).size; // five oscillators are one opinion, not five
  const main = agree.length ? agree.reduce((a, b) => (b.chance * (1 + b.periodS / 1e5) > a.chance * (1 + a.periodS / 1e5) ? b : a)) : null;
  return { side, main, agree, against, trends, chance: 0.5 + edge, points: agree.length ? families + agree.length / 4 + along / 2 - against.length / 2 : -Infinity };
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
