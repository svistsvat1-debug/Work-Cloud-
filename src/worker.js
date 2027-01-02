// Cloudflare: one object keeps the bot alive around the clock, the page in public/ shows its quotes.

import { DurableObject } from 'cloudflare:workers';
import script from '../public/app.js';
import page from '../public/index.html';
import keysPage from '../public/keys.html';
import style from '../public/style.css';
import { Bot } from './bot.js';
import { Keys } from './keys.js';
import { openWorkerSocket } from './po/sockets.js';
import { PERIODS } from './quotes/history.js';
import { nextCycle } from './quotes/recorder.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CHART_CANDLES = 1000;
const MAX_LIVE = 4; // pairs streamed at once: each one takes about 17% of the free daily limit if it runs all day

// The files travel inside the program, so a key that may only change Workers is enough to publish everything.
const FILES = { '/': [page, 'text/html'], '/keys': [keysPage, 'text/html'], '/app.js': [script, 'text/javascript'], '/style.css': [style, 'text/css'] };

export default {
  fetch(request, env) {
    const [text, type] = FILES[new URL(request.url).pathname] ?? [];
    if (text && request.method !== 'POST') return new Response(text, { headers: { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'max-age=300' } });
    return quotes(env).fetch(request);
  },
  async scheduled(event, env) {
    await quotes(env).ensureRunning(env.VERSION?.timestamp);
  },
};

/** The broker's server is in Europe, so the object should be there too. */
const quotes = env => env.QUOTES.getByName('main', { locationHint: 'eeur' });

export class QuoteHub extends DurableObject {
  #bot; #feed; #recorder; #keys;
  #pages = new Map(); // open page -> { symbol, periodS } it is watching, or null
  #startedAt = Date.now();
  #updatedAt = null;
  #problem = null;

  constructor(ctx, env) {
    super(ctx, env);
    // The free plan limits outgoing requests. Should they ever run out, a fresh start of this object brings new ones:
    // everything worth keeping is in the storage, and the next alarm is already set.
    const counted = call => async (...args) => {
      try {
        return await call(...args);
      } catch (error) {
        if (/too many subrequests/i.test(error.message)) ctx.abort(error.message);
        throw error;
      }
    };
    this.#keys = new Keys({ sql: ctx.storage.sql, env, fetch: (...args) => fetch(...args) });
    this.#bot = new Bot({
      sql: ctx.storage.sql,
      openSocket: counted(openWorkerSocket),
      fetch: counted((...args) => fetch(...args)),
      secrets: this.#keys.secrets,
      ai: env.AI,
      keysLink: () => { const home = this.#keys.home; return home && `${home}/keys#${this.#keys.invite()}`; },
      onAssets: () => this.#showMarket(),
      onTicks: (symbol, ticks) => this.#show({ type: 'ticks', symbol, ticks, sentAt: Date.now() }, symbol),
      log: text => console.log(text),
    });
    this.#feed = this.#bot.feed;
    this.#recorder = this.#bot.recorder;
  }

  /** @param {string} [newest] when the version that is asking was deployed: Cloudflare lets a busy object run an old one */
  async ensureRunning(newest) {
    const planned = await this.ctx.storage.getAlarm();
    if (planned === null || planned < Date.now() - 2 * MINUTE) await this.ctx.storage.setAlarm(Date.now());
    if (Date.parse(newest) > Date.parse(this.env.VERSION?.timestamp)) await this.#restart('нова версія бота');
  }

  /** Starts this object afresh in a moment: it keeps only what is in the storage. */
  async #restart(reason) {
    await this.ctx.storage.setAlarm(Date.now() + 2000);
    setTimeout(() => this.ctx.abort(reason), 1000);
  }

  async alarm() {
    // The next wake-up is planned before anything else, so that no error can stop the cycle.
    await this.ctx.storage.setAlarm(nextCycle(Date.now()));
    try {
      await this.#bot.update();
      this.#updatedAt = Date.now();
      this.#problem = null;
      this.#showMarket();
      await Promise.all([...this.#pages.keys()].map(page => this.#showChart(page)));
      await this.#bot.work();
    } catch (error) {
      this.#problem = error.message;
      console.error(error);
      this.#showMarket();
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    this.#keys.home = url.origin;
    if (url.pathname === '/live' && request.headers.get('Upgrade') === 'websocket') return this.#openPage();
    try {
      if (url.pathname === '/keys') return await this.#saveKeys(await request.json());
      if (url.pathname === '/candles') return await this.#downloadCandles(url.searchParams);
      if (url.pathname === '/ticks') return await this.#downloadTicks(url.searchParams);
    } catch (error) {
      return new Response(error.message, { status: error instanceof RangeError ? 404 : 502 });
    }
    return new Response('Немає такої сторінки', { status: 404 });
  }

  async #saveKeys(pasted) {
    const answers = await this.#keys.save(pasted);
    if (!answers) return new Response('Посилання не діє', { status: 403 });
    if (Object.values(answers).some(({ saved }) => saved)) await this.#restart('нові ключі');
    return Response.json(answers);
  }

  async #openPage() {
    await this.ensureRunning();
    const { 0: browser, 1: page } = new WebSocketPair();
    page.accept();
    this.#pages.set(page, null);
    page.addEventListener('message', event => this.#hear(page, event.data).catch(error => console.error(error)));
    const leave = () => {
      if (this.#pages.delete(page)) this.#watchChosen().catch(error => console.error(error));
    };
    page.addEventListener('close', leave);
    page.addEventListener('error', leave);
    send(page, this.#market());
    return new Response(null, { status: 101, webSocket: browser });
  }

  /** The page either measures its distance to us ({ ping }) or wants to see a pair live ({ watch, periodS }). */
  async #hear(page, message) {
    const { ping, watch: symbol, periodS } = JSON.parse(message);
    if (ping) return send(page, { type: 'pong', ping });
    await this.#feed.ready(); // a page can come back sooner than the bot has the list of pairs after a restart
    if (!this.#feed.assets.has(symbol) || !Object.values(PERIODS).includes(periodS)) return;
    this.#pages.set(page, { symbol, periodS });
    await Promise.all([this.#watchChosen(), this.#showChart(page)]);
    // By now the stream and the history have met without a gap, so the forming candle becomes exact as well.
    setTimeout(() => this.#showChart(page), 4000);
  }

  #watchChosen() {
    const chosen = [...this.#pages.values()].filter(Boolean).map(({ symbol }) => symbol);
    return this.#feed.watch([...new Set(chosen)].slice(-MAX_LIVE));
  }

  /** Should it fail, the page simply gets its candles a minute later. */
  async #showChart(page) {
    const chosen = this.#pages.get(page);
    if (!chosen) return;
    const { symbol, periodS } = chosen;
    try {
      const { closed, forming, until } = await this.#recorder.candles(symbol, periodS, CHART_CANDLES);
      const row = candle => [candle.t, candle.o, candle.h, candle.l, candle.c];
      if (this.#pages.get(page) === chosen) send(page, { type: 'chart', symbol, periodS, until, closed: closed.map(row), forming: forming && row(forming) });
    } catch (error) {
      console.error(error);
    }
  }

  #showMarket() { this.#show(this.#market()); }

  #market() {
    const { connected, lagMs } = this.#feed.health();
    return {
      type: 'market',
      connected,
      problem: this.#problem,
      updatedAt: this.#updatedAt,
      startedAt: this.#startedAt,
      lagMs,
      problems: this.#bot.problems(),
      pairs: this.#feed.active().map(({ symbol, name, type, payout, otc, digits }) => ({ symbol, name, type, payout, otc, digits, last: this.#feed.last(symbol) })),
    };
  }

  /** Sends to every open page, or only to those watching `symbol`. */
  #show(message, symbol) {
    for (const [page, watched] of this.#pages) if (!symbol || watched?.symbol === symbol) send(page, message);
  }

  /** /candles?symbol=EURUSD_otc&period=m5&count=1000 returns the last closed candles as CSV, the newest at the end. */
  async #downloadCandles(query) {
    const symbol = query.get('symbol'), period = query.get('period') ?? 'm1', count = Number(query.get('count') ?? 1000);
    await this.#feed.ready();
    if (!this.#feed.assets.has(symbol) || !PERIODS[period] || !(count >= 1)) {
      return new Response(`Потрібні symbol, period (${Object.keys(PERIODS).join(', ')}) і count`, { status: 400 });
    }
    const { closed } = await this.#recorder.candles(symbol, PERIODS[period], Math.floor(count));
    return csv(`${symbol}-${period}`, 'time,open,high,low,close', closed.map(({ t, o, h, l, c }) => [t, o, h, l, c]));
  }

  /** /ticks?symbol=EURUSD_otc&from=2027-01-01T10:00Z&to=2027-01-01T11:00Z returns raw ticks as CSV, a day at most. */
  async #downloadTicks(query) {
    const symbol = query.get('symbol');
    const to = query.has('to') ? Date.parse(query.get('to')) : Date.now();
    const from = query.has('from') ? Date.parse(query.get('from')) : to - 60 * MINUTE;
    if (!symbol || !(from < to) || to - from > DAY) return new Response('Потрібні symbol, from і to, не більше доби', { status: 400 });
    await this.#feed.ready();
    return csv(`${symbol}-ticks`, 'time,price', await this.#recorder.ticks(symbol, from, to));
  }
}

function send(page, message) {
  try { page.send(JSON.stringify(message)); } catch { /* the page has just closed */ }
}

/** @param {number[][]} rows each begins with a time in UTC ms */
function csv(name, header, rows) {
  const text = `${header}\n${rows.map(([t, ...values]) => `${new Date(t).toISOString()},${values}\n`).join('')}`;
  const headers = { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name.replace(/[^\w.-]/g, '')}.csv"` };
  return new Response(text, { headers });
}
