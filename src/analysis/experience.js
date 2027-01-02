// What the bot learns from its own signals, one after another. After every result the setups that spoke for the signal and
// those that spoke against it gain or lose trust, the pair does too, and the promises of the strong signals move towards what
// they really bring. The daily lesson (teacher.js) learns from all candles of all pairs, this from what the bot has advised.

import { isProven } from './analyst.js';

const DAY = 86_400_000;
const HALF = 30 * DAY; // after so long a result weighs half as much: the market changes
const DOUBT = 30; // so many results of its own weigh as much as the thought that a setup is a coin
const TRUST = 0.02; // the most that trust adds to the average profit: as much as 4% of payout, so money still comes first
const PROMISE = 100; // so many results of strong signals weigh as much as what had been measured on history
const LEAST = 3; // results, before anybody is told about a setup or a pair

/** How far the share of wins is from a half; a few results move it only a little. */
const merit = ([wins, losses]) => (wins + DOUBT / 2) / (wins + losses + DOUBT) - 0.5;
const mean = list => (list.length ? list.reduce((sum, x) => sum + x, 0) / list.length : 0);
const clamp = (x, limit) => Math.max(-limit, Math.min(limit, x));
const marketOf = symbol => (symbol.endsWith('_otc') ? 'otc' : 'real');

export class Experience {
  #memory; #state;

  /** @param {{ past?: () => object[] }} options past: signals of the journal, for a bot that had some before it began to learn from them */
  constructor({ memory, past = () => [] }) {
    this.#memory = memory;
    this.#state = memory.recall('experience');
    if (this.#state) return;
    this.#state = { at: 0, count: 0, setups: {}, pairs: {}, kinds: {} }; // wins and losses, of the strong kinds also how many wins had been promised
    for (const signal of past().filter(({ result }) => result).sort((a, b) => a.closes - b.closes)) this.#learn(signal);
  }

  /**
   * Takes in the result of a signal.
   * @returns {{ right: string[], wrong: string[] } | { wins: number, losses: number, shift: number } | null} the lesson: which
   *   setups were right and wrong, or for a strong signal how its kind has done so far and what that changes in the promises
   */
  learn(signal) {
    const lesson = this.#learn(signal);
    if (lesson) this.#memory.remember('experience', this.#state);
    return lesson;
  }

  #learn({ kind, symbol, chance, details, result, closes }) {
    if (result !== 'win' && result !== 'loss') return null;
    this.#fade(closes);
    const won = result === 'win', state = this.#state;
    const add = (group, key, good) => { const row = group[key] ??= [0, 0]; row[good ? 0 : 1] += 1; return row; };
    state.count++;
    if (isProven(kind)) {
      const row = add(state.kinds, kind, won);
      row[2] = (row[2] ?? 0) + (details.chance ?? chance);
      return { wins: Math.round(row[0]), losses: Math.round(row[1]), shift: this.#shift(kind) };
    }
    add(state.pairs, symbol, won);
    const names = list => [...new Set((list ?? []).map(({ id }) => id))], agree = names(details.agree), against = names(details.against).filter(id => !agree.includes(id));
    for (const id of agree) add(state.setups, `${id} ${marketOf(symbol)}`, won);
    for (const id of against) add(state.setups, `${id} ${marketOf(symbol)}`, !won);
    return { right: won ? agree : against, wrong: won ? against : agree };
  }

  #fade(now) {
    const { at, setups, pairs, kinds } = this.#state, rest = at ? 0.5 ** (Math.max(0, now - at) / HALF) : 1;
    for (const row of [setups, pairs, kinds].flatMap(Object.values)) row.forEach((x, i) => { row[i] = Math.round(x * rest * 1e4) / 1e4; });
    this.#state.at = Math.max(at, now);
  }

  /** What its own record adds to the value of a technical candidate: the setups that are for it and against it, and the pair. */
  trust({ symbol }, { agree, against }) {
    const { setups, pairs } = this.#state, of = list => mean(list.map(({ id }) => merit(setups[`${id} ${marketOf(symbol)}`] ?? [0, 0])));
    return clamp(of(agree) - of(against) + merit(pairs[symbol] ?? [0, 0]), TRUST);
  }

  /** The chance of a strong signal, corrected by how such signals really ended. */
  chance(kind, measured) { return Math.min(0.95, Math.max(0.05, measured + this.#shift(kind))); }

  #shift(kind) {
    const [wins, losses, promised] = this.#state.kinds[kind] ?? [0, 0, 0];
    return (wins - promised) / (wins + losses + PROMISE);
  }

  /** For the owner: { count, best, worst, pairs, shifts }, the setups and the pairs as [name, wins, losses], the best first. */
  summary() {
    const { count, setups, pairs, kinds } = this.#state;
    const known = group => Object.entries(group).filter(([, [wins, losses]]) => wins + losses >= LEAST - 0.5).sort(([, a], [, b]) => merit(b) - merit(a)).map(([key, [wins, losses]]) => [key, Math.round(wins), Math.round(losses)]);
    const rated = known(setups).map(([key, ...row]) => [key.split(' ')[0], ...row]);
    return {
      count, best: rated.filter(([, wins, losses]) => wins > losses), worst: rated.filter(([, wins, losses]) => wins < losses).reverse(), pairs: known(pairs),
      shifts: Object.keys(kinds).map(kind => [kind, Math.round(kinds[kind][0]), Math.round(kinds[kind][1]), this.#shift(kind)]),
    };
  }
}
