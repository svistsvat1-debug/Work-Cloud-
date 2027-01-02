// Statistics for `npm run study -- clock`: minutes at which real pairs keep going the same way, every day or once a week.

const DAY = 1440; // minutes
// When real pairs are open, in minutes UTC: https://pocketoption.com/en/assets shows it in the time of the server, UTC+2.
const CLOSES = 1245, OPENS = { GBPCAD: 130, GBPCHF: 130 }; // the others open at midnight
export const ZONES = ['Europe/Berlin', 'America/New_York']; // the market follows their clocks, summer time included
const TO_BERLIN = [0, 360]; // minutes; how the clocks differ most of the year, only to recognise the same moment
const LENGTHS = [1, 2, 3, 5]; // of the option, in minutes
const APART = 15; // minutes: closer ones are the same event
const FRESH_MONTHS = 3;
/** Whether an option of so many minutes can be had on a real pair. `t`: when it opens, in minutes since the epoch. */
export function isOpen(symbol, t, minutes) {
  const utc = t % DAY, weekday = (Math.floor(t / DAY) + 4) % 7;
  return weekday > 0 && weekday < 6 && utc >= (OPENS[symbol] ?? 0) && utc + minutes <= CLOSES;
}
export const EVERY_DAY = 0; // weekday of an event that comes on all trading days; 1 is Monday, 5 is Friday
/**
 * What makes an event. proven: standard deviations of its clearest pair; those below did not come back often enough to
 * pay in the blind test. follows: enough for the other pairs at a minute that is already proven. days: the least number.
 */
const DAILY = { proven: 6.5, follows: 4, days: 100 }, WEEKLY = { proven: 5.5, follows: 4, days: 25 };
const demands = weekday => (weekday === EVERY_DAY ? DAILY : WEEKLY);

/**
 * Events that the scan of two years cannot prove alone: they were found in it and then confirmed on the years before,
 * see docs/SIGNALS.md. The study only measures them anew. pairs: symbol -> side, or for the weaker events
 * [side, wins, losses from January 2021 until the candles of five seconds begin], counted on candles of a minute.
 */
export const KNOWN = [
  {
    zone: 'Asia/Tokyo', on: 'paydays', at: '09:54', minutes: 1, pairs: { CADCHF: -1, USDCHF: -1, AUDCHF: -1, EURCHF: -1, GBPCHF: -1, GBPCAD: 1, GBPUSD: 1, EURUSD: 1, CHFJPY: 1 },
    note: 'О 9:55 за Токіо банки Японії встановлюють курс, за яким фірми платять за рахунками.',
  },
  {
    zone: 'Asia/Tokyo', on: 'paydays', at: '09:55', minutes: 1, pairs: { CHFJPY: -1, EURJPY: -1, GBPJPY: -1, AUDJPY: -1, USDJPY: -1, CADJPY: -1 },
    note: 'О 9:55 за Токіо банки Японії встановлюють курс, за яким фірми платять за рахунками, і єна одразу дорожчає.',
  },
  {
    zone: 'America/New_York', at: '07:35', minutes: 1, pairs: { EURUSD: [1, 626, 463], GBPCAD: [1, 630, 477], EURJPY: [1, 606, 501], GBPJPY: [1, 617, 500], USDCHF: [-1, 599, 485] },
    note: 'Так із 2021 року, причина невідома.',
  },
  {
    zone: 'America/New_York', at: '07:59', minutes: 5, pairs: { EURUSD: [1, 634, 420], EURJPY: [1, 599, 459], EURGBP: [1, 555, 482] },
    note: 'Так із 2021 року, причина невідома.',
  },
  {
    zone: 'Europe/Berlin', at: '16:55', minutes: 5, pairs: { AUDJPY: [1, 657, 471], GBPJPY: [1, 639, 481], EURJPY: [1, 644, 477], AUDUSD: [1, 632, 486], EURUSD: [1, 618, 500] },
    note: 'О 17:00 за Франкфуртом рахують головний довідковий курс дня, і перед ним єна й долар трохи дешевшають.',
  },
  {
    zone: 'America/New_York', at: '15:57', minutes: 3, pairs: { AUDJPY: [1, 436, 281], EURJPY: [1, 415, 301], GBPJPY: [1, 409, 308], USDJPY: [1, 379, 323] },
    note: 'О 16:00 закривається біржа в Нью-Йорку, і перед цим єна трохи дешевшає.',
  },
];

/** How often every pair rose and fell after every minute of the day, separately for every month, weekday, zone and length. */
export class ClockCounts {
  #offsets = new Map();

  /**
   * @param {number} from month since the year 0: year * 12 + month
   * @param {Set<number>} busy minutes since the epoch that belong to scheduled news: they are measured apart
   */
  constructor(symbols, from, months, busy) {
    Object.assign(this, { symbols, from, months, busy });
    this.counts = new Uint8Array(symbols.length * ZONES.length * LENGTHS.length * 6 * months * DAY * 2);
  }

  #at(pair, zone, length, weekday, month, minute) {
    return (((((pair * ZONES.length + zone) * LENGTHS.length + length) * 6 + weekday) * this.months + month) * DAY + minute) * 2;
  }

  #offset(zone, day) { // the clocks change on Sundays, when nobody trades
    const key = `${zone} ${day}`;
    if (!this.#offsets.has(key)) {
      const noon = new Date((day * DAY + DAY / 2) * 60_000).toLocaleTimeString('en-GB', { timeZone: ZONES[zone], hour: '2-digit', minute: '2-digit' });
      const [hours, minutes] = noon.split(':').map(Number);
      this.#offsets.set(key, hours * 60 + minutes - DAY / 2);
    }
    return this.#offsets.get(key);
  }

  /** @param {Int32Array} rows [minute since the epoch, o, h, l, c], in order */
  add(symbol, rows) {
    const pair = this.symbols.indexOf(symbol);
    for (let i = 0; i < rows.length; i += 5) {
      const t = rows[i], utc = t % DAY, day = (t - utc) / DAY, weekday = (day + 4) % 7;
      if (utc < (OPENS[symbol] ?? 0) || weekday === 0 || weekday === 6 || rows[i + 2] === rows[i + 3]) continue; // the last one: a flat candle, the market is closed
      const date = new Date(t * 60_000), month = date.getUTCFullYear() * 12 + date.getUTCMonth() - this.from;
      LENGTHS.forEach((length, k) => {
        const end = i + 5 * (length - 1);
        if (rows[end] !== t + length - 1 || utc + length > CLOSES || this.busy.has(t) || this.busy.has(t + length - 1)) return;
        const move = rows[end + 4] - rows[i + 1];
        if (move) ZONES.forEach((_, zone) => {
          const local = utc + this.#offset(zone, day), minute = (local + DAY) % DAY, its = (weekday + Math.floor(local / DAY) + 7) % 7;
          for (const kind of its === 0 || its === 6 ? [EVERY_DAY] : [EVERY_DAY, its]) this.counts[this.#at(pair, zone, k, kind, month, minute) + (move > 0 ? 0 : 1)]++;
        });
      });
    }
  }

  /** [rises, falls] in the months from <= month < to. */
  sum(pair, { zone, k, weekday, minute }, from, to) {
    let up = 0, down = 0;
    for (let month = Math.max(0, from); month < to; month++) {
      const at = this.#at(pair, zone, k, weekday, month, minute);
      up += this.counts[at];
      down += this.counts[at + 1];
    }
    return [up, down];
  }

  /** The events that stand out in all months before `until`, the daily ones and the clearest first, each with every pair that takes part. */
  events(until = this.months) {
    const found = [];
    for (let pair = 0; pair < this.symbols.length; pair++) for (let zone = 0; zone < ZONES.length; zone++) for (let k = 0; k < LENGTHS.length; k++) {
      for (let weekday = EVERY_DAY; weekday < 6; weekday++) for (let minute = 0; minute < DAY; minute++) {
        const moment = { zone, k, weekday, minute }, z = Math.abs(clarity(this.sum(pair, moment, 0, until), weekday));
        if (z >= demands(weekday).proven) found.push({ ...moment, z });
      }
    }
    const moment = ({ zone, minute }) => minute + TO_BERLIN[zone];
    const near = (a, b) => Math.abs((moment(a) - moment(b) + DAY * 1.5) % DAY - DAY / 2) <= APART;
    const events = [];
    for (const one of found.sort((a, b) => Math.min(a.weekday, 1) - Math.min(b.weekday, 1) || b.z - a.z)) {
      if (events.some(({ seed }) => near(seed, one))) continue;
      // One move shows itself in both zones and in several minutes and lengths: all pairs together tell which is the real one.
      const best = found.filter(other => near(one, other) && other.weekday === one.weekday).map(other => ({ ...other, evidence: this.#evidence(other, until) })).reduce((a, b) => (b.evidence > a.evidence ? b : a));
      events.push({ ...best, seed: one, length: LENGTHS[best.k], pairs: this.#pairsOf(best, until) });
    }
    return events;
  }

  #evidence(moment, until) {
    return this.symbols.reduce((sum, _, pair) => sum + clarity(this.sum(pair, moment, 0, until), moment.weekday) ** 2, 0);
  }

  #pairsOf(moment, until) {
    return this.symbols.flatMap((symbol, pair) => {
      const all = this.sum(pair, moment, 0, until), z = clarity(all, moment.weekday);
      if (Math.abs(z) < demands(moment.weekday).follows) return [];
      const fresh = this.sum(pair, moment, until - FRESH_MONTHS, until), side = Math.sign(z);
      const turn = ([up, down]) => (side > 0 ? [up, down] : [down, up]);
      return [{ symbol, pair, side, all: turn(all), fresh: turn(fresh), next: until < this.months ? turn(this.sum(pair, moment, until, until + 1)) : null }];
    });
  }
}

/** How far a result is from what a coin would give, in standard deviations. */
function clarity([up, down], weekday) { return up + down < demands(weekday).days ? 0 : (up - down) / Math.sqrt(up + down); }

export const timeOf = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
