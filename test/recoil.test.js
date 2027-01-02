// The recoil: what the model is told, how it answers, and the whole way of a signal.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { FEATURES, HISTORY, chanceOf, crowdOf, isBusy, readBars, toBars } from '../src/analysis/recoil.js';
import { describe } from '../src/ai/advisor.js';
import { Bot } from '../src/bot.js';
import { RECOIL } from '../src/knowledge/recoil.js';
import { nextCycle } from '../src/quotes/recorder.js';
import { FakeBroker, during, pass, startClock } from './fake-broker.js';
import { FakeTelegram } from './fake-telegram.js';

const MINUTE = 60_000;
const JUMP = Date.UTC(2027, 0, 6, 13, 25); // a Wednesday; no candle of three minutes closes here, so it is no boomerang
const END = JUMP / MINUTE - 1;

/** Candles of a minute up to END, a random walk in points that is always the same; `last` are the steps at its end. */
function walk(last = [], { count = HISTORY, flip = 1 } = {}) {
  let seed = 7, price = 90_000;
  const random = () => (seed = seed * 16_807 % 2_147_483_647) / 2_147_483_647;
  return Array.from({ length: count }, (_, i) => {
    const step = last[i - count + last.length] ?? Math.round((random() - 0.5) * 20), o = price, c = price += step, wick = Math.round(random() * 4) + 1;
    const [high, low] = [Math.max(o, c) + wick, Math.min(o, c) - wick], turn = x => (flip > 0 ? x : 180_000 - x) / 1e5;
    return { t: (END - count + 1 + i) * MINUTE, o: turn(o), h: turn(flip > 0 ? high : low), l: turn(flip > 0 ? low : high), c: turn(c) };
  });
}
const crowd = new Uint8Array(HISTORY).fill(2);
const known = t => [0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map(x => (t % 2 ? x : -x)); // what the minute is known for
const read = candles => readBars(toBars(candles, 5, END), 3, crowd, known);

test('ривок угору й такий самий униз модель бачить однаково, лише бік інший', () => {
  const up = read(walk([30, 40, 50])), down = read(walk([30, 40, 50], { flip: -1 })), last = HISTORY - 1;
  assert.deepEqual([up.side[last], down.side[last], up.jump[last], down.jump[last]], [1, -1, 1, 1]);
  const price = FEATURES.indexOf('cost'); // it depends on the price itself
  up.row(last).forEach((x, i) => { if (i !== price) assert.ok(Math.abs(x - down.row(last)[i]) < 1e-9, `${FEATURES[i]}: ${x} і ${down.row(last)[i]}`); });
  assert.equal(up.row(last).length, FEATURES.length);
});

test('майбутнього не видно: наступні хвилини нічого не змінюють у попередніх', () => {
  const one = read(walk([30, 40, 50, 5, 5])), other = read(walk([30, 40, 50, -80, 90]));
  for (const i of [HISTORY - 3, HISTORY - 50]) assert.deepEqual(one.row(i), other.row(i));
  assert.notDeepEqual(one.row(HISTORY - 1), other.row(HISTORY - 1));
});

test('пропущені хвилини стоять на останній ціні, а ривка в них бути не може', () => {
  const all = walk([30, 40, 50]), bars = toBars(all.toSpliced(-20, 5), 5, END);
  assert.deepEqual([...bars.real.slice(-22, -12)], [1, 1, 0, 0, 0, 0, 0, 1, 1, 1]);
  assert.equal(bars.c[HISTORY - 17], bars.c[HISTORY - 21]);
  assert.equal(readBars(toBars(all.slice(0, -1), 5, END), 3, crowd, known).jump[HISTORY - 1], 0, 'остання хвилина без котировок – сигналу немає');
  const short = walk([], { count: 100 });
  assert.equal(toBars(short, 5, END).c[0], Math.round(short[0].o * 1e5), 'до першої свічки – її відкриття, а не нуль');
  assert.equal(crowdOf(toBars(all, 5, END)).at(-1), 1);
});

test('дерева: гілка за числом, гілка за парою, шанси складаються', () => {
  const model = { trees: [[0, 0b101, 1, -1], [3, 12.5, 0.5, [0, 0b10, 0.25, 0]]] }, near = (row, sum) => assert.ok(Math.abs(chanceOf(row, model) - 1 / (1 + Math.exp(-sum))) < 1e-12);
  near([0, 0, 0, 10], 1.5); near([1, 0, 0, 10], -0.5); near([1, 0, 0, 13], -0.75); near([2, 0, 0, 13], 1);
});

test('справжня модель: кожна гілка веде до відомого числа, і ніде немає обіцянок понад виміряне', () => {
  const check = node => { if (!Array.isArray(node)) return assert.ok(Math.abs(node) < 1); assert.ok(node.length === 4 && node[0] in FEATURES && Number.isFinite(node[1])); check(node[2]); check(node[3]); };
  RECOIL.trees.forEach(check);
  assert.equal(RECOIL.trees.length, 600);
  const { row } = read(walk([30, 40, 50])), chances = Object.keys(RECOIL.pairs).flatMap((_, pair) => [HISTORY - 1, HISTORY - 60, HISTORY - 700].map(i => chanceOf(row(i).with(0, pair), RECOIL)));
  for (const chance of chances) assert.ok(chance > 0.3 && chance < 0.8, String(chance));
});

test('новина вийде до кінця угоди чи одразу після неї або щойно вийшла – угоди немає', () => {
  assert.deepEqual([-4, -3, 0, 6, 7].map(minute => isBusy(1000, [1000 + minute])), [false, true, true, true, false]);
});

/** The price climbs by `height` in the minute before JUMP and goes half of it back in five. */
const wave = (t, height) => height * (Math.min(1, Math.max(0, (t - JUMP) / MINUTE + 1)) - 0.5 * Math.min(1, Math.max(0, (t - JUMP) / (5 * MINUTE))));
const SURE = { pairs: { GBPCHF: 5, USDJPY: 3 }, trees: [[FEATURES.indexOf('z3'), 4, -1, 0.6]] }; // 65% for a jump of more than four usual moves

function start(broker, releases = {}, recoil = SURE) {
  const telegram = new FakeTelegram(), timetable = { habits: { trees: [], pairs: {} }, clock: { until: 0, events: [] }, news: { until: 0, groups: {} }, releases };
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
const isRecoil = text => text.startsWith('⚡️ <b>');
beforeEach(() => startClock(JUMP - 8 * MINUTE + 20_000));
afterEach(() => mock.timers.reset());

test('сигнал приходить одразу після ривка, одна пара за раз, далі – «запізно» і результат', async () => {
  const broker = new FakeBroker({ pairs: { GBPCHF: 83, USDJPY: 70, EURUSD_otc: 92 } });
  broker.shift = (t, symbol) => (symbol === 'EURUSD_otc' ? 0 : wave(t, 0.03));
  const { bot, telegram, cycle, run } = start(broker);
  await cycle();
  telegram.write('/start');
  await run(JUMP + 5000);
  const text = telegram.texts.find(isRecoil) ?? '';
  assert.match(text, /^⚡️ <b>GBPCHF<\/b> · 65%\n⬇️ <b>ВНИЗ<\/b>\n⏱ <b>5 хвилин<\/b>\n⏰ Відкрий зараз, до <b>15:26:00<\/b>$/);
  assert.equal(bot.journal.open().length, 1);
  telegram.press('🔍 Чому');
  await pass(500);
  assert.match(telegram.last.text, /⚡️ За 3 хвилини пара пішла вгору у \d+,\d раза далі, ніж зазвичай\. Так само різко рухаються ще 1 пара\.[^]+1461 угода[^]+USDJPY[^]+💰 Виплата 83%/);
  assert.match(telegram.pictures[0].caption, /^<b>M1<\/b>/);
  await run(JUMP + 2 * MINUTE);
  assert.equal(telegram.texts.find(isRecoil).split('\n')[3], '⌛️ Час минув, не відкривай');
  assert.equal(telegram.texts.filter(isRecoil).length, 1, 'поки угода відкрита, іншої не даю');
  await run(JUMP + 7 * MINUTE);
  assert.ok(telegram.texts.some(text => /^(✅ Плюс|❌ Мінус) · GBPCHF ⬇️/.test(text)));
});

test('Відскоку немає, якщо поруч новина', async () => {
  const broker = new FakeBroker({ pairs: { GBPCHF: 83, EURUSD_otc: 92 } });
  broker.shift = (t, symbol) => (symbol === 'GBPCHF' ? wave(t, 0.03) : 0);
  const { telegram, cycle, run } = start(broker, { report: { zone: 'Europe/London', at: '13:27', news: { звіт: ['2027-01-06'] } } });
  await cycle();
  telegram.write('/start');
  await run(JUMP + 4 * MINUTE);
  assert.ok(!telegram.texts.some(isRecoil));
});

/** What a button brings about fifteen seconds after the jump, when the model is only a little surer than a coin. */
async function ask(leaf, press) {
  const broker = new FakeBroker({ pairs: { GBPCHF: 83, USDJPY: 82, EURUSD: 60, EURUSD_otc: 92 } });
  broker.shift = (t, symbol) => (symbol === 'EURUSD_otc' ? 0 : wave(t, 0.03));
  const { bot, telegram, cycle, run } = start(broker, {}, { pairs: { GBPCHF: 5, USDJPY: 3, EURUSD: 5 }, trees: [[FEATURES.indexOf('z3'), 4, -1, leaf]] });
  await cycle();
  telegram.write('/start');
  await run(JUMP + 5000);
  await press(telegram, bot);
  return { bot, telegram };
}

test('слабка перевага: сама не приходить, а за кнопкою – справжня пара замість технічного сигналу', async () => {
  const { bot } = await ask(0.2, async (telegram, { journal }) => { // 55%
    assert.ok(!telegram.texts.some(text => /⬆️|⬇️/.test(text)), 'сам не прийшов');
    telegram.write('📈 Сигнал');
    await pass(3000);
    assert.match(telegram.last.text, /^🟡 <b>GBPCHF<\/b> · 55%\n⬇️ <b>ВНИЗ<\/b>\n⏱ <b>5 хвилин<\/b>\n⏰ Відкрий зараз, до <b>15:26:30<\/b>$/);
    telegram.press('🔍 Чому');
    await pass(500);
    assert.match(telegram.last.text, /пара пішла вгору у \d+,\d раза далі[^]+ціна трохи вернеться[^]+Виплата 83%[^]+запасу майже немає/);
    telegram.press('🔁 Інший сигнал');
    await pass(3000);
    assert.match(telegram.last.text, /^🟡 <b>USDJPY<\/b>/, 'друга – інша пара');
    telegram.press('🔁 Інший сигнал');
    await pass(20_000);
    assert.doesNotMatch(telegram.last.text, /^🟡/, 'EURUSD платить менше, ніж хоче власник');
    assert.deepEqual(journal.strong(0), { wins: 0, losses: 0, profit: 0 });
  });
  assert.ok(bot.journal.last(3).every(({ kind }) => kind !== 'recoil'));
});

test('слабка перевага в інший бік: модель чекає, що ривок піде далі', async () => {
  await ask(-0.3, async telegram => {
    telegram.write('📈 Сигнал');
    await pass(3000);
    assert.match(telegram.last.text, /^🟡 <b>GBPCHF<\/b> · 57%\n⬆️ <b>ВГОРУ<\/b>/);
    telegram.press('🔍 Чому');
    await pass(500);
    assert.match(telegram.last.text, /пара пішла вгору у[^]+ціна піде далі/);
  });
});

test('AI розуміє кожен вид сигналу про ривок', () => {
  const asset = { name: 'GBP/CHF', otc: false, payout: 83 }, common = { asset, expiry: 300, side: -1, chance: 0.6 };
  const views = { boomerang: { rule: 'hour', size: 3.21, row: 1 }, recoil: { minutes: 3, size: 4.44, crowd: 2 }, lean: { minutes: 5, size: 3, crowd: 0, on: true } };
  const told = Object.entries(views).map(([kind, view]) => describe({ ...common, kind, view }));
  assert.ok(told.every(({ тип }) => /різко рушила/.test(тип)));
  assert.equal(told[1]['у скільки разів далі, ніж зазвичай'], 4.4);
  assert.match(told[2].тип, /продовження/);
});
