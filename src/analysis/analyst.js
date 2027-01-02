// Looks over the whole market and says which option is the best one right now.
//
// Three kinds of candidates, and they are never mixed up. Two have an advantage proven on days they had not seen:
//  - `return`: an OTC pair is due to jump back to the real price (see sync.js);
//  - `clock`: a real pair goes the same way at the same minute of most trading days (see clock.js).
// The third has none:
//  - `technical`: classic setups on several timeframes. On OTC quotes they win as often as a coin does.

import { breakEvenWinRate } from '../po/market.js';
import { ANALYSED, examine } from './technical.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SHORTEST_RETURN = 1800; // seconds: shorter options give a return too little time
const WORTH = 0.01; // a shorter option is taken when it promises almost as much as the best one
// Payouts of OTC pairs wander between 20% and 92%. A low one reaches a good one within an hour about every second time.
const PATIENCE = { payout: 85, hope: 0.013 }; // hope: the chance of that within the next minute
const CANDLES = 1000;
const CANDLES_AT_ONCE = 450; // for a pair whose candles are not stored yet: more of them would take half a minute

/** What a stake of 1 brings on average. */
export const expectedValue = (chance, payout) => chance * (1 + payout / 100) - 1;

/** Is it better to wait for a higher payout? What the next minute may add is weighed against the risk that the pair returns in it. */
function isEarly({ chance, value, expiry, asset, view }) {
  const gain = PATIENCE.hope * chance * Math.max(0, PATIENCE.payout - asset.payout) / 100;
  const risk = -Math.log(1 - view.back) / (expiry / 60);
  return gain > risk * value;
}

export class Analyst {
  #feed; #recorder; #returns; #clock; #memory; #now;

  constructor({ feed, recorder, returns, clock, memory, now = Date.now }) {
    this.#feed = feed;
    this.#recorder = recorder;
    this.#returns = returns;
    this.#clock = clock;
    this.#memory = memory;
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
      return view && { kind: 'return', asset, expiry, side: view.direction, chance: view.chance, value: expectedValue(view.chance, asset.payout), view };
    }).filter(Boolean);
    if (!options.length) return null;
    const most = Math.max(...options.map(({ value }) => value));
    const best = options.find(({ value }) => value >= most - WORTH);
    return { ...best, early: isEarly(best) };
  }

  /**
   * The best option at every event of the clock between two moments, in order of time. `at`: when to open it. Until then
   * payouts change, so events that are still far away (`soon` is false) are chosen by their chance alone.
   */
  events(from, to, { soon = true } = {}) {
    return this.#clock.moments(from, to).flatMap(({ at, minutes, note, pairs }) => {
      const options = pairs.map(pair => ({ pair, asset: this.#feed.assets.get(pair.symbol) }))
        .filter(({ asset }) => asset?.expiries.includes(minutes * 60) && (!soon || asset.active))
        .map(({ pair, asset }) => ({ kind: 'clock', asset, at, expiry: minutes * 60, side: pair.side, chance: pair.chance, value: expectedValue(pair.chance, asset.payout), view: { ...pair, note } }))
        .sort((a, b) => (soon ? b.value - a.value : b.chance - a.chance));
      return options.length ? [{ ...options[0], others: options.slice(1).map(({ asset, side, chance }) => ({ asset, side, chance })) }] : [];
    });
  }

  /**
   * The next strong moments in order of time: the events of the clock, and for every OTC pair the time when its chance
   * reaches `minChance` if it does not return before. The payout of that time nobody knows; `early` tells whether the
   * present one is worth taking, see returns().
   * @returns {{ kind: string, asset: object, at: number, expiry: number, chance: number, side: number, early?: boolean }[]}
   */
  plan({ minChance, hours = 96 }) {
    const now = this.#now(), start = Math.ceil(now / (30 * MINUTE)) * 30 * MINUTE;
    const found = this.events(now, now + hours * HOUR, { soon: false }).filter(({ chance }) => chance >= minChance);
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

  /** Technical candidates among the pairs that are ready, the most convincing first. */
  async technical({ minPayout = 0, limit = Infinity } = {}) {
    const found = [];
    for (const asset of this.ready(minPayout)) {
      const view = await this.#examine(asset).catch(() => null); // a pair whose candles cannot be had is simply left out
      if (view?.main) found.push(this.#technical(asset, view));
    }
    return found.sort((a, b) => rank(b) - rank(a)).slice(0, limit);
  }

  #technical(asset, view) {
    const { expiry } = view.main, { side } = view;
    // On an OTC pair a return may come during any option, so its direction counts for every kind of signal.
    const pull = asset.otc ? this.#returns.outlook(asset, expiry * 1000) : null;
    const chance = view.chance + (pull ? side * pull.direction * (pull.chance - 0.5) : 0);
    return { kind: 'technical', asset, expiry, side, chance, value: expectedValue(chance, asset.payout), view };
  }

  /** Everything about one pair: { asset, back, technical }, each part null when there is nothing to say. */
  async pair(asset) {
    await this.#returns.refresh(asset.symbol);
    const view = await this.#examine(asset);
    return { asset, back: asset.otc ? this.#bestReturn(asset, this.#now()) : null, events: this.#eventsOf(asset.symbol), technical: view?.main ? this.#technical(asset, view) : null, trends: view?.trends ?? [] };
  }

  /** The events of the clock in which a pair takes part, each once, the nearest first. */
  #eventsOf(symbol) {
    const now = this.#now(), found = new Map();
    for (const { at, minutes, pairs } of this.#clock.moments(now, now + 96 * HOUR)) {
      const pair = pairs.find(one => one.symbol === symbol), time = at % (24 * HOUR);
      if (pair && !found.has(time)) found.set(time, { ...pair, at, expiry: minutes * 60 });
    }
    return [...found.values()];
  }

  #examine(asset) {
    return examine(periodS => this.#recorder.candles(asset.symbol, periodS, Math.min(CANDLES, this.#recorder.atHand(asset.symbol, periodS) || CANDLES_AT_ONCE)), {
      now: this.#now(), expiries: asset.expiries, market: asset.otc ? 'otc' : 'real', memory: this.#memory,
    });
  }
}

/** Money first; what agrees on the chart decides between almost equal ones. */
const rank = ({ value, view }) => value + 0.004 * view.points;

/** Share of wins a pair needs to break even, for the texts. */
export const breakEven = asset => breakEvenWinRate(asset.payout);
