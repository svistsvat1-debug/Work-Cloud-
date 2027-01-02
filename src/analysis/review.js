// Why an option was lost. First the price itself: the entry, the structure, zones of Smart Money, levels, the trend and a sudden move;
// indicators come last. It tells what happened and teaches nothing: one option proves neither that a rule is good nor that it is bad.

import { buildCandles } from '../quotes/candles.js';
import { edge } from './map.js';

const CLOSE = 0.15; // of an average candle: lost by so little is as good as a draw
const PULLBACK = 0.3; // so far the price must have gone against us before an entry is called too early
const TOUCH = 0.25; // so near to an obstacle counts as having reached it
const JUMP = 2.5; // a candle so many times larger than usual is an event of its own
const EXTREME = 30; // RSI so near to 0 or 100
const SHORT = 15 * 60_000; // the way of options up to that long is followed by seconds, of longer ones by minutes
const STEP = 5000;

/** How finely the way of an option is followed, in milliseconds. */
export const stepOf = ({ t, closes }) => (closes - t <= SHORT ? STEP : 60_000);
export const wayOf = (ticks, from, until) => buildCandles(ticks, STEP, { from, until }).closed;

/**
 * @param {{ side: 1 | -1, t: number, closes: number, price: number, closed: number }} signal a lost one
 * @param {object} market
 * @param {{ t: number, h: number, l: number, c: number }[]} market.way candles from the opening on, as far beyond the closing as there are any
 * @param {object[]} market.frames the maps of all timeframes at the opening, see readFrame(); the shortest first
 * @param {{ name: string, at: number, turned: boolean }[]} market.breaks breaks of structure against the option while it was open
 * @param {{ t: number, h: number, l: number, o: number, c: number }[]} market.minutes candles of the option
 * @param {number[]} market.releases when scheduled news came out meanwhile
 * @returns {{ id: string }[]} the reasons, the weightiest first; an empty list when the chart shows none
 */
export function review(signal, { way, frames, breaks, minutes, releases }) {
  const { side, t, closes, price, closed } = signal, step = way.length > 1 ? way[1].t - way[0].t : STEP, { range } = frames[0];
  const open = way.filter(candle => candle.t + step <= closes), length = closes - t;
  const best = Math.max(price * side, ...open.map(({ h, l }) => side * (side > 0 ? h : l))) * side;
  const reached = level => level !== null && side * (level - price) > 0 && side * (best - level) > -TOUCH * range; // the price came up to it and did not get through
  const reasons = [];

  // The entry: nearly a draw, too early, too short
  if (Math.abs(closed - price) <= CLOSE * range) reasons.push({ id: 'close', by: Math.abs(closed - price) });
  const early = open.filter(candle => candle.t + step - t <= length / 2).reduce((a, b) => (!a || side * (b.c - a.c) < 0 ? b : a), null);
  if (early && side * (price - early.c) >= PULLBACK * range && side * (closed - early.c) > 0) reasons.push({ id: 'early', after: early.t + step - t, price: early.c });
  const later = way.find(candle => candle.t + step > closes && candle.t + step <= closes + length && side * (candle.c - price) > CLOSE * range);
  if (later) reasons.push({ id: 'short', after: later.t + step - t });

  // The structure and the zones
  if (breaks.length) reasons.push({ id: 'structure', ...breaks[0] });
  const ahead = ({ above, below }) => (side > 0 ? above : below);
  const swept = frames.find(frame => frame.swept?.side === -side);
  if (swept) reasons.push({ id: 'swept', name: swept.name });
  const zone = frames.map(frame => ({ name: frame.name, zone: ahead(frame).zone })).find(one => one.zone && reached(edge(one.zone, side)));
  if (zone) reasons.push({ id: 'zone', name: zone.name, ...zone.zone });

  // Levels
  for (const sort of ['level', 'day', 'round']) {
    const frame = frames.find(one => reached(ahead(one)[sort]));
    if (frame) { reasons.push({ id: 'level', sort, name: frame.name, price: ahead(frame)[sort] }); break; }
  }
  const against = frames.slice(1).filter(({ trend }) => trend === -side).map(({ name }) => name);
  if (against.length > (frames.length - 1) / 2) reasons.push({ id: 'trend', names: against });

  // The price itself
  const jump = minutes.filter(({ o, c }) => -side * (c - o) >= JUMP * range).sort((a, b) => side * ((a.c - a.o) - (b.c - b.o)))[0];
  if (jump) reasons.push({ id: 'jump', at: jump.t, size: Math.abs(jump.c - jump.o) / range, news: releases.some(release => Math.abs(release - jump.t) <= 60_000) });

  // Indicators, last of all
  const hot = frames.slice(0, 2).find(({ rsi }) => side * (rsi - 50) > 50 - EXTREME);
  if (hot) reasons.push({ id: 'rsi', name: hot.name, rsi: hot.rsi });
  return reasons;
}
