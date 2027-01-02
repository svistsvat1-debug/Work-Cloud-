// The setups must never look into the future, must treat rises and falls alike, and must be explained in the knowledge base.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toSeries } from '../src/analysis/series.js';
import { Chart } from '../src/analysis/chart.js';
import { MOVES, bestTime, moveOf, windowOf } from '../src/analysis/expiry.js';
import { SETUPS } from '../src/analysis/setups.js';
import { readStructure } from '../src/analysis/structure.js';
import { FAMILIES, SETUP_RULES } from '../src/knowledge/rules.js';

const MINUTE = 60_000;
const MIDDLE = 6.25; // on a chart turned over around it round prices stay round, and the lines of Murrey, 100 halved many times, stay lines

/** The same random market in every run, now calm and now lively. */
function randomCandles(n, minutes, seed) {
  let state = seed;
  const random = () => { state = (state * 48_271) % 2_147_483_647; return state / 2_147_483_647; };
  const step = i => (random() + random() + random() - 1.5) * 0.001 * (1 + 0.6 * Math.sin(i / 20));
  const candles = [];
  let price = MIDDLE;
  for (let i = 0; i < n; i++) {
    const path = [price];
    for (let k = 0; k < 6; k++) path.push(path.at(-1) * (1 + step(i)));
    candles.push({ t: Date.UTC(2027, 0, 1) + i * minutes * MINUTE, o: path[0], h: Math.max(...path), l: Math.min(...path), c: path.at(-1) });
    price = path.at(-1);
  }
  return candles;
}

// Two days of minutes, and a month of quarters of an hour for whatever needs yesterday or a session.
const charts = [[1, 1], [15, 7]].map(([minutes, seed]) => {
  const candles = randomCandles(3000, minutes, seed), whole = new Chart(toSeries(candles));
  return { minutes, candles, found: new Map(SETUPS.map(setup => [setup.id, setup.find(whole)])) };
});

test('сетапи не заглядають у майбутнє: на обрізаному графіку відповідь та сама', () => {
  for (const { minutes, candles, found } of charts) for (const length of [700, 1501, 2222]) {
    const chart = new Chart(toSeries(candles.slice(0, length)));
    for (const { id, find } of SETUPS) {
      const sides = find(chart), full = found.get(id);
      const i = sides.findIndex((side, k) => side !== full[k]);
      assert.equal(i, -1, `${id}, M${minutes}: свічка ${i} з ${length}`);
    }
  }
});

test('ріст і падіння рівноправні: на перевернутому графіку всі сигнали навпаки', () => {
  for (const { minutes, candles, found } of charts) {
    const mirror = new Chart(toSeries(candles.map(({ t, o, h, l, c }) => ({ t, o: 2 * MIDDLE - o, h: 2 * MIDDLE - l, l: 2 * MIDDLE - h, c: 2 * MIDDLE - c }))));
    for (const { id, find } of SETUPS) {
      const sides = find(mirror), full = found.get(id);
      const wrong = sides.reduce((sum, side, k) => sum + (side + full[k] !== 0), 0), all = full.reduce((sum, side) => sum + Math.abs(side), 0);
      assert.ok(wrong <= 3 + all / 50, `${id}, M${minutes}: ${wrong} розбіжностей`); // rounding, or a per cent of a price that has gone away from the middle
    }
  }
});

test('кожен сетап трапляється, має пояснення в базі знань і свій час угоди', () => {
  const signals = (id, { found }) => found.get(id).reduce((sum, side) => sum + Math.abs(side), 0);
  for (const { id, family } of SETUPS) {
    const counts = charts.map(chart => signals(id, chart));
    assert.ok(Math.max(...counts) > 0, `${id} жодного разу не спрацював`);
    assert.ok(Math.max(...counts) < 3000 / 4, `${id} спрацьовує надто часто: ${counts}`);
    assert.ok(SETUP_RULES[id]?.text && SETUP_RULES[id].sources.length, `${id} без пояснення`);
    assert.ok(FAMILIES[family], `${id}: невідома сім'я ${family}`);
    assert.ok(MOVES[moveOf({ id, family })], `${id}: невідомо, скільки він триває`);
  }
  assert.deepEqual(Object.keys(SETUP_RULES).filter(id => !SETUPS.some(setup => setup.id === id)), []);
  assert.equal(new Set(Object.values(SETUP_RULES).map(({ name }) => name)).size, SETUPS.length, 'дві назви однакові');
});

test('годинник Нью-Йорка – з літнім часом, як у календарі', () => {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: 'numeric', minute: 'numeric' });
  const t = Array.from({ length: 2 * 365 * 24 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60 * MINUTE);
  const { minute } = new Chart(toSeries(t.map(t => ({ t, o: 1, h: 1, l: 1, c: 1 })))).newYork;
  const expected = t.map(t => { const part = Object.fromEntries(format.formatToParts(t).map(({ type, value }) => [type, Number(value)])); return part.hour * 60 + part.minute; });
  assert.deepEqual([...minute], expected);
});

test('час угоди: кожному рухові своє вікно, спокійний ринок – довше, близький рівень – коротше', () => {
  const calm = { pace: 1, up: null, down: null }, pin = { id: 'pinBar', family: 'candles' }, trend = { id: 'emaCross', family: 'trend' };
  const time = (setup, market, side = 1) => { const { from, to } = windowOf(moveOf(setup), side, market); return [from, to]; };
  assert.deepEqual(time(pin, calm), [2, 5]);
  assert.deepEqual(time(trend, calm), [4, 12]);
  assert.deepEqual(time(pin, { ...calm, pace: 2 }), [4, 10]);
  const [from, to] = time(trend, { ...calm, up: 1.2 });
  assert.ok(from === to && Math.abs(to - 4) < 0.01, 'до рівня 1,2 свічки: за 4 свічки ціна вже там');
  assert.deepEqual(time(trend, { ...calm, up: 1.2 }, -1), [4, 12], 'униз рівень не заважає');

  const options = [1, 2, 3, 6, 9].map(horizon => ({ horizon, chance: 0.5 }));
  const pick = (chances, window) => bestTime(options.map((option, i) => ({ ...option, chance: chances[i] ?? 0.5 })), window).horizon;
  const window = { from: 2, to: 5 };
  assert.equal(pick([], window), 2);
  assert.equal(pick([0.5, 0.5, 0.503], window), 3, 'у вікні вирішує історія');
  assert.equal(pick([0.505], window), 2, 'за вікном – лише якщо перевага помітна');
  assert.equal(pick([0.52], window), 1);
  assert.equal(pick([], { from: 20, to: 30 }), 9, 'найближчий з дозволених');
});

test('структура: зняття ліквідності, зміна характеру, пробій', () => {
  // A rise with pullbacks, then a fall: closes only, the wicks are set by hand.
  const closes = [1, 2, 3, 4, 3, 2, 1.5, 3, 4.5, 6, 7, 6, 5, 4, 5, 6, 7.5, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  const row = closes.map((c, i) => { const o = closes[i - 1] ?? c; return { t: i * MINUTE, o, h: Math.max(o, c), l: Math.min(o, c), c }; });
  const { bos, choch } = readStructure(toSeries(row), 2);
  const at = events => [...events].map((side, i) => [i, side]).filter(([, side]) => side);
  assert.deepEqual(at(bos), [[8, 1], [16, 1]]); // above 4, then above 7
  assert.deepEqual(at(choch), [[23, -1]]); // the first close below the last low, 4
  row[16] = { ...row[16], h: 7.5, c: 6.8 }; // the same high is only pierced by a wick
  const pierced = readStructure(toSeries(row), 2);
  assert.equal(pierced.sweep[16], -1);
  assert.equal(pierced.bos[16], 0);
});
