// The page where the owner pastes the keys: who may do it, what is kept and what it answers.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openStorage } from '../cli/sqlite.js';
import { Keys } from '../src/keys.js';

const CODE = 'c0de'.repeat(8), TOKEN = `123456789:${'A'.repeat(35)}`, KEY = `AIza${'x'.repeat(35)}`;
const MODELS = { models: [{ name: 'models/gemini-3.7-flash', supportedGenerationMethods: ['generateContent'] }] };
const ANSWER = { candidates: [{ content: { parts: [{ text: 'готово' }] } }] };
const BAD_KEY = { error: { code: 400, message: 'API key not valid', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }] } };

function open({ sql = openStorage(), env = { SETUP_CODE: CODE }, now, telegram = { ok: true, result: { username: 'my_signal_bot' } }, models = MODELS, answer = ANSWER } = {}) {
  const asked = [];
  const fetch = async url => {
    asked.push(url);
    const reply = url.includes('api.telegram.org') ? telegram : url.includes('generateContent') ? answer : models;
    if (reply instanceof Error) throw reply;
    return { json: async () => reply };
  };
  return { keys: new Keys({ sql, env, fetch, now }), asked, sql };
}

test('ключі приймаються лише за таємним посиланням', async () => {
  const { keys, asked } = open();
  for (const code of ['', undefined, CODE.slice(1), `${CODE.slice(1)}x`]) assert.equal(await keys.save({ code, TELEGRAM_BOT_TOKEN: TOKEN }), null);
  const closed = open({ env: {} });
  for (const code of ['', undefined, 'undefined']) assert.equal(await closed.keys.save({ code, TELEGRAM_BOT_TOKEN: TOKEN }), null, 'без SETUP_CODE сторінка вимкнена');
  assert.deepEqual(asked, []);
  assert.equal(keys.secrets.TELEGRAM_BOT_TOKEN, undefined);
});

test('робочі ключі зберігаються й переживають перезапуск; вставлений сильніший за секрет Cloudflare', async () => {
  const { keys, sql } = open();
  const answers = await keys.save({ code: CODE, TELEGRAM_BOT_TOKEN: ` ${TOKEN}\n`, GEMINI_API_KEY: KEY });
  assert.deepEqual(answers.TELEGRAM_BOT_TOKEN, { saved: true, text: 'Бот @my_signal_bot працює. Відкрий його й натисни Start.', link: 'https://t.me/my_signal_bot' });
  assert.match(answers.GEMINI_API_KEY.text, /ключ працює. Модель: gemini-3.7-flash/);
  const { secrets } = open({ sql, env: { TELEGRAM_BOT_TOKEN: 'старий', TELEGRAM_OWNER_ID: '7' } }).keys;
  assert.deepEqual(secrets, { TELEGRAM_BOT_TOKEN: TOKEN, GEMINI_API_KEY: KEY, TELEGRAM_OWNER_ID: '7' });
  assert.deepEqual(await open({ sql }).keys.save({ code: CODE, TELEGRAM_BOT_TOKEN: '', GEMINI_API_KEY: ' ' }), {}, 'порожні поля нічого не змінюють');
});

test('неправильний ключ не зберігається, і причина зрозуміла', async () => {
  const { keys, asked } = open({ telegram: { ok: false, error_code: 401, description: 'Unauthorized' }, models: BAD_KEY });
  const answers = await keys.save({ code: CODE, TELEGRAM_BOT_TOKEN: TOKEN, GEMINI_API_KEY: KEY });
  assert.match(answers.TELEGRAM_BOT_TOKEN.text, /не той токен/);
  assert.match(answers.GEMINI_API_KEY.text, /не прийняв цей ключ/);
  const before = asked.length;
  await keys.save({ code: CODE, TELEGRAM_BOT_TOKEN: '123456789:AAE/../sendMessage', GEMINI_API_KEY: 'мій ключ' });
  assert.equal(asked.length, before, 'те, що не схоже на ключ, нікуди не надсилається');
  assert.deepEqual(keys.secrets, { SETUP_CODE: CODE });
});

test('перевірити не вийшло: ключ збережено, бот спробує сам', async () => {
  const { keys } = open({ telegram: new Error('мережа'), answer: { error: { code: 503, message: 'The model is overloaded' } } });
  const answers = await keys.save({ code: CODE, TELEGRAM_BOT_TOKEN: TOKEN, GEMINI_API_KEY: KEY });
  assert.ok(answers.TELEGRAM_BOT_TOKEN.saved && answers.GEMINI_API_KEY.saved);
  assert.match(answers.GEMINI_API_KEY.text, /зараз не відповів: The model is overloaded/);
  assert.equal(keys.secrets.TELEGRAM_BOT_TOKEN, TOKEN);
});

test('посилання з бота: діє чверть години й лише останнє; адреса бота пам’ятається', async () => {
  let t = 0;
  const { keys, sql } = open({ env: {}, now: () => t });
  const old = keys.invite(), code = keys.invite();
  assert.match(code, /^[0-9a-f]{32}$/);
  assert.equal(await keys.save({ code: old, TELEGRAM_BOT_TOKEN: TOKEN }), null);
  assert.ok((await keys.save({ code, TELEGRAM_BOT_TOKEN: TOKEN })).TELEGRAM_BOT_TOKEN.saved);
  t = 16 * 60_000;
  assert.equal(await keys.save({ code, TELEGRAM_BOT_TOKEN: TOKEN }), null);
  assert.equal(keys.home, null);
  keys.home = 'https://bot.example';
  assert.equal(open({ sql }).keys.home, 'https://bot.example');
});
