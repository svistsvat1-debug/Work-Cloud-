// The door to Gemini: free for everybody who has a key.

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const LONGEST = 4096; // tokens of an answer

/** @returns {import('./mind.js').Door | null} null without a key */
export function gemini({ key, fetch = globalThis.fetch }) {
  if (!key) return null;
  const request = async (path, body, signal) => {
    const response = await fetch(`${BASE}/${path}`, {
      method: body ? 'POST' : 'GET', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal,
    });
    const answer = await response.json();
    if (answer.error) throw refusal(answer.error);
    return answer;
  };
  return {
    name: 'Gemini',
    dayOf: pacificDay, // the free quota of a day is renewed at midnight in California
    list: async () => rankModels((await request('models?pageSize=1000')).models ?? []),
    async send(model, { system, prompt, schema }, signal) {
      const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: LONGEST, temperature: 0.3,
          ...(version(model) >= 3 ? { thinkingConfig: { thinkingLevel: 'LOW' } } : {}),
          ...(schema ? { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } } : {}),
        },
      };
      const answer = await request(`models/${model}:generateContent`, body, signal).catch(error => {
        if (error.status !== 400 || error.fatal) throw error;
        // A model that does not know one of the options: ask it in the plainest way, which every model understands.
        body.generationConfig = { maxOutputTokens: LONGEST, ...(schema ? { responseMimeType: 'application/json' } : {}) };
        if (schema) body.systemInstruction.parts.push({ text: inJson(schema) });
        return request(`models/${model}:generateContent`, body, signal);
      });
      const [candidate] = answer.candidates ?? [];
      const text = (candidate?.content?.parts ?? []).filter(part => !part.thought).map(part => part.text ?? '').join('');
      if (!text.trim()) throw new Error(`порожня відповідь (${candidate?.finishReason ?? answer.promptFeedback?.blockReason ?? 'без причини'})`);
      return text;
    },
  };
}

/** For a model that cannot be told the shape of the answer in any other way. */
export const inJson = schema => `Відповідай лише JSON за такою схемою, без жодного слова навколо: ${JSON.stringify(schema)}`;

/** The error of a refused request. */
function refusal({ code, message, status, details = [] }) {
  const of = type => details.find(detail => detail['@type']?.endsWith(type));
  const badKey = of('ErrorInfo')?.reason === 'API_KEY_INVALID' || code === 401 || code === 403;
  const badPlace = /location is not supported/i.test(message);
  const violations = of('QuotaFailure')?.violations ?? [];
  return Object.assign(new Error(badKey ? 'Google не приймає ключ, потрібен новий' : badPlace ? 'Gemini недоступний з країни, де працює сервер бота' : message), {
    status: code ?? status, badKey, fatal: badKey || badPlace,
    daily: violations.some(({ quotaId = '' }) => /PerDay/i.test(quotaId)),
    retryMs: parseFloat(of('RetryInfo')?.retryDelay) * 1000 || null,
  });
}

const version = name => Number(name.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);

/** Text models with a free quota: the newest Flash first, then the newest Flash-Lite, which may be asked far more often. */
export function rankModels(models) {
  const known = models
    .filter(({ supportedGenerationMethods = [] }) => supportedGenerationMethods.includes('generateContent'))
    .map(({ name }) => name.replace(/^models\//, ''))
    .filter(name => /^gemini-\d+(\.\d+)?-flash(-lite)?(-preview[\w-]*)?$/.test(name));
  const order = name => (name.includes('-lite') ? 0 : 1000) + (name.includes('preview') ? 0 : 100) + version(name);
  const sorted = known.sort((a, b) => order(b) - order(a));
  const best = sorted.filter(name => !name.includes('-lite')).slice(0, 3), light = sorted.filter(name => name.includes('-lite')).slice(0, 3);
  return [...best, ...light];
}

const pacific = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', dateStyle: 'short' });
const pacificDay = t => pacific.format(t);
