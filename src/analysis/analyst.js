// Looks over the whole market and says which option is the best one right now.
//
// Six kinds of candidates, and they are never mixed up. Four have an advantage proven on days they had not seen:
//  - `return`: an OTC pair is due to jump back to the real price (see sync.js);
//  - `clock`: a real pair goes the same way at the same minute of most trading days (see clock.js);
//  - `news`: real pairs sink right before scheduled news and come back right after it (see clock.js);
//  - `boomerang`: a real pair comes back after a candle far too big for its chart (see boomerang.js).
//  - `recoil`: the same at any minute, found by a model that has learnt from every jump since 2021 (see recoil.js).
// The others have none. On OTC quotes they win as often as a coin does:
//  - `technical`: the pair whose structure is the clearest on all timeframes, for options from a minute to four hours (see trader.js);
//  - `turbo`: setups on candles of five seconds, for options of 15 and 30 seconds.

import { breakEvenWinRate, isTraded } from '../po/market.js';
import { PERIODS } from '../quotes/history.js';
import * as boomerang from './boomerang.js';
import * as clock from './clock.js';
import * as recoil from './recoil.js';
import { toSeries } from './series.js';
import { Chart, strongestLevels } from './chart.js';
import { MOVE_OF_SCENARIO, bestTime, windowOf } from './expiry.js';
import { readFrame } from './map.js';
import { lookBack } from './past.js';
import { review, stepOf, wayOf } from './review.js';
import { ANALYSED, FEWEST, FIRST, LOOK, examine, examineQuick, survey } from './technical.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SHORTEST_RETURN = 1800; // seconds: shorter options give a return too little time
const WORTH = 0.01; // a shorter option is taken when it promises almost as much as the best one
// Payouts of OTC pairs wander between 20% and 92%. A low one reaches a good one within an hour about every second time.
const PATIENCE = { payout: 85, hope: 0.013 }; // hope: the chance of that within the next minute
const HABITS_SHOWN = 4; // of one pair
const NEWS_AROUND = 15 * MINUTE; // so near to scheduled news the chart of a real pair tells nothing
const LONGEST = 4 * HOUR; // the longest option there is
const CANDLES = 1000;
const CANDLES_AT_ONCE = 450; // for a pair whose candles are not stored yet: more of them would take half a minute
const DRAWN = 80; // candles in a picture
const TURBO = { expiries: [15, 30], pairs: 30 }; // so many of the best payouts are looked at: their quotes must be of this very second
const AGREES = 0.004; // turbo: what one more confirmation is worth, in average profit: less than 1% of payout
const CLEAR = 0.1; // technical: what a hundred points of the trader's system are worth; 20 points, a much clearer picture, weigh as much as 4% of payout
const [M1, M5, M15, H1, H4] = ['M1', 'M5', 'M15', 'H1', 'H4'].map(wanted => LOOK.usual.find(({ name }) => name === wanted));
/** By which candles the time of an option is chosen: the first whose `until` it does not exceed, in seconds. */
const TIMED = [{ ...M1, until: 300 }, { ...M5, until: 1800 }, { ...M15, until: Infinity }];
const REVIEWED = { short: [M1, M5, M15, H1], long: [M5, M15, H1, H4], until: 900 }; // where the reasons of a loss are looked for; until: seconds of a short option
const WARM = 450; // candles before the opening
const SEEN = [M15, M5, M1], SHOWN = 20; // candles that the minds are shown
const PAST = 3000; // candles in which similar places are looked for
const PREPARED = 120; // charts a minute that are looked at before anybody asks
const LIGHT = 0.1; // a chart without setups takes so much of the work of one with them

/** Signals with a measured advantage; the others are for practice. */
export const isProven = kind => !['lean', 'technical', 'turbo'].includes(kind);
/** Two opinions about one option: halfway between their odds. */
const middle = (a, b) => { const odds = Math.sqrt(a / (1 - a) * b / (1 - b)); return odds / (1 + odds); };
/** From this chance a jump is a better answer to whoever asks than a technical signal, which wins every second time. */
export const LEAN = 0.53;

/** What a stake of 1 brings on average. */
/** How often the pair with the clearest structure went the way of the plan: 51% of 37 747 on real pairs in six years, half on OTC. */
const baseChance = ({ otc }) => (otc ? 0.5 : 0.51);
export const expectedValue = (chance, payout) => chance * (1 + payout / 100) - 1;

/** Is it better to wait for a higher payout? What the next minute may add is weighed against the risk that the pair returns in it. */
function isEarly({ chance, value, expiry, asset, view }) {
  const gain = PATIENCE.hope * chance * Math.max(0, PATIENCE.payout - asset.payout) / 100;
  const risk = -Math.log(1 - view.back) / (expiry / 60);
  return gain > risk * value;
}

export class Analyst {
  #feed; #recorder; #returns; #clock; #memory; #experience; #model; #now;
  #surveys = new Map(); // `${symbol} ${periodS}` -> what its last closed candle shows, see survey()

  /** @param {{ model: object }} options model: of the recoil, see src/knowledge/recoil.js */
  constructor({ feed, recorder, returns, clock, memory, experience, model, now = Date.now }) {
    this.#feed = feed;
    this.#recorder = recorder;
    this.#returns = returns;
    this.#clock = clock;
    this.#memory = memory;
    this.#experience = experience;
    this.#model = model;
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
   * `wayOf`: (symbol, side) => what the price has done to the chance of an event by now, see nextEvents().
   */
  events(from, to, { soon = true, wayOf = () => 0 } = {}) {
    return this.#clock.moments(from, to).flatMap(({ kind, at, minutes, pairs, ...about }) => {
      const options = pairs.map(pair => ({ pair, asset: this.#feed.assets.get(pair.symbol) }))
        .filter(({ asset }) => asset?.expiries.includes(minutes * 60) && isTraded(asset, at, at + minutes * MINUTE) && (!soon || (asset.active && !this.#isFrozen(asset))))
        .map(({ pair, asset }) => {
          const way = clock.hasWay({ kind, ...about }, pair) ? wayOf(pair.symbol, pair.side) : 0, chance = this.#experience.chance(kind, clock.afterWay(pair.chance, way));
          return { kind, asset, at, expiry: minutes * 60, side: pair.side, chance, value: expectedValue(chance, asset.payout), view: { ...pair, ...about, way } };
        })
        .sort((a, b) => (soon ? b.value - a.value : b.chance - a.chance));
      return options.length ? [{ ...options[0], others: options.slice(1).map(({ asset, side, chance }) => ({ asset, side, chance })) }] : [];
    });
  }

  /** The same for events a few minutes ahead, whose chance already depends on the way of every pair. */
  async nextEvents(from, to) {
    const symbols = this.#clock.moments(from, to).flatMap(({ pairs, ...about }) => pairs.filter(pair => clock.hasWay(about, pair)).map(({ symbol }) => symbol)).filter(symbol => this.#feed.assets.get(symbol)?.active);
    const candles = new Map(await Promise.all([...new Set(symbols)].map(async symbol =>
      [symbol, await this.#recorder.candles(symbol, PERIODS.m1, clock.WAY_CANDLES).then(({ closed }) => closed, () => [])]))); // without candles the chance stays as it is
    return this.events(from, to, { wayOf: (symbol, side) => clock.wayOf(candles.get(symbol) ?? [], side) });
  }

  /**
   * The boomerang of this very minute: of all pairs whose candle has just closed far too big the one that promises most,
   * the others in `others`. null when there is none, when it is too late for it, or when scheduled news comes out at the
   * close of the candle or before the option ends. The model of the recoil sees the same jump with other eyes, so the
   * chance is the middle of both opinions: blindly it made 66.5% of what had been 63.2%.
   */
  async boomerang() {
    const now = this.#now(), closed = Math.floor(now / boomerang.STEP) * boomerang.STEP, ends = now + boomerang.EXPIRY * 1000;
    if (now > closed + boomerang.GRACE || this.#news().some(release => release >= closed && release <= ends)) return null;
    const options = [];
    for (const asset of this.#feed.active()) {
      if (asset.otc || !boomerang.isMeasured(asset.symbol) || !asset.expiries.includes(boomerang.EXPIRY) || !isTraded(asset, now, ends)) continue;
      const view = await this.#boomerangOf(asset, closed).catch(() => null); // a pair whose candles cannot be had is simply left out
      if (view) options.push({ kind: 'boomerang', asset, expiry: boomerang.EXPIRY, side: view.side, view });
    }
    if (!options.length) return null;
    const jumps = new Map((await this.#jumps()).map(jump => [jump.asset.symbol, jump]));
    for (const option of options) {
      const { asset, side, view } = option, jump = jumps.get(asset.symbol);
      if (jump) view.chance = middle(view.chance, jump.back === side ? jump.chance : 1 - jump.chance);
      option.chance = this.#experience.chance('boomerang', view.chance);
      option.value = expectedValue(option.chance, asset.payout);
    }
    options.sort((a, b) => b.value - a.value);
    return { ...options[0], others: options.slice(1).map(({ asset, side, chance }) => ({ asset, side, chance })) };
  }

  async #boomerangOf({ symbol }, closed) {
    const chart = boomerang.readChart((await this.#recorder.candles(symbol, boomerang.STEP / 1000, boomerang.CANDLES)).closed);
    const found = boomerang.boomerangAt(chart, chart.n - 1);
    return found?.at === closed ? { ...found, chance: boomerang.chanceOf(found, symbol) } : null;
  }

  /**
   * The recoil of this very minute: of all real pairs that have just jumped the one where the way back pays best, the
   * others in `others`. null when there is none, or when scheduled news is too close.
   */
  async recoil() {
    const options = (await this.#jumps()).map(({ back, chance: measured, ...jump }) => {
      const chance = this.#experience.chance('recoil', measured);
      return { ...jump, kind: 'recoil', side: back, chance, value: expectedValue(chance, jump.asset.payout), view: { ...jump.view, chance } };
    }).sort((a, b) => b.value - a.value);
    return options.length ? { ...options[0], others: options.slice(1).filter(({ value }) => value > 0).map(({ asset, side, chance }) => ({ asset, side, chance })) } : null;
  }

  /**
   * For whoever asks when nothing strong is due: the same jumps of this minute, the best first, whichever way the model
   * leans, so a jump that it expects to go on counts too. They win 55% and hardly pay; still better than a coin.
   */
  async leans({ minPayout }) {
    return (await this.#jumps()).filter(({ asset }) => asset.payout >= minPayout).map(({ back, chance: returns, ...jump }) => {
      const on = returns < 0.5, chance = on ? 1 - returns : returns;
      return { ...jump, kind: 'lean', side: on ? -back : back, chance, value: expectedValue(chance, jump.asset.payout), view: { ...jump.view, chance, on } };
    }).filter(({ chance }) => chance >= LEAN).sort((a, b) => b.value - a.value);
  }

  /** All real pairs that have jumped in the minute that has just closed: `back` – the side of the way back, `chance` – how likely it is. */
  async #jumps() {
    const now = this.#now(), opens = Math.floor(now / MINUTE), last = recoil.HISTORY - 1, ends = now + recoil.EXPIRY * 1000;
    if (recoil.isBusy(opens, this.#news().map(release => release / MINUTE))) return [];
    const pairs = Object.keys(this.#model.pairs), seen = [];
    for (const asset of this.#feed.active()) {
      if (asset.otc || !pairs.includes(asset.symbol) || !asset.expiries.includes(recoil.EXPIRY) || !isTraded(asset, now, ends) || this.#recorder.atHand(asset.symbol, PERIODS.m1) < recoil.HISTORY) continue;
      const candles = await this.#recorder.candles(asset.symbol, PERIODS.m1, recoil.HISTORY).catch(() => null); // a pair whose candles cannot be had is simply left out
      if (candles) seen.push({ asset, bars: recoil.toBars(candles.closed, this.#model.pairs[asset.symbol], opens - 1) });
    }
    const crowd = new Uint8Array(recoil.HISTORY).fill(seen.reduce((sum, { bars }) => sum + recoil.crowdOf(bars)[last], 0)); // only its last minute is asked for
    return seen.flatMap(({ asset, bars }) => {
      const { side, jump, row } = recoil.readBars(bars, pairs.indexOf(asset.symbol), crowd, this.#clock.habits.past(asset.symbol));
      if (!jump[last]) return [];
      return [{ asset, expiry: recoil.EXPIRY, back: -side[last], chance: recoil.chanceOf(row(last), this.#model), view: { at: opens * MINUTE, ...recoil.jumpOf(row(last)), crowd: crowd[last] - 1 } }];
    });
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
   * Technical candidates among the pairs that are ready, the best first: how clear the picture is, and how much the pair pays.
   * Every pair has one, so somebody always is the best. Their time is a first guess, see timed().
   * @param {{ minPayout?: number, from?: number, to?: number }} options from, to: how long the option may last, in seconds
   */
  async technical({ minPayout = 0, from = 60, to = Infinity } = {}) {
    const news = this.#news();
    const pairs = this.ready(minPayout).filter(asset => asset.otc || news.every(release => Math.abs(release - this.#now()) > NEWS_AROUND));
    return this.#best(pairs, LOOK.usual, asset => this.#expiries(asset, news).filter(expiry => expiry >= from && expiry <= to), (asset, views, options) => this.#clearest(asset, views, options));
  }

  /** The same for options of 15 and 30 seconds: only OTC pairs have them, and setups decide. */
  async turbo({ minPayout = 0 } = {}) {
    const pairs = this.ready(minPayout).filter(({ otc, minExpiry }) => otc && minExpiry <= TURBO.expiries[0]).slice(0, TURBO.pairs);
    const failed = await this.#feed.refreshAll(pairs.map(({ symbol }) => symbol)); // a minute is old for such an option
    return this.#best(pairs.filter(({ symbol }) => !failed.includes(symbol)), LOOK.turbo, () => TURBO.expiries, (asset, views, options) => {
      const view = examineQuick(views, options);
      return view.main && this.#candidate('turbo', asset, view, view.main.expiry, view.chance);
    });
  }

  /** @param {(asset: object, views: object[], options: object) => object | null} choose makes a candidate of what is seen on the charts */
  async #best(pairs, frames, expiriesOf, choose) {
    const found = [];
    for (const asset of pairs) {
      const expiries = expiriesOf(asset);
      if (!expiries.length || this.#isFrozen(asset)) continue;
      const candidate = await this.#views(asset, frames).then(views => choose(asset, views, this.#optionsOf(asset, expiries))).catch(() => null); // a pair whose candles cannot be had is simply left out
      if (candidate) found.push(candidate);
    }
    return found.sort((a, b) => rank(b) - rank(a));
  }

  /** The broker keeps some pairs on its list although their price has not changed for months. */
  #isFrozen({ symbol }) {
    const stored = this.#recorder.storedCandles(symbol, PERIODS.m1, this.#now() - 2 * HOUR);
    return stored !== null && stored.candles.slice(-60).every(({ h, l }) => h === l);
  }

  /** The side and the picture of a pair, see trader.js, with a time that fits the scenario. */
  #clearest(asset, views, options) {
    const view = examine(views, options);
    if (!view) return null;
    const frame = TIMED.find(({ until }) => options.expiries.at(-1) <= until), window = windowOf(MOVE_OF_SCENARIO[view.scenario], view.side, views.find(({ name }) => name === frame.name).time);
    const times = options.expiries.filter(expiry => expiry % frame.periodS === 0).map(expiry => ({ horizon: expiry / frame.periodS, chance: 0.5 }));
    if (!times.length) return null;
    return this.#candidate('technical', asset, { ...view, time: { frame: frame.name, periodS: frame.periodS, window, times: times.map(({ horizon }) => horizon) } }, bestTime(times, window).horizon * frame.periodS, baseChance(asset));
  }

  /** On an OTC pair a return may come during any option, so its direction counts for every kind of signal. */
  #candidate(kind, asset, view, expiry, chance) {
    const pull = asset.otc ? this.#returns.outlook(asset, expiry * 1000) : null;
    if (pull) chance += view.side * pull.direction * (pull.chance - 0.5);
    return { kind, asset, expiry, side: view.side, chance, value: expectedValue(chance, asset.payout), view };
  }

  /** Chooses the time of a technical candidate anew: how long the option should last by what the pair did in similar places of its past. */
  async timed(candidate) {
    const { asset, side, view } = candidate, { periodS, window, times } = view.time;
    const closed = await this.#closed(asset, { periodS }, PAST).catch(() => []), past = lookBack(closed, side, times);
    if (!past) return candidate;
    const { horizon } = bestTime(past.options, window);
    return { ...candidate, ...this.#candidate('technical', asset, { ...view, time: { ...view.time, past } }, horizon * periodS, baseChance(asset)) };
  }

  /** The charts of a pair in plain numbers, for somebody who cannot see them: the map of every timeframe and the last candles, in usual candles of M5 from the price. */
  async sight(asset) {
    const views = await this.#views(asset, LOOK.usual), { price, range: unit } = views.find(({ name }) => name === 'M5').map, far = x => Math.round((x - price) / unit * 10) / 10;
    const border = ({ zone, level, day }, side) => ({
      ...(zone ? { [zone.block ? 'ордер-блок' : 'FVG']: far(side > 0 ? zone.bottom : zone.top) } : {}), ...(level === null ? {} : { рівень: far(level) }), ...(day === null ? {} : { [side > 0 ? 'максимум вчора' : 'мінімум вчора']: far(day) }),
    });
    const way = side => (side > 0 ? 'вгору' : side < 0 ? 'вниз' : 'немає');
    const frames = views.map(({ name, map }) => [name, {
      структура: way(map.trend), 'чіткість від -1 (вниз) до 1 (вгору)': Math.round(map.clear * 10) / 10, 'середні EMA': way(map.average), 'місце в діапазоні, %': Math.round(map.place * 100),
      ...(map.leg ? { 'останній імпульс': way(map.leg.side), 'з нього забрав відкат, %': Math.round(map.leg.back * 100) } : {}),
      ...(map.broke ? { 'зламано структуру': `${way(map.broke.side)}, ${map.broke.ago} свічок тому` } : {}), ...(map.swept ? { 'знято стопи': `${map.swept.side > 0 ? 'знизу' : 'зверху'}, ${map.swept.ago} свічок тому` } : {}),
      вище: border(map.above, 1), нижче: border(map.below, -1), RSI: Math.round(map.rsi),
    }]);
    const candles = await Promise.all(SEEN.map(async frame => [frame.name, (await this.#closed(asset, frame, CANDLES)).slice(-SHOWN).map(({ o, h, l, c }) => [o, h, l, c].map(far))]));
    return { пара: asset.name, 'одиниця відстаней': 'звичайна свічка M5, 0 – ціна зараз', таймфрейми: Object.fromEntries(frames.toReversed()), 'останні свічки [відкриття, максимум, мінімум, закриття]': Object.fromEntries(candles) };
  }

  /** Everything about one pair: { asset, frozen, back, events, technical, trends }; what there is nothing to say about is null. */
  async pair(asset) {
    await this.#returns.refresh(asset.symbol);
    const views = await this.#views(asset, LOOK.usual), all = this.#expiries(asset), short = all.filter(expiry => expiry >= 60 && expiry <= TIMED[0].until), frozen = asset.active && this.#isFrozen(asset);
    const technical = frozen || !all.length ? null : this.#clearest(asset, views, this.#optionsOf(asset, short.length ? short : all));
    return { asset, frozen, back: asset.otc ? this.#bestReturn(asset, this.#now()) : null, events: this.#eventsOf(asset.symbol), technical: technical && await this.timed(technical), trends: views.map(({ name, trend }) => ({ name, side: trend })) };
  }

  /** The events of a week in which a pair takes part, the nearest first: every minute of the day once, every phase of the news once, and only its clearest habits. */
  #eventsOf(symbol) {
    const now = this.#now(), found = new Map();
    for (const { kind, at, minutes, phase, on, pairs } of this.#clock.moments(now, now + 7 * DAY)) {
      const pair = pairs.find(one => one.symbol === symbol), sort = phase ?? at % DAY;
      if (pair && !found.has(sort)) found.set(sort, { ...pair, chance: this.#experience.chance(kind, pair.chance), kind, phase, on, at, expiry: minutes * 60 });
    }
    const habits = [...found.values()].filter(({ share }) => share).sort((a, b) => b.chance - a.chance).slice(0, HABITS_SHOWN);
    return [...found.values()].filter(one => !one.share || habits.includes(one));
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

  #optionsOf({ otc }, expiries) { return { now: this.#now(), expiries, market: otc ? 'otc' : 'real', memory: this.#memory }; }

  /** What every chart of a pair shows; one that has not been loaded yet is left out. */
  async #views(asset, frames) {
    const views = [];
    for (const frame of frames) views.push(await this.#survey(asset, frame));
    return views.filter(Boolean);
  }

  /**
   * Looks at the charts with a new candle, so that whoever asks for a signal does not have to wait for it: the longer candles
   * first, because they stay true longer, and the best payouts first. What does not fit into this minute waits for the next one.
   */
  async prepare(minPayout) {
    let left = PREPARED;
    for (const frame of LOOK.usual.toReversed()) {
      for (const asset of this.ready(minPayout)) {
        if (this.#known(asset, frame)) continue;
        left -= frame.horizons.length ? 1 : LIGHT;
        if (left < 0) return;
        await this.#survey(asset, frame).catch(() => null); // a pair whose candles cannot be had is simply left out
        await new Promise(resolve => setTimeout(resolve, 0)); // quotes and the owner come first
      }
    }
  }

  #known({ symbol }, { periodS }) {
    const view = this.#surveys.get(`${symbol} ${periodS}`);
    return view && this.#now() < view.t + 2000 * periodS ? view : null;
  }

  /** Charts are looked at once per candle: until the next one closes, the answer is the same. */
  async #survey(asset, frame) {
    const known = this.#known(asset, frame);
    if (known) return known;
    if (!this.#isLoaded(asset, frame)) return null;
    const closed = await this.#closed(asset, frame, CANDLES);
    if (closed.length < (frame.horizons.length ? FIRST + 1 : FEWEST)) return null;
    const view = survey(new Chart(toSeries(closed)), frame);
    this.#surveys.set(`${asset.symbol} ${frame.periodS}`, view);
    return view;
  }

  /** The longer timeframes are loaded after the others; whoever asks for a signal does not wait for them. */
  #isLoaded({ symbol }, { periodS }) { return ANALYSED.includes(periodS) || periodS < 60 || this.#stored(symbol, periodS) > 0; }

  /** How many candles are at hand; M3 is put together from the minutes. */
  #stored(symbol, periodS) { return periodS === PERIODS.m3 ? Math.floor(this.#recorder.atHand(symbol, PERIODS.m1) / 3) : this.#recorder.atHand(symbol, periodS); }

  /** Closed candles in which the pair was really traded: the broker fills closed hours with flat ones. Seconds may be flat by themselves. */
  async #closed({ symbol }, { periodS }, count) {
    const { closed } = await this.#recorder.candles(symbol, periodS, Math.min(count, this.#stored(symbol, periodS) || CANDLES_AT_ONCE));
    return periodS < 60 ? closed : closed.filter(({ h, l }) => h > l);
  }

  #candles({ symbol }, periodS) { return this.#recorder.candles(symbol, periodS, Math.min(CANDLES, this.#stored(symbol, periodS) || CANDLES_AT_ONCE)); }

  /** Why a closed option was lost: what the price, the structure, the zones and the levels did, see review(). */
  async review(signal) {
    const { symbol, side, t, closes } = signal, length = closes - t, asset = this.#feed.assets.get(symbol);
    const until = Math.min(this.#now() - 2000, closes + length), frames = length <= REVIEWED.until * 1000 ? REVIEWED.short : REVIEWED.long, steps = frames.map(({ periodS }) => periodS * 1000);
    const charts = await Promise.all(frames.map(async ({ periodS }, i) => (await this.#recorder.candles(symbol, periodS, WARM + Math.ceil((this.#now() - t) / steps[i]))).closed));
    const seen = (i, moment) => charts[i].filter(candle => candle.t + steps[i] <= moment);
    const breaks = frames.slice(0, 2).flatMap(({ name }, i) => {
      const { t: times, structure: { bos, choch } } = new Chart(toSeries(seen(i, closes)));
      return [...times].flatMap((at, k) => (at + steps[i] > t && (bos[k] === -side || choch[k] === -side) ? [{ name, at: at + steps[i], turned: choch[k] === -side }] : []));
    });
    const ticks = stepOf(signal) < steps[0] ? await this.#recorder.ticks(symbol, t, until) : null;
    return review(signal, {
      way: ticks ? wayOf(ticks, t, until) : charts[0].filter(candle => candle.t >= t && candle.t + steps[0] <= until),
      frames: frames.map((frame, i) => readFrame(new Chart(toSeries(seen(i, t))), frame)), breaks,
      minutes: seen(0, closes).filter(candle => candle.t + steps[0] > t), releases: asset.otc ? [] : this.#clock.releases(t - MINUTE, closes),
    });
  }

  /** What a picture of the chart needs: the last candles before `until` with the unfinished one, the averages that make the trend, the strongest levels. */
  async chart(asset, periodS, until = Infinity) {
    const { closed, forming } = await this.#candles(asset, periodS);
    const candles = (forming ? [...closed, forming] : closed).filter(({ t }) => t < until), x = new Chart(toSeries(candles));
    return { periodS, candles: candles.slice(-DRAWN), slow: x.ema(50).slice(-DRAWN), slower: x.ema(200).slice(-DRAWN), levels: strongestLevels(x) };
  }
}

/** The clearer the picture and the better the payout, the higher. */
export const rank = ({ kind, value, view }) => value + (kind === 'turbo' ? AGREES : CLEAR / 100) * view.points;

/** Share of wins a pair needs to break even, for the texts. */
export const breakEven = asset => breakEvenWinRate(asset.payout);
