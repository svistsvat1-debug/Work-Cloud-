// The promises of the strong signals, kept honest: when signals of a kind win more or less often than history had promised,
// the promise moves towards what they really bring. It takes LEAST results to move anything. A single option teaches nothing:
// why one was lost is looked into (review.js), but no rule and no pair gains or loses trust by it. Setups are judged only
// by the daily lesson on all candles of all pairs (teacher.js).

import { isProven } from './analyst.js';

const DAY = 86_400_000;
const HALF = 30 * DAY; // after so long a result weighs half as much: the market changes
const PROMISE = 100; // so many results weigh as much as what had been measured on history
const LEAST = 30;

export class Experience {
  #memory; #state;

  /** @param {{ past?: () => object[] }} options past: signals of the journal, for a bot that had some before it began to learn from them */
  constructor({ memory, past = () => [] }) {
    this.#memory = memory;
    const known = memory.recall('experience');
    this.#state = { at: known?.at ?? 0, kinds: known?.kinds ?? {} }; // of every strong kind: wins, losses and how many wins had been promised
    if (known) return;
    for (const signal of past().filter(({ result }) => result).sort((a, b) => a.closes - b.closes)) this.#learn(signal);
  }

  /** Takes in the result of a signal. */
  learn(signal) {
    if (this.#learn(signal)) this.#memory.remember('experience', this.#state);
  }

  #learn({ kind, chance, details, result, closes }) {
    if (!isProven(kind) || (result !== 'win' && result !== 'loss')) return false;
    this.#fade(closes);
    const row = this.#state.kinds[kind] ??= [0, 0, 0];
    row[result === 'win' ? 0 : 1] += 1;
    row[2] += details.chance ?? chance;
    return true;
  }

  #fade(now) {
    const { at, kinds } = this.#state, rest = at ? 0.5 ** (Math.max(0, now - at) / HALF) : 1;
    for (const row of Object.values(kinds)) row.forEach((x, i) => { row[i] = Math.round(x * rest * 1e4) / 1e4; });
    this.#state.at = Math.max(at, now);
  }

  /** The chance of a strong signal, corrected by how such signals really ended. */
  chance(kind, measured) { return Math.min(0.95, Math.max(0.05, measured + this.#shift(kind))); }

  #shift(kind) {
    const [wins, losses, promised] = this.#state.kinds[kind] ?? [0, 0, 0];
    return wins + losses < LEAST ? 0 : (wins - promised) / (wins + losses + PROMISE);
  }

  /** For the owner: the kinds whose promise has moved, as [kind, wins, losses, shift]. */
  shifts() {
    return Object.entries(this.#state.kinds).map(([kind, [wins, losses]]) => [kind, Math.round(wins), Math.round(losses), this.#shift(kind)]).filter(([,,, shift]) => shift);
  }
}
