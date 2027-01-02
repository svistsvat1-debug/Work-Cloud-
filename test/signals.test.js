// The whole bot from the broker to Telegram: a strong signal, the return, the result, the buttons.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { Bot } from '../src/bot.js';
import { nextCycle } from '../src/quotes/recorder.js';
import { FakeBroker, during, pass, startClock } from './fake-broker.js';
import { FakeTelegram } from './fake-telegram.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const WEDNESDAY = Date.UTC(2027, 0, 6, 12, 0, 20);
const PAIRS = { CHFJPY_otc: 92, CHFJPY: 51, EURUSD_otc: 90 };

beforeEach(() => startClock(WEDNESDAY));
afterEach(() => mock.timers.reset());

/** An OTC pair that has been walking on its own for 11.6 days, 10% above the real price, and returns at `returnsAt`. */
function lateWalk(returnsAt) {
  const broker = new FakeBroker({ pairs: { ...PAIRS } });
  broker.shift = (t, symbol) => (symbol === 'CHFJPY_otc' && t < returnsAt ? 0.1 : 0);
  const walks = { CHFJPY_otc: [WEDNESDAY - 11.6 * DAY, 1, 0, 0.002, WEDNESDAY - HOUR, 1.1] };
  return { broker, walks };
}

function start({ broker, walks = {}, sql = openStorage(), secrets = {}, telegram = new FakeTelegram() }) {
  const problems = [];
  const bot = new Bot({ sql, walks, timetable: { habits: { trees: [], pairs: {} }, clock: { until: 0, events: [] }, news: { until: 0, groups: {} } }, openSocket: broker.openSocket, fetch: telegram.fetch, secrets: { TELEGRAM_BOT_TOKEN: 'token', ...secrets }, log: text => problems.push(text) });
  const cycle = () => during(bot.update().then(() => bot.work()).catch(error => problems.push(error.message)));
  const run = async until => {
    while (nextCycle(Date.now()) < until) {
      await pass(nextCycle(Date.now()) - Date.now(), 500);
      await cycle();
    }
  };
  return { bot, telegram, problems, cycle, run };
}

test('сильний сигнал приходить сам, повернення видно одразу, результат – у момент закриття', async () => {
  const returnsAt = WEDNESDAY + 90 * MINUTE;
  const { telegram, cycle, run, bot, problems } = start(lateWalk(returnsAt));
  await cycle();
  telegram.write('/start');
  await run(WEDNESDAY + 10 * MINUTE);
  const signal = [...telegram.messages].find(([, { text }]) => text.includes('🟢 <b>CHFJPY OTC'));
  assert.ok(signal, telegram.texts.join('\n---\n'));
  const [id, { text }] = signal;
  assert.equal(text, '🟢 <b>CHFJPY OTC</b> · 70%\n⬇️ <b>ВНИЗ</b>\n⏱ <b>4 години</b>'); // four of the last 9.6 hours: a return comes with 42%, otherwise it is a coin
  assert.deepEqual(telegram.pictures, [], 'графік – лише на прохання');
  telegram.press('🔍 Чому');
  await pass(500);
  assert.match(telegram.last.text, /^🔍 <b>CHFJPY OTC ⬇️<\/b>, 14:0\d\n\nПара вже 11,6 дня не поверталась до справжньої ціни: тут 1,100\d\d, на ринку (0,99|1,00)\d\d\d\.[^]+Шанс, що стрибне назад за цей час, – 4\d%\. Якщо ні, угода 50 на 50\.[^]+💰 Виплата \d\d%: у нулі від \d\d,\d%, тут 70%\./);
  assert.equal(telegram.last.replyTo, id);
  const sentAt = bot.journal.last(1)[0].t;
  assert.deepEqual(telegram.pictures.map(({ replyTo }) => replyTo), [id], 'до розбору – графік');
  assert.match(telegram.pictures[0].caption, /<b>H1<\/b>\. Червоний пунктир – ціна входу, жовтий – ціна на справжньому ринку/);

  await run(returnsAt + 2 * MINUTE);
  const note = telegram.last;
  assert.match(note.text, /⚡️ CHFJPY OTC щойно повернулась/);
  assert.equal(note.replyTo, id);

  await run(sentAt + 4 * HOUR - MINUTE);
  assert.equal(telegram.last, note, 'доки угода відкрита, нових сигналів на цю пару немає');
  await run(sentAt + 4 * HOUR + 2 * MINUTE);
  assert.equal(telegram.last.text, '✅ Плюс · CHFJPY OTC ⬇️');
  assert.equal(telegram.last.replyTo, id);
  assert.deepEqual(bot.journal.open(), []);
  assert.equal(bot.journal.stats('return').wins, 1);
  assert.deepEqual(problems.filter(problem => !/повернення до ринкової|Урок за добу/.test(problem)), []);
});

test('низька виплата: бот чекає на кращу й каже про це в розкладі', async () => {
  const late = lateWalk(Infinity);
  late.broker.setPayout('CHFJPY_otc', 55);
  const { telegram, cycle, run } = start(late);
  await cycle();
  telegram.write('/start');
  await run(WEDNESDAY + 10 * MINUTE);
  assert.ok(!telegram.texts.some(text => text.includes('🟢 <b>CHFJPY')), 'за 55% угода вигідна, але через пів години може бути значно вигідніша');
  telegram.write('📅 Розклад');
  await pass(500);
  assert.match(telegram.last.text, /зараз ⬇️ CHFJPY OTC – 7\d%, виплата 55% – чекаю на кращу/);
  late.broker.setPayout('CHFJPY_otc', 88);
  await run(WEDNESDAY + 12 * MINUTE);
  assert.match(telegram.texts.find(text => text.includes('🟢 <b>CHFJPY')) ?? '', /⬇️ <b>ВНИЗ<\/b>/);
  telegram.press('🔍 Чому');
  await pass(500);
  assert.match(telegram.last.text, /Виплата 88%/);
});

test('сильні сигнали виграють значно рідше, ніж обіцяно: бот попереджає, але не щоразу', async () => {
  const { bot, telegram, cycle, run } = start({ broker: new FakeBroker({ pairs: PAIRS }) });
  await cycle();
  telegram.write('/start');
  await pass(500);
  const add = (count, price, kind = 'clock') => { for (let i = 0; i < count; i++) bot.journal.add({ kind, asset: { symbol: 'EURUSD_otc', payout: 90 }, side: 1, expiry: 60, chance: 0.7, price }); };
  const warnings = () => telegram.texts.filter(text => text.startsWith('⚠️'));
  add(4, 0.5); // the price is about 1: these win
  add(7, 1.5); // and these lose
  add(20, 1.5, 'technical'); // promised nothing
  await run(WEDNESDAY + 4 * MINUTE);
  assert.deepEqual(warnings(), [], '11 сигналів ще нічого не доводять');
  add(1, 1.5);
  await run(WEDNESDAY + 7 * MINUTE);
  add(1, 1.5);
  await run(WEDNESDAY + 10 * MINUTE);
  assert.equal(warnings().length, 1);
  assert.match(warnings()[0], /За годинником<\/b>: за 30 днів у плюс 4 з 12, а я обіцяв близько 8\./);
});

test('бот відповідає лише власнику: тому, хто перший натиснув Start', async () => {
  const sql = openStorage();
  const broker = new FakeBroker({ pairs: PAIRS });
  const first = start({ broker, sql });
  await first.cycle();
  first.telegram.write('/stats', 99); // a stranger before the owner: only /start makes an owner
  await pass(500);
  assert.equal(first.telegram.messages.size, 0);
  first.telegram.write('/start');
  await pass(500);
  assert.match(first.telegram.texts[0], /Торговий бот-сигнальщик/);
  const seen = first.telegram.messages.size;
  first.telegram.write('/start', 99);
  first.telegram.write('📈 Сигнал', 99);
  await pass(500);
  assert.equal(first.telegram.messages.size, seen);
  first.bot.stop();

  const again = start({ broker, sql }); // after a restart the bot still knows its owner and what it has read
  await again.cycle();
  again.telegram.write('/stats', 99);
  again.telegram.write('/stats');
  await pass(60_000);
  assert.equal(again.telegram.messages.size, 0, 'номери повідомлень, які бот уже бачив, не читаються вдруге');
});

test('кнопки: час, налаштування, правила; вибір переживає перезапуск', async () => {
  const sql = openStorage();
  const broker = new FakeBroker({ pairs: PAIRS });
  const { bot, telegram, cycle } = start({ broker, sql });
  await cycle();
  const say = async text => { telegram.write(text); await pass(500); };
  const press = async label => { telegram.press(label); await pass(500); };
  await say('/start');
  await press('Лондон 12:0');
  assert.match(telegram.last.text, /Налаштування/);
  assert.match(JSON.stringify(telegram.last.buttons), /Лондон, 12:0/);
  await press('Автосигнали: увімкнено');
  assert.match(JSON.stringify(telegram.last.buttons), /Автосигнали: вимкнено/);
  await press('Сильні – від 60%, ≈30 на тиждень');
  assert.match(JSON.stringify(telegram.last.buttons), /від 65%/);

  await say('📚 Правила');
  await press('🏦 Smart Money');
  await press('Імбаланс (FVG)');
  assert.match(telegram.last.text, /M5: OTC/);
  await press('‹ Назад');
  await press('‹ До бази знань');
  await press('💰 Гроші');
  await press('Виплата вирішує');
  assert.match(telegram.last.text, /52,1%/);
  await press('‹ Назад');
  assert.match(telegram.last.text, /Гроші/, 'назад – до свого розділу');
  await press('‹ До бази знань');
  await press('🪃 Бумеранг');
  assert.match(telegram.last.text, /Будні, 08:00–20:45/, 'години – за обраним годинником, зараз це Лондон');

  await say('💱 Пари');
  assert.match(telegram.last.text, /92%  CHFJPY OTC/);
  await say('📅 Розклад');
  await say('📊 Статистика');
  assert.match(telegram.last.text, /ще немає закритих/);
  await say('що робити?');
  assert.match(telegram.last.text, /потрібна AI: .+🔑 Ключі/);
  bot.stop();
  assert.equal(start({ broker, sql }).bot.memory.recall('settings').minChance, 0.65);
});

test('про сигнал попросили одразу після запуску: він приходить сам, щойно є свічки', async () => {
  const broker = new FakeBroker({ pairs: PAIRS });
  broker.ignores = ({ period }) => period > 1; // ticks arrive, candles do not
  const { telegram, cycle, run } = start({ broker });
  await cycle();
  telegram.write('/start');
  await pass(500);
  telegram.write('📈 Сигнал');
  await pass(500);
  const { last } = telegram;
  assert.match(last.text, /Сигнал пришлю сам/);
  await run(WEDNESDAY + 2 * MINUTE);
  assert.match(last.text, /Сигнал пришлю сам/);
  broker.ignores = () => false;
  await run(WEDNESDAY + 5 * MINUTE);
  assert.match(last.text, /⚪️ <b>|не показує сетапу/);
  assert.equal(telegram.last, last, 'відповідь у тому самому повідомленні');
});

test('кнопка «Сигнал» завжди відповідає, розбір пари працює', async () => {
  const walks = { CHFJPY_otc: [WEDNESDAY - 9 * DAY, 1, 0, 0.002, WEDNESDAY - HOUR, 1.1] }; // its time will come on Friday
  const { telegram, cycle, run, bot } = start({ broker: lateWalk(Infinity).broker, walks });
  await cycle();
  telegram.write('/start');
  await run(WEDNESDAY + 5 * MINUTE);
  telegram.write('📈 Сигнал');
  await pass(5000);
  const answer = telegram.last;
  assert.match(answer.text, /^⚪️ <b>\w+ OTC<\/b> · \d\d%\n(⬆️ <b>ВГОРУ|⬇️ <b>ВНИЗ)<\/b>\n⏱ <b>[\d\p{L} ]+<\/b>\n🧭 Структура \d+ зі 100$/u);
  assert.equal(bot.journal.open().length, 1);
  telegram.press('🔍 Чому');
  await pass(500);
  const steps = ['1️⃣ <b>Картина', '2️⃣ <b>Місце', '3️⃣ <b>Вхід', '4️⃣ <b>Шлях', '5️⃣ <b>Інструменти', '⏳ <b>Час: ', '💰 Виплата 9'].map(step => telegram.last.text.indexOf(step));
  assert.ok(steps[0] > 0 && steps.every((at, i) => !i || at > steps[i - 1]), `розбір іде кроками трейдера:\n${telegram.last.text}`);
  assert.match(telegram.last.text, /у нулі від 52,\d%, тут ≈\d\d%, лише для демо\./);
  telegram.write('eur/usd');
  await pass(5000);
  assert.match(telegram.last.text, /💱 <b>EURUSD OTC<\/b>/);
  assert.match(telegram.last.text, /Тренд: M1/);
});

test('пара за назвою: у вихідні – OTC; кнопки показують її графік на різних таймфреймах', async () => {
  const broker = new FakeBroker({ pairs: { EURUSD: 80, EURUSD_otc: 90 } });
  broker.hours = { EURUSD: { active: false, opensAt: WEDNESDAY + DAY } };
  const { telegram, cycle } = start({ broker });
  await cycle();
  telegram.write('/start');
  await pass(500);
  telegram.write('eurusd');
  await pass(5000);
  assert.match(telegram.last.text, /💱 <b>EURUSD OTC<\/b>/);
  const before = telegram.pictures.length, [id] = [...telegram.messages].at(-1);
  for (const frame of ['M1', 'H4']) { telegram.press(frame); await pass(5000); }
  assert.deepEqual(telegram.pictures.slice(before).map(({ caption, replyTo }) => [caption.match(/<b>(\w+)/)[1], replyTo]), [['M1', id], ['H4', id]]);
  assert.match(telegram.pictures.at(-1).caption, /Пунктир – ціна зараз/);
  telegram.refuse = method => (method === 'sendPhoto' ? { error_code: 500, description: 'Internal Server Error' } : null);
  telegram.press('M15');
  await pass(5000);
  assert.match(telegram.last.text, /графік зараз не вийшов/);
});

test('Telegram не приймає картинку: сигнал усе одно є, і власника ніхто не турбує', async () => {
  const telegram = new FakeTelegram(), { broker, walks } = lateWalk(Infinity);
  telegram.refuse = method => (method === 'sendPhoto' ? { error_code: 400, description: 'Bad Request: IMAGE_PROCESS_FAILED' } : null);
  const { bot, cycle, problems } = start({ broker, walks, telegram });
  await cycle();
  telegram.write('/start');
  await pass(500);
  await cycle();
  assert.ok(telegram.texts.some(text => text.includes('🟢 <b>CHFJPY OTC')));
  telegram.press('🔍 Чому');
  await pass(500);
  assert.ok(telegram.calls.includes('sendPhoto'));
  assert.ok(telegram.texts.some(text => text.includes('не поверталась до справжньої ціни')), 'розбір без графіка теж є');
  assert.equal(bot.journal.open().length, 1);
  assert.ok(!telegram.texts.some(text => text.includes('😕')));
  assert.ok(problems.some(problem => problem.includes('IMAGE_PROCESS_FAILED')));
});

test('бота вимикали: власник дізнається, коли саме, а після короткого перезапуску тиша', async () => {
  const { broker } = lateWalk(Infinity), sql = openStorage(), telegram = new FakeTelegram();
  const first = start({ broker, sql, telegram });
  await first.cycle();
  telegram.write('/start');
  await first.run(Date.now() + 3 * MINUTE);
  first.bot.stop();
  const before = telegram.texts.length;
  await pass(4 * MINUTE, 30_000);
  const second = start({ broker, sql, telegram });
  await second.cycle();
  assert.equal(telegram.texts.length, before);
  second.bot.stop();
  await pass(Date.UTC(2027, 0, 7, 0, 3) - Date.now(), 10 * MINUTE);
  await start({ broker, sql, telegram }).cycle();
  const text = telegram.texts.find(said => said.includes('вимкнено'));
  assert.match(text, /^⏸ Мене було вимкнено: ср, 06\.01, 14:0\d – 02:03\. Сигналів .*безплатний денний ліміт Cloudflare.* о 02:00\.$/);
});

test('немає котировок: власник дізнається про це раз, а потім – що все гаразд', async () => {
  const broker = new FakeBroker({ pairs: PAIRS });
  const { telegram, cycle, run } = start({ broker });
  await cycle();
  telegram.write('/start');
  await pass(500);
  const before = telegram.messages.size;
  broker.online = false;
  broker.sockets.forEach(socket => socket.close());
  await run(WEDNESDAY + 25 * MINUTE);
  assert.equal(telegram.messages.size, before + 1);
  assert.match(telegram.last.text, /немає котировок/);
  broker.online = true;
  await run(WEDNESDAY + 30 * MINUTE);
  assert.match(telegram.last.text, /Котировки знову є/);
});

test('неправильний токен: бот працює далі й пояснює причину', async () => {
  const telegram = new FakeTelegram();
  telegram.refuse = () => ({ error_code: 401, description: 'Unauthorized' });
  const { bot, cycle } = start({ broker: new FakeBroker({ pairs: PAIRS }), telegram });
  await cycle();
  assert.match(bot.problems().telegram, /токен більше не діє/);
  assert.match(bot.problems().ai, /ще немає ключа/);
  assert.equal(bot.feed.active().length, 3);
});
