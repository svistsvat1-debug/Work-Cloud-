// The diary of signals: what was advised, at what price, and how it ended. The only honest judge of the bot.

import { isProven } from './analyst.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const SETTLED = 2000; // after a moment: by then all of its ticks have come
/** The owner doubles the stake after a loss, but not for ever: 1, 2, 4, and then a new row begins. */
export const STAKES = 3;

export class Journal {
  #sql; #recorder; #now;

  constructor({ sql, recorder, now = Date.now }) {
    this.#sql = sql;
    this.#recorder = recorder;
    this.#now = now;
    sql.exec(`CREATE TABLE IF NOT EXISTS signals (id INTEGER PRIMARY KEY, t INTEGER, closes INTEGER, symbol TEXT, kind TEXT, side INTEGER,
      price REAL, payout INTEGER, chance REAL, details TEXT, result TEXT, closed REAL)`);
    sql.exec('CREATE INDEX IF NOT EXISTS open_signals ON signals (closes) WHERE result IS NULL');
  }

  /**
   * Writes a signal down and returns it with its number.
   * @param {object} signal at: when the option is to be opened, if not now; price: of that moment, otherwise it is found out afterwards
   */
  add({ kind, asset, side, expiry, chance, at = this.#now(), price = null, details = {} }) {
    const t = at, closes = t + expiry * 1000;
    const [{ id }] = this.#sql.exec('INSERT INTO signals (t, closes, symbol, kind, side, price, payout, chance, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
      t, closes, asset.symbol, kind, side, price, asset.payout, chance, JSON.stringify(details));
    return this.get(id);
  }

  get(id) { return [...this.#sql.exec('SELECT * FROM signals WHERE id = ?', id)].map(read)[0] ?? null; }

  /** Adds to the details of a signal, for example the message it was sent in. */
  note(id, details) {
    this.#sql.exec('UPDATE signals SET details = ? WHERE id = ?', JSON.stringify({ ...this.get(id).details, ...details }), id);
  }

  /** Signals still waiting for their result, the oldest first. */
  open() { return [...this.#sql.exec('SELECT * FROM signals WHERE result IS NULL ORDER BY closes')].map(read); }

  /** Lost signals since a moment, the newest first. */
  losses(since = this.#now() - 30 * DAY) { return [...this.#sql.exec("SELECT * FROM signals WHERE result = 'loss' AND closes >= ? ORDER BY closes DESC", since)].map(read); }

  last(count) { return [...this.#sql.exec('SELECT * FROM signals ORDER BY id DESC LIMIT ?', count)].map(read); }

  /** Finds out at what price the options were opened and how those that have ended came out, from our own ticks. Returns those settled now. */
  async settle() {
    const settled = [];
    for (const signal of this.open()) {
      const late = this.#now() - signal.closes, price = signal.price ?? await this.#opened(signal);
      if (late < SETTLED) continue;
      const closed = await this.#priceAt(signal.symbol, signal.closes).catch(() => null);
      const known = closed !== null && price !== null;
      if (!known && late < 60 * MINUTE) continue; // the quotes may still come
      const move = known ? Math.sign(closed - price) * signal.side : null;
      const result = move === null ? 'unknown' : move > 0 ? 'win' : move < 0 ? 'loss' : 'tie';
      this.#sql.exec('UPDATE signals SET result = ?, price = ?, closed = ? WHERE id = ?', result, price, closed, signal.id);
      settled.push({ ...signal, result, price, closed });
    }
    return settled;
  }

  async #opened({ id, symbol, t }) {
    if (this.#now() - t < SETTLED) return null;
    const price = await this.#priceAt(symbol, t).catch(() => null);
    if (price !== null) this.#sql.exec('UPDATE signals SET price = ? WHERE id = ?', price, id);
    return price;
  }

  /** The last price at a moment of the past. */
  async #priceAt(symbol, t) {
    const ticks = await this.#recorder.ticks(symbol, t - 5 * MINUTE, t + 1);
    return ticks.at(-1)?.[1] ?? null;
  }

  /**
   * Results since a moment: { signals, wins, losses, ties, expected, profit }.
   * expected: share of wins the bot had promised; profit: in stakes, had every signal been traded with the same stake.
   */
  stats(kind, since = this.#now() - 30 * DAY) {
    const rows = [...this.#sql.exec("SELECT payout, chance, result FROM signals WHERE kind = ? AND t >= ? AND result IN ('win', 'loss', 'tie')", kind, since)];
    const count = result => rows.filter(row => row.result === result).length;
    const decided = rows.filter(row => row.result !== 'tie');
    return {
      signals: rows.length, wins: count('win'), losses: count('loss'), ties: count('tie'),
      expected: decided.length ? decided.reduce((sum, row) => sum + row.chance, 0) / decided.length : null,
      profit: rows.reduce((sum, row) => sum + (row.result === 'win' ? row.payout / 100 : row.result === 'loss' ? -1 : 0), 0),
    };
  }

  /** All strong signals since a moment together: { wins, losses, profit }, see stats(). */
  strong(since) {
    const kinds = [...this.#sql.exec('SELECT DISTINCT kind FROM signals WHERE t >= ?', since)].map(({ kind }) => kind).filter(isProven);
    return kinds.map(kind => this.stats(kind, since)).reduce((sum, { wins, losses, profit }) => ({ wins: sum.wins + wins, losses: sum.losses + losses, profit: sum.profit + profit }), { wins: 0, losses: 0, profit: 0 });
  }

  /** How the signals ended that a mind had analysed by itself: { [name]: { with: [wins, losses], against: [wins, losses] } }. */
  minds(since = this.#now() - 30 * DAY) {
    const sum = {};
    for (const { side, result, details } of [...this.#sql.exec("SELECT * FROM signals WHERE t >= ? AND result IN ('win', 'loss')", since)].map(read)) {
      for (const mind of details.minds ?? []) {
        if (!mind.side) continue;
        const both = sum[mind.name] ??= { with: [0, 0], against: [0, 0] };
        both[mind.side === side ? 'with' : 'against'][result === 'win' ? 0 : 1]++;
      }
    }
    return sum;
  }

  /**
   * The signals of these kinds together as rows of doubled stakes: a row ends with its first win, or lost after STAKES losses.
   * @returns {{ step: number, won: number, lost: number, profit: number }} step: which stake of a row comes next, from 0;
   *   the others are about the rows that have ended since a moment, profit in first stakes
   */
  rows(kinds, since = this.#now() - 30 * DAY) {
    const sum = { step: 0, won: 0, lost: 0, profit: 0 };
    let row = 0;
    for (const { closes, payout, result } of this.#sql.exec("SELECT closes, payout, result FROM signals WHERE instr(?, '|' || kind || '|') AND result IN ('win', 'loss') ORDER BY closes", `|${kinds.join('|')}|`)) {
      const won = result === 'win', stake = 2 ** sum.step;
      row += won ? stake * payout / 100 : -stake;
      sum.step = won ? 0 : (sum.step + 1) % STAKES;
      if (sum.step) continue;
      if (closes >= since) { sum[won ? 'won' : 'lost'] += 1; sum.profit += row; }
      row = 0;
    }
    return sum;
  }
}

const read = row => ({ ...row, details: JSON.parse(row.details) });
