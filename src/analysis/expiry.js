// How long an option should last. A setup only says which way the price is likely to go. How many candles that takes depends
// on the kind of the move, on how lively the market is now, and on how near the next obstacle stands.
// Where the numbers come from: the card `expiry` in src/knowledge/principles.js.

import { strongestLevels } from './chart.js';
import { atr } from './series.js';

/** Kinds of moves, and how many candles of its own timeframe each usually takes: from, to. */
export const MOVES = {
  burst: [1, 4], // the price breaks out and runs
  turn: [2, 5], // it turns around at a level
  back: [3, 8], // it has gone too far and comes back to the middle
  trend: [4, 12], // the trend goes on
  figure: [4, 12], // a figure is worked off in about the time it took to form
};

const BY_FAMILY = {
  smc: 'turn', levels: 'turn', fibonacci: 'turn', candles: 'turn', priceaction: 'turn', trend: 'trend', sessions: 'trend',
  oscillators: 'back', volatility: 'burst', youtube: 'burst', counting: 'burst', figures: 'figure', harmonic: 'figure', wyckoff: 'figure',
};
/** Setups that move in another way than the rest of their family. */
const BY_SETUP = Object.fromEntries(Object.entries({
  burst: 'levelBreak yesterdayBreak camarillaBreak fractalBreak momentumPinball impulse soldiers marubozu insideBar lineStrike fakey strength londonBreak cpr impulseMacd roundBreak displacement reclaimedBlock pennant threeBarPlay dojiBreak insideDouble insideOutside strat212 strat312 expansionBreak rossHook',
  turn: 'ema200Bounce kijunBounce dayAverage rsiFailure divergence macdDivergence aoTwinPeaks tdNine tdThirteen squeezeFake quasimodo asiaSweep silverBullet ytLevelStochastic acceleration osma halfTrend renko threeLineBreak massIndex lastHour sweepCisd londonSweep macroSweep midnightOpen tenOpen londonClose definingRange bulge hookExtreme vTurn channelEdge elliottFifth',
  back: 'fibTarget threeDown doubleSevens regressionChannel dayRange streak recordSessions ytEnvelopes ytBandsRsi ytBandsCci ytKeltner ytKeltnerRsi nadarayaWatson fib127 fib261 voidFill candleRange rangeBands starc',
  trend: 'bos choch sweepChoch discount hiddenDivergence rsiRange rsi50 aoZero aoSaucer anti bandWalk bandMiddle threeMethods highTwo trendlineBreak lastSupport qqe tsi kst rvi zeroReject momentum coppock higherLow trendlineThree gapBars averageGapBar microDouble thrusting elliottFourth contraction forecast qstick dpo prettyGood stochasticPop gbHundred doubleBands fiftyExpansion',
  figure: 'wBottom threePushes',
}).flatMap(([move, ids]) => ids.split(' ').map(id => [id, move])));

export const moveOf = ({ id, family }) => BY_SETUP[id] ?? BY_FAMILY[family];

const STEP = 0.6; // of the average range of a candle: how far the price usually gets from one close to the next
const PACE = [0.5, 2]; // the mood of the market changes the time no more than that
const OFF = 0.01; // of the chance: what an option loses when it is twice too short or twice too long

/**
 * What the chart says about time at its last candle.
 * pace: above 1 when the market is calmer than usual, so the same way takes longer.
 * room: how far the strongest level stands in the way up and down, in average candles; null when nothing does.
 */
export function marketTime(chart) {
  const last = chart.n - 1, range = chart.atr[last], price = chart.c[last];
  const pace = Math.min(PACE[1], Math.max(PACE[0], (atr(chart, 100)[last] / range) ** 2)) || 1;
  const levels = strongestLevels(chart);
  const room = side => { const level = levels.find(one => side * (one - price) > 0); return level === undefined ? null : side * (level - price) / range; };
  return { pace, up: room(1), down: room(-1) };
}

/** What kind of move each scenario of trader.js is. */
export const MOVE_OF_SCENARIO = { impulse: 'burst', continuation: 'trend', trend: 'trend', correction: 'back', reversal: 'turn', edge: 'turn', counter: 'turn', range: 'turn' };

/** From how many candles to how many an option on such a move should last. `time`: see marketTime(). */
export function windowOf(move, side, time) {
  const [least, most] = MOVES[move], { pace } = time, room = side > 0 ? time.up : time.down;
  const reach = room === null ? Infinity : Math.max(1, (room / STEP) ** 2); // after so many candles the price is likely to be at the level
  const to = Math.min(most * pace, reach);
  return { move, from: Math.min(least * pace, to), to, pace, room };
}

/**
 * The best of the options { horizon, chance }: within the window the one that used to win the most, outside of it the nearer the better.
 * `fit`: its chance less what it is off the window.
 */
export function bestTime(options, { from, to }) {
  return options.map(option => ({ ...option, fit: option.chance - OFF * Math.max(0, Math.log2(from / option.horizon), Math.log2(option.horizon / to)) }))
    .reduce((a, b) => (b.fit > a.fit ? b : a));
}
