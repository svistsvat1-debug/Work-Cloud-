// What the bot learns: how far the promises of strong signals may move, and what it remembers of every setup.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { Experience } from '../src/analysis/experience.js';
import { Memory } from '../src/analysis/memory.js';
import { ratingText } from '../src/telegram/texts.js';

const DAY = 86_400_000, NOW = Date.UTC(2027, 0, 6);
const signal = (result, { kind = 'return', closes = NOW, chance = 0.66, promised = 0.65 } = {}) => ({ kind, symbol: 'EURUSD_otc', chance, result, closes, side: 1, price: 1, closed: 1.1, details: { chance: promised } });
const start = (past, sql = openStorage()) => new Experience({ memory: new Memory({ sql }), past });
const learn = (mind, results, about) => results.forEach(result => mind.learn(signal(result, about)));

test('з однієї угоди висновків немає: обіцяний шанс рухається лише після тридцяти, і то потроху', () => {
  const mind = start();
  learn(mind, Array(29).fill('loss'));
  assert.equal(mind.chance('return', 0.65), 0.65, 'двадцять дев’ять мінусів ще нічого не змінюють');
  assert.deepEqual(mind.shifts(), []);
  learn(mind, ['loss']);
  assert.ok(Math.abs(mind.chance('return', 0.65) - (0.65 - 30 * 0.65 / 130)) < 1e-9);
  const fair = start();
  for (let i = 0; i < 100; i++) fair.learn(signal(i % 2 ? 'win' : 'loss'));
  assert.ok(Math.abs(fair.chance('return', 0.65) - (0.65 + (50 - 65) / 200)) < 1e-9, 'сто угод важать стільки ж, як історія');
  assert.equal(fair.chance('news', 0.8), 0.8, 'інші сигнали ні до чого');
  learn(fair, ['tie', 'unknown']);
  assert.deepEqual(fair.shifts().map(([kind, wins, losses]) => [kind, wins, losses]), [['return', 50, 50]], 'нічия нічого не важить');
});

test('технічні сигнали нічого не змінюють: сетапи судить лише щоденний урок на всіх свічках', () => {
  const mind = start();
  for (const kind of ['technical', 'turbo']) learn(mind, Array(60).fill('win'), { kind, chance: 0.5 });
  assert.deepEqual(mind.shifts(), []);
  assert.equal(mind.chance('technical', 0.5), 0.5);
});

test('давнє забувається, перезапуск нічого не стирає, щоденник підхоплюється з першого дня', () => {
  const sql = openStorage(), past = () => [...Array(40).fill(signal('loss')), signal(null, { closes: NOW + DAY })];
  const mind = start(past, sql), moved = mind.chance('return', 0.65);
  assert.ok(moved < 0.5, 'відкрита угода ще нічого не навчила, а закриті навчили');
  assert.equal(start(past, sql).chance('return', 0.65), moved);
  mind.learn(signal('win', { closes: NOW + 30 * DAY }));
  assert.equal(mind.chance('return', 0.65), 0.65, 'за місяць давнє важить удвічі менше, і доказів уже замало');
});

test('пам’ять: нові сетапи беруть виміряне, старі – вивчене, рейтинг іде за часткою плюсів', () => {
  const sql = openStorage(), first = new Memory({ sql, measured: { 'pinBar otc 60': [[1, 10, 30], [5, 20, 20]], 'pinBar real 60': [[1, 5, 5]] } });
  assert.deepEqual(first.counts('pinBar', 'otc', 60, 1), [10, 30]);
  first.learn([{ setup: 'pinBar', market: 'otc', periodS: 60, horizon: 1, wins: 30, losses: 0 }], NOW);
  const later = new Memory({ sql, measured: { 'pinBar otc 60': [[1, 99, 1]], 'macdCross otc 300': [[3, 30, 10]] } });
  assert.deepEqual(later.counts('pinBar', 'otc', 60, 1), [40, 30], 'щоденний урок сильніший за старі вимірювання');
  assert.deepEqual(later.counts('macdCross', 'otc', 300, 3), [30, 10]);
  assert.deepEqual(later.ranking('otc'), [['macdCross', 30, 10], ['pinBar', 60, 50]]);
  assert.deepEqual(later.ranking('real'), [['pinBar', 5, 5]]);
  assert.equal(later.size(), 160);
});

test('рейтинг у Telegram показує лише те, що має досить входів', () => {
  const rating = ratingText({ otc: [['pinBar', 50_500, 49_500], ['macdCross', 10, 1]], real: [['bos', 54_000, 46_000]] });
  assert.match(rating, /<b>Справжній ринок<\/b>\n1\. .+ – 54,0%\n/);
  assert.match(rating, /<b>OTC<\/b>\n1\. .+ – 50,5%\nТреба від 52,1%/, 'одинадцять угод – це ще не рейтинг');
});
