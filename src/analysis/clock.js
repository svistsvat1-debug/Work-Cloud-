// Moves that come back every trading day at the same minute.
//
// The real currency market lives by a timetable: central banks compare rates, reports come out, big orders are filled at
// fixed times. At a few such minutes a pair has gone the same way on most days, month after month. They follow the clock
// of Frankfurt or New York, summer time included, so every event keeps its own zone. Only the real pairs have them: an OTC
// price knows nothing of the market. Found and measured by `npm run study -- clock`.

import { CLOCK } from '../knowledge/clock.js';
import { PERIODS, downloadCandles } from '../quotes/history.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const PAGE = 150 * MINUTE; // one answer of the broker
const SETTLED = 10 * MINUTE; // after this time the broker has all candles of an event
const REMEMBERED = 90 * DAY; // how far back a bot that was switched off looks for the events it has missed
const FRESH = 60; // trading days; the older ones only prove that the event is no accident
const TRUST = 200; // as many fresh days would weigh as much as the whole past
const DISCOUNT = 0.65; // the best of many minutes always looked better in the past than it turns out to be. Both fit the blind test

const formats = new Map();
/** How far the clock of a zone is from UTC at a moment. */
function shiftOf(zone, t) {
  if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
  const part = Object.fromEntries(formats.get(zone).formatToParts(t).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute) - Math.floor(t / MINUTE) * MINUTE;
}

/** When the clock of `zone` shows `at` («14:09») on trading days, from <= time < to. */
export function timesOf({ zone, at }, from, to) {
  const [hours, minutes] = at.split(':').map(Number);
  const times = [];
  for (let day = Math.floor(from / DAY) - 1; day * DAY < to + DAY; day++) {
    const local = day * DAY + (hours * 60 + minutes) * MINUTE;
    const t = local - shiftOf(zone, local);
    const weekday = new Date(t).getUTCDay();
    if (t >= from && t < to && weekday > 0 && weekday < 6) times.push(t);
  }
  return times;
}

/** Chance of an event to work once more: the past with a discount, corrected by the fresh days. */
export function chanceOf({ wins, losses, freshWins, freshLosses }) {
  const past = 0.5 + DISCOUNT * (wins / (wins + losses) - 0.5);
  return (past * TRUST + freshWins) / (TRUST + freshWins + freshLosses);
}

export class ClockWatch {
  #sql; #feed; #now; #until; #events;
  #own = new Map(); // id of an event and a pair -> what the bot has seen since the study: Map(t -> 1 right, -1 wrong, 0 no trading)

  /** @param {{ sql: object, feed: object, clock?: { until: number, events: object[] } }} options clock: see src/knowledge/clock.js */
  constructor({ sql, feed, clock = CLOCK, now = Date.now }) {
    this.#sql = sql;
    this.#feed = feed;
    this.#now = now;
    this.#until = clock.until;
    this.#events = clock.events.map(event => ({ ...event, ids: Object.fromEntries(Object.keys(event.pairs).map(symbol => [symbol, `${event.zone} ${event.at} ${event.minutes} ${symbol}`])) }));
    sql.exec('CREATE TABLE IF NOT EXISTS clock_days (id TEXT, t INTEGER, result INTEGER, PRIMARY KEY (id, t)) WITHOUT ROWID');
    for (const { ids } of this.#events) for (const id of Object.values(ids)) this.#own.set(id, new Map());
    for (const { id, t, result } of sql.exec('SELECT id, t, result FROM clock_days WHERE t >= ? ORDER BY t', this.#until)) this.#own.get(id)?.set(t, result);
  }

  /**
   * The events between two moments in order of time, each with its pairs. The pairs of one event move together, so only
   * one of them is worth a stake.
   * @returns {{ at: number, minutes: number, note: string | null, pairs: { symbol: string, side: number, chance: number,
   *   wins: number, losses: number, freshWins: number, freshLosses: number }[] }[]}
   */
  moments(from, to) {
    return this.#events.flatMap(event => timesOf(event, from, to).map(at => ({
      at, minutes: event.minutes, note: event.note ?? null,
      pairs: Object.keys(event.pairs).map(symbol => ({ symbol, side: event.pairs[symbol][0], ...this.#record(event, symbol) })),
    }))).sort((a, b) => a.at - b.at);
  }

  /**
   * Finds out how the events that have passed since the study ended, from the broker's candles.
   * Returns how many requests it took, at most `maxRequests`; the rest waits for the next call.
   */
  async catchUp(maxRequests) {
    const now = this.#now(), since = Math.max(this.#until, now - REMEMBERED);
    let requests = 0;
    for (const symbol of new Set(this.#events.flatMap(({ pairs }) => Object.keys(pairs)))) {
      const missing = this.#events.filter(({ pairs }) => pairs[symbol]).flatMap(event => timesOf(event, since, now - SETTLED)
        .filter(t => !this.#own.get(event.ids[symbol]).has(t)).map(t => ({ event, t }))).sort((a, b) => a.t - b.t);
      while (missing.length) {
        if (requests === maxRequests) return requests;
        requests++;
        const from = missing[0].t;
        const candles = new Map((await downloadCandles(await this.#feed.client({ bulk: true }), symbol, PERIODS.m1, from, from + PAGE)).map(candle => [candle.t, candle]));
        while (missing.length && missing[0].t + missing[0].event.minutes * MINUTE <= from + PAGE) {
          const { event, t } = missing.shift();
          this.#write(event, symbol, t, candles.get(t), candles.get(t + (event.minutes - 1) * MINUTE));
        }
      }
    }
    return requests;
  }

  #write(event, symbol, t, first, last) {
    const trading = first && last && first.h > first.l; // the broker fills the hours of a closed market with flat candles
    const result = trading ? Math.sign(last.c - first.o) * event.pairs[symbol][0] : 0, id = event.ids[symbol];
    this.#sql.exec('INSERT OR REPLACE INTO clock_days VALUES (?, ?, ?)', id, t, result);
    this.#own.get(id).set(t, result);
  }

  /** Everything known about one pair at one event: the study and what the bot has added to it. */
  #record({ ids, pairs }, symbol) {
    const [, wins, losses, freshWins, freshLosses] = pairs[symbol];
    const own = [...this.#own.get(ids[symbol])].filter(([, result]) => result).sort(([a], [b]) => a - b).map(([, result]) => result);
    const won = results => results.filter(result => result > 0).length;
    const last = own.slice(-FRESH), left = 1 - last.length / FRESH; // the fresh days of the study grow old
    const all = {
      wins: wins + won(own), losses: losses + own.length - won(own),
      freshWins: Math.round(freshWins * left) + won(last), freshLosses: Math.round(freshLosses * left) + last.length - won(last),
    };
    return { ...all, chance: chanceOf(all) };
  }
}
