// The bot as its owner sees it: buttons, signals that come by themselves, results, settings.

import { isProven, rank } from '../analysis/analyst.js';
import { SETUPS } from '../analysis/setups.js';
import { FRAMES, SECONDS } from '../analysis/technical.js';
import { CHAPTERS, PRINCIPLES } from '../knowledge/principles.js';
import { FAMILIES, SETUP_RULES } from '../knowledge/rules.js';
import { describe, support } from '../ai/advisor.js';
import { PERIODS } from '../quotes/history.js';
import { escape } from './api.js';
import { drawChart } from './picture.js';
import * as say from './texts.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const WORTH = 0.02; // a strong signal is offered from an average profit of 2% of the stake; less is not worth the risk
const EVENTS = ['clock', 'news']; // kinds of signals whose minute is known in advance
const URGENT = ['boomerang', 'recoil']; // found the moment they are due: a real pair has jumped and comes back. Doubled stakes go on from one of them to the next
const AHEAD = [2 * MINUTE, 5.5 * MINUTE]; // they are announced that long before it: time to open the terminal
const SOON = 20 * MINUTE; // an event so near is a better answer than a technical signal
const SILENT_AFTER = 15 * MINUTE; // quotes, or the whole bot, may be missing that long before the owner is told
const AT_ONCE = 5; // automatic signals in one minute
const CLEAREST = 3, THINKING = 7000; // so many of the clearest pairs AI analyses by itself, and so long the signal waits for it
const MINDS = 0.03; // what the full support of AI is worth: as much as 30 points of the trader's system
const RESERVE = 8000; // so long it takes the owner to read a signal, find the pair and press the button: the price of that moment is the entry
const BAD_LUCK = { signals: 12, deviations: 2.5 }; // so many closed signals, so far below the promise: that is no accident any more
const CALENDAR_SHORT = 30 * DAY; // the calendar of news must be longer, otherwise the owner is reminded every morning

const DEFAULTS = { zone: 'Europe/Kyiv', auto: true, minChance: 0.6, minPayout: 70, quiet: [23, 7], morning: true, ai: true, chase: true };
const CHOICES = { minChance: [0.55, 0.58, 0.6, 0.65, 0.7, 0.75], minPayout: [50, 60, 70, 80, 85, 90], quiet: [null, [23, 7], [22, 8], [0, 9]] };

/**
 * How long an option may last, in seconds. The main button gives a strong signal of any length when there is one, and scalping
 * otherwise; the others are for whoever wants to choose the time. `again`: minutes before the same pair may be given once more.
 */
const MODES = {
  signal: { from: 60, to: 300, again: 10 },
  turbo: { from: 15, to: 30, again: 2 },
  scalp: { from: 60, to: 300, again: 10 },
  short: { from: 300, to: 1800, again: 30 },
  long: { from: 2700, to: 14_400, again: 30 },
};

const COMMANDS = {
  '📈 Сигнал': 'signal', '📅 Розклад': 'plan', '🚀 Турбо 15–30 с': 'turbo', '⚡️ Скальпінг 1–5 хв': 'scalp', '⏱ Короткі 5–30 хв': 'short', '🕰 Довгі 1–4 год': 'long',
  '📊 Статистика': 'stats', '💱 Пари': 'pairs', '📚 Правила': 'rules', '⚙️ Налаштування': 'settings',
};
const MENU = say.pairs(Object.keys(COMMANDS), 2);
const DESCRIPTIONS = [
  ['signal', 'Найкращий сигнал зараз'], ['turbo', 'Угода на 15–30 секунд'], ['scalp', 'Угода на 1–5 хвилин'], ['short', 'Угода на 5–30 хвилин'], ['long', 'Угода від 45 хвилин до 4 годин'],
  ['plan', 'Найближчі сильні моменти'], ['stats', 'Чесна статистика сигналів'], ['pairs', 'Пари й виплати'], ['rules', 'База знань'], ['settings', 'Налаштування'],
];
const VERSION = 6; // of the keyboard, the commands and say.UPDATE: when it grows, the owner gets the new ones
const CHARTS = { return: PERIODS.h1, boomerang: PERIODS.m3, recoil: PERIODS.m1, lean: PERIODS.m1, clock: PERIODS.m1, news: PERIODS.m1 }; // the other signals are shown on the chart where they were found
const ABOVE = { [PERIODS.m1]: PERIODS.m5, [PERIODS.m5]: PERIODS.m15, [PERIODS.m15]: PERIODS.h1 }; // a technical one on the chart above the one its time is counted by: there the structure is seen
const AFTERWARDS = 15; // candles after the end of an option on its picture
/** Buttons under a signal; whoever has asked for it can ask for another one. */
const buttonsOf = ({ id, details: { asked } }) => [[['🔍 Чому', `why:${id}`], ...(asked ? [['🔁 Інший сигнал', asked in MODES ? asked : 'signal']] : [])]];

export class SignalBot {
  #telegram; #keysLink; #advisor; #analyst; #returns; #journal; #memory; #experience; #feed; #now; #log; #ownerId;
  #settings; #owner;
  #busy = false; // one search for a signal at a time
  #waiting = null; // { chat, mode, message }: a signal was asked for before there were candles to analyse
  #given = new Map(); // symbol -> until when signals without an advantage are about other pairs
  #brokenSince = null;
  #alarmed = false;

  /** @param {{ ownerId?: string, keysLink?: () => string | null }} options ownerId: Telegram id of the owner; without it the owner is whoever presses Start first */
  constructor({ telegram, keysLink = () => null, advisor, analyst, returns, journal, memory, experience, feed, ownerId, now = Date.now, log = () => {} }) {
    this.#telegram = telegram;
    this.#keysLink = keysLink;
    this.#advisor = advisor;
    this.#analyst = analyst;
    this.#returns = returns;
    this.#journal = journal;
    this.#memory = memory;
    this.#experience = experience;
    this.#feed = feed;
    this.#ownerId = ownerId ? Number(ownerId) : null;
    this.#now = now;
    this.#log = log;
    this.#settings = { ...DEFAULTS, ...memory.recall('settings') };
    this.#owner = memory.recall('owner');
  }

  get settings() { return this.#settings; }

  /** Called every minute: makes sure that messages are being received. */
  listen() { this.#telegram.listen(update => this.#hear(update)); }

  /** Called every minute after the quotes: results of closed signals, returns, new strong signals, the morning plan. */
  async minute() {
    await this.#quotesAreBack();
    const settled = await this.#journal.settle();
    for (const signal of settled) this.#experience.learn(signal);
    if (!this.#owner) return;
    if (this.#settings.auto) await this.#tellUrgent();
    await this.#countDown([...settled, ...this.#journal.open()]);
    await this.#introduce();
    await this.#admitAbsence();
    for (const signal of settled) await this.#tellResult(signal);
    for (const kind of new Set(settled.map(signal => signal.kind))) if (isProven(kind)) await this.#checkPromise(kind);
    await this.#tellReturns();
    if (this.#settings.auto) {
      await this.#tellEvents();
      await this.#tellStrong();
    }
    await this.#goodMorning();
    await this.#reviewLosses();
  }

  /** Called every minute after new candles have been stored: whoever asked too early gets the signal now. */
  async loaded() {
    if (!this.#waiting || this.#busy || !this.#analyst.ready().length) return;
    const { chat, mode, message } = this.#waiting;
    this.#waiting = null;
    await this.#signal(chat, mode, message);
  }

  /** Called instead of minute() when the quotes could not be had. */
  async trouble(reason) {
    this.#memory.remember('alive', this.#now());
    this.#brokenSince ??= this.#now();
    if (!this.#owner || this.#alarmed || this.#now() - this.#brokenSince < SILENT_AFTER) return;
    this.#alarmed = true;
    await this.#tell(`⚠️ Уже ${Math.round((this.#now() - this.#brokenSince) / MINUTE)} хвилин немає котировок: ${escape(reason)}. Пробую далі щохвилини, сигналів поки не буде.`);
  }

  async #quotesAreBack() {
    this.#brokenSince = null;
    if (!this.#alarmed) return;
    this.#alarmed = false;
    await this.#tell('✅ Котировки знову є, працюю далі.');
  }

  /** An update can bring new buttons, and the old keyboard stays in the chat until a new one is sent. */
  async #introduce() {
    if (this.#memory.recall('version') === VERSION) return;
    await this.#telegram.send(this.#owner.chat, say.UPDATE, { keyboard: MENU, silent: this.#isQuiet() });
    this.#showCommands();
  }

  #showCommands() {
    this.#memory.remember('version', VERSION);
    this.#telegram.call('setMyCommands', { commands: DESCRIPTIONS.map(([command, description]) => ({ command, description })) }).catch(() => {});
  }

  /** Somebody, most likely the free plan of Cloudflare, can switch the whole bot off: there were no signals, and the owner should know why. */
  async #admitAbsence() {
    const now = this.#now(), last = this.#memory.recall('alive') ?? now;
    this.#memory.remember('alive', now);
    if (now - last > SILENT_AFTER) await this.#tell(say.absenceText(last, now, this.#settings.zone), { silent: this.#isQuiet() });
  }

  // What comes by itself

  async #tellStrong() {
    const { minChance } = this.#settings;
    const open = new Set(this.#journal.open().map(({ symbol }) => symbol));
    const isDue = ({ chance, value, early }) => chance >= minChance && value >= WORTH && !early;
    const due = this.#analyst.returns().filter(candidate => isDue(candidate) && !open.has(candidate.asset.symbol));
    for (const candidate of due.slice(0, AT_ONCE)) {
      const sure = await this.#analyst.confirm(candidate).catch(() => null);
      if (!sure || !isDue(sure)) continue;
      const signal = this.#writeDown(sure);
      const message = await this.#tell(say.signalText(signal, sure.asset, this.#settings), { silent: this.#isQuiet(), buttons: buttonsOf(signal) });
      this.#journal.note(signal.id, { message });
      await this.#think(signal, sure);
    }
  }

  /** Its option has to be opened within a minute, so it goes out before everything else. */
  async #tellUrgent() {
    const found = await this.#freshUrgent(this.#settings.minChance);
    if (!found) return;
    const signal = this.#writeDown(found);
    const message = await this.#tell(say.signalText(signal, found.asset, { ...this.#settings, now: this.#now() }), { silent: this.#isQuiet(), buttons: buttonsOf(signal) });
    this.#journal.note(signal.id, { message });
  }

  /** One at a time: while there is an open option on one of them, no other is given, otherwise the stakes could not follow each other. */
  async #freshUrgent(minChance = 0) {
    if (this.#openUrgent()) return null;
    const found = [];
    for (const kind of URGENT) found.push(await this.#analyst[kind]().catch(error => this.#log(`${kind}: ${error.message}`)));
    return found.filter(one => one?.chance >= minChance && one.value >= WORTH).sort((a, b) => b.value - a.value)[0] ?? null;
  }

  #openUrgent() { return this.#journal.open().find(({ kind }) => URGENT.includes(kind)); }

  /** Events are announced a few minutes early, with the exact time to open the option. */
  async #tellEvents() {
    const told = [];
    for (const event of await this.#nextEvents(...AHEAD)) {
      const signal = this.#writeDown(event);
      const message = await this.#tell(say.signalText(signal, event.asset, { ...this.#settings, now: this.#now() }), { silent: this.#isQuiet(), buttons: buttonsOf(signal) });
      this.#journal.note(signal.id, { message });
      told.push([signal, event]);
    }
    for (const one of told) await this.#think(...one);
  }

  /** A message whose option must be opened in time tells every minute anew how long is left, and then that it is too late. */
  async #countDown(signals) {
    const now = this.#now();
    for (const signal of signals) {
      const { message, over } = signal.details;
      if (!say.hasDeadline(signal.kind) || !message || over) continue;
      if (say.isOver(signal, now)) this.#journal.note(signal.id, { over: true });
      const text = say.signalText(signal, this.#asset(signal), { ...this.#settings, now });
      await this.#telegram.edit(this.#owner.chat, message, text, buttonsOf(signal)).catch(error => this.#log(error.message));
    }
  }

  /** Events that are worth a stake at the payouts of this minute and have not been announced yet, the nearest first. */
  async #nextEvents(from, to, minChance = this.#settings.minChance) {
    const now = this.#now();
    const announced = new Set(this.#journal.open().filter(({ kind }) => EVENTS.includes(kind)).map(({ t }) => t));
    const begins = ({ at, view }) => (view.release ? view.release - MINUTE : at); // both options of one release are announced together
    return (await this.#analyst.nextEvents(now + from, now + to + MINUTE)).filter(event => begins(event) < now + to && event.chance >= minChance && event.value >= WORTH && !announced.has(event.at));
  }

  /** The signal is already there; what AI thinks of it is kept for whoever presses «Чому». */
  async #think(signal, candidate) {
    const opinion = await this.#opinion(candidate);
    if (opinion) this.#journal.note(signal.id, { opinion });
  }

  async #tellResult(signal) {
    const buttons = signal.result === 'loss' ? [[['🔍 Чому мінус', `loss:${signal.id}`]]] : undefined;
    await this.#tell(say.resultText(signal, this.#asset(signal), this.#settings), { replyTo: signal.details.message, silent: this.#isQuiet(), buttons });
  }

  /** Looks into the losses whose price can already be followed beyond the closing, a few at a time; what it finds is only kept. */
  async #reviewLosses() {
    const now = this.#now(), ripe = ({ t, closes, details }) => !details.review && now > closes + Math.min(closes - t, 15 * MINUTE) + 5000;
    for (const signal of this.#journal.losses(now - DAY).filter(ripe).slice(0, AT_ONCE)) {
      const reasons = await this.#analyst.review(signal).catch(error => this.#log(`Розбір ${signal.symbol}: ${error.message}`));
      if (reasons) this.#journal.note(signal.id, { review: reasons });
    }
  }

  /** An advantage may end one day. When strong signals of a kind win clearly less often than promised, the owner is warned, at most once a week. */
  async #checkPromise(kind) {
    const stats = this.#journal.stats(kind), n = stats.wins + stats.losses, { signals, deviations } = BAD_LUCK;
    if (n < signals || stats.wins > n * stats.expected - deviations * Math.sqrt(n * stats.expected * (1 - stats.expected))) return;
    const warned = this.#memory.recall('warned') ?? {};
    if (this.#now() - (warned[kind] ?? 0) < 7 * DAY) return;
    this.#memory.remember('warned', { ...warned, [kind]: this.#now() });
    await this.#tell(say.brokenPromiseText(kind, stats), { silent: this.#isQuiet() });
  }

  /** A return during an open option is the moment it was all about, so the owner learns about it at once. */
  async #tellReturns() {
    for (const signal of this.#journal.open()) {
      if (!signal.symbol.endsWith('_otc') || signal.details.returned) continue;
      if (this.#now() - this.#feed.knownUntil(signal.symbol) > 2 * MINUTE) await this.#returns.refresh(signal.symbol).catch(() => {});
      const walk = this.#returns.walk(signal.symbol);
      if (!(walk.last > signal.t)) continue;
      this.#journal.note(signal.id, { returned: walk.last });
      await this.#tell(say.returnedText(signal, this.#asset(signal), walk), { replyTo: signal.details.message, silent: this.#isQuiet() });
    }
  }

  async #goodMorning() {
    const { zone, morning } = this.#settings, now = this.#now();
    if (!morning || Number(say.clock(now, zone).slice(0, 2)) !== 8) return;
    const today = say.date(now, zone);
    if (this.#memory.recall('morning') === today) return;
    this.#memory.remember('morning', today);
    const { newsEnd } = this.#analyst, since = days => this.#journal.strong(now - days * DAY), results = say.weekText(since(1), since(7));
    await this.#tell([`☀️ Доброго ранку!`, ...(results ? [results] : []), this.#plan(), ...(newsEnd && newsEnd - now < CALENDAR_SHORT ? [say.calendarText(newsEnd)] : [])].join('\n\n'));
  }

  // What the owner asks for

  async #hear({ message, callback_query: press }) {
    const from = message?.from ?? press?.from, chat = message?.chat ?? press?.message?.chat;
    if (!from || chat?.type !== 'private' || !this.#mayUse(from, chat, message?.text)) return;
    try {
      if (press) await this.#press(chat.id, press);
      else if (message.text) await this.#read(chat.id, message.text.trim());
    } catch (error) {
      this.#log(error.message);
      await this.#telegram.send(chat.id, `😕 Не вийшло: ${escape(error.message)}. Спробуй ще раз за хвилину.`);
    }
  }

  /** The bot serves one person. */
  #mayUse(from, chat, text) {
    if (this.#ownerId && from.id !== this.#ownerId) return false;
    if (this.#owner?.id === from.id) return true;
    if ((this.#owner && !this.#ownerId) || !text?.startsWith('/start')) return false;
    this.#owner = { id: from.id, chat: chat.id, since: this.#now() };
    this.#memory.remember('owner', this.#owner);
    this.#showCommands();
    return true;
  }

  async #read(chat, text) {
    const command = COMMANDS[text] ?? text.match(/^\/(\w+)/)?.[1];
    const send = ({ text: body, buttons }) => this.#telegram.send(chat, body, { buttons });
    switch (command) {
      case 'start': case 'help':
        await this.#telegram.send(chat, say.HELLO, { keyboard: MENU });
        return send(say.zonesMenu(this.#now()));
      case 'signal': case 'turbo': case 'scalp': case 'short': case 'long': return this.#signal(chat, command);
      case 'plan': return this.#telegram.send(chat, this.#plan());
      case 'stats': return this.#telegram.send(chat, this.#stats(), { buttons: [[['🧠 Розбір мінусів', 'learned'], ['🏆 Рейтинг', 'rating']]] });
      case 'pairs': return this.#telegram.send(chat, say.pairsText(this.#feed.active(), this.#now(), this.#settings.zone));
      case 'rules': return send(say.rulesMenu());
      case 'settings': return send(this.#settingsMenu());
      default: {
        const asset = this.#findAsset(text);
        return asset ? this.#pair(chat, asset) : this.#question(chat, text);
      }
    }
  }

  async #press(chat, { id, data, message }) {
    await this.#telegram.call('answerCallbackQuery', { callback_query_id: id }).catch(() => {}); // a late answer is no harm
    const show = ({ text, buttons }) => this.#telegram.edit(chat, message.message_id, text, buttons);
    const [action, value] = [data.split(':')[0], data.slice(data.indexOf(':') + 1)];
    switch (action) {
      case 'signal': case 'turbo': case 'scalp': case 'short': case 'long': return this.#signal(chat, action);
      case 'plan': return this.#telegram.send(chat, this.#plan());
      case 'why': {
        const signal = this.#journal.get(Number(value));
        if (!signal) return;
        await this.#telegram.send(chat, say.whyText(signal, this.#asset(signal), this.#settings), { replyTo: message.message_id });
        return this.#showChart(chat, message.message_id, this.#drawingOf(signal));
      }
      case 'loss': {
        const signal = this.#journal.get(Number(value));
        if (!signal) return;
        const reasons = signal.details.review ?? await this.#analyst.review(signal);
        await this.#telegram.send(chat, say.lossText(signal, this.#asset(signal), reasons, this.#settings), { replyTo: message.message_id });
        return this.#showChart(chat, message.message_id, this.#drawingOf(signal));
      }
      case 'learned': {
        const losses = this.#journal.losses().map(({ details }) => details.review).filter(Boolean);
        return this.#telegram.send(chat, say.learnedText({ losses, shifts: this.#experience.shifts(), ...this.#lessons() }, this.#settings));
      }
      case 'rating': return this.#telegram.send(chat, say.ratingText({ otc: this.#memory.ranking('otc'), real: this.#memory.ranking('real') }));
      case 'rules': return show(say.rulesMenu());
      case 'chapter': return CHAPTERS[value] && show(say.chapterMenu(value));
      case 'principle': return PRINCIPLES[value] && show(say.principlePage(value, { ...this.#settings, now: this.#now() }));
      case 'family': return FAMILIES[value] && show(say.familyMenu(value, SETUPS));
      case 'rule': return SETUP_RULES[value] && show({ text: this.#rule(value), buttons: [[['‹ Назад', `family:${SETUPS.find(setup => setup.id === value).family}`]]] });
      case 'chart': {
        const [frame, symbol] = [value.split(':')[0], value.slice(value.indexOf(':') + 1)], asset = this.#feed.assets.get(symbol), periodS = PERIODS[frame.toLowerCase()];
        if (!asset || !periodS || await this.#showChart(chat, message.message_id, { asset, periodS })) return;
        return this.#telegram.send(chat, '😕 Цей графік зараз не вийшов. Спробуй ще раз за хвилину.');
      }
      case 'keys': {
        const link = this.#keysLink();
        return this.#telegram.send(chat, say.keysText(Boolean(link)), { buttons: link ? [[['🔑 Відкрити віконця', link]]] : undefined });
      }
      case 'zones': return show(say.zonesMenu(this.#now()));
      case 'zone':
        if (!say.ZONES[value]) return;
        this.#change({ zone: value });
        return show(this.#settingsMenu());
      case 'set':
        this.#change(this.#next(value));
        return show(this.#settingsMenu());
    }
  }

  // The signal

  /** @param {string} mode a key of MODES */
  async #signal(chat, mode, message = null) {
    if (this.#busy) return this.#telegram.send(chat, '⏳ Уже рахую, зачекай кілька секунд.');
    this.#busy = true;
    let candidate, signal;
    try {
      const pairs = this.#analyst.ready(this.#settings.minPayout).length, early = !this.#analyst.ready().length;
      const search = early ? '⏳ Я щойно запустився й завантажую свічки. Сигнал пришлю сам – за хвилину чи дві.' : `🔎 Перевіряю ${pairs} ${say.plural(pairs, 'пару', 'пари', 'пар')} ${mode === 'turbo' ? 'на 5-секундних свічках' : 'від D1 до M1'}…`;
      if (message) await this.#telegram.edit(chat, message, search); else message = await this.#telegram.send(chat, search);
      const sent = mode === 'signal' && this.#openUrgent();
      if (sent && !say.isOver(sent, this.#now())) return await this.#telegram.edit(chat, message, say.sentText(sent, this.#asset(sent), this.#settings));
      candidate = await this.#findStrong(mode) ?? await this.#findLean(mode) ?? (early ? null : await this.#findSetup(mode));
      if (!candidate) {
        if (early) { this.#waiting = { chat, mode, message }; return; }
        return await this.#telegram.edit(chat, message, 'Зараз жодна пара з потрібною виплатою не показує сетапу на такий час. Спробуй за кілька хвилин.', [[['🔁 Ще раз', mode], ['📅 Розклад', 'plan']]]);
      }
      signal = this.#writeDown(candidate, { message, asked: mode });
      await this.#telegram.edit(chat, message, say.signalText(signal, candidate.asset, { ...this.#settings, now: this.#now() }), buttonsOf(signal));
    } finally {
      this.#busy = false;
    }
    if (!candidate.minds?.length) await this.#think(signal, candidate);
  }

  /** The chart as an answer to a message. What the message says does not depend on it, so when the picture fails, nothing else does. */
  async #showChart(chat, message, { asset, periodS = PERIODS.m5, side = 0, expiry = 0, entry = this.#feed.last(asset.symbol)?.[1], opened = null, until, target = null, real }) {
    const { zone } = this.#settings, isReturn = target !== null;
    const frame = Object.keys(PERIODS).find(name => PERIODS[name] === periodS).toUpperCase();
    try {
      const chart = await this.#analyst.chart(asset, periodS, until);
      const picture = await drawChart(isReturn ? { ...chart, levels: [] } : chart, { // a jump to the real price does not stop at levels
        title: `${asset.name}  ${frame}`, digits: asset.digits, side, expiry, opened, entry: entry ?? chart.candles.at(-1).c, real: target, clock: t => say.clock(t, zone), day: t => say.day(t, zone),
      });
      await this.#telegram.picture(chat, picture, say.chartText(frame, side, isReturn ? real : undefined), message);
      return true;
    } catch (error) {
      this.#log(`Графік ${asset.symbol}: ${error.message}`);
      return false;
    }
  }

  /** What to draw for a signal of the journal: its option, and a few candles after it. An option that has not been opened yet has no price. */
  #drawingOf(signal) {
    const { kind, side, t, closes, price, details: { agree, time, target, real } } = signal, periodS = CHARTS[kind] ?? (time ? ABOVE[time.periodS] : agree[0].periodS);
    return { asset: this.#asset(signal), periodS, until: closes + AFTERWARDS * periodS * 1000, ...(price && { side, expiry: (closes - t) / 1000, entry: price, opened: t, ...(target && { target, real }) }) };
  }

  /** A jump of this minute, an event that is about to come or a return that is due: for whoever asks, a small advantage is better than none. */
  async #findStrong(mode) {
    const { from, to } = MODES[mode], fits = ({ expiry }) => mode === 'signal' || (expiry >= from && expiry <= to);
    const urgent = await this.#freshUrgent();
    if (urgent && fits(urgent)) return urgent;
    const [event] = (await this.#nextEvents(MINUTE, SOON, 0)).filter(fits).sort((a, b) => b.value - a.value);
    return event ?? this.#findReturn(fits);
  }

  async #findReturn(fits) {
    const open = new Set(this.#journal.open().map(({ symbol }) => symbol));
    for (const candidate of this.#analyst.returns().filter(fits).slice(0, AT_ONCE)) {
      if (candidate.value < WORTH) return null;
      if (open.has(candidate.asset.symbol)) continue;
      const sure = await this.#analyst.confirm(candidate).catch(() => null);
      if (sure?.value >= WORTH) return sure;
    }
    return null;
  }

  /** A real pair that has just jumped, when the model leans to one side at least a little. Another one for whoever asks again. */
  async #findLean(mode) {
    const now = this.#now(), { from, to, again } = MODES[mode], open = new Set(this.#journal.open().map(({ symbol }) => symbol));
    const all = await this.#analyst.leans({ minPayout: this.#settings.minPayout }).catch(error => { this.#log(`lean: ${error.message}`); return []; });
    const best = all.find(({ asset, expiry }) => expiry >= from && expiry <= to && !open.has(asset.symbol) && !(this.#given.get(asset.symbol) > now));
    if (best) this.#given.set(best.asset.symbol, now + again * MINUTE);
    return best ?? null;
  }

  /** The pair with the clearest picture. There always is one: when no pair pays as much as the owner wants, the others are looked at. */
  async #findSetup(mode) {
    const now = this.#now(), { from, to, again } = MODES[mode];
    for (const [symbol, until] of this.#given) if (now > until) this.#given.delete(symbol);
    const search = minPayout => (mode === 'turbo' ? this.#analyst.turbo({ minPayout }) : this.#analyst.technical({ minPayout, from, to }));
    let all = await search(this.#settings.minPayout);
    if (!all.length) all = await search(0);
    if (!all.length) return null;
    const fresh = all.filter(({ asset }) => !this.#given.has(asset.symbol)), best = (fresh.length ? fresh : all).slice(0, CLEAREST);
    const candidate = mode === 'turbo' ? best[0] : await this.#withMinds(best);
    this.#given.set(candidate.asset.symbol, now + again * MINUTE);
    if (mode === 'turbo') return candidate;
    await this.#feed.refresh(candidate.asset.symbol).catch(() => {}); // the entry price must be of this second
    return this.#analyst.timed(candidate);
  }

  async #opinion(candidate) { return this.#settings.ai && this.#advisor.on ? this.#advisor.judge(candidate) : null; }

  /** Every mind analyses the clearest pairs by itself; the pair where they see the same as the bot goes first. What comes too late does not count. */
  async #withMinds(candidates) {
    if (!this.#settings.ai || !this.#advisor.on) return candidates[0];
    const seen = await Promise.all(candidates.map(async candidate => ({ side: candidate.side, sight: await this.#analyst.sight(candidate.asset) })));
    const opinions = await this.#advisor.analyse(seen, THINKING);
    const marked = candidates.map((candidate, i) => ({ ...candidate, minds: opinions[i], weight: rank(candidate) + MINDS * support(opinions[i], candidate.side) }));
    return marked.reduce((a, b) => (b.weight > a.weight ? b : a));
  }

  #writeDown(candidate, extra = {}) {
    const { kind, view } = candidate;
    const others = candidate.others?.map(other => ({ name: other.asset.name, side: other.side, chance: other.chance }));
    if (EVENTS.includes(kind)) return this.#journal.add({ ...candidate, details: { ...view, others, ...extra } });
    const urgent = () => ({ ...view, others, step: this.#journal.rows(URGENT).step });
    const details = {
      return: () => ({ chance: view.chance, last: view.last, until: view.until, back: view.back, target: view.target, real: view.real, price: view.price, early: candidate.early }),
      boomerang: urgent, recoil: urgent, lean: () => view,
      technical: () => ({ ...say.planOf(candidate), minds: candidate.minds }),
    }[kind]?.() ?? { trends: view.trends, agree: view.agree, against: view.against };
    return this.#journal.add({ ...candidate, at: this.#now() + RESERVE, details: { ...details, ...extra } });
  }

  // Everything else

  async #pair(chat, asset) {
    const message = await this.#telegram.send(chat, `🔎 Розбираю ${escape(asset.name)}…`);
    const found = await this.#analyst.pair(asset);
    const frames = [['M1', 'M5', 'M15', 'M30', 'H1', 'H4'].map(name => [name, `chart:${name}:${asset.symbol}`])];
    const show = opinion => this.#telegram.edit(chat, message, say.pairText(found, this.#feed.last(asset.symbol), { zone: this.#settings.zone, opinion }), frames);
    await show(null);
    const candidate = found.back?.value >= WORTH ? found.back : found.technical;
    const chart = this.#showChart(chat, message, {
      asset, ...(candidate && { periodS: CHARTS[candidate.kind] ?? ABOVE[candidate.view.time.periodS], side: candidate.side, expiry: candidate.expiry, target: candidate.view.target, real: candidate.view.real }),
    });
    const opinion = candidate && await this.#opinion(candidate);
    if (opinion) await show(opinion);
    await chart;
  }

  async #question(chat, text) {
    if (!this.#advisor.on || !this.#settings.ai) return this.#telegram.send(chat, 'Не знаю такої пари. Напиши, наприклад, <code>EURUSD</code> або скористайся кнопками. Щоб я відповідав на питання, потрібна AI: ⚙️ Налаштування → 🔑 Ключі.');
    const message = await this.#telegram.send(chat, '🤖 Думаю…');
    const { zone } = this.#settings, now = this.#now();
    const context = {
      час: `${say.date(now, zone)}, ${say.clock(now, zone)}`,
      'найкращі повернення зараз': this.#analyst.returns().slice(0, 5).map(describe),
      'найближчі сильні моменти': this.#nextStrong().slice(0, 8).map(({ asset, at, chance, side, view: { phase, news } }) => ({
        пара: asset.name, коли: `${say.date(at, zone)}, ${say.clock(at, zone)}`, ймовірність: say.percent(chance), напрямок: side > 0 ? 'вгору' : 'вниз', ...(news ? { [phase === 'before' ? 'перед новинами' : 'після новин']: news } : {}),
      })),
      'відкриті сигнали': this.#journal.open().map(signal => ({ пара: this.#asset(signal).name, напрямок: signal.side > 0 ? 'вгору' : 'вниз', 'ціна входу': signal.price, закриття: say.clock(signal.closes, zone) })),
      'статистика повернень': this.#journal.stats('return'), 'статистика рухів за годинником': this.#journal.stats('clock'),
      'статистика угод біля новин': this.#journal.stats('news'), 'статистика «Бумерангу»': this.#journal.stats('boomerang'), 'статистика «Відскоку»': this.#journal.stats('recoil'), 'статистика технічних': this.#journal.stats('technical'), 'статистика турбо': this.#journal.stats('turbo'),
    };
    const answer = await this.#advisor.answer(text, context).catch(error => `Зараз не можу відповісти: ${error.message}`);
    await this.#telegram.edit(chat, message, `🤖 ${escape(answer)}`);
  }

  #nextStrong() {
    return this.#analyst.plan({ minChance: this.#settings.minChance });
  }

  #plan() {
    return say.planText(this.#nextStrong(), { ...this.#settings, now: this.#now(), progress: this.#returns.progress() });
  }

  #stats() {
    return say.statsText({
      stats: Object.fromEntries(Object.keys(say.KINDS).map(kind => [kind, this.#journal.stats(kind)])), rows: this.#journal.rows(URGENT), minds: this.#journal.minds(), open: this.#journal.open().length,
      lessons: this.#lessons(), health: this.#returns.health(), zone: this.#settings.zone,
    });
  }

  #lessons() { return { signals: this.#memory.size(), until: this.#memory.learnedUntil }; }

  #rule(id) {
    return say.ruleText(id, [SECONDS, ...FRAMES].map(({ name, periodS }) => ({ name, otc: this.#memory.total(id, 'otc', periodS), real: this.#memory.total(id, 'real', periodS) })));
  }

  #settingsMenu() {
    const now = this.#now(), events = this.#analyst.events(now, now + 7 * DAY, { soon: false }).filter(({ chance }) => chance >= this.#settings.minChance);
    return say.settingsMenu(this.#settings, { now, ai: this.#advisor, events: events.length });
  }

  #change(changes) {
    this.#settings = { ...this.#settings, ...changes };
    this.#memory.remember('settings', this.#settings);
  }

  /** The setting after one press on its button: on and off, or the next of the possible values. */
  #next(name) {
    const now = this.#settings[name];
    if (typeof now === 'boolean') return { [name]: !now };
    const choices = CHOICES[name];
    if (!choices) return {};
    return { [name]: choices[(choices.findIndex(choice => String(choice) === String(now)) + 1) % choices.length] };
  }

  /** «eur/usd otc», «EURUSD», «apple» -> the pair; the OTC one when the real market is closed. */
  #findAsset(text) {
    const plain = x => x.toUpperCase().replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '');
    const wanted = plain(text);
    if (wanted.length < 3) return null;
    const all = [...this.#feed.assets.values()].sort((a, b) => b.active - a.active || a.otc - b.otc);
    const exact = ({ symbol, name }) => [symbol, name].some(x => plain(x) === wanted);
    const similar = ({ symbol, name }) => [symbol, name].some(x => plain(x).replace(/OTC$/, '') === wanted);
    return all.find(asset => asset.active && exact(asset)) ?? all.find(similar) ?? null;
  }

  /** The pair of an old signal with the payout of that time; a pair can disappear from the list. */
  #asset({ symbol, payout }) { return { digits: 5, name: symbol, symbol, ...this.#feed.assets.get(symbol), payout }; }

  #isQuiet() {
    const { quiet, zone } = this.#settings;
    if (!quiet) return false;
    const hour = Number(say.clock(this.#now(), zone).slice(0, 2)), [from, to] = quiet;
    return from > to ? hour >= from || hour < to : hour >= from && hour < to;
  }

  #tell(text, options) { return this.#telegram.send(this.#owner.chat, text, options); }
}
