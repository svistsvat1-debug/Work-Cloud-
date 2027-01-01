// Gemini as a second analyst. The bot works without it; with a key it chooses a model by itself and changes it
// when the free quota of one is used up.

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NEVER = 8.64e15;

export class Gemini {
  /** What went wrong last time, or null. */
  problem = null;

  #key; #fetch; #now; #log;
  #models = null; // { at, names }: the best first
  #rest = new Map(); // model -> the time until it must not be asked again
  #used = { day: null, count: 0, model: null };

  constructor({ key, fetch = globalThis.fetch, now = Date.now, log = () => {} }) {
    this.#key = key;
    this.#fetch = (...request) => fetch(...request);
    this.#now = now;
    this.#log = log;
  }

  get on() { return Boolean(this.#key); }

  /** The model that answered last and how many answers there were today (the quota is counted by days of California). */
  get usage() { return { model: this.#used.model, today: this.#used.day === pacificDay(this.#now()) ? this.#used.count : 0 }; }

  /**
   * Asks the best model that is available now.
   * @param {{ system: string, prompt: string, schema?: object, timeoutMs?: number }} request schema: the shape of the answer, in JSON Schema
   * @returns {Promise<any>} the parsed answer, or plain text without a schema
   */
  async ask({ system, prompt, schema, timeoutMs = 25_000 }) {
    if (!this.on) throw new Error('немає ключа Gemini');
    const deadline = this.#now() + timeoutMs;
    try {
      let last = new Error('усі моделі Gemini зараз відпочивають: безплатний ліміт вичерпано');
      for (const model of await this.#available()) {
        const left = deadline - this.#now();
        if (left < 3000) break;
        try {
          const answer = await this.#generate(model, { system, prompt, schema }, left);
          this.#count(model);
          this.problem = null;
          return answer;
        } catch (error) {
          last = error;
          if (error.fatal) throw error;
          this.#log(`Gemini, ${model}: ${error.message}`);
        }
      }
      throw last;
    } catch (error) {
      this.problem = error.message;
      throw error;
    }
  }

  async #generate(model, { system, prompt, schema }, timeoutMs) {
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        maxOutputTokens: 4096, temperature: 0.3,
        ...(version(model) >= 3 ? { thinkingConfig: { thinkingLevel: 'LOW' } } : {}),
        ...(schema ? { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } } : {}),
      },
    };
    let answer;
    try {
      answer = await this.#request(`models/${model}:generateContent`, body, timeoutMs);
    } catch (error) {
      if (error.status !== 400 || error.fatal) throw this.#note(model, error);
      // A model that does not know one of the options: ask it in the plainest way, which every model understands.
      body.generationConfig = { maxOutputTokens: 4096, ...(schema ? { responseMimeType: 'application/json' } : {}) };
      if (schema) body.systemInstruction.parts.push({ text: `Відповідай лише JSON за такою схемою: ${JSON.stringify(schema)}` });
      answer = await this.#request(`models/${model}:generateContent`, body, timeoutMs).catch(again => { throw this.#note(model, again); });
    }
    const [candidate] = answer.candidates ?? [];
    const text = (candidate?.content?.parts ?? []).filter(part => !part.thought).map(part => part.text ?? '').join('').trim();
    if (!text) throw new Error(`порожня відповідь (${candidate?.finishReason ?? answer.promptFeedback?.blockReason ?? 'без причини'})`);
    if (!schema) return text;
    try {
      return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      throw new Error('відповідь не у форматі JSON');
    }
  }

  /** Decides for how long the model must rest after an error. */
  #note(model, error) {
    const now = this.#now();
    if (error.status === 404) this.#rest.set(model, now + 7 * DAY);
    else if (error.status === 429) this.#rest.set(model, error.daily ? nextPacificDay(now) : now + (error.retryMs ?? MINUTE));
    else if (error.status >= 500) this.#rest.set(model, now + MINUTE);
    return error;
  }

  /** Models that may be asked now, the best first. */
  async #available() {
    const now = this.#now();
    if (!this.#models || now - this.#models.at > DAY) {
      const { models = [] } = await this.#request('models?pageSize=1000', null, 10_000);
      this.#models = { at: now, names: rankModels(models) };
      if (!this.#models.names.length) throw new Error('ключ Gemini не має жодної потрібної моделі');
    }
    return this.#models.names.filter(name => !(this.#rest.get(name) > now));
  }

  async #request(path, body, timeoutMs) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const response = await this.#fetch(`${BASE}/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-goog-api-key': this.#key, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: abort.signal,
      });
      const answer = await response.json();
      if (!answer.error) return answer;
      throw refusal(answer.error);
    } catch (error) {
      if (error.status) throw error;
      throw new Error(abort.signal.aborted ? 'немає відповіді' : error.message);
    } finally {
      clearTimeout(timer);
    }
  }

  #count(model) {
    const day = pacificDay(this.#now());
    this.#used = { day, model, count: this.#used.day === day ? this.#used.count + 1 : 1 };
  }
}

/** The error of a refused request: `fatal` when another model would not help either. */
function refusal({ code, message, status, details = [] }) {
  const of = type => details.find(detail => detail['@type']?.endsWith(type));
  const badKey = of('ErrorInfo')?.reason === 'API_KEY_INVALID' || code === 401 || code === 403;
  const error = new Error(badKey ? 'Google не приймає ключ: перевір секрет GEMINI_API_KEY'
    : /location is not supported/i.test(message) ? 'Gemini недоступний з країни, де працює сервер бота' : message);
  const violations = of('QuotaFailure')?.violations ?? [];
  return Object.assign(error, {
    status: code ?? status,
    fatal: badKey || /location is not supported/i.test(message),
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
const pacificDay = t => pacific.format(Math.min(t, NEVER));
/** The quota of a day is renewed at midnight in California. */
function nextPacificDay(now) {
  const today = pacificDay(now);
  let next = Math.ceil(now / (15 * MINUTE)) * 15 * MINUTE;
  while (pacificDay(next) === today) next += 15 * MINUTE;
  return next;
}
