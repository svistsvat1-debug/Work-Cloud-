// Smart Money: breaks of structure, liquidity taken from under the swings, order blocks and gaps.

import { colour, each, withSwings } from '../chart.js';

export const SMART_MONEY = [
  { id: 'bos', family: 'smc', find: x => x.structure.bos },
  { id: 'choch', family: 'smc', find: x => x.structure.choch },
  { id: 'sweep', family: 'smc', find: x => x.structure.sweep },
  {
    id: 'equalSweep', family: 'smc', find: x => withSwings(x, (i, highs, lows) => {
      const close = 0.15 * x.atr[i];
      const pool = (list, side) => list.length > 1 && Math.abs(list[0].price - list[1].price) < close && x.structure.sweep[i] === -side;
      return pool(highs, 1) ? -1 : pool(lows, -1) ? 1 : 0;
    }),
  },
  { id: 'orderBlock', family: 'smc', find: x => x.blocks.hold },
  { id: 'breaker', family: 'smc', find: x => x.blocks.fail },
  { id: 'fvg', family: 'smc', find: x => x.gaps.hold },
  { id: 'inverseFvg', family: 'smc', find: x => x.gaps.fail },
  {
    id: 'sweepChoch', family: 'smc', find: x => {
      const { sweep, choch } = x.structure;
      let side = 0, at = -Infinity;
      return each(x, 0, i => {
        if (sweep[i]) [side, at] = [sweep[i], i];
        return choch[i] && choch[i] === side && i - at <= 15 ? side : 0;
      });
    },
  },
  {
    id: 'discount', family: 'smc', find: x => each(x, 30, i => {
      const { trend, high, low } = x.structure;
      const place = (x.c[i] - low[i]) / (high[i] - low[i]);
      const turned = colour(x, i) === trend[i] && colour(x, i - 1) === -trend[i];
      return turned && high[i] > low[i] && (trend[i] > 0 ? place < 0.35 && place > 0 : place > 0.65 && place < 1) ? trend[i] : 0;
    }),
  },
];
