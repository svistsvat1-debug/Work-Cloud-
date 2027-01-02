// Moves that come back by the clock.
//
// The real currency market lives by a timetable, and two kinds of its moments move prices the same way again and again:
//  - `clock`: at a few fixed minutes of the day, of one weekday or of the days when Japanese firms pay, a pair goes the
//    same way most of the time, month after month. Central banks compare rates, big orders are filled at set times.
//  - `news`: right before scheduled news (src/knowledge/calendar.js) those who quote currencies step aside, the gap
//    between buying and selling widens, and the price on the chart sinks. When the news is out they come back, and so
//    does the price. That makes two events: `before`, an option down for the last minute, and `after`, one up for the first.
// The events of the clock written down here were proven one by one; HabitWatch adds the minutes that the bot finds itself.
// They follow the clock of Frankfurt, New York or Tokyo, summer time included, so every event keeps its own zone. Only the
// real pairs have them: an OTC price knows nothing of the market. Measured by `npm run study -- clock` and `-- news`.

import { PAYDAYS, RELEASES } from '../knowledge/calendar.js';
import { CLOCK } from '../knowledge/clock.js';
import { NEWS } from '../knowledge/news.js';
import { PERIODS, downloadCandles } from '../quotes/history.js';
import { HabitWatch } from './habits.js';
import { shiftOf } from './zones.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const PHASES = { before: { offset: -1, side: -1 }, after: { offset: 0, side: 1 } }; // offset: minutes from the news to the opening
/** Seconds between the right moment and the opening for which results are counted: nobody presses the button quite in time. */
export const ENTRIES = { clock: [5], news: [-5, 0, 5] };
const SETTLED = 10 * MINUTE; // after this time the broker has all candles of an event
const REMEMBERED = 90 * DAY; // how far back a bot that was switched off looks for the events it has missed

/**
 * When an event comes, from <= time < to: `offset` minutes after the clock of `zone` shows `at` («14:09») on trading days.
 * `on` leaves only some of them: one weekday (1 is Monday) or the 'paydays' of Japan; `days` are any others, local ones
 * («2027-01-13»), a Set or the keys of a Map.
 */
export function timesOf({ zone, at, offset = 0, on = null, days = on === 'paydays' ? PAYDAYS : null }, from, to) {
  const [hours, minutes] = at.split(':').map(Number);
  const first = Math.floor(from / DAY) - 1, last = Math.ceil(to / DAY) + 1;
  const numbers = days ? Array.from(days.keys(), day => Date.parse(day) / DAY).filter(day => day >= first && day <= last) : Array.from({ length: last - first + 1 }, (_, i) => first + i);
  return numbers.filter(day => !Number.isInteger(on) || (day + 4) % 7 === on).map(day => {
    const local = day * DAY + (hours * 60 + minutes) * MINUTE;
    return local - shiftOf(zone, local) + offset * MINUTE;
  }).filter(t => t >= from && t < to && new Date(t).getUTCDay() % 6).sort((a, b) => a - b);
}
const dayOf = local => new Date(local).toISOString().slice(0, 10);

/** The calendar as events. `groups`: what is known about the prices, see src/knowledge/news.js; a phase without it is left out. */
export function newsEvents(releases, { until, groups }) {
  const taken = new Set();
  return Object.entries(releases).flatMap(([id, { zone, at, news }]) => {
    const days = new Map(); // day -> what comes out
    for (const [name, list] of Object.entries(news)) for (const day of list) if (!taken.has(`${zone} ${at} ${day}`)) days.set(day, [...(days.get(day) ?? []), name]);
    for (const day of days.keys()) taken.add(`${zone} ${at} ${day}`);
    return Object.keys(PHASES).filter(phase => groups[id]?.[phase]).map(phase => ({
      kind: 'news', id: `${id} ${phase}`, phase, zone, at, offset: PHASES[phase].offset, side: PHASES[phase].side, minutes: 1, days, until, ...groups[id][phase],
    }));
  });
}

/** Where the price went during an option, for every entry: 1 up, -1 down, 0 nowhere or no trading. */
export async function movesAt(client, symbol, t, minutes, entries) {
  const candles = await downloadCandles(client, symbol, PERIODS.s5, t - MINUTE, t + (minutes * 60 + Math.max(...entries)) * 1000);
  const priceAt = moment => candles.findLast(candle => candle.t < moment)?.c;
  return entries.map(late => {
    const open = t + late * 1000;
    return Math.sign(priceAt(open + minutes * MINUTE) - priceAt(open)) || 0;
  });
}

// How much the past is worth. Both rules fit their blind tests: what they promised is what came.

const FRESH = 60; // trading days; the older ones only prove that the event is no accident
const TRUST = 200; // as many fresh days would weigh as much as the whole past; after years of proof a third of its days
const DISCOUNT = 0.65; // the best of many minutes always looked better in the past than it turns out to be

/** Chance of a daily event to work once more: the past with a discount, corrected by the fresh days. */
export function chanceOf({ wins, losses, freshWins, freshLosses }) {
  const days = wins + losses, past = 0.5 + DISCOUNT * (wins / days - 0.5), trust = Math.max(TRUST, days / 3);
  return (past * trust + freshWins) / (trust + freshWins + freshLosses);
}

/**
 * The way of the price before an event moves its chance: a pair that is already going there has less left to go, one that
 * went the other way has more. Minutes of the way -> weight of one usual step, in log odds. Measured on 45 000 options of
 * six years at events of the clock; blind in 2022-2026 it raised the share of wins of the signals from 63.7% to 64.8%. The
 * minute before the news, which the weights had never seen, follows them too; the minute after it does not.
 */
const WAYS = { 5: -0.019, 60: -0.017, 240: -0.023 };
const LONGEST = Math.max(...Object.keys(WAYS)), FARTHEST = 4; // steps: a bigger move counts as one of that size
export const WAY_CANDLES = LONGEST + 2;

/** Habits do not care for it: measured on their own trades it only did harm. */
export const hasWay = ({ kind, phase }, { share } = {}) => !share && (kind === 'clock' || phase === 'before');

/** @param {object[]} candles of a minute, the last one just closed @param {number} side of the event @returns {number} what to add to the log odds */
export function wayOf(candles, side) {
  const last = candles.at(-1), since = last?.t - LONGEST * MINUTE;
  const usual = candles.reduce((sum, { t, c }, i) => sum + (i && t > since ? Math.abs(c - candles[i - 1].c) : 0), 0) / LONGEST;
  if (!usual) return 0;
  return Object.entries(WAYS).reduce((sum, [minutes, weight]) => {
    const before = candles.findLast(({ t }) => t <= last.t - minutes * MINUTE)?.c ?? candles[0].o;
    return sum + weight * Math.max(-FARTHEST, Math.min(FARTHEST, side * (last.c - before) / usual / Math.sqrt(minutes)));
  }, 0);
}

export const afterWay = (chance, way) => 1 / (1 + (1 - chance) / chance * Math.exp(-way));

/**
 * Chance from which a minute that nobody has proven yet becomes an event. Blindly since May 2025, such habits won 72% of 441
 * options, nearly all at minutes that later turned out to be proven ones; below it the new minutes won 57%, which pays nothing.
 */
const NEW_HABIT = 0.7;

const LATEST = 30; // days of news: more of them would only hide a change
const DOUBT = 30; // as many days of one pair weigh as much as what all pairs did

/** Half of it as if opened in time, half as if five seconds early or late: a person is somewhere between. */
const mix = ([early, inTime, late]) => (early + 2 * inTime + late) / 4;

/** Such a share of wins. @param {number[]} row wins and losses for every entry, one after another */
export const shareOf = row => mix([0, 2, 4].map(i => (row[i] + row[i + 1] ? row[i] / (row[i] + row[i + 1]) : 0.5)));

/**
 * Chance of a move at the news to come once more.
 * @param {number[]} row of the study, see shareOf()
 * @param {number} usual share of wins of all pairs together
 * @param {number[][]} own what the bot has seen since, the oldest first: 1 right, -1 wrong, 0 nothing, for every entry
 */
export function newsChance(row, usual, own = []) {
  const last = own.slice(-LATEST), known = Math.min(row[2] + row[3], LATEST) * (1 - last.length / LATEST);
  const fresh = last.reduce((sum, results) => sum + mix(results.map(result => (result + 1) / 2)), 0);
  return (shareOf(row) * known + fresh + usual * DOUBT) / (known + last.length + DOUBT);
}

export class ClockWatch {
  #sql; #feed; #now; #events; #releases;
  /** The last day of the calendar of news, «2027-12-30». */
  lastNews;
  /** What the bot has found itself, see habits.js. */
  habits;
  #own = new Map(); // id of an event and a pair -> what the bot has seen since the study: Map(t -> results, one for every entry)

  /**
   * @param {object} options
   * @param {{ until: number, events: object[] }} [options.clock] see src/knowledge/clock.js
   * @param {{ until: number, groups: object }} [options.news] see src/knowledge/news.js
   * @param {object} [options.releases] see src/knowledge/calendar.js
   * @param {object} [options.habits] see src/knowledge/habits.js
   */
  constructor({ sql, feed, clock = CLOCK, news = NEWS, releases = RELEASES, habits, now = Date.now }) {
    this.#sql = sql;
    this.#feed = feed;
    this.#now = now;
    this.#events = [
      ...clock.events.map(event => ({ ...event, kind: 'clock', id: [event.zone, event.on, event.at, event.minutes].filter(Boolean).join(' '), until: clock.until })),
      ...newsEvents(releases, news),
    ];
    this.#releases = Object.values(releases).map(({ zone, at, news: lists }) => ({ zone, at, days: new Set(Object.values(lists).flat()) }));
    this.lastNews = this.#releases.flatMap(({ days }) => [...days]).sort().at(-1);
    this.habits = new HabitWatch({ sql, feed, habits, now, releases: (from, to) => this.releases(from, to) });
    sql.exec('CREATE TABLE IF NOT EXISTS clock_days (id TEXT, t INTEGER, results TEXT, PRIMARY KEY (id, t)) WITHOUT ROWID');
    for (const event of this.#events) for (const symbol of Object.keys(event.pairs)) this.#own.set(`${event.id} ${symbol}`, new Map());
    const oldest = Math.min(now(), ...this.#events.map(({ until }) => until));
    for (const { id, t, results } of sql.exec('SELECT id, t, results FROM clock_days WHERE t >= ? ORDER BY t', oldest)) this.#own.get(id)?.set(t, JSON.parse(results));
  }

  /**
   * The events between two moments in order of time, each with its pairs. The pairs of one event move together, so only
   * one of them is worth a stake. `release`: when the news comes out, `news`: which.
   * @returns {{ kind: 'clock' | 'news', at: number, minutes: number, on?: number | 'paydays', note?: string, phase?: 'before' | 'after', release?: number, news?: string[],
   *   pairs: { symbol: string, side: number, chance: number, wins?: number, losses?: number, share?: number[] }[] }[]} share: of a pair that is here by habit
   */
  moments(from, to) {
    const known = this.#events.flatMap(event => timesOf(event, from, to).map(at => ({ ...describe(event, at), pairs: Object.keys(event.pairs).map(symbol => this.#record(event, symbol)) })));
    for (const { at, minutes, pairs } of this.habits.moments(from, to)) {
      const same = known.find(event => event.kind === 'clock' && event.at === at && event.minutes === minutes);
      const clear = pairs.filter(({ chance }) => chance >= NEW_HABIT);
      if (same) same.pairs = [...same.pairs.map(pair => withHabit(pair, pairs)), ...clear.filter(({ symbol }) => !same.pairs.some(pair => pair.symbol === symbol))];
      else if (clear.length) known.push({ kind: 'clock', at, minutes, pairs: clear });
    }
    return known.sort((a, b) => a.at - b.at);
  }

  /** When scheduled news comes out between two moments, whatever the prices do then. */
  releases(from, to) { return this.#releases.flatMap(release => timesOf(release, from, to)); }

  /**
   * Finds out how the events that have passed since the study ended, then the new days of the habits.
   * Returns how many requests it took, at most `maxRequests`; the rest waits for the next call.
   */
  async catchUp(maxRequests) {
    const now = this.#now();
    const missing = this.#events.flatMap(event => timesOf(event, Math.max(event.until, now - REMEMBERED), now - SETTLED).flatMap(t => Object.keys(event.pairs)
      .filter(symbol => !this.#own.get(`${event.id} ${symbol}`).has(t)).map(symbol => ({ event, symbol, t })))).slice(0, maxRequests);
    if (!missing.length) return this.habits.catchUp(maxRequests);
    const client = await this.#feed.client({ bulk: true });
    const error = (await Promise.allSettled(missing.map(async ({ event, symbol, t }) => {
      const id = `${event.id} ${symbol}`, side = sideOf(event, symbol);
      const results = (await movesAt(client, symbol, t, event.minutes, ENTRIES[event.kind])).map(move => move * side || 0);
      this.#sql.exec('INSERT OR REPLACE INTO clock_days VALUES (?, ?, ?)', id, t, JSON.stringify(results));
      this.#own.get(id).set(t, results);
    }))).find(({ status }) => status === 'rejected')?.reason;
    if (error) throw error;
    return missing.length;
  }

  /** Everything known about one pair at one event: the study and what the bot has added to it. */
  #record(event, symbol) {
    const own = [...this.#own.get(`${event.id} ${symbol}`)].sort(([a], [b]) => a - b).map(([, results]) => results).filter(results => results.some(Boolean));
    return { symbol, side: sideOf(event, symbol), ...(event.kind === 'news' ? newsRecord(event.pairs[symbol], event.usual, own) : dailyRecord(event.pairs[symbol], own.map(([result]) => result))) };
  }
}

/** Of two chances of the same pair the better one counts: blindly, each of them promised less than came. */
const withHabit = (pair, habits) => ({ ...pair, chance: Math.max(pair.chance, habits.find(({ symbol, side }) => symbol === pair.symbol && side === pair.side)?.chance ?? 0) });

const sideOf = (event, symbol) => event.side ?? event.pairs[symbol][0];

function describe({ kind, minutes, on, note, phase, zone, offset, days }, at) {
  if (kind === 'clock') return { kind, at, minutes, on, note };
  const release = at - offset * MINUTE;
  return { kind, at, minutes, phase, release, news: days.get(dayOf(release + shiftOf(zone, release))) };
}

const count = (results, sign) => results.filter(result => result === sign).length;

function dailyRecord([, wins, losses, freshWins, freshLosses], own) {
  const last = own.slice(-FRESH), left = 1 - last.length / FRESH; // the fresh days of the study grow old
  const all = {
    wins: wins + count(own, 1), losses: losses + count(own, -1),
    freshWins: Math.round(freshWins * left) + count(last, 1), freshLosses: Math.round(freshLosses * left) + count(last, -1),
  };
  return { ...all, chance: chanceOf(all) };
}

function newsRecord(row, usual, own) {
  const [inTime, late] = [1, 2].map(entry => own.map(results => results[entry]));
  return {
    wins: row[2] + count(inTime, 1), losses: row[3] + count(inTime, -1), lateWins: row[4] + count(late, 1), lateLosses: row[5] + count(late, -1),
    chance: newsChance(row, usual, own),
  };
}
