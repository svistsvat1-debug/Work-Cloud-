// Why an option was lost: every reason is found when it is there, the price itself comes first and indicators last.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Chart } from '../src/analysis/chart.js';
import { readFrame } from '../src/analysis/map.js';
import { review } from '../src/analysis/review.js';
import { toSeries } from '../src/analysis/series.js';
import { learnedText, lossText } from '../src/telegram/texts.js';

const T = Date.UTC(2027, 0, 6, 12), SECOND = 1000, MINUTE = 60 * SECOND;
const nothing = { level: null, zone: null, day: null, round: 2 };
const frame = (name, about = {}) => ({ name, range: 0.001, trend: 0, average: 0, broke: null, swept: null, place: 0.5, above: nothing, below: { ...nothing, round: 0 }, rsi: 50, body: 0, ...about });
/** An option up for a minute at 1, whose price goes through these points, one in five seconds; the first twelve are its life. */
const lost = (points, { frames = [frame('M1'), frame('M5'), frame('M15'), frame('H1')], ...about } = {}) => review(
  { side: 1, t: T, closes: T + MINUTE, price: 1, closed: points[11] },
  { way: points.map((c, i) => ({ t: T + i * 5 * SECOND, h: c, l: c, c })), frames, breaks: [], minutes: [], releases: [], ...about },
);
const falls = Array.from({ length: 12 }, (_, i) => 1 - 0.0001 * (i + 1));

test('розбір бачить точку входу: майже нічия, зарано, замало часу', () => {
  assert.deepEqual(lost(falls), [], 'ціна просто йшла проти');
  assert.deepEqual(lost([...Array(11).fill(1.0003), 0.9999]).map(({ id }) => id), ['close']);
  const [early] = lost([0.9995, 0.999, 0.9985, 0.9988, ...Array(8).fill(0.9995)]);
  assert.deepEqual(early, { id: 'early', after: 15 * SECOND, price: 0.9985 });
  assert.deepEqual(lost([...falls, 0.999, 1, 1.0004]), [{ id: 'short', after: 75 * SECOND }]);
});

test('розбір бачить структуру, зони, рівні й тренд, а індикатори називає останніми', () => {
  const up = [1.0005, 1.001, ...Array(9).fill(1), 0.999], above = about => ({ above: { ...nothing, ...about } });
  const ids = (about, points = up) => lost(points, about).map(({ id }) => id);
  const frames = [frame('M1', { rsi: 75, swept: { side: -1, ago: 1 } }), frame('M5', { trend: -1, ...above({ zone: { bottom: 1.0011, top: 1.002, block: true } }) }), frame('M15', { trend: -1, ...above({ level: 1.0009 }) }), frame('H1', { trend: -1 })];
  const all = lost(up, { frames, breaks: [{ name: 'M1', at: T + 30 * SECOND, turned: true }], minutes: [{ t: T, o: 1.002, c: 0.999 }], releases: [T] });
  assert.deepEqual(all.map(({ id }) => id), ['structure', 'swept', 'zone', 'level', 'trend', 'jump', 'rsi']);
  assert.deepEqual(all[2], { id: 'zone', name: 'M5', bottom: 1.0011, top: 1.002, block: true });
  assert.deepEqual([all[4].names, all[5].news], [['M5', 'M15', 'H1'], true]);
  assert.deepEqual(ids({ frames }, falls), ['swept', 'trend', 'rsi'], 'до рівня й зони ціна не дійшла');
  assert.deepEqual(ids({ frames: [frame('M1', above({ round: 1.001 })), ...frames.slice(1, 3).map(({ name }) => frame(name, { trend: 1 }))] }), ['level']);
  const asset = { name: 'EUR/USD', digits: 5 }, text = lossText({ side: 1, t: T, closes: T + MINUTE, price: 1, closed: 0.999, kind: 'boomerang', chance: 0.6 }, asset, all, { zone: 'Europe/Kyiv' });
  const places = ['Вхід 1,00000, закриття 0,99900', 'Структура', 'зняли стопи зверху', 'ордер-блок M5: 1,00110–1,00200', 'опір 1,00090 (M15)', 'M5, M15, H1 йшли проти нас', 'саме вийшла новина', 'RSI на M1 був 75: уже перекуплено', 'кожен 2,5-й'].map(part => text.indexOf(part));
  assert.ok(places.every((place, i) => place > (places[i - 1] ?? -1)), text);
  assert.match(lossText({ side: -1, t: T, closes: T + MINUTE, price: 1, closed: 1.1, kind: 'technical', chance: 0.5 }, { ...asset, otc: true }, [], { zone: 'Europe/Kyiv' }), /причини не видно[^]+малює сам брокер/);
});

test('карта ринку: куди йде структура, де стоїть ціна, які рівні й зони над нею та під нею', () => {
  const wave = (i, side) => 1.1 + side * (0.00004 * i + 0.002 * Math.sin(i / 20 * 2 * Math.PI));
  const candles = side => Array.from({ length: 600 }, (_, i) => { const [o, c] = [wave(i, side), wave(i + 1, side)]; return { t: T + i * 5 * MINUTE, o, h: Math.max(o, c) + 0.0002, l: Math.min(o, c) - 0.0002, c }; });
  const [up, down] = [1, -1].map(side => readFrame(new Chart(toSeries(candles(side))), { periodS: 300, name: 'M5' }));
  assert.deepEqual([up.trend, up.average, down.trend, down.average], [1, 1, -1, -1]);
  assert.ok(Math.abs(up.place - (1 - down.place)) < 1e-6 && Math.abs(up.rsi - (100 - down.rsi)) < 1e-6, 'дзеркальний графік – дзеркальна карта');
  for (const { price, above, below } of [up, down]) {
    for (const [side, { level, zone, day, round }] of [[1, above], [-1, below]]) {
      for (const line of [level, day, round, zone && (side > 0 ? zone.bottom : zone.top)]) assert.ok(line === null || side * (line - price) > 0, 'перешкода завжди попереду');
    }
  }
  assert.ok(up.below.day !== null && up.above.round > up.price);
});

test('з однієї угоди висновків немає: сторінка лише рахує причини', () => {
  const zone = { zone: 'Europe/Kyiv' }, known = { signals: 1_234_567, until: T };
  const text = learnedText({ losses: [[{ id: 'early' }, { id: 'level' }], [{ id: 'close' }, { id: 'short' }], []], shifts: [['news', 30, 10, 0.02]], ...known }, zone);
  assert.match(text, /за 30 днів: 3<\/b>\n\n🎯 точка входу – 2\n🧱 рівень на шляху – 1\n❔ причини не видно – 1\n\n[^]+висновків не роблю[^]+ср, 06\.01, 14:00[^]+Біля новин: 30 з 40 у плюс, \+2,0%$/);
  assert.match(learnedText({ losses: [], shifts: [], ...known }, zone), /Мінусів ще не було/);
});
