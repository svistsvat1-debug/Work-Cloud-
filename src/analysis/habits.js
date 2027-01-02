// Habits: minutes of the day at which a real pair keeps going the same way. The bot finds them by itself.
//
// The events of clock.js were picked by hand from years of history. Here every pair has a memory of every minute of the
// day: after each trading day it is told where the price went in that minute, and older days slowly fade. A minute that
// stands out of chance far enough becomes an event of the clock for one minute; when the habit dies, it fades out by itself.
// How far is enough, a small model knows: it has learnt from the fate of hundreds of thousands of such minutes since 2021.
// Only the clock of a place makes sense of a habit, so the same minute is remembered by the clocks of Frankfurt and of
// New York, for the last months and for more than a year. Trained by `npm run study -- habits` and cli/habits.py, see docs/SIGNALS.md.

import { HABITS } from '../knowledge/habits.js';
import { downloadCandles, PERIODS } from '../quotes/history.js';
import { chanceOf, toBars } from './recoil.js';
import { shiftOf } from './zones.js';

const MINUTE = 60_000;
export const DAY = 1440; // minutes
export const OPENS = { GBPCAD: 135, GBPCHF: 135 }; // minutes UTC, with a few to settle down; the others open at midnight
const FIRST = 5, LAST = 1240; // minutes UTC between which habits are looked for
const SETTLED = 1255; // by then the broker has all candles of a day
const PAGE = 150; // candles in one answer of the broker
const ALIVE = 200; // minutes with a move: fewer of them are a holiday
const STANDS_OUT = 2; // standard deviations of pure chance; the model is not asked about less
export const LEAST = 0.55; // chance that is worth showing at any payout
const BEFORE_NEWS = 3, AFTER_NEWS = 2; // minutes: days of scheduled news are left out at their minutes, see clock.js
const [FRANKFURT, NEW_YORK] = ['Europe/Berlin', 'America/New_York'];

/** What is remembered of every minute. half: trading days after which a day weighs half. move: of that minute; next: of the five after it; back: whether these five undid the five before. */
export const SERIES = [
  { zone: FRANKFURT, half: 60, of: 'move' }, { zone: FRANKFURT, half: 250, of: 'move' }, { zone: NEW_YORK, half: 60, of: 'move' }, { zone: NEW_YORK, half: 250, of: 'move' },
  ...[15, 60, 250].flatMap(half => ['next', 'back'].map(of => ({ zone: FRANKFURT, half, of }))),
];
const HABITUAL = [0, 1, 2, 3]; // the series of a habit, in the order of the model
const HALVES = [...new Set(SERIES.map(({ half }) => half))];

/** @typedef {{ day: number, weights: number[], sums: Float32Array }} Memory day: the first one it has not learnt, in days since the epoch; weights: of all days together, for every one of HALVES; sums: up minus down for every series and local minute */
/** @returns {Memory} */
export const emptyMemory = () => ({ day: 0, weights: HALVES.map(() => 0), sums: new Float32Array(SERIES.length * DAY) });

export const isTradingDay = day => (day + 4) % 7 > 0 && (day + 4) % 7 < 6;
/** Minutes that the clock of a zone is ahead of UTC on a day. It changes on Sundays, when nobody trades. */
const shifts = new Map();
function shiftOn(zone, day) {
  const key = `${zone} ${day}`;
  if (!shifts.has(key)) shifts.set(key, shiftOf(zone, (day + 0.5) * DAY * MINUTE) / MINUTE);
  return shifts.get(key);
}
const localOf = (minute, shift) => (minute + shift + DAY) % DAY;

/** The minutes of a day at which news makes the prices special. @param {number[]} releases minutes since the epoch */
export function busyOn(day, releases) {
  const busy = new Uint8Array(DAY);
  for (const release of releases) for (let t = release - BEFORE_NEWS; t < release + AFTER_NEWS + 1; t++) if (Math.floor(t / DAY) === day) busy[t % DAY] = 1;
  return busy;
}

/** Where the price of a day went in every minute: 1 up, -1 down, 0 nowhere. */
export const movesOf = ({ o, c }, opens = 0) => Int8Array.from({ length: DAY }, (_, i) => (i < Math.max(FIRST, opens) || i >= LAST ? 0 : Math.sign(c[i] - o[i])));

/** Tells the memory about one more day; a holiday only moves it on. @param {{ o: ArrayLike<number>, c: ArrayLike<number> }} bars all minutes of the day, see toBars() */
export function learnDay(memory, day, bars, { busy, opens }) {
  memory.day = day + 1;
  const move = movesOf(bars, opens), { c } = bars;
  if (!isTradingDay(day) || move.reduce((sum, x) => sum + Math.abs(x), 0) <= ALIVE) return;
  const next = Int8Array.from({ length: DAY }, (_, i) => Math.sign(c[Math.min(DAY - 1, i + 5)] - c[i]));
  const back = next.map((x, i) => -x * Math.sign(c[i] - c[Math.max(0, i - 5)]));
  const told = { move: move.map((x, i) => (busy[i] ? 0 : x)), next, back };
  HALVES.forEach((half, k) => { memory.weights[k] = memory.weights[k] * 0.5 ** (1 / half) + 1; });
  SERIES.forEach(({ zone, half, of }, k) => {
    const shift = shiftOn(zone, day), fade = 0.5 ** (1 / half), sums = memory.sums.subarray(k * DAY, (k + 1) * DAY), marks = told[of];
    for (let i = 0; i < DAY; i++) { const at = localOf(i, shift); sums[at] = sums[at] * fade + marks[i]; }
  });
}

/**
 * What a minute of a day is known for: for every series of a habit, how many standard deviations of chance it is away from nothing.
 * null when it does not stand out. side: where the price goes; row: for the model, turned to that side; share: how often it went there, in the last months and in the long run.
 */
export function habitAt({ weights, sums }, day, minute) {
  let best = 0;
  const seen = HABITUAL.map(k => {
    const { zone, half } = SERIES[k], sum = sums[k * DAY + localOf(minute, shiftOn(zone, day))], weight = weights[HALVES.indexOf(half)], clear = sum / Math.sqrt(weight + 1);
    if (Math.abs(clear) > Math.abs(best)) best = clear;
    return { clear, share: weight ? sum / weight : 0 };
  });
  if (Math.abs(best) <= STANDS_OUT) return null;
  const side = Math.sign(best), place = Math.abs(seen[0].clear) + Math.abs(seen[1].clear) >= Math.abs(seen[2].clear) + Math.abs(seen[3].clear) ? 0 : 2;
  return { side, row: seen.map(({ clear }) => clear * side), share: [0, 1].map(k => 0.5 + seen[place + k].share * side / 2) };
}

/** What the recoil is told about its minute, both from -1 to 1 for every half: how often the five minutes after it went against the last move, and how often they undid it. */
export function pastOf({ weights, sums }, day, minute, side) {
  return SERIES.slice(HABITUAL.length).map(({ zone, half, of }, i) => {
    const k = HABITUAL.length + i, at = localOf(minute, shiftOn(zone, day)), sum = [-1, 0, 1].reduce((all, by) => all + sums[k * DAY + (at + by + DAY) % DAY], 0) / 3;
    return sum / Math.max(weights[HALVES.indexOf(half)], 10) * (of === 'next' ? -side : 1);
  });
}

/** A memory as text and back: a byte for every number, a step for every series. */
export function pack({ day, weights, sums }) {
  const steps = SERIES.map((_, k) => sums.subarray(k * DAY, (k + 1) * DAY).reduce((most, x) => Math.max(most, Math.abs(x)), 1) / 127);
  const bytes = Int8Array.from(sums, (x, i) => Math.round(x / steps[Math.floor(i / DAY)]));
  return { day, weights: weights.map(x => Number(x.toFixed(3))), steps: steps.map(x => Number(x.toPrecision(6))), sums: btoa(String.fromCharCode(...new Uint8Array(bytes.buffer))) };
}
export function unpack({ day, weights, steps, sums }) {
  const text = atob(sums);
  return { day, weights: [...weights], sums: Float32Array.from({ length: text.length }, (_, i) => (text.charCodeAt(i) << 24 >> 24) * steps[Math.floor(i / DAY)]) };
}

export class HabitWatch {
  #sql; #feed; #now; #releases; #trees;
  #memories = new Map(); // symbol -> Memory
  #days = new Map(); // day -> what comes on it, until something new is learnt

  /**
   * @param {object} options
   * @param {{ trees: any[], pairs: Record<string, object> }} [options.habits] see src/knowledge/habits.js
   * @param {(from: number, to: number) => number[]} options.releases when scheduled news comes out
   */
  constructor({ sql, feed, habits = HABITS, releases, now = Date.now }) {
    this.#sql = sql;
    this.#feed = feed;
    this.#now = now;
    this.#releases = releases;
    this.#trees = habits;
    sql.exec('CREATE TABLE IF NOT EXISTS habits (symbol TEXT PRIMARY KEY, day INTEGER, weights TEXT, sums BLOB) WITHOUT ROWID');
    const own = new Map([...sql.exec('SELECT symbol, day, weights, sums FROM habits')].map(row => [row.symbol, row]));
    for (const [symbol, seed] of Object.entries(habits.pairs)) {
      const row = own.get(symbol);
      this.#memories.set(symbol, row?.day > seed.day ? { day: row.day, weights: JSON.parse(row.weights), sums: new Float32Array(new Uint8Array(row.sums).slice().buffer) } : unpack(seed));
    }
  }

  /** What the recoil asks about a pair, see readBars(). A pair without a memory is known for nothing. */
  past(symbol) {
    const memory = this.#memories.get(symbol) ?? emptyMemory();
    return (t, side) => pastOf(memory, Math.floor(t / DAY), t % DAY, side);
  }

  /** The habits between two moments: [{ at, minutes: 1, pairs: [{ symbol, side, chance, share }] }], see habitAt(). */
  moments(from, to) {
    const found = [];
    for (let day = Math.floor(from / MINUTE / DAY); day * DAY * MINUTE < to; day++) found.push(...this.#on(day).filter(({ at }) => at >= from && at < to));
    return found;
  }

  #on(day) {
    if (!isTradingDay(day)) return [];
    if (!this.#days.has(day)) {
      if (this.#days.size > 20) this.#days.clear();
      const busy = this.#busy(day), found = new Map();
      for (const [symbol, memory] of this.#memories) for (let minute = Math.max(FIRST, OPENS[symbol] ?? 0); minute < LAST; minute++) {
        const habit = busy[minute] ? null : habitAt(memory, day, minute);
        if (!habit) continue;
        const chance = chanceOf([0, ...habit.row], this.#trees); // the trees of the recoil keep the place of the pair
        if (chance < LEAST) continue;
        if (!found.has(minute)) found.set(minute, []);
        found.get(minute).push({ symbol, side: habit.side, chance, share: habit.share });
      }
      this.#days.set(day, [...found].sort(([a], [b]) => a - b).map(([minute, pairs]) => ({ at: (day * DAY + minute) * MINUTE, minutes: 1, pairs })));
    }
    return this.#days.get(day);
  }

  #busy(day) { return busyOn(day, this.#releases((day - 1) * DAY * MINUTE, (day + 2) * DAY * MINUTE).map(t => t / MINUTE)); }

  /** Learns the days that have ended since, pair by pair. Returns how many requests it took, at most `maxRequests`; the rest waits for the next call. */
  async catchUp(maxRequests) {
    const now = this.#now() / MINUTE, over = Math.floor((now - SETTLED) / DAY), pages = Math.ceil(SETTLED / PAGE); // over: the last day that has ended
    let requests = 0;
    const jobs = [];
    for (const [symbol, memory] of this.#memories) {
      const asset = this.#feed.assets.get(symbol), days = [];
      if (!asset) continue;
      for (let day = memory.day; day <= over; day++) {
        if (isTradingDay(day)) {
          if (requests + pages > maxRequests) break;
          requests += pages;
        }
        days.push(day);
      }
      if (days.some(isTradingDay)) jobs.push(this.#learn(asset, days));
    }
    const error = (await Promise.allSettled(jobs)).find(({ status }) => status === 'rejected')?.reason;
    if (error) throw error;
    return requests;
  }

  async #learn({ symbol, digits }, days) {
    const client = await this.#feed.client({ bulk: true }), from = day => day * DAY * MINUTE;
    const candles = await Promise.all(days.map(day => (isTradingDay(day) ? downloadCandles(client, symbol, PERIODS.m1, from(day), from(day) + SETTLED * MINUTE) : [])));
    const known = this.#memories.get(symbol), memory = { ...known, weights: [...known.weights], sums: known.sums.slice() };
    days.forEach((day, i) => learnDay(memory, day, toBars(candles[i], digits, (day + 1) * DAY - 1, DAY), { busy: this.#busy(day), opens: OPENS[symbol] }));
    this.#sql.exec('INSERT OR REPLACE INTO habits VALUES (?, ?, ?, ?)', symbol, memory.day, JSON.stringify(memory.weights), new Uint8Array(memory.sums.buffer));
    this.#memories.set(symbol, memory);
    this.#days.clear();
  }
}
