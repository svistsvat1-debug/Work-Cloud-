// What the bot has learned: how often every setup won, separately for OTC and real pairs, for every timeframe and expiry.
// It starts with months of history measured beforehand and learns from every new day.

const DAY = 86_400_000;
const DOUBT = 1000; // signals: a setup must show its advantage on more than that before it is believed
const PAIR_DOUBT = 500; // the same for what it did on a single pair
const FADE = 0.985; // every day the past weighs a little less, so the memory follows the market (half of it in 46 days)

export class Memory {
  #sql; #now;
  #counts; // `${setup} ${market} ${periodS} ${horizon}` -> [wins, losses]
  #learnedUntil;

  /** @param {{ measured?: Record<string, [number, number, number][]> }} options measured: the counts to begin with, see src/knowledge/measured.js */
  constructor({ sql, measured = {}, now = Date.now }) {
    this.#sql = sql;
    this.#now = now;
    sql.exec('CREATE TABLE IF NOT EXISTS memory (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID');
    const saved = this.recall('lessons');
    this.#counts = new Map(Object.entries(measured).flatMap(([key, rows]) => rows.map(([horizon, wins, losses]) => [`${key} ${horizon}`, [wins, losses]])));
    for (const [key, row] of Object.entries(saved?.counts ?? {})) this.#counts.set(key, row); // setups newer than the last lesson keep what was measured
    this.#learnedUntil = saved?.until ?? null;
  }

  /** Anything worth keeping over a restart, by name. */
  recall(key) {
    const [row] = this.#sql.exec('SELECT value FROM memory WHERE key = ?', key);
    return row ? JSON.parse(row.value) : null;
  }

  remember(key, value) { this.#sql.exec('INSERT OR REPLACE INTO memory VALUES (?, ?)', key, JSON.stringify(value)); }

  get learnedUntil() { return this.#learnedUntil; }

  /** [wins, losses] of a setup; both 0 when it is unknown. */
  counts(setup, market, periodS, horizon) { return this.#counts.get(`${setup} ${market} ${periodS} ${horizon}`) ?? [0, 0]; }

  /**
   * Probability that the setup wins, all in all: a coin flip, moved by everything seen on its market
   * and then by what it did on this pair. Few observations move it only a little.
   */
  chance(setup, market, periodS, horizon, { wins = 0, losses = 0 } = {}) {
    const [w, l] = this.counts(setup, market, periodS, horizon);
    const everywhere = (w + DOUBT / 2) / (w + l + DOUBT);
    return (wins + everywhere * PAIR_DOUBT) / (wins + losses + PAIR_DOUBT);
  }

  /** Adds the results of new days. `until`: up to where the quotes have been learned from. */
  learn(results, until) {
    const days = this.#learnedUntil === null ? 0 : Math.max(0, until - this.#learnedUntil) / DAY;
    const fade = FADE ** days;
    for (const [key, [w, l]] of this.#counts) this.#counts.set(key, [w * fade, l * fade]);
    for (const { setup, market, periodS, horizon, wins, losses } of results) {
      const [w, l] = this.counts(setup, market, periodS, horizon);
      this.#counts.set(`${setup} ${market} ${periodS} ${horizon}`, [w + wins, l + losses]);
    }
    this.#learnedUntil = until;
    const counts = Object.fromEntries([...this.#counts].map(([key, [w, l]]) => [key, [Math.round(w * 10) / 10, Math.round(l * 10) / 10]]));
    this.remember('lessons', { until, counts });
  }

  /** How many results the memory rests on. */
  size() {
    let sum = 0;
    for (const [w, l] of this.#counts.values()) sum += w + l;
    return Math.round(sum);
  }

  /** Result of a setup over all expiries of a market, for the knowledge base: [wins, losses]. */
  total(setup, market, periodS) {
    let wins = 0, losses = 0;
    for (const [key, [w, l]] of this.#counts) if (key.startsWith(`${setup} ${market} ${periodS} `)) { wins += w; losses += l; }
    return [wins, losses];
  }

  /** All setups with their results on a market over every timeframe and expiry: [id, wins, losses], the one that wins most often first. */
  ranking(market) {
    const sums = new Map();
    for (const [key, [w, l]] of this.#counts) {
      const [setup, where] = key.split(' ');
      if (where !== market) continue;
      const sum = sums.get(setup) ?? [setup, 0, 0];
      sum[1] += w;
      sum[2] += l;
      sums.set(setup, sum);
    }
    const share = ([, wins, losses]) => wins / (wins + losses);
    return [...sums.values()].filter(([, wins, losses]) => wins + losses).sort((a, b) => share(b) - share(a));
  }
}
