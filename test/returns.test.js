// Returns of OTC pairs to the real price: the rule of their timing and how a walk is followed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LONGEST, findReturns, follow, minutesOf, outlook, returnChance, share, sharpen } from '../src/analysis/sync.js';
import { buildCandles } from '../src/quotes/candles.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const WEDNESDAY = Date.UTC(2027, 0, 6, 12);
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, а має бути ${expected}`);

/** A random walk of minutes; `jumps`: number of a candle -> how many times the price grows in it. */
function walkOf(n, { from = WEDNESDAY, jumps = {}, seed = 1 } = {}) {
  let state = seed, price = 1;
  const random = () => { state = (state * 48_271) % 2_147_483_647; return state / 2_147_483_647; };
  return Array.from({ length: n }, (_, i) => {
    const o = price;
    price *= 1 + (random() + random() + random() + random() - 2) * 0.0005;
    const quiet = price;
    price *= jumps[i] ?? 1;
    return { t: from + i * MINUTE, o, h: Math.max(o, quiet, price), l: Math.min(o, quiet, price), c: price };
  });
}

test('час повернення: від 3 до 12 днів, вихідні зсуваються на 2 дні', () => {
  const last = Date.UTC(2027, 0, 4, 12); // Monday, so the third day is Thursday and the twelfth is Saturday
  near(share(last, last, last + LONGEST), 1, 'усе разом');
  assert.equal(share(last, last, last + 3 * DAY), 0);
  near(share(last, last + 3 * DAY, last + 3 * DAY + 9 * HOUR), 9 / 24 / 9, 'перші години');
  const friday = Date.UTC(2027, 0, 8, 22), sunday = friday + 2 * DAY;
  assert.equal(share(last, friday, sunday), 0, 'на вихідних повернень немає');
  // Monday and Tuesday get their own returns and those of the weekend: twice as many.
  near(share(last, sunday, sunday + 2 * DAY), 4 / 9, 'початок тижня');
  near(share(last, sunday + 2 * DAY, sunday + 3 * DAY), 1 / 9, 'середа');
});

test('шанс повернення росте з кожним днем і під кінець певний', () => {
  const last = Date.UTC(2026, 11, 28, 12); // Monday: the span ends on Saturday the 9th at noon, so the last moments come on Monday
  const chance = days => returnChance({ last }, last + days * DAY, 4 * HOUR);
  assert.equal(chance(2), 0);
  near(chance(3), 4 / 24 / 9, 'третій день');
  assert.ok(chance(8) > chance(4) && chance(11.3) > chance(8));
  near(returnChance({ last }, last + 14 * DAY - 4 * HOUR, 4 * HOUR), 1, 'останні години');
  // Minutes when a return would have gone unnoticed leave room for doubt.
  assert.ok(returnChance({ last, near: 1000 }, last + 14 * DAY - 4 * HOUR, 4 * HOUR) < 0.3);
});

test('стрибок знайдено раз, із ціною після нього; звичайні свічки не чіпаються', () => {
  const candles = walkOf(3000, { jumps: { 1000: 0.97, 2500: 1.02 } });
  const found = findReturns(candles);
  assert.deepEqual(found.map(({ t }) => t), [candles[1000].t, candles[2500].t]);
  assert.equal(found[0].price, candles[1000].c);
  assert.equal(found[0].before, candles[999].c);
  assert.deepEqual(findReturns(walkOf(20_000, { seed: 5 })), []);
});

test('стан пари частинами виходить таким самим, як за один раз', () => {
  const candles = walkOf(6 * 1440, { jumps: { 700: 1.03 } });
  const whole = follow(null, candles);
  assert.equal(whole.returns.length, 1);
  assert.equal(whole.walk.last, candles[700].t + MINUTE / 2);
  let walk = follow(null, candles.slice(0, 2000)).walk, returns = 1;
  for (let i = 2000; i < candles.length; i += 7) {
    const step = follow(walk, candles.slice(i - 200, i + 7));
    returns += step.returns.length;
    walk = step.walk;
  }
  assert.equal(returns, 1);
  for (const field of ['last', 'price', 'until', 'close']) assert.equal(walk[field], whole.walk[field], field);
});

test('прогноз: напрямок до справжньої ціни, ймовірність за шансом повернення', () => {
  const walk = { last: WEDNESDAY - 11.6 * DAY, price: 1.1, near: 0, move: 0.0005, until: WEDNESDAY };
  const view = outlook(walk, { now: WEDNESDAY, price: 1.2, real: 1.05, duration: 4 * HOUR });
  assert.equal(view.direction, -1);
  assert.equal(view.target, 1.05);
  assert.ok(Math.abs(view.chance - (0.5 + view.back / 2)) < 0.01, 'після великого стрибка угода майже напевно в плюсі');
  const lonely = outlook(walk, { now: WEDNESDAY, price: 1.0, real: null, duration: 4 * HOUR });
  assert.equal(lonely.direction, 1, 'без справжнього ринку ціль – ціна минулого повернення');
  assert.ok(lonely.chance < view.chance);
  const close = outlook(walk, { now: WEDNESDAY, price: 1.0501, real: 1.05, duration: 4 * HOUR });
  assert.ok(close.chance < 0.52, 'поруч зі справжньою ціною стрибок нічого не дає');
});

test('на тіках видно й мале повернення, якого не видно на хвилинах', () => {
  // Two ticks a second; an ordinary tick is a tenth of an ordinary minute. In the middle of the 300th minute the price jumps by three minutes.
  let state = 7, price = 1;
  const random = () => { state = (state * 48_271) % 2_147_483_647; return state / 2_147_483_647 - 0.5; };
  const ticks = [];
  for (let i = 0; i < 400 * 120; i++) {
    price *= 1 + (random() + random() + random()) * 0.0001;
    if (i === 300 * 120 + 60) price *= 1 + 3 * 0.00055;
    ticks.push([WEDNESDAY + i * 500, price]);
  }
  const minutes = minutesOf(ticks, { from: WEDNESDAY, until: WEDNESDAY + 400 * MINUTE });
  assert.equal(minutes.length, 400);
  const jumpAt = WEDNESDAY + 300 * MINUTE;
  const plain = minutes.map(({ t, o, h, l, c }) => ({ t, o, h, l, c }));
  const byTicks = follow(null, minutes), byCandles = follow(null, plain);
  assert.deepEqual(byTicks.returns.map(({ t }) => t), [jumpAt]);
  assert.equal(byTicks.walk.price, ticks[300 * 120 + 60][1], 'опора – ціна одразу після стрибка');
  assert.deepEqual(byCandles.returns, []);
  // Candles of five seconds show it as well, in the time that they cover.
  const short = buildCandles(ticks, 5000, { from: WEDNESDAY, until: WEDNESDAY + 400 * MINUTE }).closed;
  assert.deepEqual(follow(null, sharpen(plain, short)).returns.map(({ t }) => t), [jumpAt]);
  assert.deepEqual(follow(null, sharpen(plain, short.filter(({ t }) => t < jumpAt || t > jumpAt + MINUTE))).returns, []);
  // A hole in the quotes: what happened inside it is not known, so the minute is judged as a candle.
  const holed = minutesOf(ticks.filter(([t]) => t < jumpAt || t > jumpAt + 40_000), { from: WEDNESDAY, until: WEDNESDAY + 400 * MINUTE });
  assert.ok(Number.isNaN(holed[300].jump));
  assert.deepEqual(follow(null, holed).returns, []);
  // The closer the price may come to the real one unnoticed, the less is known: with ticks five times less.
  const walk = { last: WEDNESDAY - 5 * DAY, price: 1, near: 0, move: 0.00055, until: WEDNESDAY, close: 1 };
  const spent = [minutes, sharpen(plain, short), plain].map(candles => follow(walk, candles.slice(0, 250), () => 1).walk.near);
  assert.ok(spent[0] < spent[1] && spent[1] < spent[2], `хвилин поруч із ціною ринку: ${spent}`);
});

test('коли пара раптом жвавішає вп’ятеро, це не сприймається за повернення', () => {
  let state = 11, price = 1;
  const random = () => { state = (state * 48_271) % 2_147_483_647; return state / 2_147_483_647 - 0.5; };
  const ticks = [];
  for (let i = 0; i < 2000 * 120; i++) {
    price *= 1 + (random() + random() + random()) * (i < 300 * 120 ? 0.0001 : 0.0005);
    ticks.push([WEDNESDAY + i * 500, price]);
  }
  const minutes = minutesOf(ticks, { from: WEDNESDAY, until: WEDNESDAY + 2000 * MINUTE });
  // As in real work: minute after minute, without looking into the future.
  let { walk } = follow(null, minutes.slice(0, 200));
  const found = [];
  for (let i = 200; i < minutes.length; i++) {
    const step = follow(walk, minutes.slice(i, i + 1));
    found.push(...step.returns);
    walk = step.walk;
  }
  assert.deepEqual(found, []);
  const livelier = walk.move / 0.00055;
  assert.ok(livelier > 4 && livelier < 6, `звична хвилина тепер у ${livelier.toFixed(1)} раза більша`);
});
