// The day of the currency market by the clock of New York: the quiet night of Asia, the opening of London, the opening
// of New York. On OTC pairs the same hours mean nothing, but the rules can be measured there as well.

import { both, crosses, rejects } from '../chart.js';

const HOUR = 60; // in minutes, as chart.newYork.minute
const isBetween = ({ newYork: { minute } }, i, from, to) => (minute[i] - from + 1440) % 1440 < (to - from + 1440) % 1440;

export const SESSIONS = [
  // Judas swing: in the first hours of London the price takes the stops below the night of Asia (20:00-00:00) and closes back.
  { id: 'asiaSweep', family: 'sessions', find: both(1, x => sweepOf(x, rangeOf(x, 20 * HOUR, 0), 2 * HOUR, 5 * HOUR)) },
  // The same with the stops that London has left, in the morning of New York.
  { id: 'londonSweep', family: 'sessions', find: both(1, x => sweepOf(x, rangeOf(x, 3 * HOUR, 8 * HOUR), 8 * HOUR, 12 * HOUR)) },
  {
    // London breakout: the first close beyond everything that happened between 19:00 and 3:00.
    id: 'londonBreak', family: 'sessions', find: both(1, x => firstBreak(x, rangeOf(x, 19 * HOUR, 3 * HOUR), 3 * HOUR, 6 * HOUR)),
  },
  {
    // Opening range: the first close beyond the half an hour after 9:30, when the stocks begin to trade.
    id: 'openingRange', family: 'sessions', find: both(1, x => firstBreak(x, rangeOf(x, 9.5 * HOUR, 10 * HOUR), 10 * HOUR, 12 * HOUR)),
  },
  {
    // ICT silver bullet: in one of three hours stops are taken, and the price returns to a gap that shows the same way.
    id: 'silverBullet', family: 'sessions', find: both(31, x => i => x.gaps.hold[i] > 0 && [3, 10, 14].some(hour => isBetween(x, i, hour * HOUR, (hour + 1) * HOUR))
      && x.structure.sweep.subarray(i - 30, i + 1).includes(1)),
  },
  {
    // Power of three: below the price of midnight the structure breaks upwards, between 2:00 and 11:00.
    id: 'powerOfThree', family: 'sessions', find: both(1, x => {
      const { day } = x.newYork;
      let midnight = NaN;
      return i => {
        if (day[i] !== day[i - 1]) midnight = x.o[i];
        return x.structure.choch[i] > 0 && x.c[i] < midnight && isBetween(x, i, 2 * HOUR, 11 * HOUR);
      };
    }),
  },
  // ICT macros: in one of these short windows stops are taken, and the price closes back.
  { id: 'macroSweep', family: 'sessions', find: both(1, x => i => x.structure.sweep[i] > 0 && MACROS.some(([from, to]) => isBetween(x, i, from, to))) },
  // Prices at which a part of the day began: the market comes back to them
  { id: 'midnightOpen', family: 'sessions', find: both(1, x => openOf(x, 0, 2 * HOUR, 16 * HOUR)) },
  { id: 'tenOpen', family: 'sessions', find: both(1, x => openOf(x, 10 * HOUR, 10.5 * HOUR, 16 * HOUR)) },
  {
    // London closes between 10:00 and 12:00 and gives back a part of the morning: the price is in the lowest quarter of the
    // way since 2:00, and a candle closes above the one before it.
    id: 'londonClose', family: 'sessions', find: both(1, x => {
      const morning = rangeOf(x, 2 * HOUR, 10 * HOUR);
      let done = null;
      return i => {
        const range = morning(i);
        if (!range || range === done || !isBetween(x, i, 10 * HOUR, 12 * HOUR)) return false;
        const turned = x.l[i] < range.bottom + 0.25 * (range.top - range.bottom) && x.c[i] > x.h[i - 1];
        if (turned) done = range;
        return turned;
      };
    }),
  },
  {
    // Defining range: the hour after 9:30 rules the day. The price closes above it, comes back to its top, and the top holds.
    id: 'definingRange', family: 'sessions', find: both(1, x => {
      const hour = rangeOf(x, 9.5 * HOUR, 10.5 * HOUR);
      let today = null, side = 0;
      return i => {
        const range = hour(i);
        if (!range || !isBetween(x, i, 10.5 * HOUR, 16 * HOUR)) return false;
        if (range !== today) [today, side] = [range, 0];
        if (!side) { side = x.c[i] > range.top ? 1 : x.c[i] < range.bottom ? -1 : 0; return false; }
        const held = side > 0 && rejects(x, i, range.top, 0.2 * x.atr[i]) === 1;
        if (held) side = -1; // it has been used
        return held;
      };
    }),
  },
];

const MACROS = [[530, 550], [590, 610], [650, 670], [710, 730], [790, 820], [915, 945]]; // 8:50-9:10, 9:50-10:10 and so on

/** The highest and the lowest price of the last finished part of the day, { top, bottom }; null before there is one. Ask candle by candle. */
function rangeOf(x, from, to) {
  let open = null, last = null, seen = false; // seen: the chart shows the candle before the part begins
  return i => {
    if (!isBetween(x, i, from, to)) { if (open) last = open; open = null; seen = true; return last; }
    if (!open && seen) { open = { top: x.h[i], bottom: x.l[i] }; last = null; }
    else if (open) { open.top = Math.max(open.top, x.h[i]); open.bottom = Math.min(open.bottom, x.l[i]); }
    return null;
  };
}

/** The first close above a range during some hours; a break on any side uses the day up. */
function firstBreak(x, rangeAt, from, to) {
  let done = null;
  return i => {
    const range = rangeAt(i);
    if (!range || range === done || !isBetween(x, i, from, to)) return false;
    if (x.c[i] <= range.top && x.c[i] >= range.bottom) return false;
    done = range;
    return crosses(x, i, range.top, 1);
  };
}

/** The price takes the stops below a range during some hours and closes back in it, once a day. */
function sweepOf(x, rangeAt, from, to) {
  let done = null;
  return i => {
    const range = rangeAt(i);
    if (!range || range === done || !isBetween(x, i, from, to)) return false;
    const swept = x.l[i] < range.bottom && x.c[i] > range.bottom;
    if (swept) done = range;
    return swept;
  };
}

/** The open of a certain minute holds the price between two other hours. */
function openOf(x, minute, from, to) {
  const early = i => isBetween(x, i, minute, minute + 2 * HOUR);
  let level = NaN;
  return i => {
    if (early(i) && !early(i - 1)) level = x.o[i];
    return isBetween(x, i, from, to) && rejects(x, i, level, 0.15 * x.atr[i]) === 1;
  };
}
