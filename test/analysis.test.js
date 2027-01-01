// The setups must never look into the future, must treat rises and falls alike, and must be explained in the knowledge base.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toSeries } from '../src/analysis/series.js';
import { Chart, SETUPS } from '../src/analysis/setups.js';
import { readStructure } from '../src/analysis/structure.js';
import { FAMILIES, SETUP_RULES } from '../src/knowledge/rules.js';

const MINUTE = 60_000;

/** The same random market in every run. */
function randomCandles(n, seed = 1) {
  let state = seed;
  const random = () => { state = (state * 48_271) % 2_147_483_647; return state / 2_147_483_647; };
  const step = () => (random() + random() + random() - 1.5) * 0.001;
  const candles = [];
  let price = 1;
  for (let i = 0; i < n; i++) {
    const path = [price];
    for (let k = 0; k < 6; k++) path.push(path.at(-1) * (1 + step()));
    candles.push({ t: Date.UTC(2027, 0, 1) + i * MINUTE, o: path[0], h: Math.max(...path), l: Math.min(...path), c: path.at(-1) });
    price = path.at(-1);
  }
  return candles;
}

const candles = randomCandles(3000);
const whole = new Chart(toSeries(candles));
const found = new Map(SETUPS.map(setup => [setup.id, setup.find(whole)]));

test('сетапи не заглядають у майбутнє: на обрізаному графіку відповідь та сама', () => {
  for (const length of [700, 1501, 2222]) {
    const chart = new Chart(toSeries(candles.slice(0, length)));
    for (const { id, find } of SETUPS) {
      const sides = find(chart), full = found.get(id);
      const i = sides.findIndex((side, k) => side !== full[k]);
      assert.equal(i, -1, `${id}: свічка ${i} з ${length}`);
    }
  }
});

test('ріст і падіння рівноправні: на перевернутому графіку всі сигнали навпаки', () => {
  const mirror = new Chart(toSeries(candles.map(({ t, o, h, l, c }) => ({ t, o: 2 - o, h: 2 - l, l: 2 - h, c: 2 - c }))));
  for (const { id, find } of SETUPS) {
    if (id === 'roundNumber') continue; // round prices stay where they are when the chart is turned over
    const sides = find(mirror), full = found.get(id);
    const wrong = sides.reduce((sum, side, k) => sum + (side + full[k] !== 0), 0);
    assert.ok(wrong <= 3, `${id}: ${wrong} розбіжностей`); // rounding can move a signal by a candle
  }
});

test('кожен сетап трапляється і має пояснення в базі знань', () => {
  for (const { id, family } of SETUPS) {
    const signals = found.get(id).reduce((sum, side) => sum + Math.abs(side), 0);
    assert.ok(signals > 0, `${id} жодного разу не спрацював`);
    assert.ok(signals < candles.length / 4, `${id} спрацьовує надто часто: ${signals}`);
    assert.ok(SETUP_RULES[id]?.text && SETUP_RULES[id].sources.length, `${id} без пояснення`);
    assert.ok(FAMILIES[family], `${id}: невідома сім'я ${family}`);
  }
  assert.deepEqual(Object.keys(SETUP_RULES).filter(id => !found.has(id)), []);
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
