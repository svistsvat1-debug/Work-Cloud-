// The whole bot, put together: quotes, analysis, memory, Telegram and Gemini around one minute cycle.
// It runs the same way in the cloud (src/worker.js), on a computer (cli/bot.js) and in the tests.

import { Advisor } from './ai/advisor.js';
import { Gemini } from './ai/gemini.js';
import { Analyst } from './analysis/analyst.js';
import { ClockWatch } from './analysis/clock.js';
import { Experience } from './analysis/experience.js';
import { Journal } from './analysis/journal.js';
import { Memory } from './analysis/memory.js';
import { ReturnWatch } from './analysis/returns.js';
import { WALKS } from './analysis/seed.js';
import { Teacher } from './analysis/teacher.js';
import { MEASURED } from './knowledge/measured.js';
import { Archive } from './quotes/archive.js';
import { QuoteFeed } from './quotes/feed.js';
import { Recorder } from './quotes/recorder.js';
import { Telegram } from './telegram/api.js';
import { SignalBot } from './telegram/bot.js';

export class Bot {
  feed; recorder; archive; returns; clock; journal; memory; experience; analyst;
  #teacher; #telegram; #gemini;
  #talk = null; // the Telegram side; null without a token

  /**
   * @param {object} options
   * @param {{ exec: Function }} options.sql storage of a Durable Object, or the same over node:sqlite (cli/sqlite.js)
   * @param {{ TELEGRAM_BOT_TOKEN?: string, TELEGRAM_OWNER_ID?: string, GEMINI_API_KEY?: string }} [options.secrets]
   * @param {Record<string, number[]>} [options.walks] see src/analysis/seed.js
   * @param {{ clock?: object, news?: object, releases?: object }} [options.timetable] in place of what ClockWatch knows from src/knowledge/
   */
  constructor({ sql, openSocket, secrets = {}, walks = WALKS, measured = MEASURED, timetable = {}, onAssets = () => {}, onTicks, fetch = globalThis.fetch, now = Date.now, log = () => {} }) {
    const common = { now, log };
    this.archive = new Archive(sql);
    this.feed = new QuoteFeed({ ...common, openSocket, onTicks, onAssets: assets => { this.recorder.savePayouts(assets); onAssets(assets); } });
    this.recorder = new Recorder({ ...common, feed: this.feed, archive: this.archive });
    this.memory = new Memory({ sql, measured });
    this.journal = new Journal({ sql, recorder: this.recorder, now });
    this.experience = new Experience({ memory: this.memory, past: () => this.journal.last(1000) });
    this.returns = new ReturnWatch({ ...common, sql, feed: this.feed, recorder: this.recorder, seed: walks });
    this.clock = new ClockWatch({ sql, feed: this.feed, now, ...timetable });
    this.analyst = new Analyst({ feed: this.feed, recorder: this.recorder, returns: this.returns, clock: this.clock, memory: this.memory, experience: this.experience, now });
    this.#teacher = new Teacher({ ...common, feed: this.feed, recorder: this.recorder, memory: this.memory });
    this.#gemini = new Gemini({ ...common, key: secrets.GEMINI_API_KEY?.trim(), fetch });
    const token = secrets.TELEGRAM_BOT_TOKEN?.trim();
    if (!token) return;
    this.#telegram = new Telegram({ ...common, token, fetch, offset: { load: () => this.memory.recall('telegram'), save: offset => this.memory.remember('telegram', offset) } });
    this.#talk = new SignalBot({
      ...common, telegram: this.#telegram, gemini: this.#gemini, advisor: new Advisor(this.#gemini), ownerId: secrets.TELEGRAM_OWNER_ID?.trim(),
      analyst: this.analyst, returns: this.returns, journal: this.journal, memory: this.memory, experience: this.experience, feed: this.feed,
    });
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
    if (this.#talk) await this.analyst.prepare(this.#talk.settings.minPayout);
    await this.#teacher.step();
  }

  /** What the page shows about the parts that need a key: null when all is well, otherwise what is wrong. */
  problems() {
    return {
      telegram: this.#talk ? this.#telegram.problem : 'ще немає токена',
      gemini: this.#gemini.on ? this.#gemini.problem : 'ще немає ключа',
    };
  }

  stop() {
    this.#telegram?.stop();
    this.feed.stop();
  }
}
