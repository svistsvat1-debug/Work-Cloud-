// Looks over the whole market and says which option is the best one right now.
//
// Six kinds of candidates, and they are never mixed up. Four have an advantage proven on days they had not seen:
//  - `return`: an OTC pair is due to jump back to the real price (see sync.js);
//  - `clock`: a real pair goes the same way at the same minute of most trading days (see clock.js);
//  - `news`: real pairs sink right before scheduled news and come back right after it (see clock.js);
//  - `boomerang`: a real pair comes back after a candle far too big for its chart (see boomerang.js).
// The others have none. On OTC quotes they win as often as a coin does:
//  - `technical`: classic setups on all timeframes, for options from a minute to four hours;
//  - `turbo`: the same on candles of five seconds, for options of 15 and 30 seconds.

import { breakEvenWinRate, isTraded } from '../po/market.js';
import { PERIODS } from '../quotes/history.js';
import * as boomerang from './boomerang.js';
import { toSeries } from './series.js';
import { Chart, strongestLevels } from './chart.js';
import { ANALYSED, FIRST, LOOK, examine, survey } from './technical.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SHORTEST_RETURN = 1800; // seconds: shorter options give a return too little time
const WORTH = 0.01; // a shorter option is taken when it promises almost as much as the best one
// Payouts of OTC pairs wander between 20% and 92%. A low one reaches a good one within an hour about every second time.
const PATIENCE = { payout: 85, hope: 0.013 }; // hope: the chance of that within the next minute
const NEWS_AROUND = 15 * MINUTE; // so near to scheduled news the chart of a real pair tells nothing
const LONGEST = 4 * HOUR; // the longest option there is
const CANDLES = 1000;
const CANDLES_AT_ONCE = 450; // for a pair whose candles are not stored yet: more of them would take half a minute
const DRAWN = 80; // candles in a picture
const TURBO = { expiries: [15, 30], pairs: 30 }; // so many of the best payouts are looked at: their quotes must be of this very second
const AGREES = 0.004; // what one more confirmation is worth, in average profit: less than 1% of payout

/** Signals with a measured advantage; the others are for practice. */
export const isProven = kind => kind !== 'technical' && kind !== 'turbo';

/** What a stake of 1 brings on average. */
export const expectedValue = (chance, payout) => chance * (1 + payout / 100) - 1;

/** Is it better to wait for a higher payout? What the next minute may add is weighed against the risk that the pair returns in it. */
function isEarly({ chance, value, expiry, asset, view }) {
  const gain = PATIENCE.hope * chance * Math.max(0, PATIENCE.payout - asset.payout) / 100;
  const risk = -Math.log(1 - view.back) / (expiry / 60);
  return gain > risk * value;
}

export class Analyst {
  #feed; #recorder; #returns; #clock; #memory; #experience; #now;
  #surveys = new Map(); // `${symbol} ${periodS}` -> what its last closed candle shows, see survey()

  constructor({ feed, recorder, returns, clock, memory, experience, now = Date.now }) {
    this.#feed = feed;
    this.#recorder = recorder;
    this.#returns = returns;
    this.#clock = clock;
    this.#memory = memory;
    this.#experience = experience;
    this.#now = now;
  }

  /**
   * The best option on the return of every pair, the most valuable first. Small payouts are welcome here:
   * an almost certain return pays at 50% as well, and the value already takes the payout into account.
   * `early`: the payout is low now and it is worth waiting for a better one.
   */
  returns(at = this.#now()) {
    const found = [];
    for (const asset of this.#feed.active()) {
      if (!asset.otc) continue;
      const option = this.#bestReturn(asset, at);
      if (option) found.push(option);
    }
    return found.sort((a, b) => b.value - a.value);
  }

  /**
   * Looks at a return candidate once more with quotes of this second. Returns it renewed,
   * or null when the pair has just returned or cannot be reached.
   */
  async confirm({ asset }) {
    const { symbol } = asset;
    const { last } = this.#returns.walk(symbol);
    await this.#returns.refresh(symbol);
    const walk = this.#returns.walk(symbol);
    if (walk.last !== last || this.#now() - walk.until > 2 * MINUTE) return null;
    return this.#bestReturn(this.#feed.assets.get(symbol), this.#now());
  }

  #bestReturn(asset, at) {
    const options = asset.expiries.filter(expiry => expiry >= SHORTEST_RETURN).map(expiry => {
      const view = this.#returns.outlook(asset, expiry * 1000, at);
      if (!view) return null;
      const chance = this.#experience.chance('return', view.chance);
      return { kind: 'return', asset, expiry, side: view.direction, chance, value: expectedValue(chance, asset.payout), view };
    }).filter(Boolean);
    if (!options.length) return null;
    const most = Math.max(...options.map(({ value }) => value));
    const best = options.find(({ value }) => value >= most - WORTH);
    return { ...best, early: isEarly(best) };
  }

  /**
   * The best option at every event of ClockWatch between two moments, in order of time. `at`: when to open it. Until then
   * payouts change, so events that are still far away (`soon` is false) are chosen by their chance alone.
   */
  events(from, to, { soon = true } = {}) {
    return this.#clock.moments(from, to).flatMap(({ kind, at, minutes, pairs, ...about }) => {
      const options = pairs.map(pair => ({ pair, asset: this.#feed.assets.get(pair.symbol) }))
        .filter(({ asset }) => asset?.expiries.includes(minutes * 60) && isTraded(asset, at, at + minutes * MINUTE) && (!soon || (asset.active && !this.#isFrozen(asset))))
        .map(({ pair, asset }) => {
          const chance = this.#experience.chance(kind, pair.chance);
          return { kind, asset, at, expiry: minutes * 60, side: pair.side, chance, value: expectedValue(chance, asset.payout), view: { ...pair, ...about } };
        })
        .sort((a, b) => (soon ? b.value - a.value : b.chance - a.chance));
      return options.length ? [{ ...options[0], others: options.slice(1).map(({ asset, side, chance }) => ({ asset, side, chance })) }] : [];
    });
  }

  /**
   * The boomerang of this very minute: of all pairs whose candle has just closed far too big the one that promises most,
   * the others in `others`. null when there is none, when it is too late for it, or when scheduled news comes out at the
   * close of the candle or before the option ends.
   */
  async boomerang() {
    const now = this.#now(), closed = Math.floor(now / boomerang.STEP) * boomerang.STEP, ends = now + boomerang.EXPIRY * 1000;
    if (now > closed + boomerang.GRACE || this.#news().some(release => release >= closed && release <= ends)) return null;
    const options = [];
    for (const asset of this.#feed.active()) {
      if (asset.otc || !boomerang.isMeasured(asset.symbol) || !asset.expiries.includes(boomerang.EXPIRY) || !isTraded(asset, now, ends)) continue;
      const view = await this.#boomerangOf(asset, closed).catch(() => null); // a pair whose candles cannot be had is simply left out
      if (!view) continue;
      const chance = this.#experience.chance('boomerang', view.chance);
      options.push({ kind: 'boomerang', asset, expiry: boomerang.EXPIRY, side: view.side, chance, value: expectedValue(chance, asset.payout), view });
    }
    options.sort((a, b) => b.value - a.value);
    return options.length ? { ...options[0], others: options.slice(1).map(({ asset, side, chance }) => ({ asset, side, chance })) } : null;
  }

  async #boomerangOf({ symbol }, closed) {
    const chart = boomerang.readChart((await this.#recorder.candles(symbol, boomerang.STEP / 1000, boomerang.CANDLES)).closed);
    const found = boomerang.boomerangAt(chart, chart.n - 1);
    return found?.at === closed ? { ...found, chance: boomerang.chanceOf(found, symbol) } : null;
  }

  /** Until when the calendar of news is filled in; null without one. */
  get newsEnd() { return this.#clock.lastNews ? Date.parse(this.#clock.lastNews) : null; }

  /**
   * The next strong moments in order of time: the events of a week, and for every OTC pair the time when its chance
   * reaches `minChance` if it does not return before. The payout of that time nobody knows; `early` tells whether the
   * present one is worth taking, see returns().
   * @returns {{ kind: string, asset: object, at: number, expiry: number, chance: number, side: number, early?: boolean }[]}
   */
  plan({ minChance, hours = 96 }) {
    const now = this.#now(), start = Math.ceil(now / (30 * MINUTE)) * 30 * MINUTE;
    const found = this.events(now, now + 7 * DAY, { soon: false }).filter(({ chance }) => chance >= minChance);
    for (const asset of this.#feed.active()) {
      if (!asset.otc) continue;
      for (let at = start; at < start + hours * HOUR; at += 30 * MINUTE) {
        const option = this.#bestReturn(asset, at);
        if (!option) break;
        if (option.chance < minChance) continue;
        found.push({ ...option, at });
        break;
      }
    }
    return found.sort((a, b) => a.at - b.at);
  }

  /** Pairs that can be analysed at once: their quotes are current and their candles are stored. */
  ready(minPayout = 0) {
    return this.#feed.active().filter(asset => asset.payout >= minPayout && this.#now() - this.#feed.knownUntil(asset.symbol) < 2 * MINUTE
      && ANALYSED.every(periodS => this.#recorder.atHand(asset.symbol, periodS)));
  }

  /**
   * Technical candidates among the pairs that are ready, the best first: money before all, then how much agrees and how
   * such setups did in the signals of the bot itself.
   * @param {{ minPayout?: number, from?: number, to?: number, limit?: number }} options from, to: how long the option may last, in seconds
   */
  async technical({ minPayout = 0, from = 60, to = Infinity, limit = Infinity } = {}) {
    const news = this.#news();
    const pairs = this.ready(minPayout).filter(asset => asset.otc || news.every(release => Math.abs(release - this.#now()) > NEWS_AROUND));
    return this.#best(pairs, 'technical', asset => this.#expiries(asset, news).filter(expiry => expiry >= from && expiry <= to), limit);
  }

  /** The same for options of 15 and 30 seconds: only OTC pairs have them. */
  async turbo({ minPayout = 0, limit = Infinity } = {}) {
    const pairs = this.ready(minPayout).filter(({ otc, minExpiry }) => otc && minExpiry <= TURBO.expiries[0]).slice(0, TURBO.pairs);
    const failed = await this.#feed.refreshAll(pairs.map(({ symbol }) => symbol)); // a minute is old for such an option
    return this.#best(pairs.filter(({ symbol }) => !failed.includes(symbol)), 'turbo', () => TURBO.expiries, limit);
  }

  async #best(pairs, kind, expiriesOf, limit) {
    const found = [];
    for (const asset of pairs) {
      if (this.#isFrozen(asset)) continue;
      const view = await this.#examine(asset, kind === 'turbo' ? LOOK.turbo : LOOK.usual, expiriesOf(asset)).catch(() => null); // a pair whose candles cannot be had is simply left out
      if (view?.main) found.push(this.#technical(asset, view, kind));
    }
    return found.sort((a, b) => rank(b) - rank(a)).slice(0, limit);
  }

  /** The broker keeps some pairs on its list although their price has not changed for months. */
  #isFrozen({ symbol }) {
    const stored = this.#recorder.storedCandles(symbol, PERIODS.m1, this.#now() - 2 * HOUR);
    return stored !== null && stored.candles.slice(-60).every(({ h, l }) => h === l);
  }

  #technical(asset, view, kind = 'technical') {
    const { expiry } = view.main, { side } = view;
    // On an OTC pair a return may come during any option, so its direction counts for every kind of signal.
    const pull = asset.otc ? this.#returns.outlook(asset, expiry * 1000) : null;
    const chance = view.chance + (pull ? side * pull.direction * (pull.chance - 0.5) : 0);
    return { kind, asset, expiry, side, chance, value: expectedValue(chance, asset.payout), trust: this.#experience.trust(asset, view), view };
  }

  /** Everything about one pair: { asset, frozen, back, events, technical, trends }; what there is nothing to say about is null. */
  async pair(asset) {
    await this.#returns.refresh(asset.symbol);
    const view = await this.#examine(asset, LOOK.usual, this.#expiries(asset)), frozen = asset.active && this.#isFrozen(asset);
    return { asset, frozen, back: asset.otc ? this.#bestReturn(asset, this.#now()) : null, events: this.#eventsOf(asset.symbol), technical: view.main && !frozen ? this.#technical(asset, view) : null, trends: view.trends };
  }

  /** The events of a week in which a pair takes part, the nearest first: every minute of the day once, every phase of the news once. */
  #eventsOf(symbol) {
    const now = this.#now(), found = new Map();
    for (const { kind, at, minutes, phase, on, pairs } of this.#clock.moments(now, now + 7 * DAY)) {
      const pair = pairs.find(one => one.symbol === symbol), sort = phase ?? at % DAY;
      if (pair && !found.has(sort)) found.set(sort, { ...pair, chance: this.#experience.chance(kind, pair.chance), kind, phase, on, at, expiry: minutes * 60 });
    }
    return [...found.values()];
  }

  /** When scheduled news comes out, from the last ones that may still be felt to those that the longest option could meet. */
  #news() {
    const now = this.#now();
    return this.#clock.releases(now - NEWS_AROUND, now + LONGEST + MINUTE);
  }

  /** Options that close while the pair is still traded and, on the real market, before the next news. */
  #expiries(asset, news = this.#news()) {
    const now = this.#now(), ends = expiry => now + expiry * 1000;
    return asset.expiries.filter(expiry => isTraded(asset, now, ends(expiry)) && (asset.otc || news.every(release => release < now || release > ends(expiry) + MINUTE)));
  }

  async #examine(asset, frames, expiries) {
    const views = [];
    for (const frame of frames) views.push(await this.#survey(asset, frame));
    return examine(views.filter(Boolean), { now: this.#now(), expiries, market: asset.otc ? 'otc' : 'real', memory: this.#memory });
  }

  /** Charts are looked at once per candle: until the next one closes, the answer is the same. */
  async #survey(asset, frame) {
    const key = `${asset.symbol} ${frame.periodS}`, step = frame.periodS * 1000, known = this.#surveys.get(key);
    if (known && this.#now() < known.t + 2 * step) return known;
    const { closed } = await this.#candles(asset, frame.periodS);
    if (closed.length <= FIRST) return null;
    const view = survey(new Chart(toSeries(closed)), frame);
    this.#surveys.set(key, view);
    return view;
  }

  #candles({ symbol }, periodS) { return this.#recorder.candles(symbol, periodS, Math.min(CANDLES, this.#recorder.atHand(symbol, periodS) || CANDLES_AT_ONCE)); }

  /** What a picture of the chart needs: the last candles with the unfinished one, the averages that make the trend, the strongest levels. */
  async chart(asset, periodS) {
    const { closed, forming } = await this.#candles(asset, periodS);
    const candles = forming ? [...closed, forming] : closed, x = new Chart(toSeries(candles));
    return { periodS, candles: candles.slice(-DRAWN), slow: x.ema(50).slice(-DRAWN), slower: x.ema(200).slice(-DRAWN), levels: strongestLevels(x) };
  }
}

/** Money first; what agrees on the charts and what the bot has lived through decide between almost equal ones. */
const rank = ({ value, view, trust }) => value + AGREES * view.points + trust;

/** Share of wins a pair needs to break even, for the texts. */
export const breakEven = asset => breakEvenWinRate(asset.payout);
