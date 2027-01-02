// Moves that come back by the clock: the right minute in every season, the announcement before it, the result after it, the memory.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { describe } from '../src/ai/advisor.js';
import { WAY_CANDLES, afterWay, chanceOf, newsChance, newsEvents, timesOf, wayOf } from '../src/analysis/clock.js';
import { Bot } from '../src/bot.js';
import { RELEASES } from '../src/knowledge/calendar.js';
import { NEWS } from '../src/knowledge/news.js';
import { nextCycle } from '../src/quotes/recorder.js';
import { FakeBroker, during, pass, startClock } from './fake-broker.js';
import { FakeTelegram } from './fake-telegram.js';

const MINUTE = 60_000, DAY = 86_400_000;
const WEDNESDAY = Date.UTC(2027, 0, 6, 12, 0, 20);
const EVENT = Date.UTC(2027, 0, 6, 12, 10);
const daily = {
  clock: {
    until: Date.UTC(2027, 0, 1),
    events: [{ zone: 'Europe/Berlin', at: '13:10', minutes: 2, note: 'Банки фіксують курс.', pairs: { USDCHF: [1, 450, 150, 45, 15], CHFJPY: [-1, 440, 160, 42, 18] } }],
  },
  news: { until: 0, groups: {} },
  habits: { trees: [], pairs: {} },
};
const NEWS_AT = Date.UTC(2027, 0, 6, 12, 12);
const news = {
  habits: { trees: [], pairs: {} },
  clock: { until: 0, events: [] },
  releases: {
    bank: { zone: 'Europe/London', at: '12:12', news: { 'рішення банку': ['2027-01-05', '2027-01-06'], 'звіт банку': ['2027-01-06'] } },
    report: { zone: 'Europe/London', at: '12:12', news: { 'звіт про ціни': ['2027-01-06', '2027-01-07'] } },
  },
  news: {
    until: Date.UTC(2027, 0, 1),
    groups: {
      bank: {
        before: { usual: 0.8, pairs: { EURCHF: [75, 13, 89, 1, 76, 15], AUDCHF: [60, 30, 70, 20, 50, 40] } },
        after: { usual: 0.66, pairs: { AUDCHF: [70, 20, 76, 14, 70, 21] } },
      },
      report: { before: { usual: 0.6, pairs: { EURGBP: [30, 15, 35, 10, 25, 20] } } },
    },
  },
};

beforeEach(() => startClock(WEDNESDAY));
afterEach(() => mock.timers.reset());

const utc = (event, from, days) => timesOf(event, from, from + days * DAY).map(t => new Date(t).toISOString().slice(5, 16));

test('подія за місцевим годинником: літній час, вихідні, північ', () => {
  assert.deepEqual(utc({ zone: 'Europe/Berlin', at: '14:08' }, Date.UTC(2027, 0, 8), 4), ['01-08T13:08', '01-11T13:08']);
  assert.deepEqual(utc({ zone: 'Europe/Berlin', at: '14:08' }, Date.UTC(2027, 2, 26), 4), ['03-26T13:08', '03-29T12:08'], 'після переходу на літній час – на годину раніше');
  assert.deepEqual(utc({ zone: 'America/New_York', at: '20:30' }, Date.UTC(2027, 0, 8), 4), ['01-08T01:30', '01-11T01:30'], 'вечір неділі в Нью-Йорку – це вже понеділок');
});

test('новина – лише у свої дні; день, який є у двох групах, належить першій', () => {
  const [before, after, report] = newsEvents(news.releases, news.news);
  assert.deepEqual(utc(before, WEDNESDAY - 5 * DAY, 10), ['01-05T12:11', '01-06T12:11']);
  assert.deepEqual(utc(after, WEDNESDAY - 5 * DAY, 10), ['01-05T12:12', '01-06T12:12']);
  assert.deepEqual(utc(report, WEDNESDAY - 5 * DAY, 10), ['01-07T12:11']);
  assert.deepEqual(utc({ zone: 'America/New_York', at: '08:30', offset: -1, days: new Set(['2027-01-08', '2027-06-04']) }, Date.UTC(2027, 0, 1), 300), ['01-08T13:29', '06-04T12:29']);
});

test('календар новин: справжні будні дні, по порядку, без повторів', () => {
  for (const [id, { zone, at, news: lists, sources }] of Object.entries(RELEASES)) {
    assert.ok(sources.every(source => source.startsWith('https://')), id);
    for (const [name, days] of Object.entries(lists)) {
      assert.deepEqual(days, [...new Set(days)].sort(), name);
      assert.equal(timesOf({ zone, at, days: new Set(days) }, Date.UTC(2025, 0, 1), Date.UTC(2029, 0, 1)).length, days.length, `${name}: є день, якого не буває, або вихідний`);
    }
  }
  for (const [id, phases] of Object.entries(NEWS.groups)) for (const { usual, pairs } of Object.values(phases)) {
    assert.ok(RELEASES[id] && usual > 0.5 && Object.values(pairs).every(row => row.length === 6), id);
  }
});

test('шанс біля новини: мало днів – мало довіри, а нові невдачі помітно знижують його', () => {
  const row = [75, 13, 89, 1, 76, 15];
  assert.ok(newsChance(row, 0.8) > 0.84 && newsChance(row, 0.8) < 0.88);
  assert.ok(newsChance([5, 0, 5, 0, 5, 0], 0.6) < 0.68, 'п’ять удач поспіль нічого не доводять');
  const bad = Array(10).fill([-1, -1, -1]);
  assert.ok(newsChance(row, 0.8, bad) < 0.72);
  assert.ok(newsChance(row, 0.8, [...bad, ...bad]) < 0.6);
});

function start(broker, timetable) {
  const telegram = new FakeTelegram(), problems = [];
  const bot = new Bot({ sql: openStorage(), walks: {}, timetable, openSocket: broker.openSocket, fetch: telegram.fetch, secrets: { TELEGRAM_BOT_TOKEN: 'token' }, log: text => problems.push(text) });
  const cycle = () => during(bot.update().then(() => bot.work()).catch(error => problems.push(error.message)));
  const run = async until => {
    while (nextCycle(Date.now()) < until) {
      await pass(nextCycle(Date.now()) - Date.now(), 500);
      await cycle();
    }
  };
  return { bot, telegram, cycle, run, problems };
}
const isSignal = text => text.includes('⏰ Відкрий о'); // the greeting has a green mark too

test('шлях ціни перед подією: вже пройшла в її бік – шанс нижчий, ішла проти – вищий, дзеркально для обох боків', () => {
  const minutes = (moves, step = 0.01) => { // the price swings by a step up and down, then goes its way
    let c = 100;
    return Array.from({ length: WAY_CANDLES }, (_, i) => { c += i % 2 ? step : -step; const k = i - (WAY_CANDLES - moves.length); if (k >= 0) c += moves[k]; return { t: i * MINUTE, c, o: c }; });
  };
  const up = wayOf(minutes([0.05, 0.05, 0.05]), 1), down = wayOf(minutes([-0.05, -0.05, -0.05]), 1);
  assert.ok(up < -0.02 && up > -0.24, `${up}`);
  assert.ok(down > 0.02 && Math.abs(up + down) < 0.01, `${down}`);
  assert.equal(wayOf(minutes([0.05, 0.05, 0.05]), -1), -up);
  assert.ok(Math.abs(wayOf(minutes(Array(WAY_CANDLES).fill(1), 0), 1)) <= 4 * (0.019 + 0.017 + 0.023) + 1e-9, 'найбільша поправка обмежена');
  for (const still of [[], minutes([], 0)]) assert.equal(wayOf(still, 1), 0, 'без свічок чи без руху шанс не змінюється');
  assert.equal(afterWay(0.7, 0).toFixed(6), '0.700000');
  assert.ok(afterWay(0.6, up) < 0.6 && afterWay(0.6, up) > 0.54);
});

test('про подію бот попереджає за п’ять хвилин, з найкращою парою, а потім каже результат', async () => {
  const broker = new FakeBroker({ pairs: { USDCHF: 60, CHFJPY: 85, EURUSD_otc: 90 } });
  broker.shift = (t, symbol) => (symbol === 'CHFJPY' ? -Math.min(0.1, Math.max(0, t - EVENT) / MINUTE * 0.05) : 0);
  const { bot, telegram, cycle, run } = start(broker, daily);
  await cycle();
  telegram.write('/start');
  await run(EVENT - 6 * MINUTE);
  assert.ok(!telegram.texts.some(isSignal), 'зарано');
  await run(EVENT - 4 * MINUTE);
  const text = telegram.texts.find(isSignal) ?? '';
  assert.match(text, /^🟢 <b>CHFJPY<\/b> · [67]\d%\n⬇️ <b>ВНИЗ<\/b>\n⏱ <b>2 хвилини<\/b>\n⏰ Відкрий о <b>14:10:00<\/b>, за 5 хвилин$/, 'обидві пари майже однаково надійні, але тут виплата значно вища'); // Kyiv
  telegram.press('🔍 Чому');
  await pass(500);
  assert.match(telegram.last.text, /Щодня в будні о цій порі пара найчастіше йде вниз: так було 4\d\d з 602 разів, за останні 60 – 4\d з 60\. Банки фіксують курс\./);
  assert.match(telegram.last.text, /так само ходять: USDCHF ⬆️[^]+«Flag»[^]+рівно о <b>14:12<\/b>[^]+тривалість – 2 хвилини – і натисни рівно о 14:10:00/);
  const isIt = said => /^🟢 <b>CHFJPY<\/b>/.test(said), now = () => telegram.texts.find(isIt).split('\n')[3];
  await run(EVENT - MINUTE + 5000);
  assert.equal(now(), '⏰ Відкрий о <b>14:10:00</b>, за 1 хвилину', 'відлік іде в тому самому повідомленні');
  await run(EVENT + 5000);
  assert.equal(now(), '⏰ Відкрий зараз, до <b>14:10:20</b>', 'рух за годинником пробачає кілька секунд');
  assert.match(JSON.stringify(telegram.messages.get([...telegram.messages].find(([, { text: said }]) => isIt(said))[0]).buttons), /Чому/, 'кнопка лишається й після відліку');
  await run(EVENT + 4 * MINUTE);
  assert.equal(now(), '⌛️ Час минув, не відкривай');
  assert.equal(telegram.texts.filter(isIt).length, 1, 'одна подія – один сигнал');
  assert.equal(telegram.last.text, '✅ Плюс · CHFJPY ⬇️');
  assert.equal(bot.journal.stats('clock').wins, 1);
  telegram.write('📅 Розклад');
  await pass(500);
  assert.match(telegram.last.text, /Щодня в будні<\/b>\n14:10 ⬆️ USDCHF, 2 хвилини – 68%/);
});

test('подія раз на тиждень: свій день, свій розділ у розкладі', async () => {
  const weekly = { ...daily, clock: { until: daily.clock.until, events: [{ zone: 'Europe/Berlin', on: 3, at: '13:10', minutes: 2, pairs: { USDCHF: [1, 70, 8, 52, 8] } }] } };
  assert.deepEqual(utc(weekly.clock.events[0], WEDNESDAY - 5 * DAY, 15), ['01-06T12:10', '01-13T12:10']);
  const { telegram, cycle, run } = start(new FakeBroker({ pairs: { USDCHF: 60, EURUSD_otc: 90 } }), weekly);
  await cycle();
  telegram.write('/start');
  await pass(500);
  telegram.write('📅 Розклад');
  await pass(500);
  assert.match(telegram.last.text, /<b>Щосереди<\/b>\n14:10 ⬆️ USDCHF, 2 хвилини – 7\d%/);
  assert.doesNotMatch(telegram.last.text, /Щодня/);
  await run(EVENT - 4 * MINUTE);
  assert.match(telegram.texts.find(isSignal), /^🟢 <b>USDCHF<\/b> · 7\d%\n⬆️ <b>ВГОРУ<\/b>/);
  telegram.press('🔍 Чому');
  await pass(500);
  assert.match(telegram.last.text, /70 з 78 разів/);
});

test('дні розрахунків у Японії: 5, 10, 15, 20, 25 число й кінець місяця, а якщо вихідний – робочий день перед ними', async () => {
  const payday = { ...daily, clock: { until: daily.clock.until, events: [{ zone: 'Asia/Tokyo', on: 'paydays', at: '21:10', minutes: 2, pairs: { USDCHF: [-1, 80, 20, 48, 12] } }] } };
  assert.deepEqual(utc(payday.clock.events[0], Date.UTC(2027, 0, 1), 34), ['01-05T12:10', '01-08T12:10', '01-15T12:10', '01-20T12:10', '01-25T12:10', '01-29T12:10']);
  assert.deepEqual(utc(payday.clock.events[0], Date.UTC(2026, 3, 28), 10), ['04-30T12:10', '05-01T12:10'], '3–6 травня в Японії вихідні');
  const { telegram, cycle, run } = start(new FakeBroker({ pairs: { USDCHF: 60, EURUSD_otc: 90 } }), payday);
  await cycle();
  telegram.write('/start');
  await pass(500);
  telegram.write('📅 Розклад');
  await pass(500);
  assert.match(telegram.last.text, /<b>У дні розрахунків у Японії \(пт, 08\.01\)<\/b>\n14:10 ⬇️ USDCHF, 2 хвилини – 7\d%/);
  await run(EVENT + 4 * MINUTE);
  assert.ok(!telegram.texts.some(isSignal), 'сьогодні середа, 6 січня');
});

const ABSENT = { 'ще закрита': { hours: { CHFJPY: { active: false, opensAt: EVENT + 10 * MINUTE } } }, 'стоїть на місці': { frozen: symbol => symbol === 'CHFJPY' } };
for (const [why, problem] of Object.entries(ABSENT)) {
  test(`пара, яка ${why}, у події участі не бере`, async () => {
    const { telegram, cycle, run } = start(Object.assign(new FakeBroker({ pairs: { USDCHF: 60, CHFJPY: 85, EURUSD_otc: 90 } }), problem), daily);
    await cycle();
    telegram.write('/start');
    await run(EVENT - 4 * MINUTE);
    const text = telegram.texts.find(isSignal);
    assert.match(text, /^🟢 <b>USDCHF<\/b> · \d\d%\n⬆️ <b>ВГОРУ<\/b>/, 'у CHFJPY виплата краща, але торгувати нею не можна');
    assert.doesNotMatch(text, /CHFJPY/);
  });
}

test('новина: угода вниз за хвилину до неї, угода вгору одразу після, обидва результати', async () => {
  const broker = new FakeBroker({ pairs: { EURCHF: 80, AUDCHF: 60, EURUSD_otc: 90 } });
  broker.shift = (t, symbol) => (symbol.endsWith('CHF') ? -0.05 * Math.max(0, 1 - Math.abs(t - NEWS_AT) / MINUTE) : 0); // sinks for a minute, then comes back
  const { bot, telegram, cycle, run } = start(broker, news);
  await cycle();
  telegram.write('/start');
  await pass(500);
  telegram.write('📅 Розклад');
  await pass(500);
  assert.match(telegram.last.text, /Біля новин, на 1 хвилину<\/b>\nср, 06\.01: 14:11 ⬇️ EURCHF 8\d%, 14:12 ⬆️ AUDCHF 7\d%\n {3}<i>рішення банку; звіт банку<\/i>/);
  assert.match(JSON.stringify(describe(bot.analyst.events(Date.now(), NEWS_AT + 1)[0])), /остання хвилина перед новинами.+рішення банку/, 'так про неї дізнається Gemini');
  await run(NEWS_AT - 6.5 * MINUTE);
  assert.ok(!telegram.texts.some(isSignal), 'зарано');
  await run(NEWS_AT - 5.5 * MINUTE);
  const [before, after] = telegram.texts.filter(isSignal); // both at once
  assert.match(before, /^🟢 <b>EURCHF<\/b> · 8\d%\n⬇️ <b>ВНИЗ<\/b>\n⏱ <b>1 хвилина<\/b>\n⏰ Відкрий о <b>14:11:00<\/b>, за 5 хвилин$/);
  assert.match(after, /^🟢 <b>AUDCHF<\/b> · 7\d%\n⬆️ <b>ВГОРУ<\/b>\n⏱ <b>1 хвилина<\/b>\n⏰ Відкрий о <b>14:12:00<\/b>, за 6 хвилин$/);
  telegram.press('🔍 Чому'); // of the last message, the one about the minute after the news
  await pass(500);
  assert.match(telegram.last.text, /📰 О 14:12 вийде: рішення банку; звіт банку\.\nЩойно новина вийшла.+: так було \d\d з \d\d разів, а якщо запізнитися на 5 секунд – \d\d з \d\d\./);
  const openings = () => telegram.texts.filter(text => /^🟢 <b>(EURCHF|AUDCHF)<\/b>/.test(text)).map(text => text.split('\n')[3]);
  await run(NEWS_AT - MINUTE + 5000);
  assert.deepEqual(openings(), ['⏰ Відкрий зараз, до <b>14:11:40</b>', '⏰ Відкрий о <b>14:12:00</b>, за 1 хвилину'], 'закриття в точну мить пробачає спізнення');
  await run(NEWS_AT + MINUTE);
  assert.deepEqual(openings(), ['⌛️ Час минув, не відкривай', '⏰ Відкрий зараз, до <b>14:12:05</b>']);
  await run(NEWS_AT + 4 * MINUTE);
  assert.equal(openings().length, 2);
  assert.deepEqual(telegram.texts.filter(text => text.startsWith('✅ Плюс')), ['✅ Плюс · EURCHF ⬇️', '✅ Плюс · AUDCHF ⬆️']);
  assert.equal(bot.journal.stats('news').wins, 2);
  telegram.write('📊 Статистика');
  await pass(500);
  assert.match(telegram.last.text, /Біля новин: <b>2 з 2<\/b> у плюс/);
});

test('зранку бот надсилає розклад і нагадує, що календар новин закінчується', async () => {
  mock.timers.reset();
  startClock(Date.UTC(2027, 0, 6, 5, 58, 20)); // 7:58 in Kyiv
  const { telegram, cycle, run } = start(new FakeBroker({ pairs: { EURCHF: 80, AUDCHF: 60, EURUSD_otc: 90 } }), news);
  await cycle();
  telegram.write('/start');
  await run(Date.UTC(2027, 0, 6, 6, 3));
  const mornings = telegram.texts.filter(text => text.startsWith('☀️'));
  assert.equal(mornings.length, 1);
  assert.match(mornings[0], /14:11 ⬇️ EURCHF[^]+Мій календар новин закінчується чт, 07\.01\. Попроси ШІ/);
});

test('біля новини графік справжньої пари нічого не каже: технічних сигналів на ній немає', async () => {
  const pairs = { EURCHF: 80, AUDCHF: 80, EURUSD_otc: 90, GBPUSD_otc: 90 };
  for (const [timetable, expected] of [[{ ...news, releases: {} }, true], [news, false]]) {
    const { bot, cycle } = start(new FakeBroker({ pairs }), timetable);
    for (let i = 0; i < 3; i++) await cycle();
    const found = await during(bot.analyst.technical());
    assert.ok(found.some(({ asset }) => asset.otc));
    assert.equal(found.some(({ asset }) => !asset.otc), expected);
    bot.stop();
  }
});

test('кнопка «Сигнал» перед самою подією радить саме її', async () => {
  const { telegram, cycle } = start(new FakeBroker({ pairs: { USDCHF: 80, EURUSD_otc: 90 } }), daily);
  await cycle();
  telegram.write('/start');
  await pass(500);
  telegram.write('📈 Сигнал');
  await pass(3000);
  assert.match(telegram.last.text, /^🟢 <b>USDCHF<\/b> · \d\d%\n⬆️ <b>ВГОРУ<\/b>\n⏱ .+\n⏰ Відкрий о <b>14:10:00<\/b>/);
  telegram.write('usd/chf');
  await pass(3000);
  assert.match(telegram.last.text, /Щодня в будні о 14:10 ⬆️ на 2 хвилини – 68%/);
});

test('подія, слабша за поріг, сама не приходить, але на прохання вона краща за технічний сигнал', async () => {
  const weak = { ...daily, clock: { ...daily.clock, events: [{ ...daily.clock.events[0], pairs: { USDCHF: [1, 350, 250, 35, 25] } }] } };
  const { telegram, cycle, run } = start(new FakeBroker({ pairs: { USDCHF: 90, EURUSD_otc: 90 } }), weak);
  await cycle();
  telegram.write('/start');
  await run(EVENT - 2 * MINUTE);
  assert.ok(!telegram.texts.some(isSignal));
  telegram.write('📈 Сигнал');
  await pass(3000);
  assert.match(telegram.last.text, /^🟡 <b>USDCHF<\/b> · 56%\n⬆️ <b>ВГОРУ<\/b>\n⏱ .+\n⏰ Відкрий о <b>14:10:00<\/b>/);
});

test('бот сам дізнається, чим закінчилися події, і це змінює шанс', async () => {
  const broker = new FakeBroker({ pairs: { USDCHF: 60, CHFJPY: 85, EURUSD_otc: 90 } });
  broker.shift = (t, symbol) => (symbol.includes('CHF') ? (t % DAY) / MINUTE * 0.01 : 0); // both pairs rise all day long
  const { bot, cycle } = start(broker, daily);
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

test('новини, які вже минули, бот теж перевіряє: вчасний вхід і запізнілий окремо', async () => {
  const broker = new FakeBroker({ pairs: { EURCHF: 80, AUDCHF: 60, EURUSD_otc: 90 } });
  broker.shift = t => 0.05 * Math.max(-5, Math.min(5, (t - (NEWS_AT - DAY)) / MINUTE)); // ten minutes of steady rise around yesterday's news
  const { bot, cycle } = start(broker, news);
  const record = () => bot.clock.moments(NEWS_AT - 2 * MINUTE, NEWS_AT + 1).map(({ phase, pairs: [pair] }) => [phase, pair.wins, pair.losses, pair.lateWins, pair.lateLosses]);
  await cycle();
  assert.deepEqual(record(), [['before', 89, 2, 76, 16], ['after', 77, 14, 71, 21]]);
});
