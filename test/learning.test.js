// What the bot learns: from its own signals one by one, and what it remembers of every setup.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { Experience } from '../src/analysis/experience.js';
import { Memory } from '../src/analysis/memory.js';
import { learnedText, ratingText, resultText } from '../src/telegram/texts.js';

const DAY = 86_400_000, NOW = Date.UTC(2027, 0, 6);
const signal = (result, { kind = 'technical', symbol = 'EURUSD_otc', agree = ['pinBar', 'macdCross'], against = ['rsi2'], closes = NOW, chance = 0.5, promised } = {}) => ({
  kind, symbol, chance, result, closes, side: 1, price: 1, closed: 1.1, details: { chance: promised, agree: agree.map(id => ({ id })), against: against.map(id => ({ id })) },
});
const start = (past, sql = openStorage()) => new Experience({ memory: new Memory({ sql }), past });
const view = { agree: [{ id: 'pinBar' }], against: [] }, pair = { symbol: 'EURUSD_otc' };

test('після кожної угоди довіра переходить від тих, хто помилився, до тих, хто мав рацію', () => {
  const mind = start();
  assert.equal(mind.trust(pair, view), 0);
  assert.deepEqual(mind.learn(signal('loss')), { right: ['rsi2'], wrong: ['pinBar', 'macdCross'] });
  const doubt = mind.trust({ symbol: 'GBPUSD_otc' }, view);
  assert.ok(doubt < 0 && doubt > -0.02, 'одна угода – лише маленька поправка');
  assert.equal(mind.trust({ symbol: 'GBPUSD' }, view), 0, 'справжній ринок вчиться окремо від OTC');
  assert.ok(mind.trust({ symbol: 'GBPUSD_otc' }, { agree: [{ id: 'rsi2' }], against: [{ id: 'pinBar' }] }) > 0);
  assert.ok(mind.trust(pair, view) < doubt, 'пара теж втратила довіру');
  for (let i = 0; i < 200; i++) mind.learn(signal('win'));
  assert.equal(mind.trust(pair, view), 0.02, 'скільки б не вигравав сетап, виплата важливіша');
  for (const result of ['tie', 'unknown']) assert.equal(mind.learn(signal(result)), null);
});

test('один сетап на кількох таймфреймах – це одна думка', () => {
  const mind = start();
  assert.deepEqual(mind.learn(signal('win', { agree: ['pinBar', 'pinBar', 'macdCross'], against: ['pinBar', 'rsi2'] })), { right: ['pinBar', 'macdCross'], wrong: ['rsi2'] });
  for (let i = 0; i < 2; i++) mind.learn(signal('win', { agree: ['pinBar', 'pinBar'] }));
  assert.deepEqual(mind.summary().best, [['pinBar', 3, 0]]);
});

test('сильні сигнали: обіцяний шанс іде за тим, що виходить насправді', () => {
  const mind = start(), one = result => signal(result, { kind: 'return', chance: 0.66, promised: 0.65, agree: [], against: [] });
  assert.equal(mind.chance('return', 0.65), 0.65);
  const lesson = mind.learn(one('win'));
  assert.deepEqual([lesson.wins, lesson.losses, lesson.shift.toFixed(4)], [1, 0, (0.35 / 101).toFixed(4)]);
  for (let i = 0; i < 99; i++) mind.learn(one(i % 2 ? 'win' : 'loss'));
  assert.ok(Math.abs(mind.chance('return', 0.65) - (0.65 + (50 - 65) / 200)) < 1e-9, 'сто угод важать стільки ж, як історія');
  assert.equal(mind.chance('news', 0.8), 0.8, 'інші сигнали ні до чого');
  assert.equal(mind.trust(pair, view), 0);
});

test('давнє забувається, перезапуск нічого не стирає, щоденник підхоплюється з першого дня', () => {
  const sql = openStorage(), past = () => [signal('win', { closes: NOW + DAY }), signal('win'), signal(null, { closes: NOW + 2 * DAY })];
  const mind = start(past, sql);
  assert.equal(mind.summary().count, 2, 'відкрита угода ще нічого не навчила');
  mind.learn(signal('win', { closes: NOW + 2 * DAY }));
  const again = start(past, sql);
  assert.deepEqual(again.summary(), mind.summary());
  assert.deepEqual(again.summary().pairs, [['EURUSD_otc', 3, 0]]);
  again.learn(signal('loss', { closes: NOW + 62 * DAY }));
  assert.deepEqual(again.summary().worst, [], 'три давні плюси тепер важать менше за один');
  assert.deepEqual(again.summary().pairs, []);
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

test('як це виглядає в Telegram', () => {
  const mind = start(), asset = { name: 'EURUSD OTC', digits: 5 }, stats = { wins: 3, losses: 1 };
  const many = signal('win', { agree: ['pinBar', 'macdCross', 'bos', 'fvg'] });
  assert.match(resultText(many, asset, stats, { lesson: mind.learn(many) }), /^✅ Плюс – EURUSD OTC ⬆️: 1,00000 → 1,10000\n⚪️ За 30 днів: 3 з 4 у плюс \(75%\)\n🧠 Вірю більше: .+, .+ і ще 2\. Менше: .+\.$/);
  assert.doesNotMatch(resultText(signal('tie'), asset, stats), /🧠/);
  const memory = { signals: 1_234_567, until: NOW }, zone = { zone: 'Europe/Kyiv' };
  assert.match(learnedText(start().summary(), memory, zone), /: 0<\/b>\n\nПоки нічого[^]+останній урок – ср, 06\.01, 02:00/);
  for (let i = 0; i < 3; i++) for (const kind of ['technical', 'news']) mind.learn(signal('win', { kind, chance: 0.8 }));
  assert.match(learnedText(mind.summary(), memory, zone), /власних сигналах: 7<\/b>\n\n<b>Поправка до обіцяного шансу<\/b>\n🟢 Біля новин: 3 з 3 у плюс, \+0,6%\n\n<b>Вірю більше<\/b>\n• .+ – 4 з 4[^]+<b>Вірю менше<\/b>\n• .+ – 0 з 4[^]+<b>Пари<\/b>\n• EURUSD_otc – 4 з 4/);
  const rating = ratingText({ otc: [['pinBar', 50_500, 49_500], ['macdCross', 10, 1]], real: [['bos', 54_000, 46_000]] });
  assert.match(rating, /<b>Справжній ринок<\/b>\n1\. .+ – 54,0%\n/);
  assert.match(rating, /<b>OTC<\/b>\n1\. .+ – 50,5%\nТреба від 52,1%/, 'одинадцять угод – це ще не рейтинг');
});
