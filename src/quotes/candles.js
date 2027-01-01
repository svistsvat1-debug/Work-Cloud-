// Candles built from our own ticks. The server publishes ready ones 2-6 minutes late, so the recent candles must be ours.

import { SERVER_SHIFT_MS } from '../po/market.js';

/** Opening time of the candle that contains t. Server time matters only for 4-hour and daily candles. */
export function candleStart(t, periodMs) {
  return Math.floor((t + SERVER_SHIFT_MS) / periodMs) * periodMs - SERVER_SHIFT_MS;
}

/**
 * Builds candles from ordered [time, price] ticks.
 *
 * A candle is `closed` only when its whole period lies inside [from, until], the range where no tick is missing.
 * The one still moving comes apart as `forming`: deciding on an unfinished candle is the classic mistake
 * that makes a strategy look better on history than in real trading.
 */
export function buildCandles(ticks, periodMs, { from, until }) {
  const all = [];
  let candle;
  for (const [t, price] of ticks) {
    const start = candleStart(t, periodMs);
    if (candle?.t === start) {
      if (price > candle.h) candle.h = price;
      if (price < candle.l) candle.l = price;
      candle.c = price;
      candle.ticks++;
    } else {
      all.push(candle = { t: start, o: price, h: price, l: price, c: price, ticks: 1 });
    }
  }
  const newest = all.at(-1);
  return {
    closed: all.filter(c => c.t >= from && c.t + periodMs <= until),
    forming: newest && newest.t + periodMs > until ? newest : null,
  };
}
