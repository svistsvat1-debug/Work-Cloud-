// The boomerang: which candles count, what the chance is made of, and the whole way of a signal: at once, too late, its result, the next stake.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { boomerangAt, chanceOf, lostRows, readChart } from '../src/analysis/boomerang.js';
import { Journal } from '../src/analysis/journal.js';
import { FEATURES } from '../src/analysis/recoil.js';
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

test('підсумок дня й тижня рахує лише сильні сигнали, а без них мовчить', () => {
  const sql = openStorage(), now = Date.UTC(2027, 0, 8, 7), DAY = 86_400_000, journal = new Journal({ sql, recorder: null, now: () => now });
  const end = (kind, result, daysAgo) => {
    const { id } = journal.add({ kind, asset: { symbol: 'EURUSD', payout: 80 }, side: 1, expiry: 300, chance: 0.6, at: now - daysAgo * DAY });
    sql.exec('UPDATE signals SET result = ? WHERE id = ?', result, id);
  };
  const text = () => say.weekText(journal.strong(now - DAY), journal.strong(now - 7 * DAY));
  for (let i = 0; i < 5; i++) end('technical', 'loss', 0.5);
  end('recoil', 'win', 8);
  assert.equal(text(), null, 'технічні й давні угоди не рахуються');
  end('return', 'loss', 3); end('news', 'win', 2); end('recoil', 'tie', 0.5);
  assert.equal(text(), '📊 Сильні сигнали. За тиждень: 1 з 2 у плюс, −0,2 ставки.');
  end('boomerang', 'win', 0.5);
  assert.equal(text(), '📊 Сильні сигнали. За добу: 1 з 1 у плюс, +0,8 ставки. За тиждень: 2 з 3 у плюс, +0,6 ставки.');
});

test('серії 1-2-4 спільні для Бумеранга й Відскоку: яка ставка наступна, скільки серій закрито, скільки програно, і підсумок у ставках', () => {
  const sql = openStorage(), journal = new Journal({ sql, recorder: null });
  const end = (result, payout = 80) => {
    const { id } = journal.add({ kind: journal.last(99).length % 2 ? 'recoil' : 'boomerang', asset: { symbol: 'EURUSD', payout }, side: 1, expiry: 300, chance: 0.6, at: Date.now() + journal.last(99).length });
    sql.exec('UPDATE signals SET result = ? WHERE id = ?', result, id);
    return journal.rows(['boomerang', 'recoil']);
  };
  assert.deepEqual(journal.rows(['boomerang', 'recoil']), { step: 0, won: 0, lost: 0, profit: 0 });
  assert.equal(end('loss').step, 1);
  assert.equal(end('tie').step, 1, 'повернення ставки нічого не змінює');
  assert.equal(end('loss').step, 2);
  const won = end('win');
  assert.deepEqual([won.step, won.won, won.lost, won.profit.toFixed(2)], [0, 1, 0, '0.20'], '−1 −2 +4·0,8');
  end('loss'); end('loss');
  const lost = end('loss');
  assert.deepEqual([lost.step, lost.won, lost.lost, lost.profit.toFixed(2)], [0, 1, 1, '-6.80'], 'після третьої ставки серія закінчилась');
});

test('ставка в повідомленнях: після першого мінуса ×2, після другого ×4, після третього – все спочатку', () => {
  const asset = { name: 'EUR/USD', digits: 5 }, settings = { zone: 'Europe/Kyiv', chase: true };
  const signal = (step, payout, result) => ({ kind: 'boomerang', side: 1, t: NOON + 4000, closes: NOON + 304_000, payout, chance: 0.64, price: 1, closed: 1.1, result, details: { rule: 'hour', at: NOON, size: 2.84, row: 1, step } });
  assert.equal(say.signalText(signal(0, 82), asset, settings), '🪃 <b>EUR/USD</b> · 64%\n⬆️ <b>ВГОРУ</b>\n⏱ <b>5 хвилин</b>\n⏰ Відкрий зараз, до <b>14:01:00</b>', 'пара, напрямок, час – і нічого зайвого');
  const after = (step, result, chase = true) => say.resultText(signal(step, 82, result), asset, { chase }).split('\n')[1];
  assert.equal(say.resultText(signal(0, 82, 'win'), asset, { chase: true }), '✅ Плюс · EUR/USD ⬆️');
  assert.equal(after(0, 'loss'), '🔁 Наступний Бумеранг чи Відскок – ставка ×2');
  assert.equal(after(1, 'loss'), '🔁 Наступний Бумеранг чи Відскок – ставка ×4');
  assert.equal(after(1, 'tie'), '🔁 Наступний Бумеранг чи Відскок – ставка ×2', 'ставку повернули – догін лишається той самий');
  assert.equal(after(2, 'loss'), '🛑 Це вже 3-й мінус поспіль, далі знову звичайна ставка');
  assert.equal(after(2, 'win'), undefined);
  assert.equal(after(0, 'loss', false), undefined, 'хто не бере догонів, тому вони не заважають');
});

/** The price of a pair climbs by `height` in the three minutes before `at`, and then goes `back` as far as that in five minutes. */
const wave = (at, height, back) => t => height * (Math.min(1, Math.max(0, (t - at) / (3 * MINUTE) + 1)) - back * Math.min(1, Math.max(0, (t - at) / (5 * MINUTE))));

function start(broker, releases = {}, recoil = { pairs: {}, trees: [] }) {
  const telegram = new FakeTelegram();
  const timetable = { habits: { trees: [], pairs: {} }, clock: { until: 0, events: [] }, news: { until: 0, groups: {} }, releases };
  const bot = new Bot({ sql: openStorage(), walks: {}, timetable, recoil, openSocket: broker.openSocket, fetch: telegram.fetch, secrets: { TELEGRAM_BOT_TOKEN: 'token' } });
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
  assert.match(text, /^🪃 <b>GBPCHF<\/b> · 6\d%\n⬇️ <b>ВНИЗ<\/b>\n⏱ <b>5 хвилин<\/b>\n⏰ Відкрий зараз, до <b>15:01:00<\/b>$/);
  const [signal] = bot.journal.open();
  assert.ok(signal.t - HOUR_CANDLE < 22_000, `від закриття свічки до входу минуло ${signal.t - HOUR_CANDLE} мс, із них 8 секунд – щоб відкрити угоду`);
  assert.equal(telegram.pictures.length, 0, 'без графіка, поки власник не спитає');
  telegram.write('📈 Сигнал');
  await pass(3000);
  assert.match(telegram.last.text, /^☝️ Найкращий зараз – той, що я щойно прислав: 🪃 <b>GBPCHF ⬇️ ВНИЗ<\/b> на 5 хвилин\. Тисни до 15:01:00\.$/);
  telegram.press('🔍 Чому');
  await pass(500);
  assert.match(telegram.last.text, /🕯 Рівно о 15:00 закрилась свічка M3, у \d+,\d раза більша за звичайну\.\n.+різко пішла вгору[^]+верталась \d{4} з \d{4} разів \(6\d,\d%\)[^]+💰 Виплата 83%: у нулі від 54,6%, тут 6\d%\./);
  assert.match(telegram.pictures[0].caption, /^<b>M3<\/b>/, 'графік M3 – разом із поясненням');
  await run(HOUR_CANDLE + MINUTE + 5000);
  assert.equal(telegram.texts.find(isBoomerang).split('\n')[3], '⌛️ Час минув, не відкривай');
  await run(HOUR_CANDLE + 7 * MINUTE);
  assert.equal(telegram.last.text, '✅ Плюс · GBPCHF ⬇️');
  assert.equal(telegram.texts.filter(isBoomerang).length, 1);
  telegram.write('📊 Статистика');
  await pass(500);
  assert.match(telegram.last.text, /🪃 Бумеранг: <b>1 з 1<\/b> у плюс \(100%\)\n[^]+\n {3}Бумеранг і Відскок ставками 1-2-4: плюсом закрито 1 з 1 серій, підсумок \+0,8 ставки/);
});

test('після мінуса результат підказує подвоєну ставку на наступний сигнал', async () => {
  const broker = new FakeBroker({ pairs: PAIRS }), first = wave(HOUR_CANDLE, 0.05, -0.5), second = wave(HOUR_CANDLE + 12 * MINUTE, 0.2, 0.3);
  broker.shift = (t, symbol) => (symbol === 'GBPCHF' ? first(t) + second(t) + 0.004 * Math.max(0, (t - HOUR_CANDLE) / (3 * MINUTE)) : 0);
  const { telegram, cycle, run } = start(broker);
  await cycle();
  telegram.write('/start');
  await run(HOUR_CANDLE + 7 * MINUTE);
  assert.match(telegram.last.text, /^❌ Мінус · GBPCHF .+\n🔁 Наступний Бумеранг чи Відскок – ставка ×2$/);
  const result = [...telegram.messages].at(-1)[0];
  telegram.press('🔍 Чому мінус');
  await pass(500);
  assert.match(telegram.last.text, /^❌ <b>GBPCHF ⬇️<\/b>, 15:00:09 → 15:05:09\nВхід [\d,]+, закриття [\d,]+\.\n\n[^]+ такий сигнал\.\nЗ однієї угоди висновків не роблю\.$/);
  assert.equal(telegram.last.replyTo, result);
  assert.equal(telegram.pictures.at(-1).replyTo, result, 'і графік із самою угодою');
  await run(HOUR_CANDLE + 13 * MINUTE);
  assert.equal(telegram.texts.filter(isBoomerang).length, 2);
  telegram.press('🔍 Чому');
  await pass(500);
  assert.match(telegram.last.text, /(свічок|свічки) M3 поспіль в один бік/);
});

test('Бумеранг питає модель Відскоку: шанс – посередині між двома думками', async () => {
  const chances = [], told = [];
  for (const leaf of [null, 0.9, -0.9]) { // the model knows nothing; 71% for the way back; 29%
    mock.timers.reset();
    startClock(HOUR_CANDLE - 8 * MINUTE + 20_000);
    const broker = new FakeBroker({ pairs: PAIRS }), up = wave(HOUR_CANDLE, 0.05, 0.5);
    broker.shift = (t, symbol) => (symbol === 'GBPCHF' ? up(t) : 0);
    const { bot, telegram, cycle, run } = start(broker, {}, leaf ? { pairs: { GBPCHF: 5 }, trees: [[FEATURES.indexOf('z3'), 2, 0, leaf]] } : undefined);
    await cycle();
    telegram.write('/start');
    await run(HOUR_CANDLE + 5000);
    chances.push((await bot.analyst.boomerang()).chance);
    told.push(telegram.texts.some(text => /^(🪃|⚡️) <b>/.test(text)));
  }
  const [alone, both, against] = chances, odds = p => Math.log(p / (1 - p));
  assert.ok(Math.abs(odds(both) - (odds(alone) + 0.9) / 2) < 1e-9, `${alone} → ${both}`);
  assert.ok(Math.abs(odds(against) - (odds(alone) - 0.9) / 2) < 1e-9, `${alone} → ${against}`);
  assert.deepEqual(told, [true, true, false], 'коли модель чекає продовження, сигналу немає');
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
