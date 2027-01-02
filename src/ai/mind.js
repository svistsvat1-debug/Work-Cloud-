// A mind the bot can ask: Gemini, DeepSeek or an open model on Cloudflare. A door knows the way to the models of one company
// (gemini.js, chat.js); the mind chooses among them, turns to the next one when a model is silent, overloaded or out of its
// free quota, and counts. The bot works without any mind.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const PATIENCE = 7 * SECOND; // after so long a silence the next model is asked as well, and the first answer wins
const LONGEST_REST = 30 * MINUTE; // for a model that fails again and again

export class Mind {
  /** What went wrong last time, or null. */
  problem = null;

  #door; #now; #log;
  #models = null; // { at, names }: the best first
  #rest = new Map(); // model -> the time until it must not be asked again
  #failures = new Map(); // model -> how many times in a row it has failed
  #used = { day: null, count: 0, model: null };

  /**
   * @param {object} options
   * @param {Door | null} options.door null when there is no key
   *
   * @typedef {object} Door
   * @property {string} name
   * @property {() => string[] | Promise<string[]>} list names of the models, the best first
   * @property {(model: string, request: { system: string, prompt: string, schema?: object }, signal: AbortSignal) => Promise<string>} send
   *   returns the text of the answer. Its errors may have `status` of HTTP, `fatal` (no other model would help either),
   *   `daily` (the quota of the day is over) and `retryMs`
   * @property {(t: number) => string} [dayOf] the day by which the quota is counted; of UTC when it is not given
   * @property {number} [most] questions a day
   */
  constructor({ door, now = Date.now, log = () => {} }) {
    this.#door = door;
    this.#now = now;
    this.#log = log;
  }

  get on() { return Boolean(this.#door); }
  get name() { return this.#door?.name ?? null; }

  /** The model that answered last and how many answers there were today. */
  get usage() { return { model: this.#used.model, today: this.#used.day === this.#day(this.#now()) ? this.#used.count : 0 }; }

  /**
   * Asks the best model that is available now.
   * @param {{ system: string, prompt: string, schema?: object, timeoutMs?: number }} request schema: the shape of the answer, in JSON Schema
   * @returns {Promise<any>} the parsed answer, or plain text without a schema
   */
  async ask({ timeoutMs = 25 * SECOND, ...request }) {
    if (!this.on) throw new Error('немає ключа');
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const answer = await this.#first(await this.#available(), request, abort.signal);
      this.problem = null;
      return answer;
    } catch (error) {
      this.problem = error.message;
      throw error;
    } finally {
      clearTimeout(timer);
      abort.abort(); // whoever is still thinking need not
    }
  }

  /** The first answer: a model that has failed, or is silent for too long, is followed by the next one. */
  #first(models, request, signal) {
    return new Promise((resolve, reject) => {
      let thinking = 0, last = new Error(`усі моделі ${this.name} зараз відпочивають: безплатний ліміт вичерпано`), timer;
      const next = () => {
        clearTimeout(timer);
        const model = signal.aborted ? null : models.shift();
        if (!model) return thinking || reject(last);
        thinking++;
        timer = setTimeout(next, PATIENCE);
        this.#send(model, request, signal).then(answer => {
          clearTimeout(timer);
          resolve(answer);
        }, error => {
          thinking--;
          last = error;
          if (error.fatal) { clearTimeout(timer); reject(error); } else next();
        });
      };
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('немає відповіді')); });
      next();
    });
  }

  async #send(model, request, signal) {
    try {
      const text = (await this.#door.send(model, request, signal))?.trim();
      if (!text) throw new Error('порожня відповідь');
      const answer = request.schema ? parse(text) : text;
      this.#failures.delete(model);
      this.#count(model);
      return answer;
    } catch (error) {
      this.#note(model, error);
      if (!signal.aborted) this.#log(`${this.name}, ${model}: ${error.message}`);
      throw error;
    }
  }

  /** Decides for how long the model must rest after an error. */
  #note(model, { status, daily, retryMs }) {
    const now = this.#now(), failures = (this.#failures.get(model) ?? 0) + 1;
    this.#failures.set(model, failures);
    this.#rest.set(model, now + (status === 404 ? 7 * DAY : status === 429 && daily ? this.#untilTomorrow(now) : retryMs ?? Math.min(MINUTE * 2 ** (failures - 1), LONGEST_REST)));
  }

  /** Models that may be asked now, the best first. */
  async #available() {
    const now = this.#now(), { most = Infinity } = this.#door;
    if (this.usage.today >= most) throw new Error(`${this.name}: на сьогодні досить, ${most} запитів`);
    if (!this.#models || now - this.#models.at > DAY) this.#models = { at: now, names: await this.#door.list() };
    if (!this.#models.names.length) throw new Error(`${this.name} не має жодної потрібної моделі`);
    return this.#models.names.filter(name => !(this.#rest.get(name) > now));
  }

  #count(model) {
    const day = this.#day(this.#now());
    this.#used = { day, model, count: this.#used.day === day ? this.#used.count + 1 : 1 };
  }

  #day(t) { return (this.#door?.dayOf ?? dayOfUtc)(t); }

  #untilTomorrow(now) {
    let next = Math.ceil(now / (15 * MINUTE)) * 15 * MINUTE;
    while (this.#day(next) === this.#day(now)) next += 15 * MINUTE;
    return next - now;
  }
}

const dayOfUtc = t => new Date(t).toISOString().slice(0, 10);

/** A model may put its JSON into a frame or say something around it. */
function parse(text) {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    throw new Error('відповідь не у форматі JSON');
  }
}
