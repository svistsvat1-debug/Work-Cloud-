// The doors to all who speak the common language of «chat completions»: DeepSeek, OpenRouter and Groq by the owner's key,
// and the open models that Cloudflare gives every account for free, without any key.

import { inJson } from './gemini.js';

const MOST = 40; // questions a day by the owner's key: DeepSeek costs money, the others count
const LONGEST = 3000; // tokens of an answer together with the thoughts

/** Whose a key is can be seen from its beginning. `wanted`: which models to take from their list, the best first. */
const PROVIDERS = [
  { begins: 'sk-or-', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', wanted: [/deepseek.*:free$/, /gpt-oss-120b:free$/, /:free$/] },
  { begins: 'gsk_', name: 'Groq', base: 'https://api.groq.com/openai/v1', wanted: [/deepseek/, /gpt-oss-120b/, /qwen|llama.*70b/] },
  { begins: 'sk-', name: 'DeepSeek', base: 'https://api.deepseek.com', wanted: [/flash|chat/] },
];

/** @returns {import('./mind.js').Door | null} null without a key that it knows */
export function byKey({ key, fetch = globalThis.fetch }) {
  const provider = PROVIDERS.find(({ begins }) => key?.startsWith(begins));
  if (!provider) return null;
  const { name, base, wanted } = provider;
  const request = async (path, body, signal) => {
    const response = await fetch(`${base}/${path}`, {
      method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal,
    });
    const answer = await response.json();
    if (response.status >= 400 || answer.error) throw refusal(name, response, answer.error);
    return answer;
  };
  return {
    name, most: MOST,
    async list() {
      const names = (await request('models')).data.map(({ id }) => id).sort().reverse(); // a newer version comes later in the alphabet
      return [...new Set(wanted.flatMap(kind => names.filter(id => kind.test(id))))].slice(0, 4);
    },
    async send(model, question, signal) {
      const body = { model, ...inWords(question), reasoning_effort: 'low' };
      return textOf(await request('chat/completions', body, signal).catch(error => {
        if (error.status !== 400) throw error;
        delete body.reasoning_effort; // not every model can think less
        return request('chat/completions', body, signal);
      }));
    },
  };
}

function refusal(name, { status, headers }, { message = `код ${status}` } = {}) {
  const badKey = status === 401, poor = status === 402;
  return Object.assign(new Error(badKey ? `${name} не приймає ключ, потрібен новий` : poor ? `на рахунку ${name} закінчились гроші` : message), {
    status, badKey, fatal: badKey || poor, daily: /per.?day|daily/i.test(message), retryMs: Number(headers?.get('retry-after')) * 1000 || null,
  });
}

/** The free models of Cloudflare, the best first. `cost`: what a million tokens costs in its «neurons», read and written. */
const OPEN = [
  { model: '@cf/openai/gpt-oss-120b', cost: [31_818, 68_182], options: { reasoning_effort: 'low' } },
  { model: '@cf/google/gemma-4-26b-a4b-it', cost: [9_091, 27_273], options: { chat_template_kwargs: { enable_thinking: false } } },
  { model: '@cf/zai-org/glm-4.7-flash', cost: [5_500, 36_400], options: { chat_template_kwargs: { enable_thinking: false } } },
];
const NEURONS = 5000; // a day: half of what an account gets, the other half is for the owner's other programs
const TYPICAL = [7000, 700]; // tokens of a question and of its answer
const SHARE = 0.1; // of what is left today: a question that costs more goes to a cheaper model

/**
 * @param {{ ai?: { run: Function }, spent: { get: () => number, add: (neurons: number) => void } }} options spent: the neurons of this day
 * @returns {import('./mind.js').Door | null} null where there is no Cloudflare
 */
export function openModels({ ai, spent }) {
  if (!ai) return null;
  const price = ({ cost: [read, written] }, [input, output]) => (read * input + written * output) / 1e6;
  return {
    name: 'Cloudflare', list: () => OPEN.map(({ model }) => model),
    async send(model, question, signal) {
      const known = OPEN.find(one => one.model === model), left = NEURONS - spent.get();
      if (price(known, TYPICAL) > left * SHARE) throw Object.assign(new Error('на сьогодні безплатного замало'), { status: 429, daily: true });
      const answer = await ai.run(model, { ...inWords(question), ...known.options }, { signal }).catch(error => { throw explain(error); });
      const { prompt_tokens: input = TYPICAL[0], completion_tokens: output = TYPICAL[1] } = answer.usage ?? {};
      spent.add(price(known, [input, output]));
      return textOf(answer);
    },
  };
}

/** Errors of Cloudflare carry a number of their own: «5007: No such model …». */
function explain(error) {
  const code = Number(error.message.match(/\b([3-5]\d{3}): /)?.[1]);
  const [status, daily] = { 3036: [429, true], 3040: [429], 5007: [404], 5035: [404], 5018: [404] }[code] ?? [500];
  return Object.assign(new Error(daily ? 'безплатні нейрони Cloudflare на сьогодні скінчились' : error.message), { status, daily, fatal: daily });
}

const inWords = ({ system, prompt, schema }) => ({
  messages: [{ role: 'system', content: schema ? `${system}\n\n${inJson(schema)}` : system }, { role: 'user', content: prompt }], max_tokens: LONGEST, temperature: 0.3,
});
const textOf = ({ choices, response }) => choices?.[0]?.message?.content ?? (typeof response === 'string' ? response : response ? JSON.stringify(response) : '');
