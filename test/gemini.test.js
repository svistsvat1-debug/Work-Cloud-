import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { Advisor } from '../src/ai/advisor.js';
import { Gemini, rankModels } from '../src/ai/gemini.js';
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
  return { asked, gemini: new Gemini({ key: 'key', fetch }) };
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
  const advisor = answer => new Advisor(google(() => text(JSON.stringify(answer))).gemini);
  const good = { choice: 1, verdict: 'обережно', reason: 'Бо так', risk: 'Усе' };
  assert.deepEqual(await during(advisor(good).choose([candidate, candidate])), good);
  assert.equal(await during(advisor({ ...good, choice: 5 }).choose([candidate, candidate])), null);
  assert.equal(await during(advisor({ ...good, verdict: 'купуй усе' }).choose([candidate, candidate])), null);
  assert.equal(await new Advisor(new Gemini({ key: undefined })).choose([candidate]), null);
});
