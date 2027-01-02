// Events of the clock: the right minute in every season, the announcement before it, the result after it, the memory.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { chanceOf, timesOf } from '../src/analysis/clock.js';
import { Bot } from '../src/bot.js';
import { nextCycle } from '../src/quotes/recorder.js';
import { FakeBroker, during, pass, startClock } from './fake-broker.js';
import { FakeTelegram } from './fake-telegram.js';

const MINUTE = 60_000, DAY = 86_400_000;
const WEDNESDAY = Date.UTC(2027, 0, 6, 12, 0, 20);
const EVENT = Date.UTC(2027, 0, 6, 12, 10);
const clock = {
  until: Date.UTC(2027, 0, 1),
  events: [{ zone: 'Europe/Berlin', at: '13:10', minutes: 2, note: 'Банки фіксують курс.', pairs: { USDCHF: [1, 450, 150, 45, 15], CHFJPY: [-1, 440, 160, 42, 18] } }],
};

beforeEach(() => startClock(WEDNESDAY));
afterEach(() => mock.timers.reset());

test('подія за місцевим годинником: літній час, вихідні, північ', () => {
  const utc = (event, from, days) => timesOf(event, from, from + days * DAY).map(t => new Date(t).toISOString().slice(5, 16));
  assert.deepEqual(utc({ zone: 'Europe/Berlin', at: '14:08' }, Date.UTC(2027, 0, 8), 4), ['01-08T13:08', '01-11T13:08']);
  assert.deepEqual(utc({ zone: 'Europe/Berlin', at: '14:08' }, Date.UTC(2027, 2, 26), 4), ['03-26T13:08', '03-29T12:08'], 'після переходу на літній час – на годину раніше');
  assert.deepEqual(utc({ zone: 'America/New_York', at: '20:30' }, Date.UTC(2027, 0, 8), 4), ['01-08T01:30', '01-11T01:30'], 'вечір неділі в Нью-Йорку – це вже понеділок');
});

function start(broker) {
  const telegram = new FakeTelegram(), problems = [];
  const bot = new Bot({ sql: openStorage(), walks: {}, clock, openSocket: broker.openSocket, fetch: telegram.fetch, secrets: { TELEGRAM_BOT_TOKEN: 'token' }, log: text => problems.push(text) });
  const cycle = () => during(bot.update().then(() => bot.work()).catch(error => problems.push(error.message)));
  const run = async until => {
    while (nextCycle(Date.now()) < until) {
      await pass(nextCycle(Date.now()) - Date.now(), 500);
      await cycle();
    }
  };
  return { bot, telegram, cycle, run };
}

test('про подію бот попереджає за п’ять хвилин, з найкращою парою, а потім каже результат', async () => {
  const broker = new FakeBroker({ pairs: { USDCHF: 60, CHFJPY: 85, EURUSD_otc: 90 } });
  broker.shift = (t, symbol) => (symbol === 'CHFJPY' ? -Math.min(0.1, Math.max(0, t - EVENT) / MINUTE * 0.05) : 0);
  const { bot, telegram, cycle, run } = start(broker);
  await cycle();
  telegram.write('/start');
  await run(EVENT - 6 * MINUTE);
  const isSignal = text => text.includes('⏰ Відкрий рівно'); // the greeting has a green mark too
  assert.ok(!telegram.texts.some(isSignal), 'зарано');
  await run(EVENT - 4 * MINUTE);
  const text = telegram.texts.find(isSignal) ?? '';
  assert.match(text, /CHFJPY ⬇️ ВНИЗ/, 'обидві пари майже однаково надійні, але тут виплата значно вища');
  assert.match(text, /Відкрий рівно о <b>14:10<\/b> – за 5 хвилин/); // Kyiv
  assert.match(text, /2 хвилини<\/b>, до 14:12/);
  assert.match(text, /4\d\d з 602 днів, за останні 60 – 4\d з 60\. Банки фіксують курс\./);
  assert.match(text, /так само ходять: USDCHF ⬆️/);
  await run(EVENT + 4 * MINUTE);
  assert.equal(telegram.texts.filter(isSignal).length, 1, 'одна подія – один сигнал');
  assert.match(telegram.last.text, /✅ Плюс – CHFJPY ⬇️/);
  assert.equal(bot.journal.stats('clock').wins, 1);
  telegram.write('📅 Розклад');
  await pass(500);
  assert.match(telegram.last.text, /Щодня в будні<\/b>\n14:10 ⬆️ USDCHF, 2 хвилини – 7\d%/);
});

test('кнопка «Сигнал» перед самою подією радить саме її', async () => {
  const { telegram, cycle } = start(new FakeBroker({ pairs: { USDCHF: 80, EURUSD_otc: 90 } }));
  await cycle();
  telegram.write('/start');
  await pass(500);
  telegram.write('📈 Сигнал');
  await pass(3000);
  assert.match(telegram.last.text, /🟢 <b>USDCHF ⬆️ ВГОРУ<\/b>\n⏰ Відкрий рівно о <b>14:10<\/b>/);
  telegram.write('usd/chf');
  await pass(3000);
  assert.match(telegram.last.text, /Щодня в будні о 14:10 ⬆️ на 2 хвилини – 7\d%/);
});

test('бот сам дізнається, чим закінчилися події, і це змінює шанс', async () => {
  const broker = new FakeBroker({ pairs: { USDCHF: 60, CHFJPY: 85, EURUSD_otc: 90 } });
  broker.shift = (t, symbol) => (symbol.includes('CHF') ? (t % DAY) / MINUTE * 0.01 : 0); // both pairs rise all day long
  const { bot, cycle } = start(broker);
  const pair = name => bot.clock.moments(EVENT, EVENT + 1)[0].pairs.find(({ symbol }) => symbol === name);
  assert.deepEqual([pair('USDCHF').wins, pair('CHFJPY').losses], [450, 160]);
  const before = pair('CHFJPY').chance;
  await cycle();
  await cycle();
  assert.deepEqual([pair('USDCHF').wins, pair('USDCHF').losses], [452, 150], 'понеділок і вівторок: по одному разу, хоч бот дивився двічі');
  assert.deepEqual([pair('CHFJPY').wins, pair('CHFJPY').losses], [440, 162]);
  assert.ok(pair('CHFJPY').chance < before);
  assert.ok(chanceOf({ wins: 450, losses: 150, freshWins: 20, freshLosses: 40 }) < 0.6, 'подія, що перестала працювати, втрачає довіру');
});
