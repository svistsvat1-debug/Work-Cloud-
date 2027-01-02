// Habits: what the memory of a pair learns from a day, what it forgets, when a minute becomes an event, and how the bot learns by itself.

import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { describe } from '../src/ai/advisor.js';
import { ClockWatch } from '../src/analysis/clock.js';
import { DAY, HabitWatch, SERIES, busyOn, emptyMemory, habitAt, isTradingDay, learnDay, pack, pastOf, unpack } from '../src/analysis/habits.js';
import { emptyBars } from '../src/analysis/recoil.js';
import { Bot } from '../src/bot.js';
import { HABITS } from '../src/knowledge/habits.js';
import { nextCycle } from '../src/quotes/recorder.js';
import { FakeBroker, during, pass, startClock } from './fake-broker.js';
import { FakeTelegram } from './fake-telegram.js';

const MINUTE = 60_000, MS_DAY = 86_400_000;
const dayOf = (...date) => Date.UTC(...date) / MS_DAY;
const QUIET = new Uint8Array(DAY);

/** A day whose price goes up and down in turn, and only at `minute` where it is told to. */
function dayWith(minute, way, day) {
  const bars = emptyBars(DAY, 0);
  let price = 100_000;
  for (let i = 0; i < DAY; i++) { bars.o[i] = price; bars.c[i] = price += i === minute ? 30 * way : (i * 7 + day) % 2 ? 1 : -1; }
  return bars;
}
/** A memory of every trading day before `until`; `minute`: (day) => where the special minute of that day is. */
function remembered(until, count, { minute, way = () => 1, busy = () => QUIET }) {
  const memory = emptyMemory();
  for (let day = until - count; day < until; day++) learnDay(memory, day, dayWith(minute(day), way(day), day), { busy: busy(day) });
  return memory;
}

test('звичка: хвилина, яка щодня йде в один бік, виділяється, сусідні – ні; бік і частка правильні', () => {
  const day = dayOf(2027, 0, 6), memory = remembered(day, 60, { minute: () => 600, way: () => -1 });
  const habit = habitAt(memory, day, 600);
  assert.equal(habit.side, -1);
  assert.ok(habit.row.every(x => x > 5), habit.row.join());
  assert.ok(habit.share.every(x => x > 0.97 && x <= 1.0001), habit.share.join());
  for (const minute of [300, 599, 601, 900]) assert.equal(habitAt(memory, day, minute), null, String(minute));
});

test('літній час: звичка живе за місцевим годинником, а не за UTC', () => {
  const summer = day => day >= dayOf(2027, 2, 28), minute = day => (summer(day) ? 540 : 600); // 11:00 in Frankfurt
  const day = dayOf(2027, 3, 14), memory = remembered(day, 120, { minute });
  assert.ok(habitAt(memory, day, 540).row[0] > 6);
  assert.ok(habitAt(memory, day, 540).row[0] > habitAt(memory, day, 540).row[2] - 1e-9, 'Нью-Йорк перейшов на два тижні раніше');
  const late = habitAt(memory, day, 600);
  assert.ok(!late || late.row[0] < 3);
});

test('стара звичка згасає, вихідні й свята нічого не міняють, хвилини біля новин не рахуються', () => {
  const day = dayOf(2027, 0, 6), died = remembered(day, 300, { minute: () => 600, way: one => (one < day - 120 ? 1 : one % 2 ? 1 : -1) });
  assert.ok(Math.abs(habitAt(died, day, 600)?.row[0] ?? 0) < 4);
  const before = remembered(day, 100, { minute: () => 600 }), sums = before.sums.slice(), weights = [...before.weights];
  const saturday = dayOf(2027, 0, 9);
  assert.deepEqual([4, 8, 9, 10, 11].map(date => isTradingDay(dayOf(2027, 0, date))), [true, true, false, false, true]);
  learnDay(before, saturday, dayWith(600, -1, saturday), { busy: QUIET });
  learnDay(before, saturday + 2, emptyBars(DAY, 0), { busy: QUIET }); // a holiday: no candles at all
  assert.deepEqual([[...before.sums], before.weights, before.day], [[...sums], weights, saturday + 3]);
  const busy = one => busyOn(one, [one * DAY + 600]);
  assert.deepEqual([...busyOn(day, [day * DAY + 600]).entries()].filter(([, x]) => x).map(([i]) => i), [597, 598, 599, 600, 601, 602]);
  assert.equal(habitAt(remembered(day, 60, { minute: () => 600, busy }), day, 600), null);
});

test('пам’ять для «Відскоку»: як часто п’ять хвилин після цієї йшли проти ривка і як часто його забирали', () => {
  const day = dayOf(2027, 0, 6), memory = remembered(day, 60, { minute: () => 603 }); // at 600 the next five minutes always go up
  const up = pastOf(memory, day, 600, 1), down = pastOf(memory, day, 600, -1);
  assert.equal(up.length, SERIES.length - 4);
  for (const k of [0, 2, 4]) { assert.ok(up[k] < -0.9 && Math.abs(up[k] + down[k]) < 1e-9); assert.equal(up[k + 1], down[k + 1], 'чи забирали ривок, від його боку не залежить'); }
  assert.deepEqual(pastOf(emptyMemory(), day, 600, 1).map(Math.abs), Array(6).fill(0));
});

test('пам’ять записується коротко й читається назад майже без втрат', () => {
  const day = dayOf(2027, 0, 6), memory = remembered(day, 60, { minute: () => 600 }), back = unpack(JSON.parse(JSON.stringify(pack(memory))));
  assert.equal(back.day, memory.day);
  memory.sums.forEach((x, i) => { if (Math.abs(x - back.sums[i]) > 0.8) assert.fail(`${i}: ${x} і ${back.sums[i]}`); });
  assert.ok(Math.abs(habitAt(back, day, 600).row[0] - habitAt(memory, day, 600).row[0]) < 0.05);
});

test('справжні дані: пам’ять кожної пари повна, дерева монотонні – що виразніша звичка, то вищий шанс', () => {
  const sql = openStorage(), now = () => Date.UTC(2027, 0, 4, 1), watch = new HabitWatch({ sql, feed: { assets: new Map() }, releases: () => [], now });
  assert.equal(Object.keys(HABITS.pairs).length, 19);
  for (const [symbol, packed] of Object.entries(HABITS.pairs)) {
    assert.equal(packed.day, Math.floor(HABITS.until / MS_DAY), symbol);
    assert.ok(packed.weights.every(x => x > 15), symbol);
    assert.equal(unpack(packed).sums.length, SERIES.length * DAY);
  }
  const found = watch.moments(Date.UTC(2027, 0, 4), Date.UTC(2027, 0, 5)), chances = found.flatMap(({ pairs }) => pairs.map(({ chance }) => chance));
  assert.ok(chances.length > 20 && chances.length < 1000, `${chances.length}`);
  assert.ok(chances.every(chance => chance >= 0.55 && chance < 0.85));
  assert.deepEqual(watch.moments(Date.UTC(2027, 0, 9), Date.UTC(2027, 0, 11)), [], 'на вихідних звичок немає');
});

afterEach(() => mock.timers.reset());
const SURE = [[1, 3, -1, 1]]; // 73% for a minute that stands out by more than three deviations by the clock of Frankfurt
const TUESDAY = dayOf(2027, 0, 5), HABIT = 12 * 60 + 10; // minutes UTC

test('бот сам довчується після закінчення дня: пари по черзі, в межах запитів, і пам’ять переживає перезапуск', async () => {
  startClock((TUESDAY + 1) * MS_DAY + 20_000);
  const broker = new FakeBroker({ pairs: { USDCHF: 80, EURCHF: 70, EURUSD_otc: 92 } }), sql = openStorage();
  const empty = () => ({ ...pack(emptyMemory()), day: TUESDAY - 1 }); // it has not seen Monday and Tuesday
  const timetable = { habits: { trees: SURE, pairs: { USDCHF: empty(), EURCHF: empty() } }, clock: { until: 0, events: [] }, news: { until: 0, groups: {} }, releases: {} };
  const make = () => new Bot({ sql, walks: {}, timetable, openSocket: broker.openSocket, fetch: new FakeTelegram().fetch });
  const bot = make();
  await during(bot.update());
  const counts = [];
  for (let i = 0; i < 5; i++) counts.push(await during(bot.clock.catchUp(20)));
  assert.deepEqual(counts, [18, 18, 0, 0, 0], 'день – дев’ять запитів на пару, не більше дозволеного за раз');
  assert.deepEqual([...sql.exec('SELECT symbol, day FROM habits ORDER BY symbol')].map(({ symbol, day }) => [symbol, day]), [['EURCHF', TUESDAY + 1], ['USDCHF', TUESDAY + 1]]);
  const past = () => make().clock.habits.past('USDCHF')((TUESDAY + 1) * DAY + 700, 1);
  assert.deepEqual(past(), bot.clock.habits.past('USDCHF')((TUESDAY + 1) * DAY + 700, 1));
  assert.ok(past().some(x => x !== 0));
  bot.stop();
});

test('звична хвилина приходить як подія: сигнал, пояснення, розклад, опис для AI', async () => {
  startClock((TUESDAY + 1) * MS_DAY + (HABIT - 10) * MINUTE + 20_000);
  const habit = pack(remembered(TUESDAY + 1, 60, { minute: () => HABIT })), broker = new FakeBroker({ pairs: { USDCHF: 80, EURUSD_otc: 92 } }), telegram = new FakeTelegram();
  broker.shift = (t, symbol) => (symbol === 'USDCHF' ? 0.05 * Math.max(0, (t - ((TUESDAY + 1) * DAY + HABIT) * MINUTE) / MINUTE) : 0);
  const timetable = { habits: { trees: SURE, pairs: { USDCHF: habit } }, clock: { until: 0, events: [] }, news: { until: 0, groups: {} }, releases: {} };
  const bot = new Bot({ sql: openStorage(), walks: {}, timetable, openSocket: broker.openSocket, fetch: telegram.fetch, secrets: { TELEGRAM_BOT_TOKEN: 'token' } });
  const cycle = () => during(bot.update().then(() => bot.work()));
  const run = async until => { while (nextCycle(Date.now()) < until) { await pass(nextCycle(Date.now()) - Date.now(), 500); await cycle(); } };
  const at = ((TUESDAY + 1) * DAY + HABIT) * MINUTE, isIt = text => /^🟢 <b>USDCHF<\/b>/.test(text);
  await cycle();
  telegram.write('/start');
  await pass(500);
  telegram.write('📅 Розклад');
  await pass(500);
  assert.match(telegram.last.text, /Щодня в будні<\/b>\n14:10 ⬆️ USDCHF, 1 хвилина – 73%/);
  await run(at - 4 * MINUTE);
  assert.match(telegram.texts.find(isIt) ?? '', /^🟢 <b>USDCHF<\/b> · 73%\n⬆️ <b>ВГОРУ<\/b>\n⏱ <b>1 хвилина<\/b>\n⏰ Відкрий о <b>14:10:00<\/b>, за 5 хвилин$/);
  telegram.press('🔍 Чому');
  await pass(500);
  assert.match(telegram.last.text, /Звична хвилина: в останні місяці ця пара о цій порі йшла вгору у \d+% днів, а за довший час – у \d+%\.[^]+Перші 10 секунд запізнення/);
  assert.match(JSON.stringify(describe(bot.analyst.events(at - MINUTE, at + 1)[0])), /звична хвилина.+як часто так було в останні місяці/);
  await run(at + 5000);
  assert.equal(telegram.texts.find(isIt).split('\n')[3], '⏰ Відкрий зараз, до <b>14:10:10</b>');
  await run(at + 4 * MINUTE);
  assert.equal(telegram.last.text, '✅ Плюс · USDCHF ⬆️');
  bot.stop();
});

test('звичка і відома подія тієї ж хвилини: та сама пара має кращий із двох шансів, непевні нові пари не додаються', () => {
  const now = (TUESDAY + 1) * MS_DAY, minute = () => HABIT, habit = way => pack(remembered(TUESDAY + 1, 60, { minute, way: () => way }));
  const weak = pack(remembered(TUESDAY + 1, 60, { minute, way: day => (day % 10 < 9 ? 1 : -1) }));
  const clock = { until: now, events: [{ zone: 'Europe/Berlin', at: '13:10', minutes: 1, pairs: { USDCHF: [1, 350, 250, 35, 25], EURCHF: [-1, 350, 250, 35, 25] } }] };
  const trees = [[1, 3, -0.5, [1, 5.3, 0.5, 1]]], make = habits => new ClockWatch({ sql: openStorage(), feed: { assets: new Map() }, clock, news: { until: 0, groups: {} }, releases: {}, habits, now: () => now });
  const pairsAt = watch => watch.moments(now, now + MS_DAY).filter(({ at }) => at === now + HABIT * MINUTE).flatMap(({ pairs }) => pairs);
  const [usd, eur, gbp, ...rest] = pairsAt(make({ trees, pairs: { USDCHF: habit(1), EURCHF: habit(1), GBPCHF: habit(1), AUDCHF: weak } }));
  assert.equal(usd.chance.toFixed(2), '0.73');
  assert.ok(make({ trees, pairs: { AUDCHF: weak } }).habits.moments(now, now + MS_DAY).flatMap(({ pairs }) => pairs).some(({ chance }) => chance > 0.6 && chance < 0.7));
  assert.ok(eur.chance < 0.6, 'звичка йде в інший бік, ніж подія');
  assert.deepEqual([gbp.symbol, gbp.side, gbp.wins], ['GBPCHF', 1, undefined]);
  assert.deepEqual(rest, [], 'слабкі нові звички подіями не стають');
});
