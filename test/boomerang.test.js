// The boomerang: which candles count, what the chance is made of, and the whole way of a signal: at once, too late, its result, the next stake.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { boomerangAt, chanceOf, lostRows, readChart } from '../src/analysis/boomerang.js';
import { Journal } from '../src/analysis/journal.js';
import { Bot } from '../src/bot.js';
import { BOOMERANG } from '../src/knowledge/boomerang.js';
import { CHAPTERS, PRINCIPLES } from '../src/knowledge/principles.js';
import { nextCycle } from '../src/quotes/recorder.js';
import * as say from '../src/telegram/texts.js';
import { FakeBroker, during, pass, startClock } from './fake-broker.js';
import { FakeTelegram } from './fake-telegram.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE;
const NOON = Date.UTC(2027, 0, 6, 12); // a Wednesday
const HOUR_CANDLE = Date.UTC(2027, 0, 6, 13); // when the big candle closes

beforeEach(() => startClock(HOUR_CANDLE - 8 * MINUTE + 20_000));
afterEach(() => mock.timers.reset());

/** Candles of three minutes, each a step up and a step down by turns; then some with given bodies, the last one closing at `at`. */
function chartWith(bodies, at, { flat = 0 } = {}) {
  const all = [...Array.from({ length: 100 }, (_, i) => (i % 2 ? 10 : -10)), ...bodies], candles = [];
  let price = 10_000;
  for (const [i, body] of all.entries()) {
    const t = at - (all.length - i) * 3 * MINUTE;
    candles.push({ t, o: price, h: Math.max(price, price + body), l: Math.min(price, price + body), c: price + body });
    price += body;
  }
  if (flat) candles.splice(-1, 0, ...Array.from({ length: flat }, (_, i) => ({ ...candles.at(-1), t: candles.at(-1).t - (flat - i) * 3 * MINUTE, h: candles.at(-1).o, l: candles.at(-1).o, c: candles.at(-1).o })));
  return readChart(candles);
}
const last = (...args) => { const chart = chartWith(...args); return boomerangAt(chart, chart.n - 1); };

test('рівно о цілій годині досить двох звичайних свічок, в інший час треба 2,5 і ще три свічки того самого кольору', () => {
  assert.deepEqual({ ...last([20], HOUR_CANDLE), size: null }, { rule: 'hour', at: HOUR_CANDLE, side: -1, size: null, row: 2 }); // the usual candle of this chart is 10
  assert.equal(last([19], HOUR_CANDLE), null, 'замала');
  assert.equal(last([40], HOUR_CANDLE + 12 * MINUTE), null, 'велика, але сама');
  const row = last([10, 10, 10, 40], HOUR_CANDLE + 12 * MINUTE);
  assert.deepEqual([row.rule, row.side, row.row], ['row', -1, 5], 'перед ними стояла ще одна свічка вгору');
  assert.equal(last([10, 10, 10, 24], HOUR_CANDLE + 12 * MINUTE), null, 'для ряду замала');
  for (const minute of [3, 6, 33]) assert.equal(last([10, 10, 10, 40], HOUR_CANDLE + minute * MINUTE), null, `о :${minute} – новини`);
});

test('дзеркальний графік дає дзеркальний сигнал, майбутнього не видно, свічки закритого ринку не рахуються', () => {
  const bodies = [10, 10, 10, 40], chart = chartWith(bodies, NOON + 12 * MINUTE), mirror = readChart([...Array(chart.n).keys()].map(i => ({ t: chart.t[i], o: -chart.o[i], h: -chart.l[i], l: -chart.h[i], c: -chart.c[i] })));
  const found = boomerangAt(chart, chart.n - 1);
  assert.deepEqual(boomerangAt(mirror, mirror.n - 1), { ...found, side: -found.side });
  const longer = chartWith([...bodies, -30, 50], NOON + 18 * MINUTE);
  assert.deepEqual(boomerangAt(longer, longer.n - 3), found);
  assert.deepEqual(last([20], HOUR_CANDLE, { flat: 20 }), last([20], HOUR_CANDLE), 'пласкі свічки ночі не роблять звичайну меншою');
});

test('шанс: більша свічка краща, вечір кращий за ніч, і ніде немає обіцянок понад виміряне', () => {
  const at = Date.UTC(2027, 0, 6, 19), night = Date.UTC(2027, 0, 6, 3);
  assert.ok(chanceOf({ rule: 'hour', at, size: 4 }, 'EURUSD') > chanceOf({ rule: 'hour', at, size: 2 }, 'EURUSD'));
  assert.ok(chanceOf({ rule: 'hour', at, size: 2 }, 'EURUSD') > chanceOf({ rule: 'hour', at: night, size: 2 }, 'EURUSD'));
  for (const symbol of Object.keys(BOOMERANG.pairs)) for (const rule of ['hour', 'row']) for (const size of [2.5, 50]) {
    const chance = chanceOf({ rule, at, size }, symbol);
    assert.ok(chance > 0.5 && chance < 0.75, `${symbol} ${rule} ${size}: ${chance}`);
  }
  assert.deepEqual(lostRows([[1, 1], [1, 3]], 2), { share: 0.375, every: 3 });
});

test('картки бази знань: кожна вміщується в повідомлення й має місце в меню, години – за годинником власника', () => {
  const listed = [...say.rulesMenu().buttons, ...Object.keys(CHAPTERS).flatMap(id => say.chapterMenu(id).buttons)].flat().map(([, data]) => data.split(':')).filter(([kind]) => kind === 'principle').map(([, id]) => id);
  assert.deepEqual(listed.sort(), Object.keys(PRINCIPLES).sort());
  for (const id of Object.keys(PRINCIPLES)) {
    const { text } = say.principlePage(id, { zone: 'Europe/Kyiv', now: NOON });
    assert.ok(text.length < 4096, `${id}: ${text.length}`);
    assert.doesNotMatch(text, /undefined|NaN|\{|\}/, id);
  }
  assert.match(say.principlePage('boomerang', { zone: 'Europe/Kyiv', now: NOON }).text, /Будні, 10:00–22:45/);
});

test('серії 1-2-4: яка ставка наступна, скільки серій закрито, скільки програно, і підсумок у ставках', () => {
  const sql = openStorage(), journal = new Journal({ sql, recorder: null });
  const end = (result, payout = 80) => {
    const { id } = journal.add({ kind: 'boomerang', asset: { symbol: 'EURUSD', payout }, side: 1, expiry: 300, chance: 0.6, at: Date.now() + journal.last(99).length });
    sql.exec('UPDATE signals SET result = ? WHERE id = ?', result, id);
    return journal.rows('boomerang');
  };
  assert.deepEqual(journal.rows('boomerang'), { step: 0, won: 0, lost: 0, profit: 0 });
  assert.equal(end('loss').step, 1);
  assert.equal(end('tie').step, 1, 'повернення ставки нічого не змінює');
  assert.equal(end('loss').step, 2);
  const won = end('win');
  assert.deepEqual([won.step, won.won, won.lost, won.profit.toFixed(2)], [0, 1, 0, '0.20'], '−1 −2 +4·0,8');
  end('loss'); end('loss');
  const lost = end('loss');
  assert.deepEqual([lost.step, lost.won, lost.lost, lost.profit.toFixed(2)], [0, 1, 1, '-6.80'], 'після третьої ставки серія закінчилась');
});

test('ставка в повідомленнях: перша – мовчки, друга й третя – з підказкою, після третього мінуса – все спочатку', () => {
  const asset = { name: 'EUR/USD', digits: 5 }, settings = { zone: 'Europe/Kyiv', chase: true };
  const signal = (step, payout, result) => ({ kind: 'boomerang', side: 1, t: NOON + 4000, closes: NOON + 304_000, payout, chance: 0.64, price: 1, closed: 1.1, result, details: { rule: 'hour', at: NOON, size: 2.84, row: 1, step } });
  assert.equal(say.signalText(signal(0, 82), asset, settings), '🪃 <b>EUR/USD ⬆️ ВГОРУ</b>\n⏰ Тисни зараз, найпізніше о <b>14:01:00</b>\n⏱ <b>5 хвилин</b>\n💰 Виплата 82% (у нулі від 54,9%)\n🎯 Шанс <b>64%</b>\n🕯 Рівно о 14:00 закрилась свічка M3, у 2,8 раза більша за звичайну');
  const stake = (...args) => say.signalText(signal(...args), asset, settings).split('\n')[6];
  assert.equal(stake(1, 82), '🔁 Догін 1: якщо брав минулий Бумеранг, став ×2');
  assert.equal(stake(2, 82), '🔁 Догін 2: якщо брав 2 минулі Бумеранги, став ×4');
  assert.match(stake(2, 73), /став ×4\. За такої виплати плюс покриє не всі мінуси$/);
  assert.equal(say.signalText(signal(1, 82), asset, { ...settings, chase: false }).split('\n').length, 6, 'хто не бере догонів, тому вони не заважають');
  const after = (step, result, chase = true) => say.resultText(signal(step, 82, result), asset, { wins: 1, losses: 1 }, { chase }).split('\n')[2];
  assert.equal(after(0, 'win'), undefined);
  assert.match(after(0, 'loss'), /^🔁 Наступний Бумеранг – ставка ×2\./);
  assert.match(after(1, 'loss'), /ставка ×4\./);
  assert.match(after(1, 'tie'), /ставка ×2\./, 'ставку повернули – догін лишається той самий');
  assert.match(after(2, 'loss'), /^🛑 Це вже 3-й мінус поспіль: таке буває раз на 1\d серій/);
  assert.match(after(2, 'win'), /^🔁 Догін спрацював/);
  assert.equal(after(0, 'loss', false), undefined);
});

/** The price of a pair climbs by `height` in the three minutes before `at`, and then goes `back` as far as that in five minutes. */
const wave = (at, height, back) => t => height * (Math.min(1, Math.max(0, (t - at) / (3 * MINUTE) + 1)) - back * Math.min(1, Math.max(0, (t - at) / (5 * MINUTE))));

function start(broker, releases = {}) {
  const telegram = new FakeTelegram();
  const timetable = { clock: { until: 0, events: [] }, news: { until: 0, groups: {} }, releases };
  const bot = new Bot({ sql: openStorage(), walks: {}, timetable, openSocket: broker.openSocket, fetch: telegram.fetch, secrets: { TELEGRAM_BOT_TOKEN: 'token' } });
  const cycle = () => during(bot.update().then(() => bot.work()));
  const run = async until => {
    while (nextCycle(Date.now()) < until) {
      await pass(nextCycle(Date.now()) - Date.now(), 500);
      await cycle();
    }
  };
  return { bot, telegram, cycle, run };
}
const PAIRS = { GBPCHF: 83, EURGBP: 55, EURUSD_otc: 92 };
const isBoomerang = text => text.startsWith('🪃 <b>');

test('сигнал приходить за кілька секунд після свічки, через хвилину каже «запізно», а потім – результат', async () => {
  const broker = new FakeBroker({ pairs: PAIRS }), up = wave(HOUR_CANDLE, 0.05, 0.5);
  broker.shift = (t, symbol) => (symbol === 'GBPCHF' ? up(t) : symbol === 'EURUSD_otc' ? up(t) : 0);
  const { bot, telegram, cycle, run } = start(broker);
  await cycle();
  telegram.write('/start');
  await run(HOUR_CANDLE - MINUTE);
  assert.ok(!telegram.texts.some(isBoomerang), 'зарано');
  await run(HOUR_CANDLE + 5000);
  const text = telegram.texts.find(isBoomerang) ?? '';
  assert.match(text, /^🪃 <b>GBPCHF ⬇️ ВНИЗ<\/b>\n⏰ Тисни зараз, найпізніше о <b>15:01:00<\/b>\n⏱ <b>5 хвилин<\/b>\n💰 Виплата 83% \(у нулі від 54,6%\)\n🎯 Шанс <b>6\d%<\/b>\n🕯 Рівно о 15:00 закрилась свічка M3, у \d+,\d раза більша за звичайну$/);
  const [signal] = bot.journal.open();
  assert.ok(signal.t - HOUR_CANDLE < 15_000, `від закриття свічки минуло ${signal.t - HOUR_CANDLE} мс`);
  assert.equal(telegram.pictures.length, 1, 'з графіком M3');
  assert.match(telegram.pictures[0].caption, /^<b>M3<\/b>/);
  telegram.write('📈 Сигнал');
  await pass(3000);
  assert.match(telegram.last.text, /^☝️ Найкращий зараз – той, що я щойно прислав: 🪃 <b>GBPCHF ⬇️ ВНИЗ<\/b> на 5 хвилин\. Тисни до 15:01:00\.$/);
  telegram.press('🔍 Чому');
  await pass(500);
  assert.match(telegram.last.text, /різко пішла вгору[^]+верталась \d{4} з \d{4} разів \(6\d,\d%\)/);
  await run(HOUR_CANDLE + MINUTE + 5000);
  assert.equal(telegram.texts.find(isBoomerang).split('\n')[1], '⌛️ Час входу, 15:00, минув. Тепер не відкривай.');
  await run(HOUR_CANDLE + 7 * MINUTE);
  assert.match(telegram.last.text, /^✅ Плюс – GBPCHF ⬇️: [\d,]+ → [\d,]+\n🪃 За 30 днів: 1 з 1 у плюс \(100%\)/);
  assert.equal(telegram.texts.filter(isBoomerang).length, 1);
  telegram.write('📊 Статистика');
  await pass(500);
  assert.match(telegram.last.text, /🪃 Бумеранг: <b>1 з 1<\/b> у плюс \(100%\)\n.+\n {3}ставками 1-2-4: плюсом закрито 1 з 1 серій, підсумок \+0,8 ставки/);
});

test('після мінуса наступний сигнал підказує подвоєну ставку', async () => {
  const broker = new FakeBroker({ pairs: PAIRS }), first = wave(HOUR_CANDLE, 0.05, -0.5), second = wave(HOUR_CANDLE + 12 * MINUTE, 0.2, 0.3);
  broker.shift = (t, symbol) => (symbol === 'GBPCHF' ? first(t) + second(t) + 0.004 * Math.max(0, (t - HOUR_CANDLE) / (3 * MINUTE)) : 0);
  const { telegram, cycle, run } = start(broker);
  await cycle();
  telegram.write('/start');
  await run(HOUR_CANDLE + 7 * MINUTE);
  assert.match(telegram.last.text, /^❌ Мінус – GBPCHF[^]+\n🔁 Наступний Бумеранг – ставка ×2\./);
  await run(HOUR_CANDLE + 13 * MINUTE);
  const text = telegram.texts.filter(isBoomerang).at(-1);
  assert.match(text, /свічок? M3 поспіль в один бік|свічки M3 поспіль в один бік/);
  assert.match(text, /🔁 Догін 1: якщо брав минулий Бумеранг, став ×2$/);
});

const QUIET = {
  'о цій хвилині виходить новина': { releases: { report: { zone: 'Europe/London', at: '13:00', news: { звіт: ['2027-01-06'] } } } },
  'новина вийде, поки угода відкрита': { releases: { report: { zone: 'Europe/London', at: '13:05', news: { звіт: ['2027-01-06'] } } } },
  'виплата не окупає шансу': { pairs: { ...PAIRS, GBPCHF: 45 } },
  'пара для нього не перевірена': { symbol: 'EURUSD_otc' },
};
for (const [why, { releases, pairs = PAIRS, symbol = 'GBPCHF' }] of Object.entries(QUIET)) {
  test(`Бумеранга немає, якщо ${why}`, async () => {
    const broker = new FakeBroker({ pairs }), up = wave(HOUR_CANDLE, 0.05, 0.5);
    broker.shift = (t, one) => (one === symbol ? up(t) : 0);
    const { telegram, cycle, run } = start(broker, releases);
    await cycle();
    telegram.write('/start');
    await run(HOUR_CANDLE + 3 * MINUTE);
    assert.ok(!telegram.texts.some(isBoomerang));
  });
}

test('справжні пари з виплатою від 50% оновлюються щохвилини, бо Бумеранг чекати не може', async () => {
  const broker = new FakeBroker({ pairs: { EURGBP: 55, EURCAD: 40, TNDUSD_otc: 55, EURUSD_otc: 92 } });
  const { bot, cycle, run } = start(broker);
  await cycle();
  await run(HOUR_CANDLE - 3 * MINUTE);
  const isFresh = symbol => Date.now() - bot.feed.knownUntil(symbol) < MINUTE;
  assert.deepEqual(broker.symbols.filter(isFresh), ['EURGBP', 'EURUSD_otc'], 'EURCAD платить замало, а на OTC Бумеранга немає');
});
