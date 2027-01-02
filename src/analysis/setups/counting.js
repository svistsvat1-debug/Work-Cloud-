// "Probabilistic" strategies that binary traders in Brazil count by the clock. Candles go in groups: five of a minute, or six of
// five minutes. The colours of some of them are supposed to tell the colour of a later one. No indicators and no levels at all.

import { colour, each, sign } from '../chart.js';

const MINUTE = 60_000;

/**
 * For every candle that ends at a certain place of its group: `rule` gets the colours of the group so far and returns the
 * colour that the next candle should have. Groups with a missing candle are left out.
 */
const counted = (placeOf, rule) => x => {
  const period = x.n > 3 ? Math.min(x.t[1] - x.t[0], x.t[2] - x.t[1], x.t[3] - x.t[2]) : MINUTE, size = period === 5 * MINUTE ? 6 : 5, place = placeOf(size);
  return each(x, size, i => {
    if (Math.round(x.t[i] / period) % size !== place || x.t[i] - x.t[i - place] !== place * period) return 0;
    return rule(Array.from({ length: place + 1 }, (_, k) => colour(x, i - place + k)));
  });
};
const sum = colours => colours.reduce((all, side) => all + side, 0);
const last = size => size - 1;

export const COUNTING = [
  // MHI: of the last three candles of a group the rarer colour comes next; nothing when one of them has no colour.
  { id: 'mhi', family: 'counting', find: counted(last, colours => { const three = colours.slice(-3); return three.includes(0) ? 0 : -sign(sum(three)); }) },
  // The million: the colour that most candles of a group had opens the next group.
  { id: 'million', family: 'counting', find: counted(last, colours => sign(sum(colours))) },
  // Twin towers: the last candle of a group repeats the first one.
  { id: 'twinTowers', family: 'counting', find: counted(size => size - 2, ([first]) => first) },
  // Three musketeers: the fourth candle repeats the third, the one in the middle.
  { id: 'threeMusketeers', family: 'counting', find: counted(() => 2, colours => colours[2]) },
  // Three neighbours: the fifth candle repeats the fourth.
  { id: 'threeNeighbours', family: 'counting', find: counted(() => 3, colours => colours[3]) },
  // Pattern 23: the second candle of a group repeats the first one.
  { id: 'pattern23', family: 'counting', find: counted(() => 0, colours => colours[0]) },
];
