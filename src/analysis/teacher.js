// The daily lesson: goes through the candles of the last day, finds every setup that appeared on any pair,
// and tells the memory how each of them ended. Done pair by pair, a few every minute, so it never delays a signal.

import { toSeries } from './series.js';
import { Chart } from './chart.js';
import { FRAMES, learn } from './technical.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LESSON_HOUR = 20; // UTC: the last hour when the real pairs are still open and can be studied too
const PAIRS_AT_ONCE = 6;
const CANDLES = 1000; // before the lesson's own day, so that every setup sees the history it needs

export class Teacher {
  #feed; #recorder; #memory; #now; #log;
  #lesson = null; // { since, until, left, results }

  constructor({ feed, recorder, memory, now = Date.now, log = () => {} }) {
    this.#feed = feed;
    this.#recorder = recorder;
    this.#memory = memory;
    this.#now = now;
    this.#log = log;
  }

  /** Called every minute: does the next part of a lesson that is due. */
  async step() {
    this.#lesson ??= this.#begin();
    if (!this.#lesson) return;
    const { since, until, left, results } = this.#lesson;
    for (const asset of left.splice(0, PAIRS_AT_ONCE)) {
      try {
        await this.#study(asset, since, until, results);
      } catch (error) {
        this.#log(`Урок без ${asset.symbol}: ${error.message}`);
      }
    }
    if (left.length) return;
    this.#memory.learn([...results.values()], until);
    this.#lesson = null;
    const seen = [...results.values()].reduce((sum, { wins, losses }) => sum + wins + losses, 0);
    this.#log(`Урок за добу закінчено: перевірено входів – ${seen}`);
  }

  #begin() {
    const until = Math.floor((this.#now() - LESSON_HOUR * HOUR) / DAY) * DAY + LESSON_HOUR * HOUR; // the last moment when a lesson was due
    const learned = this.#memory.learnedUntil ?? until - DAY;
    if (learned >= until) return null;
    const pairs = this.#feed.active();
    // A new bot first has to load its candles in the background: asking for them here would hold up every signal.
    const left = pairs.filter(({ symbol }) => FRAMES.every(({ periodS }) => this.#recorder.atHand(symbol, periodS) >= CANDLES));
    return left.length > pairs.length * 0.8 ? { since: Math.max(learned, until - 2 * DAY), until, left, results: new Map() } : null;
  }

  async #study(asset, since, until, results) {
    await this.#feed.refresh(asset.symbol); // otherwise every timeframe would ask the broker for the same last minutes
    const market = asset.otc ? 'otc' : 'real';
    for (const frame of FRAMES) {
      const { closed } = await this.#recorder.candles(asset.symbol, frame.periodS, CANDLES + (until - since) / DAY * (frame.periodS === 60 ? 1440 : 0));
      if (closed.length < 400) continue;
      learn(new Chart(toSeries(closed)), frame, { since, until }, (setup, horizon, wins, losses) => {
        const key = `${setup} ${market} ${frame.periodS} ${horizon}`;
        const sum = results.get(key) ?? { setup, market, periodS: frame.periodS, horizon, wins: 0, losses: 0 };
        sum.wins += wins;
        sum.losses += losses;
        results.set(key, sum);
      });
    }
  }
}
