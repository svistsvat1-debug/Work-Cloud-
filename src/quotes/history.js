// The broker's candle history, as deep as it goes (the oldest pairs start in August 2018).

import { MAX_CANDLES } from '../po/client.js';
import { candleStart } from './candles.js';

const DAY = 86_400_000;

/** Candle periods of the terminal, in seconds. 5-second candles exist since about May 2025, the others since the pair began. */
export const PERIODS = {
  s5: 5, s10: 10, s15: 15, s30: 30,
  m1: 60, m2: 120, m3: 180, m5: 300, m10: 600, m15: 900, m30: 1800,
  h1: 3600, h4: 14_400, d1: 86_400,
};

/** Opening time of the pair's very first daily candle, or null when the broker has no history for it. */
export async function findHistoryStart(client, symbol, now = Date.now()) {
  let first = null;
  let emptyPages = 0;
  // A pair can be switched off for months, so one empty page (150 days) is not the end yet.
  for (let before = now; emptyPages < 2; before -= MAX_CANDLES * DAY) {
    const page = await client.candles(symbol, before, PERIODS.d1);
    if (page.length) first = Math.min(...page.map(candle => candle.t));
    emptyPages = page.length ? 0 : emptyPages + 1;
  }
  return first;
}

/**
 * All candles that open at from <= time < to, ordered, each once.
 *
 * Two things to know before testing a strategy on them:
 *  - while a real market is closed, the broker fills the time with flat candles (high === low); they are not trading;
 *  - `changes` counts price moves inside the candle. It is not a trading volume, and in older candles it is always 0.
 */
export async function downloadCandles(client, symbol, periodS, from, to) {
  const step = periodS * 1000;
  const pages = [];
  const newest = candleStart(to - 1, step);
  for (let start = candleStart(from + step - 1, step); start <= newest; start += MAX_CANDLES * step) {
    pages.push(client.candles(symbol, Math.min(start + (MAX_CANDLES - 1) * step, newest), periodS));
  }
  const byTime = new Map();
  for (const candle of (await Promise.all(pages)).flat()) {
    if (candle.t >= from && candle.t < to) byTime.set(candle.t, candle);
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}
