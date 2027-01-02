// The system of a trader: what it makes of the maps of all timeframes, and the past of the pair.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookBack } from '../src/analysis/past.js';
import { STEPS, decide } from '../src/analysis/trader.js';
import { readFrame } from '../src/analysis/map.js';
import { Chart } from '../src/analysis/chart.js';
import { toSeries } from '../src/analysis/series.js';
import { PERIODS } from '../src/quotes/history.js';

const FRAMES = ['M1', 'M3', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];

/** Candles of a random walk with a wave and a drift; `side` mirrors them. */
function candles(n, periodS, { seed = 7, drift = 0, side = 1 }) {
  let x = seed, c = 0;
  const random = () => (x = (x * 48_271) % 2_147_483_647) / 2_147_483_647 - 0.5;
  return Array.from({ length: n }, (_, i) => {
    const o = c;
    c += drift + Math.sin(i / 9) * 0.6 + random();
    const top = Math.max(o, c) + Math.abs(random()) / 2, bottom = Math.min(o, c) - Math.abs(random()) / 2;
    const [h, l] = side > 0 ? [top, bottom] : [-bottom, -top];
    return { t: i * periodS * 1000, o: 1000 + side * o, h: 1000 + h, l: 1000 + l, c: 1000 + side * c, ticks: 60 };
  });
}
const mapsOf = options => Object.fromEntries(FRAMES.map((name, i) => [name, readFrame(new Chart(toSeries(candles(400, PERIODS[name.toLowerCase()], { ...options, seed: (options.seed ?? 7) * 10 + i }))), { name, periodS: PERIODS[name.toLowerCase()] })]));
const voices = (side, count) => Array.from({ length: count }, () => ({ side, weight: 1 }));

test('система трейдера: дзеркальні графіки дають дзеркальний план', () => {
  for (const seed of [3, 11, 19, 42]) {
    const up = decide(mapsOf({ seed, drift: 0.1 }), voices(1, 3)), down = decide(mapsOf({ seed, drift: 0.1, side: -1 }), voices(-1, 3));
    assert.equal(up.side, -down.side);
    assert.equal(up.scenario, down.scenario);
    assert.ok(Math.abs(up.points - down.points) < 1e-6);
  }
});

test('чітка картина на старших таймфреймах важить більше за боковик і веде за трендом', () => {
  const clear = [1, 2, 3, 4, 5].map(seed => decide(mapsOf({ seed, drift: 0.35 }), [])), flat = [1, 2, 3, 4, 5].map(seed => decide(mapsOf({ seed }), []));
  const mean = list => list.reduce((sum, { steps }) => sum + steps.picture, 0) / list.length;
  assert.ok(mean(clear) > mean(flat) + 10, `${mean(clear)} проти ${mean(flat)}`);
  assert.ok(clear.filter(({ side }) => side > 0).length >= 4);
});

test('інструменти лише додають: більше їхніх голосів, ніж коштує весь крок, не буває', () => {
  const maps = mapsOf({ seed: 5, drift: 0.2 }), alone = decide(maps, []), crowd = decide(maps, voices(alone.side, 500));
  assert.ok(crowd.points > alone.points && crowd.points <= alone.points + STEPS.tools.most);
  for (const [name, { most }] of Object.entries(STEPS)) assert.ok(Math.abs(crowd.steps[name]) <= most + 1e-9, name);
  assert.equal(decide({ M1: maps.M1, M5: maps.M5 }, []), null, 'без старших графіків системи немає');
});

test('схожі місця в минулому пари: знаходить повторення і рахує, що було далі', () => {
  const wave = Array.from({ length: 2000 }, (_, i) => Math.sin(i / 6)), series = wave.map((c, i) => ({ t: i * 60_000, o: 10 + (wave[i - 1] ?? c), h: c + 10.2, l: c + 9.8, c: c + 10 }));
  const turning = series.slice(0, 1 + series.findLastIndex((_, i) => i < 1900 && wave[i] < wave[i - 1] && wave[i] < wave[i + 1])); // the bottom of a wave
  const past = lookBack(turning, 1, [1, 3, 5]);
  assert.ok(past.places >= 20);
  for (const { wins, losses, chance } of past.options) assert.ok(wins > losses * 5 && chance > 0.5, 'з дна хвилі вона йшла вгору');
  assert.ok(lookBack(turning, -1, [5]).options[0].wins < 5);
  assert.equal(lookBack(series.slice(0, 100), 1, [1]), null, 'минулого замало');
});
