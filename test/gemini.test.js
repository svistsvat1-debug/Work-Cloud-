import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { Advisor, support } from '../src/ai/advisor.js';
import { byKey, openModels } from '../src/ai/chat.js';
import { gemini as door, rankModels } from '../src/ai/gemini.js';
import { Mind } from '../src/ai/mind.js';
import { START, during, startClock } from './fake-broker.js';

const HOUR = 3_600_000;

beforeEach(() => startClock());
afterEach(() => mock.timers.reset());

const names = ['gemini-3.5-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite', 'gemini-3.7-flash-image', 'gemini-4.0-pro', 'gemini-3.8-flash-preview-12-2026', 'text-embedding-004', 'gemini-2.5-flash'];
const MODELS = names.map(name => ({ name: `models/${name}`, supportedGenerationMethods: name.includes('embedding') ? ['embedContent'] : ['generateContent', 'countTokens'] }));

/** Google's server: `reply(model, body)` returns an answer or { error }. */
function google(reply) {
  const asked = [];
  const fetch = async (url, { body, headers }) => {
    assert.equal(headers['x-goog-api-key'], 'key');
    assert.ok(!url.includes('key='), 'ключ не має потрапляти в адресу');
    if (url.includes('/models?')) return { json: async () => ({ models: MODELS }) };
    const model = url.match(/models\/([^:]+):generateContent$/)[1];
    asked.push(model);
    return { json: async () => reply(model, JSON.parse(body)) };
  };
  return { asked, gemini: new Mind({ door: door({ key: 'key', fetch }) }) };
}
const text = value => ({ candidates: [{ content: { parts: [{ text: 'думки', thought: true }, { text: value }] }, finishReason: 'STOP' }] });
const limit = quotaId => ({ error: { code: 429, message: 'quota', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '20s' }] } });
const question = { system: 's', prompt: 'p', schema: { type: 'object' } };

test('моделі: спершу найновіша стабільна Flash, потім Flash-Lite; картинки й Pro не потрібні', () => {
  assert.deepEqual(rankModels(MODELS), ['gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite']);
});

test('коли добовий ліміт моделі вичерпано, бот бере іншу й повертається після півночі в Каліфорнії', async () => {
  const { asked, gemini } = google(model => (model === 'gemini-3.7-flash' ? limit('GenerateRequestsPerDayPerProjectPerModel-FreeTier') : text('{"ok":1}')));
  assert.deepEqual(await during(gemini.ask(question)), { ok: 1 });
  assert.deepEqual(await during(gemini.ask(question)), { ok: 1 });
  assert.deepEqual(asked, ['gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-3.5-flash']);
  assert.deepEqual(gemini.usage, { model: 'gemini-3.5-flash', today: 2 });
  mock.timers.setTime(Date.UTC(2027, 0, 2, 8, 1)); // midnight in California is 8:00 UTC in winter
  await during(gemini.ask(question));
  assert.equal(asked[3], 'gemini-3.7-flash');
});

test('хвилинний ліміт – модель відпочиває рівно стільки, скільки просить Google', async () => {
  let busy = true;
  const { asked, gemini } = google(() => (busy ? limit('GenerateRequestsPerMinutePerProjectPerModel-FreeTier') : text('{}')));
  await assert.rejects(during(gemini.ask(question)));
  assert.equal(asked.length, 4);
  await assert.rejects(during(gemini.ask(question)), /відпочивають/);
  assert.equal(asked.length, 4, 'поки ліміт діє, запитів немає');
  busy = false;
  mock.timers.setTime(START + 30_000);
  assert.deepEqual(await during(gemini.ask(question)), {});
  assert.equal(gemini.problem, null);
});

test('неправильний ключ: зрозуміла причина і жодного зайвого запиту', async () => {
  const { asked, gemini } = google(() => ({ error: { code: 400, message: 'API key not valid', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }] } }));
  await assert.rejects(during(gemini.ask(question)), /не приймає ключ/);
  assert.equal(asked.length, 1);
  assert.match(gemini.problem, /не приймає ключ/);
});

test('модель, яка не знає нових параметрів, отримує простіший запит', async () => {
  const { asked, gemini } = google((model, body) => (body.generationConfig.responseFormat ? { error: { code: 400, message: 'Unknown name "responseFormat"' } } : text('```json\n{"ok":2}\n```')));
  assert.deepEqual(await during(gemini.ask(question)), { ok: 2 });
  assert.deepEqual(asked, ['gemini-3.7-flash', 'gemini-3.7-flash']);
});

test('порада: дивна відповідь не потрапляє до власника, без ключа бот мовчки обходиться', async () => {
  const asset = { name: 'EUR/USD OTC', symbol: 'EURUSD_otc', otc: true, payout: 92, digits: 5 };
  const setup = { id: 'fvg', frame: 'M5', side: 1, wins: 10, losses: 9, freshWins: 1, freshLosses: 1 };
  const candidate = { kind: 'technical', asset, expiry: 900, side: 1, chance: 0.5, value: -0.04, view: { trends: [{ name: 'H1', side: 1 }], agree: [setup], against: [] } };
  const advisor = answer => new Advisor([google(() => text(JSON.stringify(answer))).gemini]);
  const good = { verdict: 'обережно', reason: 'Бо так', risk: 'Усе' };
  assert.deepEqual(await during(advisor(good).judge(candidate)), { ...good, name: 'Gemini', model: 'gemini-3.7-flash' });
  assert.equal(await during(advisor({ ...good, verdict: 'купуй усе' }).judge(candidate)), null);
  const nobody = new Advisor([new Mind({ door: door({ key: undefined }) })]);
  assert.equal(nobody.on, false);
  assert.equal(await nobody.judge(candidate), null);
});

const said = content => ({ choices: [{ message: { content } }], usage: { prompt_tokens: 7000, completion_tokens: 700 } });
/** Cloudflare's free models: `reply(model)` returns an answer or throws. */
function cloudflare(reply, sum = 0) {
  const asked = [], spent = { get: () => sum, add: neurons => { sum += neurons; } };
  const run = async (model, body) => { asked.push({ model, ...body }); return reply(model); };
  return { asked, spent, mind: new Mind({ door: openModels({ ai: { run }, spent }) }) };
}

test('безплатні моделі Cloudflare: працюють без ключа, рахують витрачене й не з’їдають усього', async () => {
  const { asked, spent, mind } = cloudflare(() => said('{"ok":1}'));
  assert.deepEqual(await during(mind.ask(question)), { ok: 1 });
  assert.equal(asked[0].model, '@cf/openai/gpt-oss-120b');
  assert.match(asked[0].messages[0].content, /лише JSON/);
  assert.ok(Math.abs(spent.get() - 270) < 1, 'ціна відповіді в нейронах');
  for (let i = 0; i < 60; i++) await during(mind.ask(question)).catch(() => {});
  assert.ok(asked.some(({ model }) => model.includes('gemma')) && asked.some(({ model }) => model.includes('glm')), 'коли лишається менше, думає дешевша модель');
  assert.ok(spent.get() < 5000);
  assert.match(mind.problem, /замало|відпочивають/);
  assert.equal(openModels({ ai: undefined, spent }), null, 'на комп’ютері їх немає');
});

test('безплатне на сьогодні скінчилось – бот більше не питає; модель зникла – питає іншу', async () => {
  const over = cloudflare(() => { throw new Error('3036: you have used up your daily free allocation of 10,000 neurons'); });
  await assert.rejects(during(over.mind.ask(question)), /скінчились/);
  assert.equal(over.asked.length, 1);
  const gone = cloudflare(model => { if (model.includes('gpt-oss')) throw new Error('5007: No such model'); return said('{"ok":3}'); });
  assert.deepEqual(await during(gone.mind.ask(question)), { ok: 3 });
});

test('ключ DeepSeek, Groq чи OpenRouter: бот сам бачить, чий він, і бере потрібну модель', async () => {
  const LISTS = { 'https://api.deepseek.com': ['deepseek-v4.1-pro', 'deepseek-v4.1-flash'], 'https://api.groq.com/openai/v1': ['whisper-large', 'openai/gpt-oss-120b'], 'https://openrouter.ai/api/v1': ['paid/model', 'openai/gpt-oss-120b:free'] };
  const asked = [];
  const fetch = async (url, { headers, body }) => {
    const base = Object.keys(LISTS).find(start => url.startsWith(start));
    assert.match(headers.Authorization, /^Bearer /);
    if (url.endsWith('/models')) return { status: 200, json: async () => ({ data: LISTS[base].map(id => ({ id })) }) };
    asked.push(JSON.parse(body).model);
    return { status: 200, json: async () => said('{}') };
  };
  for (const [key, name] of [[`sk-${'a'.repeat(32)}`, 'DeepSeek'], [`gsk_${'a'.repeat(32)}`, 'Groq'], [`sk-or-v1-${'a'.repeat(32)}`, 'OpenRouter']]) {
    const mind = new Mind({ door: byKey({ key, fetch }) });
    assert.equal(mind.name, name);
    await during(mind.ask(question));
  }
  assert.deepEqual(asked, ['deepseek-v4.1-flash', 'openai/gpt-oss-120b', 'openai/gpt-oss-120b:free']);
  assert.equal(byKey({ key: 'щось інше', fetch }), null);
  const poor = new Mind({ door: byKey({ key: `sk-${'a'.repeat(32)}`, fetch: async url => (url.endsWith('/models') ? fetch(url, { headers: { Authorization: 'Bearer x' } }) : { status: 402, json: async () => ({ error: { message: 'Insufficient Balance' } }) }) }) });
  await assert.rejects(during(poor.ask(question)), /закінчились гроші/);
});

test('кожна AI дивиться на ті самі графіки окремо; хто мовчить чи вигадує, того не чути', async () => {
  const opinion = (number, direction, confidence, entry = 'добра') => ({ number, direction, confidence, entry, reason: 'бо так' });
  const first = google(() => text(JSON.stringify({ pairs: [opinion(1, 'вгору', 8), opinion(2, 'вниз', 30, 'погана'), opinion(3, 'кудись', 5)] })));
  const second = cloudflare(() => said(JSON.stringify({ pairs: [opinion(2, 'не бачу', 2)] }))), silent = cloudflare(() => { throw new Error('3040: out of capacity'); });
  const minds = new Advisor([first.gemini, second.mind, silent.mind]);
  const found = await during(minds.analyse([1, 1, 1].map((side, i) => ({ side, sight: { пара: `P${i}` } })), 7000));
  assert.deepEqual(found.map(list => list.map(({ name, side, confidence, entry }) => [name, side, confidence, entry])), [[['Gemini', 1, 8, true]], [['Gemini', -1, 10, false], ['Cloudflare', 0, 2, true]], []]);
  assert.doesNotMatch(second.asked[0].messages[1].content, /side|напрямок бота/, 'бот не підказує свого напрямку');
  assert.equal(support(found[0], 1), 0.8);
  assert.ok(support(found[1], 1) < -0.5 && support([], 1) === 0);
});
