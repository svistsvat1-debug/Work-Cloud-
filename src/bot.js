// The whole bot, put together: quotes, analysis, memory, Telegram and the minds of AI around one minute cycle.
// It runs the same way in the cloud (src/worker.js), on a computer (cli/bot.js) and in the tests.

import { Advisor } from './ai/advisor.js';
import { byKey, openModels } from './ai/chat.js';
import { gemini } from './ai/gemini.js';
import { Mind } from './ai/mind.js';
import { Analyst } from './analysis/analyst.js';
import { ClockWatch } from './analysis/clock.js';
import { Experience } from './analysis/experience.js';
import { Journal } from './analysis/journal.js';
import { Memory } from './analysis/memory.js';
import { ReturnWatch } from './analysis/returns.js';
import { WALKS } from './analysis/seed.js';
import { Teacher } from './analysis/teacher.js';
import { MEASURED } from './knowledge/measured.js';
import { RECOIL } from './knowledge/recoil.js';
import { Archive } from './quotes/archive.js';
import { QuoteFeed } from './quotes/feed.js';
import { Recorder } from './quotes/recorder.js';
import { Telegram } from './telegram/api.js';
import { SignalBot } from './telegram/bot.js';

const DAY = 86_400_000;

export class Bot {
  feed; recorder; archive; returns; clock; journal; memory; experience; analyst;
  #teacher; #telegram; #advisor;
  #checked = false; // whether the minds have been asked since the start
  #talk = null; // the Telegram side; null without a token

  /**
   * @param {object} options
   * @param {{ exec: Function }} options.sql storage of a Durable Object, or the same over node:sqlite (cli/sqlite.js)
   * @param {{ TELEGRAM_BOT_TOKEN?: string, TELEGRAM_OWNER_ID?: string, GEMINI_API_KEY?: string, DEEPSEEK_API_KEY?: string }} [options.secrets]
   * @param {{ run: Function }} [options.ai] Workers AI, where the bot runs on Cloudflare
   * @param {() => string | null} [options.keysLink] makes a new link to the page where the owner pastes the keys
   * @param {Record<string, number[]>} [options.walks] see src/analysis/seed.js
   * @param {{ clock?: object, news?: object, releases?: object }} [options.timetable] in place of what ClockWatch knows from src/knowledge/
   * @param {{ pairs: object, trees: any[] }} [options.recoil] the model of src/knowledge/recoil.js
   */
  constructor({ sql, openSocket, secrets = {}, ai, keysLink, walks = WALKS, measured = MEASURED, timetable = {}, recoil = RECOIL, onAssets = () => {}, onTicks, fetch = globalThis.fetch, now = Date.now, log = () => {} }) {
    const common = { now, log };
    this.archive = new Archive(sql);
    this.feed = new QuoteFeed({ ...common, openSocket, onTicks, onAssets: assets => { this.recorder.savePayouts(assets); onAssets(assets); } });
    this.recorder = new Recorder({ ...common, feed: this.feed, archive: this.archive });
    this.memory = new Memory({ sql, measured });
    this.journal = new Journal({ sql, recorder: this.recorder, now });
    this.experience = new Experience({ memory: this.memory, past: () => this.journal.last(1000) });
    this.returns = new ReturnWatch({ ...common, sql, feed: this.feed, recorder: this.recorder, seed: walks });
    this.clock = new ClockWatch({ sql, feed: this.feed, now, ...timetable });
    this.analyst = new Analyst({ feed: this.feed, recorder: this.recorder, returns: this.returns, clock: this.clock, memory: this.memory, experience: this.experience, model: recoil, now });
    this.#teacher = new Teacher({ ...common, feed: this.feed, recorder: this.recorder, memory: this.memory });
    this.#advisor = new Advisor([
      gemini({ key: secrets.GEMINI_API_KEY?.trim(), fetch }), byKey({ key: secrets.DEEPSEEK_API_KEY?.trim(), fetch }), openModels({ ai, spent: this.#neurons(now) }),
    ].map(door => new Mind({ ...common, door })));
    const token = secrets.TELEGRAM_BOT_TOKEN?.trim();
    if (!token) return;
    this.#telegram = new Telegram({ ...common, token, fetch, offset: { load: () => this.memory.recall('telegram'), save: offset => this.memory.remember('telegram', offset) } });
    this.#talk = new SignalBot({
      ...common, telegram: this.#telegram, advisor: this.#advisor, ownerId: secrets.TELEGRAM_OWNER_ID?.trim(), keysLink,
      analyst: this.analyst, returns: this.returns, journal: this.journal, memory: this.memory, experience: this.experience, feed: this.feed,
    });
  }

  /** What the free models of Cloudflare have cost today: it must survive a restart. */
  #neurons(now) {
    const today = () => Math.floor(now() / DAY), get = () => { const spent = this.memory.recall('neurons'); return spent?.day === today() ? spent.sum : 0; };
    return { get, add: neurons => this.memory.remember('neurons', { day: today(), sum: get() + neurons }) };
  }

  /** The urgent part of every minute: fresh quotes, then whatever they mean for the owner. */
  async update() {
    this.#talk?.listen(); // first of all, because the owner should be answered even when there are no quotes
    try {
      await this.recorder.update();
      this.returns.update();
    } catch (error) {
      await this.#talk?.trouble(error.message).catch(() => {});
      throw error;
    }
    await this.#talk?.minute();
  }

  /** The rest of the minute: downloads what is missing, stores what is finished, learns. */
  async work() {
    await this.recorder.record(async limit => {
      const spent = await this.returns.catchUp(limit);
      return spent + await this.clock.catchUp(limit - spent);
    });
    await this.#talk?.loaded();
    if (this.#talk && !this.#checked) { this.#checked = true; await this.#advisor.check(); }
    if (this.#talk) await this.analyst.prepare(this.#talk.settings.minPayout);
    await this.#teacher.step();
  }

  /** What the page shows about the parts that need a key: null when all is well, otherwise what is wrong. */
  problems() {
    return {
      telegram: this.#talk ? this.#telegram.problem : 'ще немає токена',
      ai: this.#advisor.on ? this.#advisor.problem : 'ще немає ключа', minds: this.#advisor.state,
    };
  }

  stop() {
    this.#telegram?.stop();
    this.feed.stop();
  }
}
