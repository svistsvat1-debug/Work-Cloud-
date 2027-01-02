// The boomerang: a real pair comes back after a candle far too big for its chart.
//
// On candles of three minutes, an option for five minutes against the candle. Two kinds of candles qualify:
//  - `hour`: it closed right at a full hour with a body of at least two usual candles. Banks fill the orders for their
//    benchmark rates in the minutes around the full hour; that crowd pushes the price, and when it is gone the price returns;
//  - `row`: at any other time, a body of at least two and a half usual candles, and the fourth or later candle of one
//    colour in a row: the move has run out of breath.
// The usual size is the ATR(14) of the candle before, so a person finds the same candles by eye. Only real currency pairs
// have it; on OTC pairs the same candles end like a coin. Measured by `npm run study -- boomerang`, see docs/SIGNALS.md.

import { BOOMERANG } from '../knowledge/boomerang.js';
import { atr, toSeries } from './series.js';

const MINUTE = 60_000;
export const STEP = 3 * MINUTE; // the chart it is looked for on
export const EXPIRY = 300; // seconds: how long the option against the candle lasts
export const GRACE = MINUTE; // after the close; being so late costs a point or two, later the advantage melts
export const WARM_UP = 60; // candles that the usual size needs before it can be trusted
export const CANDLES = 300; // enough for the same size as on a chart with years of history

const HUGE = { hour: 2, row: 2.5 }; // usual candles in the body
const ROW = 4; // candles of one colour, this one included
const AFTER_NEWS = [3, 6, 33]; // minutes of the hour: news comes out at :00 and :30, and a candle that closes right after it goes on
const PARTS = [[8, 'night'], [11, 'morning'], [18, 'day'], [24, 'evening']]; // until which hour UTC
const MOST = 3; // times the least size: bigger candles are too rare to promise more

/** What the boomerang needs of a chart. The broker fills the hours of a closed market with flat candles, and they are not trading. */
export function readChart(candles) {
  const series = toSeries(candles.filter(({ h, l }) => h > l));
  return { ...series, usual: atr(series) };
}

/**
 * Is candle `i` of readChart() a boomerang?
 * @returns {{ rule: 'hour' | 'row', at: number, side: number, size: number, row: number } | null} at: when it closed;
 *   side: of the option; size: its body in usual candles; row: how many candles in a row had its colour
 */
export function boomerangAt({ t, o, c, usual }, i) {
  if (i < WARM_UP) return null;
  const body = c[i] - o[i], size = Math.abs(body) / usual[i - 1], at = t[i] + STEP, minute = at / MINUTE % 60;
  if (!(size >= HUGE.hour)) return null;
  let row = 1;
  while (row <= i && (c[i - row] - o[i - row]) * body > 0) row++;
  const rule = minute === 0 ? 'hour' : size >= HUGE.row && row >= ROW && !AFTER_NEWS.includes(minute) ? 'row' : null;
  return rule && { rule, at, side: -Math.sign(body), size, row };
}

export const partOf = t => PARTS.find(([until]) => new Date(t).getUTCHours() < until)[1];
/** How much bigger than necessary the candle is, on a scale where the chance grows evenly. */
export const excessOf = ({ rule, size }) => Math.log(Math.min(size / HUGE[rule], MOST));

export const isMeasured = symbol => symbol in BOOMERANG.pairs;

/** The chance that the price of a measured pair comes back. */
export function chanceOf(found, symbol, { rules, pairs } = BOOMERANG) {
  const { size, [partOf(found.at)]: part } = rules[found.rule];
  return 1 / (1 + Math.exp(-(part + size * excessOf(found) + pairs[symbol])));
}

/** How often a whole row of doubled stakes is lost, out of the wins and losses of its first, second, … option. */
export function lostRows(steps, count) {
  const share = steps.slice(0, count).reduce((rest, [wins, losses]) => rest * losses / (wins + losses), 1);
  return { share, every: Math.round(1 / share) };
}
