// Our own record of the market in SQLite: every tick, and every change of payouts.
// The broker forgets raw ticks after about 12 hours and never shows past payouts, so what is not saved here is gone.

import { decodeTicks, encodeTicks } from './codec.js';

/** Ticks are stored in half-hour blocks per pair, about 11 KB each. */
export const BLOCK_MS = 30 * 60_000;

export class Archive {
  #sql;

  /** @param {{ exec: (query: string, ...params: any[]) => Iterable<object> }} sql storage of a Durable Object */
  constructor(sql) {
    this.#sql = sql;
    sql.exec('CREATE TABLE IF NOT EXISTS ticks (symbol TEXT, start INTEGER, count INTEGER, data BLOB, PRIMARY KEY (symbol, start)) WITHOUT ROWID');
    sql.exec('CREATE TABLE IF NOT EXISTS payouts (t INTEGER PRIMARY KEY, changes TEXT)');
  }

  /** Saves one block. An empty one is saved too: it says that the market was closed, not that we missed it. */
  saveBlock(symbol, start, ticks) {
    this.#sql.exec('INSERT OR REPLACE INTO ticks VALUES (?, ?, ?, ?)', symbol, start, ticks.length, encodeTicks(ticks));
  }

  /** Start times of the saved blocks of a pair since `from`. */
  blocks(symbol, from) {
    return [...this.#sql.exec('SELECT start FROM ticks WHERE symbol = ? AND start >= ?', symbol, from)].map(row => row.start);
  }

  /** Saved ticks with from <= time < to. */
  ticks(symbol, from, to) {
    const rows = this.#sql.exec('SELECT data FROM ticks WHERE symbol = ? AND start > ? AND start < ? ORDER BY start', symbol, from - BLOCK_MS, to);
    return [...rows].flatMap(row => decodeTicks(new Uint8Array(row.data))).filter(([t]) => t >= from && t < to);
  }

  /** @param {Record<string, number | null>} changes symbol -> new payout in percent, null when the pair has closed */
  savePayouts(t, changes) {
    this.#sql.exec('INSERT OR REPLACE INTO payouts VALUES (?, ?)', t, JSON.stringify(changes));
  }

  /** Changes of payouts with from <= time < to, as [{ t, changes }]. */
  payouts(from, to) {
    return [...this.#sql.exec('SELECT t, changes FROM payouts WHERE t >= ? AND t < ? ORDER BY t', from, to)]
      .map(row => ({ t: row.t, changes: JSON.parse(row.changes) }));
  }

  /** Deletes what is older than `before`. Pair by pair, because that way no other row has to be read. */
  forget(symbols, before) {
    for (const symbol of symbols) this.#sql.exec('DELETE FROM ticks WHERE symbol = ? AND start < ?', symbol, before);
    this.#sql.exec('DELETE FROM payouts WHERE t < ?', before);
  }
}
