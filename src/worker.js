// Cloudflare: one object keeps the quotes alive around the clock, the page in public/ shows them.

import { DurableObject } from 'cloudflare:workers';
import { openWorkerSocket } from './po/sockets.js';
import { Archive } from './quotes/archive.js';
import { QuoteFeed } from './quotes/feed.js';
import { Recorder, nextCycle } from './quotes/recorder.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CHART_CANDLES = 90;
const MAX_LIVE = 4; // pairs streamed at once: each one takes about 17% of the free daily limit if it runs all day

export default {
  fetch(request, env) {
    return quotes(env).fetch(request);
  },
  async scheduled(event, env) {
    await quotes(env).ensureRunning();
  },
};

/** The broker's server is in Europe, so the object should be there too. */
const quotes = env => env.QUOTES.getByName('main', { locationHint: 'eeur' });

export class QuoteHub extends DurableObject {
  #feed; #archive; #recorder;
  #pages = new Map(); // open page -> the pair it is watching
  #startedAt = Date.now();
  #updatedAt = null;
  #problem = null;

  constructor(ctx, env) {
    super(ctx, env);
    const log = text => console.log(text);
    this.#archive = new Archive(ctx.storage.sql);
    this.#feed = new QuoteFeed({
      openSocket: openWorkerSocket,
      log,
      onAssets: assets => {
        this.#recorder.savePayouts(assets);
        this.#showMarket();
      },
      onTicks: (symbol, ticks) => this.#show({ type: 'ticks', symbol, ticks, sentAt: Date.now() }, symbol),
    });
    this.#recorder = new Recorder({ feed: this.#feed, archive: this.#archive, log });
  }

  async ensureRunning() {
    const planned = await this.ctx.storage.getAlarm();
    if (planned === null || planned < Date.now() - 2 * MINUTE) await this.ctx.storage.setAlarm(Date.now());
  }

  async alarm() {
    // The next wake-up is planned before anything else, so that no error can stop the cycle.
    await this.ctx.storage.setAlarm(nextCycle(Date.now()));
    try {
      await this.#recorder.cycle();
      this.#updatedAt = Date.now();
      this.#problem = null;
    } catch (error) {
      this.#problem = error.message;
      console.error(error);
    }
    this.#showMarket();
    await Promise.allSettled([...this.#pages].map(([page, symbol]) => this.#showChart(page, symbol)));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/live' && request.headers.get('Upgrade') === 'websocket') return this.#openPage();
    if (url.pathname === '/ticks') return this.#downloadTicks(url.searchParams);
    return new Response('Немає такої сторінки', { status: 404 });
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

  /** The page either measures its distance to us ({ ping }) or wants to see a pair live ({ watch }). */
  async #hear(page, message) {
    const { ping, watch: symbol } = JSON.parse(message);
    if (ping) return send(page, { type: 'pong', ping });
    await this.#feed.ready(); // a page can come back sooner than the bot has the list of pairs after a restart
    if (!this.#feed.assets.has(symbol)) return;
    this.#pages.set(page, symbol);
    await Promise.all([this.#watchChosen(), this.#showChart(page, symbol)]);
    // By now the stream and the history have met without a gap, so the forming candle becomes exact as well.
    setTimeout(() => this.#showChart(page, symbol).catch(error => console.error(error)), 4000);
  }

  #watchChosen() {
    const chosen = [...new Set(this.#pages.values())].filter(Boolean);
    return this.#feed.watch(chosen.slice(-MAX_LIVE));
  }

  async #showChart(page, symbol) {
    if (!symbol || this.#pages.get(page) !== symbol) return;
    const { closed, forming } = await this.#feed.recentCandles(symbol, 60, CHART_CANDLES);
    const row = candle => [candle.t, candle.o, candle.h, candle.l, candle.c];
    if (this.#pages.get(page) === symbol) send(page, { type: 'chart', symbol, closed: closed.map(row), forming: forming && row(forming) });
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
      pairs: this.#feed.active().map(({ symbol, name, type, payout, otc, digits }) => ({ symbol, name, type, payout, otc, digits, last: this.#feed.last(symbol) })),
    };
  }

  /** Sends to every open page, or only to those watching `symbol`. */
  #show(message, symbol) {
    for (const [page, watched] of this.#pages) if (!symbol || watched === symbol) send(page, message);
  }

  /** /ticks?symbol=EURUSD_otc&from=2027-01-01T10:00Z&to=2027-01-01T11:00Z returns raw ticks as CSV, a day at most. */
  async #downloadTicks(query) {
    const symbol = query.get('symbol');
    const to = query.has('to') ? Date.parse(query.get('to')) : Date.now();
    const from = query.has('from') ? Date.parse(query.get('from')) : to - 60 * MINUTE;
    if (!symbol || !(from < to) || to - from > DAY) return new Response('Потрібні symbol, from і to, не більше доби', { status: 400 });
    try {
      const ticks = await this.#recorder.ticks(symbol, from, to);
      const csv = 'time,price\n' + ticks.map(([t, price]) => `${new Date(t).toISOString()},${price}\n`).join('');
      return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="ticks.csv"' } });
    } catch (error) {
      return new Response(error.message, { status: error instanceof RangeError ? 404 : 502 });
    }
  }
}

function send(page, message) {
  try { page.send(JSON.stringify(message)); } catch { /* the page has just closed */ }
}
