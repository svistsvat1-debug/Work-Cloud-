// The buttons that choose how long an option lasts, and what an update tells the owner.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openStorage } from '../cli/sqlite.js';
import { Memory } from '../src/analysis/memory.js';
import { Bot } from '../src/bot.js';
import { FakeBroker, during, pass, startClock } from './fake-broker.js';
import { FakeTelegram, OWNER } from './fake-telegram.js';

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
const WEDNESDAY = Date.UTC(2027, 0, 6, 12, 0, 20);
const QUIET = { habits: { trees: [], pairs: {} }, clock: { until: 0, events: [] }, news: { until: 0, groups: {} } };

beforeEach(() => startClock(WEDNESDAY));
afterEach(() => mock.timers.reset());

function start({ broker, sql = openStorage(), telegram = new FakeTelegram(), timetable = QUIET, ...options }) {
  const bot = new Bot({ ...options, sql, walks: {}, timetable, openSocket: broker.openSocket, fetch: telegram.fetch, secrets: { TELEGRAM_BOT_TOKEN: 'token' } });
  const cycle = () => during(bot.update().then(() => bot.work()));
  return { bot, telegram, cycle };
}

test('кожен режим дає угоду своєї тривалості, турбо – лише на OTC', async () => {
  const { bot, telegram, cycle } = start({ broker: new FakeBroker({ pairs: { EURUSD_otc: 92, GBPUSD_otc: 90, EURGBP: 95 } }) });
  for (let i = 0; i < 2; i++) await cycle();
  telegram.write('/start');
  await pass(500);
  const MODES = [['🚀 Турбо 15–30 с', 15, 30], ['⚡️ Скальпінг 1–5 хв', 60, 300], ['⏱ Короткі 5–30 хв', 300, 1800], ['🕰 Довгі 1–4 год', 2700, 14_400], ['📈 Сигнал', 60, 300]];
  for (const [button, from, to] of MODES) {
    const before = bot.journal.last(1)[0]?.id ?? 0;
    telegram.write(button);
    await pass(12_000);
    const [signal] = bot.journal.last(1), lasts = (signal?.closes - signal?.t) / 1000;
    if (!(signal?.id > before)) { assert.match(telegram.last.text, /не показує сетапу на такий час/); continue; }
    assert.ok(lasts >= from && lasts <= to, `${button}: ${lasts} с`);
    assert.equal(signal.kind, to === 30 ? 'turbo' : 'technical');
    if (signal.kind === 'turbo') {
      assert.match(signal.symbol, /_otc$/, 'на справжній парі угод коротших за хвилину немає, хоч виплата там найвища');
      assert.match(telegram.last.text, /^🚀 <b>.+<\/b> · \d\d%\n.+\n⏱ <b>(15|30) секунд<\/b>$/);
    }
    assert.match(JSON.stringify(telegram.last.buttons), /Чому.+Інший сигнал/);
  }
  assert.ok(bot.journal.last(9).length >= 3, 'хоч у трьох режимах щось знайшлося');
});

test('оновлення: про нові кнопки власник дізнається один раз, нові люди – з привітання', async () => {
  const broker = new FakeBroker({ pairs: { EURUSD_otc: 92 } }), sql = openStorage(), telegram = new FakeTelegram();
  new Memory({ sql }).remember('owner', { id: OWNER, chat: OWNER, since: WEDNESDAY - DAY }); // the owner of a bot that knew nothing of versions
  const old = start({ broker, sql, telegram });
  for (let i = 0; i < 2; i++) await old.cycle();
  const news = () => telegram.texts.filter(text => text.startsWith('🆕')).length;
  assert.equal(news(), 1);
  old.bot.stop();
  await start({ broker, sql, telegram }).cycle();
  assert.equal(news(), 1);

  const fresh = start({ broker });
  await fresh.cycle();
  fresh.telegram.write('/start');
  await pass(500);
  await fresh.cycle();
  assert.ok(fresh.telegram.texts.every(text => !text.startsWith('🆕')));
});

test('сторінки «Розбір мінусів» і «Рейтинг»', async () => {
  const { bot, telegram, cycle } = start({ broker: new FakeBroker({ pairs: { EURUSD_otc: 92 } }) });
  await cycle();
  telegram.write('/start');
  await pass(500);
  for (const price of [0.5, 0.5, 0.5, 1.5]) bot.journal.add({ kind: 'technical', asset: { symbol: 'EURUSD_otc', payout: 90 }, side: 1, expiry: 60, chance: 0.5, price, details: { agree: [{ id: 'pinBar' }], against: [] } });
  await pass(2 * MINUTE, 1000);
  await cycle();
  assert.deepEqual(telegram.texts.filter(text => text.includes('EURUSD')).sort(), ['✅ Плюс · EURUSD OTC ⬆️', '✅ Плюс · EURUSD OTC ⬆️', '✅ Плюс · EURUSD OTC ⬆️', '❌ Мінус · EURUSD OTC ⬆️'], 'лише результат, без висновків');
  telegram.write('📊 Статистика');
  await pass(500);
  assert.match(telegram.last.text, /⚪️ Технічні: <b>3 з 4<\/b> у плюс/);
  await pass(2 * MINUTE, 1000);
  await cycle();
  telegram.press('Розбір мінусів');
  await pass(500);
  assert.match(telegram.last.text, /Розбір мінусів за 30 днів: 1<\/b>\n\n[^]+– 1\n[^]+висновків не роблю[^]+на всіх свічках усіх пар/);
  telegram.press('Рейтинг');
  await pass(500);
  assert.match(telegram.last.text, /🏆 [^]+<b>Справжній ринок<\/b>\n1\. .+ – 5\d,\d%\n[^]+<b>OTC<\/b>\n1\. .+ – 5\d,\d%/);
});

test('угода на справжньому ринку не триває до новини або через неї', async () => {
  const release = { zone: 'Europe/London', at: '12:40', news: { 'рішення банку': ['2027-01-06'] } };
  const timetable = { ...QUIET, releases: { bank: release }, news: { until: 0, groups: { bank: { before: { usual: 0.6, pairs: { EURGBP: [30, 15, 35, 10, 25, 20] } } } } } };
  const broker = new FakeBroker({ pairs: { XAUUSD: 80, XAGUSD: 80, EURUSD_otc: 92, GBPUSD_otc: 90 } });
  broker.hours = { XAUUSD: { long: true }, XAGUSD: { long: true } };
  const markets = async (bot, options) => [...new Set((await during(bot.analyst.technical(options))).map(({ asset }) => (asset.otc ? 'OTC' : 'справжній')))].sort();
  for (const [releases, expected] of [[{}, ['OTC', 'справжній']], [timetable.releases, ['OTC']]]) {
    const { bot, cycle } = start({ broker, timetable: { ...timetable, releases } });
    for (let i = 0; i < 2; i++) await cycle();
    assert.deepEqual(await markets(bot, { to: 1800 }), ['OTC', 'справжній']);
    assert.deepEqual(await markets(bot, { from: 2700 }), expected, 'новина за 40 хвилин: на OTC вона не впливає');
    bot.stop();
  }
});

test('AI розбирає три найкращі пари окремо: першою йде та, де вона згодна; бот пам’ятає її думку й рахує, чи вона мала рацію', async () => {
  const seen = [];
  let third;
  const run = async (model, { messages: [, { content }] }) => {
    const pairs = content.split('ПАРА ').slice(1).map(part => JSON.parse(part.slice(part.indexOf('{'))));
    if (pairs.length) seen.push(pairs.map(({ пара }) => пара)); // the first question of all is only whether it works
    return { choices: [{ message: { content: JSON.stringify({ pairs: pairs.map((_, i) => ({ number: i + 1, direction: i < 2 ? 'не бачу' : third.side > 0 ? 'вгору' : 'вниз', confidence: 10, entry: i === 2 ? 'добра' : 'погана', reason: '<b>видно</b>' })) }) } }] };
  };
  const pairs = Object.fromEntries(['EURUSD', 'GBPUSD', 'EURGBP', 'AUDUSD', 'USDJPY'].map(name => [`${name}_otc`, 92]));
  const { bot, telegram, cycle } = start({ broker: new FakeBroker({ pairs }), ai: { run }, keysLink: () => 'https://bot.example/keys#code' });
  for (let i = 0; i < 2; i++) await cycle();
  telegram.write('/start');
  await pass(500);
  [,, third] = await bot.analyst.technical({ minPayout: 70, from: 60, to: 300 });
  telegram.write('📈 Сигнал');
  await pass(12_000);
  const [signal] = bot.journal.last(1);
  assert.equal(seen[0].length, 3);
  assert.equal(signal.symbol, third.asset.symbol);
  assert.equal(signal.details.minds[0].name, 'Cloudflare');
  telegram.press('🔍 Чому');
  await pass(500);
  assert.match(telegram.last.text, /AI дивилась на ті самі графіки окремо:<\/b>\n🤖 <b>Cloudflare<\/b> .+&lt;b&gt;видно/);

  telegram.write('⚙️ Налаштування');
  await pass(500);
  assert.match(JSON.stringify(telegram.last.buttons), /🤖 AI: Cloudflare/);
  telegram.press('🔑 Ключі');
  await pass(500);
  assert.equal(telegram.last.buttons[0][0].url, 'https://bot.example/keys#code');
  assert.doesNotMatch(telegram.last.text, /code/);
});
