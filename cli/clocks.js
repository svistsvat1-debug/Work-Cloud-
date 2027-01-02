// Statistics for `npm run study -- clock`: minutes of the day at which real pairs keep going the same way.

const DAY = 1440; // minutes
const EVENING = 1240; // the broker closes the real pairs at about 20:45 UTC
export const ZONES = ['Europe/Berlin', 'America/New_York']; // the market follows their clocks, summer time included
const TO_BERLIN = [0, 360]; // minutes; how the clocks differ most of the year, only to recognise the same moment
const LENGTHS = [1, 2, 3, 5]; // of the option, in minutes
const PROVEN = 6.5; // standard deviations. In the blind test the events below 6.5 did not come back often enough to pay
const FOLLOWS = 4; // enough for the other pairs at a minute that is already proven
const APART = 15; // minutes: closer ones are the same event
const LEAST_DAYS = 100;
const FRESH_MONTHS = 3;

/** How often every pair rose and fell after every minute of the day, separately for every month, zone and length. */
export class ClockCounts {
  #offsets = new Map();

  /** @param {number} from month since the year 0: year * 12 + month */
  constructor(symbols, from, months) {
    Object.assign(this, { symbols, from, months });
    this.counts = new Uint8Array(symbols.length * ZONES.length * LENGTHS.length * months * DAY * 2);
  }

  #at(pair, zone, length, month, minute) {
    return ((((pair * ZONES.length + zone) * LENGTHS.length + length) * this.months + month) * DAY + minute) * 2;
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
      if (utc >= EVENING || weekday === 0 || weekday === 6 || rows[i + 2] === rows[i + 3]) continue; // the last one: a flat candle, the market is closed
      const date = new Date(t * 60_000), month = date.getUTCFullYear() * 12 + date.getUTCMonth() - this.from;
      LENGTHS.forEach((length, k) => {
        const end = i + 5 * (length - 1);
        if (rows[end] !== t + length - 1) return;
        const move = rows[end + 4] - rows[i + 1];
        if (move) ZONES.forEach((_, zone) => { this.counts[this.#at(pair, zone, k, month, (utc + this.#offset(zone, day) + DAY) % DAY) + (move > 0 ? 0 : 1)]++; });
      });
    }
  }

  /** [rises, falls] in the months from <= month < to. */
  sum(pair, zone, length, minute, from, to) {
    let up = 0, down = 0;
    for (let month = Math.max(0, from); month < to; month++) {
      const at = this.#at(pair, zone, length, month, minute);
      up += this.counts[at];
      down += this.counts[at + 1];
    }
    return [up, down];
  }

  /** The events that stand out in all months before `until`, the clearest first, each with every pair that takes part. */
  events(until = this.months) {
    const found = [];
    for (let pair = 0; pair < this.symbols.length; pair++) for (let zone = 0; zone < ZONES.length; zone++) for (let k = 0; k < LENGTHS.length; k++) for (let minute = 0; minute < DAY; minute++) {
      const z = Math.abs(clarity(this.sum(pair, zone, k, minute, 0, until)));
      if (z >= PROVEN) found.push({ zone, k, minute, z });
    }
    const moment = ({ zone, minute }) => minute + TO_BERLIN[zone];
    const near = (a, b) => Math.abs((moment(a) - moment(b) + DAY * 1.5) % DAY - DAY / 2) <= APART;
    const events = [];
    for (const one of found.sort((a, b) => b.z - a.z)) {
      if (events.some(({ seed }) => near(seed, one))) continue;
      // One move shows itself in both zones and in several minutes and lengths: all pairs together tell which is the real one.
      const best = found.filter(other => near(one, other)).map(other => ({ ...other, evidence: this.#evidence(other, until) })).reduce((a, b) => (b.evidence > a.evidence ? b : a));
      events.push({ ...best, seed: one, length: LENGTHS[best.k], pairs: this.#pairsOf(best, until) });
    }
    return events;
  }

  #evidence({ zone, k, minute }, until) {
    return this.symbols.reduce((sum, _, pair) => sum + clarity(this.sum(pair, zone, k, minute, 0, until)) ** 2, 0);
  }

  #pairsOf({ zone, k, minute }, until) {
    return this.symbols.flatMap((symbol, pair) => {
      const all = this.sum(pair, zone, k, minute, 0, until), z = clarity(all);
      if (Math.abs(z) < FOLLOWS) return [];
      const fresh = this.sum(pair, zone, k, minute, until - FRESH_MONTHS, until), side = Math.sign(z);
      const turn = ([up, down]) => (side > 0 ? [up, down] : [down, up]);
      return [{ symbol, pair, side, all: turn(all), fresh: turn(fresh), next: until < this.months ? turn(this.sum(pair, zone, k, minute, until, until + 1)) : null }];
    });
  }
}

/** How far a result is from what a coin would give, in standard deviations. */
function clarity([up, down]) { return up + down < LEAST_DAYS ? 0 : (up - down) / Math.sqrt(up + down); }

export const timeOf = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
