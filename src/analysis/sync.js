// Returns of OTC pairs to the real price.
//
// An OTC price is a random walk of the broker, but now and then it jumps back to the real market price within one tick.
// Measured on every OTC pair: the next return comes 3 to 12 days after the last one, every moment of that span is
// equally likely, and a return that would fall on the weekend comes exactly two days later. So the longer a pair goes
// without a return, the more likely one is in the next hours, and its direction is known: toward the real price.

import { buildCandles, candleStart } from '../quotes/candles.js';
import { MAX_STEP_MS } from '../quotes/ticks.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const WEEK = 7 * DAY;
const SOONEST = 3 * DAY;
const LATEST = 12 * DAY;
const PAUSE = 2 * DAY;
const WEEK_START = 4 * DAY - 2 * 3_600_000; // trading weeks begin on Sunday at 22:00 UTC (the epoch was a Thursday)

/** A walk cannot last longer than that: twelve days and the weekend. */
export const LONGEST = LATEST + PAUSE;
/**
 * How many ordinary minutes a move must measure to be a return. A return happens within a single tick, and among ten
 * million ordinary ticks none moved the price by a whole minute. Candles hide everything that is not much larger than
 * themselves, those of five seconds (`short`) less than those of a minute. What is hidden could have been missed,
 * so the time spent that close to the real price is counted: see `near`.
 */
const JUMP = { tick: 1.2, short: 2.2, candle: 6 };
const SHORT = 5000;
/** The ordinary minute is the average of about this many last ones: some pairs become several times livelier within hours. */
const MEMORY = 720;

/** Share of the possible moments of the next return that lie between `from` and `to`, for a walk that began at `last`. */
export function share(last, from, to) {
  const first = last + SOONEST, end = last + LATEST;
  let sum = 0;
  const overlap = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));
  for (let open = WEEK_START + Math.floor((first - WEEK_START) / WEEK) * WEEK; open < end; open += WEEK) {
    const close = open + WEEK - PAUSE;
    sum += overlap(Math.max(first, open), Math.min(end, close), from, to); // trading days
    sum += overlap(Math.max(first, close), Math.min(end, open + WEEK), from - PAUSE, to - PAUSE); // the weekend, moved
  }
  return sum / (LATEST - SOONEST);
}

/**
 * Probability that a return comes within `duration` from now.
 * @param {{ last: number, near: number }} walk last: when the last return was seen; near: how many minutes since the third
 *   day the price has spent so close to the real one that a return would have gone unnoticed
 */
export function returnChance({ last, near = 0 }, now, duration) {
  const missed = near * MINUTE / (LATEST - SOONEST);
  const left = share(last, now, Infinity);
  return left > 0 ? share(last, now, now + duration) / (left + missed) : 0;
}

/**
 * Finds the returns in ordered candles: moves that an ordinary candle of this pair never makes.
 * @param {object[]} candles of one period
 * @param {{ periodMs?: number, usual?: number }} [options] usual: the ordinary move, when it is known better than these candles can tell
 * @returns {{ t: number, before: number, price: number, size: number }[]} t: opening time of the candle,
 *   price: right after the return, size: how many ordinary moves it took
 */
export function findReturns(candles, { periodMs = MINUTE, usual = null } = {}) {
  const found = [];
  const moves = Float64Array.from(candles, ({ o, c }) => Math.abs(Math.log(c / o)));
  const typical = usual ?? usualMove(candles);
  for (let i = 1; i < candles.length; i++) {
    const move = Math.abs(Math.log(candles[i].c / candles[i - 1].c));
    if (!(move > JUMP.candle * typical * (usual ? 1 : 0.3))) continue;
    const pause = Math.sqrt(Math.max(1, (candles[i].t - candles[i - 1].t) / periodMs)); // a missing hour moves the price more
    const from = Math.max(0, Math.min(i - 96, candles.length - 192));
    const size = move / ((usual ?? DEVIATION * median(moves.slice(from, from + 192))) * pause);
    if (!(size > JUMP.candle)) continue;
    const last = found.at(-1);
    if (last && candles[i].t - last.t <= 2 * periodMs) { // one return, seen from both sides of a candle border
      if (size > last.size) Object.assign(last, { t: candles[i].t, size });
      last.price = candles[i].c;
    } else {
      found.push({ t: candles[i].t, before: candles[i - 1].c, price: candles[i].c, size });
    }
  }
  return found;
}

/**
 * Minutes built from ticks. Each knows its largest single tick: `jump`, as a share of the price, and `landed`, the price
 * right after it; `calm`: how much all the other ticks would move an ordinary minute; and `limit`: how many ordinary
 * minutes such a jump must measure to be a return. In a minute with a hole in the quotes anything could have happened, so its jump is NaN.
 * @param {[number, number][]} ticks ordered
 */
export function minutesOf(ticks, range) {
  const steps = stepsOf(ticks, MAX_STEP_MS, JUMP.tick);
  return buildCandles(ticks, MINUTE, range).closed.map(candle => ({ ...candle, ...steps.get(candle.t) }));
}

/** Adds the same knowledge to candles of a minute, for the time that is covered by candles of five seconds. */
export function sharpen(minutes, short) {
  const prices = new Map([...minutes.map(({ t, c }) => [t + MINUTE - 1, c]), ...short.map(({ t, c }) => [t + SHORT - 1, c])]);
  const steps = stepsOf([...prices].sort(([a], [b]) => a - b), SHORT, JUMP.short);
  return minutes.map(candle => ({ ...candle, ...steps.get(candle.t) }));
}

function stepsOf(prices, longest, limit) {
  const minutes = new Map();
  for (let i = 1; i < prices.length; i++) {
    const [t, price] = prices[i], [before, previous] = prices[i - 1];
    const minute = candleStart(t, MINUTE);
    const move = t - before > longest ? NaN : Math.abs(Math.log(price / previous));
    const one = minutes.get(minute) ?? { jump: 0, landed: price, squares: 0 };
    one.squares += move ** 2;
    if (!(move <= one.jump)) Object.assign(one, { jump: Number.isNaN(one.jump) ? NaN : move, landed: price });
    minutes.set(minute, one);
  }
  for (const [minute, { jump, landed, squares }] of minutes) minutes.set(minute, { jump, landed, calm: Math.sqrt(Math.max(0, squares - jump ** 2)), limit });
  return minutes;
}

/** Standard deviation of an ordinary candle (as a share of the price), estimated so that a few huge ones do not disturb it. */
export const usualMove = candles => DEVIATION * median(Float64Array.from(candles, ({ o, c }) => Math.abs(Math.log(c / o))));

const DEVIATION = 1.4826; // the median of |x| is this many times smaller than the standard deviation
const median = values => values.sort()[values.length >> 1];

/**
 * Follows one walk through new candles of a minute and returns its state afterwards.
 * @param {object | null} walk { last, price, near, move, until, close }; last is null while no return has been seen yet
 * @param {object[]} candles closed minutes in order, best of all from minutesOf() or sharpen(); the ones before walk.until
 *   only show what an ordinary move is
 * @param {(t: number) => number | null} realPrice what the pair costs in the real market, null when it does not exist there
 * @returns {{ walk: object, returns: object[], near: number[] }} near: the minutes in which a return could have gone unnoticed
 */
export function follow(walk, candles, realPrice = () => null) {
  const since = walk?.until ?? candles[0].t;
  const enough = candles.length >= 150;
  const next = { last: null, price: null, near: 0, move: 0, close: null, ...walk };
  if (enough || !next.move) next.move = usualMove(candles.slice(-1440));
  const seen = new Map(findReturns(candles, { usual: enough ? null : next.move }).map(found => [found.t, found]));
  const returns = [], near = [];
  candles.forEach(({ t, o, c, jump, landed, calm, limit }, i) => {
    if (t < since) return;
    const sure = jump >= 0; // the steps inside this minute are known
    const ordinary = sure ? Math.max(next.move, calm) : next.move;
    const size = jump / ordinary;
    const found = sure ? size > limit && { t, before: candles[i - 1]?.c ?? o, price: landed, size } : seen.get(t);
    if (found) {
      returns.push(found);
      Object.assign(next, { last: t + MINUTE / 2, price: found.price, near: 0 });
    } else if (next.last !== null && t - next.last > SOONEST && Math.abs(Math.log((realPrice(t) ?? next.price) / c)) < (sure ? limit : JUMP.candle) * ordinary) {
      next.near++;
      near.push(t);
    }
    if (sure) next.move = Math.sqrt(next.move ** 2 + (calm ** 2 - next.move ** 2) / MEMORY);
    next.until = t + MINUTE;
    next.close = c;
  });
  return { walk: next, returns, near };
}

/**
 * What the walk promises for an option that starts now and lasts `duration`.
 * @param {object} walk see follow()
 * @param {{ now: number, price: number, real: number | null, duration: number }} moment real: the price in the real market, null if the pair has none
 * @returns {{ direction: 1 | -1, back: number, chance: number, target: number, distance: number }} back: probability of a
 *   return in that time; chance: probability that the option wins; distance: to the target, in ordinary minutes
 */
export function outlook(walk, { now, price, real, duration }) {
  const target = real ?? walk.price;
  const way = Math.log(target / price);
  const distance = Math.abs(way) / walk.move;
  const back = returnChance(walk, now, duration);
  // Without a real market the target is the price of the last return. It was right in 94% of the cases, the nearer the worse.
  const sure = real === null ? 0.5 + 0.47 * (1 - Math.exp(-distance / 10)) : 0.5 + 0.495 * (1 - Math.exp(-distance / 4));
  let stays = 0; // after the return the price walks on: will it still be on the right side at the end?
  for (let i = 0; i < 8; i++) stays += normal(distance / Math.sqrt(duration / MINUTE * (i + 0.5) / 8)) / 8;
  const wins = sure * stays + (1 - sure) * (1 - stays);
  return { direction: way >= 0 ? 1 : -1, back, chance: 0.5 + back * (wins - 0.5), target, distance };
}

/** Probability that a standard normal value is below x. */
function normal(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const tail = (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-x * x / 2);
  return x > 0 ? 1 - tail / 2 : tail / 2;
}
