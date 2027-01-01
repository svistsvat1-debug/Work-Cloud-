// One connection to the quote server: guest sign-in, heartbeat, live subscriptions and history requests.
// It never signs in to a trading account and has no code that could place a trade.

import { PacketDecoder, encodeEvent } from './protocol.js';
import { toMarketEvent, toServerSeconds } from './market.js';

/** The most one request returns: 2000 seconds of raw ticks, or 150 candles. */
export const MAX_TICKS_SPAN_S = 2000;
export const MAX_CANDLES = 150;

/**
 * The server answers 120 history requests per connection in every minute of the clock and silently ignores the rest.
 * We stop a little earlier, and a request that leaves this close to the turn of a minute counts for both.
 */
const QUOTA = 115;
const TURN_MS = 300;
const MINUTE = 60_000;

/** How many ticks and candles may be on their way at once: a minute of ticks for every pair, or eight full pages. */
const MAX_ROWS_UNDERWAY = 30_000;

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** The demo page gives every visitor a random name of ten characters. It is neither a secret nor an account. */
function guestToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), n => LETTERS[n % LETTERS.length]).join('');
}

export class TerminalClient {
  ready = false;
  frames = 0; // received frames: Cloudflare bills them

  #openSocket; #now; #on; #limits; #overflow;
  #socket = null;
  #decoder = new PacketDecoder();
  #queue = []; // history requests waiting for their turn
  #pending = new Map(); // history requests on their way: index -> { resolve, reject }
  #rowsUnderway = 0;
  #sentAt = []; // when the requests that count for this minute were sent
  #pumpTimer = null;
  #sequence = 0;
  #lastFrameAt = 0;
  #silenceLimitMs = 45_000;
  #heartbeat = null;
  #settleConnect = null;

  /**
   * @param {object} options
   * @param {() => Promise<WebSocket>} options.openSocket opens a WebSocket that delivers binary frames as ArrayBuffer
   * @param {{ market?: (event: object, receivedAt: number) => void, close?: (reason: string) => void }} [options.on]
   * @param {() => Promise<TerminalClient>} [options.overflow] the connection that takes the requests above the quota;
   *   without it they wait for the next minute
   */
  constructor({ openSocket, on = {}, overflow = null, now = Date.now, answerTimeoutMs = 6000, signInTimeoutMs = 12_000 }) {
    this.#openSocket = openSocket;
    this.#on = on;
    this.#overflow = overflow;
    this.#now = now;
    this.#limits = { answerTimeoutMs, signInTimeoutMs };
  }

  /** Resolves once the server has confirmed the guest sign-in. */
  async connect() {
    const socket = this.#socket = await this.#openSocket();
    this.#lastFrameAt = this.#now();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.#drop('сервер не підтвердив вхід'), this.#limits.signInTimeoutMs);
      this.#settleConnect = error => {
        clearTimeout(timer);
        this.#settleConnect = null;
        if (error) reject(error); else resolve();
      };
      socket.addEventListener('message', message => this.#receive(message.data));
      socket.addEventListener('close', e => this.#drop(`з'єднання закрито, код ${e.code}${e.reason ? ` (${e.reason})` : ''}`));
      socket.addEventListener('error', e => this.#drop(`помилка з'єднання${e.message ? `: ${e.message}` : ''}`));
      socket.accept?.(); // Cloudflare starts delivering messages only after this call
    });
  }

  close() { this.#drop(null); }

  /** Adds the pair to the live stream. The server cannot remove one again: for that, open a new connection. */
  subscribe(symbol) { this.#send('changeSymbol', { asset: symbol, period: 60 }); }

  /**
   * Raw ticks [UTC ms, price] of up to 2000 seconds before `before` (UTC ms): only the whole seconds strictly between
   * `before - seconds` and `before`. The server keeps them for less than a day, see QuoteFeed.checkHistory().
   */
  ticks(symbol, before, seconds) { return this.#request(symbol, before, Math.min(seconds, MAX_TICKS_SPAN_S), 1); }

  /** Up to 150 candles of `periodS` seconds, the newest one opening at or before `before` (UTC ms). */
  candles(symbol, before, periodS, count = MAX_CANDLES) { return this.#request(symbol, before, count * periodS, periodS); }

  async #request(symbol, before, offset, period) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await new Promise((resolve, reject) => {
          const rows = period === 1 ? offset * 2 : offset / period; // most pairs tick twice a second
          this.take([{ symbol, time: toServerSeconds(before), offset, period, rows, resolve, reject }]);
        });
      } catch (error) {
        if (!this.ready || attempt === 3) throw error;
      }
    }
  }

  /** Accepts requests of its own or of another connection. */
  take(requests) {
    if (this.ready) this.#queue.push(...requests);
    else for (const { reject } of requests) reject(new Error('немає з\'єднання'));
    this.#pump();
  }

  /** Sends queued requests as fast as the limits allow. */
  #pump() {
    clearTimeout(this.#pumpTimer);
    while (this.#queue.length && (!this.#pending.size || this.#rowsUnderway + this.#queue[0].rows <= MAX_ROWS_UNDERWAY)) {
      const now = this.#now();
      const minute = Math.floor((now - TURN_MS) / MINUTE);
      while (this.#sentAt.length && Math.floor((this.#sentAt[0] + TURN_MS) / MINUTE) < minute) this.#sentAt.shift();
      if (this.#sentAt.length >= QUOTA) {
        const surplus = this.#overflow && this.#queue.splice(0);
        if (surplus) this.#overflow().then(client => client.take(surplus), () => this.take(surplus));
        else this.#pumpTimer = setTimeout(() => this.#pump(), (minute + 1) * MINUTE + TURN_MS - now);
        return;
      }
      this.#sentAt.push(now);
      this.#dispatch(this.#queue.shift());
    }
  }

  #dispatch({ symbol, time, offset, period, rows, resolve, reject }) {
    this.#sequence = (this.#sequence + 1) % 900;
    const index = Number(`${Math.floor(time)}${100 + this.#sequence}`); // the server returns it with the answer
    this.#rowsUnderway += rows;
    const finish = settle => value => {
      clearTimeout(timer);
      this.#pending.delete(String(index));
      this.#rowsUnderway -= rows;
      settle(value);
      this.#pump();
    };
    const request = { resolve: finish(resolve), reject: finish(reject) };
    const timer = setTimeout(() => request.reject(new Error(`немає відповіді на запит історії ${symbol}`)), this.#limits.answerTimeoutMs);
    this.#pending.set(String(index), request);
    this.#send('loadHistoryPeriod', { asset: symbol, index, time, offset, period });
  }

  #receive(frame) {
    const receivedAt = this.#now();
    this.frames++;
    this.#lastFrameAt = receivedAt;
    const packet = this.#decoder.decode(frame);
    switch (packet?.type) {
      case 'open':
        this.#silenceLimitMs = packet.data.pingInterval + packet.data.pingTimeout;
        this.#socket?.send('40');
        break;
      case 'connected':
        this.#send('auth', { token: guestToken(), balance: 50_000, isFastHistory: true });
        break;
      case 'ping':
        this.#socket?.send('3');
        break;
      case 'refused':
      case 'disconnected':
      case 'close':
        this.#drop('сервер закрив сеанс');
        break;
      case 'event':
        this.#event(packet.name, packet.data, receivedAt);
        break;
    }
  }

  #event(name, data, receivedAt) {
    if (name === 'successauth') {
      this.ready = true;
      this.#startHeartbeat();
      this.#settleConnect?.();
    } else if (name === 'NotAuthorized') {
      this.#drop('сервер не прийняв гостьовий вхід');
    } else {
      const event = toMarketEvent(name, data);
      if (event?.kind === 'page') this.#pending.get(event.index)?.resolve(event.rows);
      else if (event) this.#on.market?.(event, receivedAt);
    }
  }

  /** The terminal sends "ps" once a minute. The silence check catches a connection that died without closing. */
  #startHeartbeat() {
    let beats = 0;
    this.#heartbeat = setInterval(() => {
      if (this.#now() - this.#lastFrameAt > this.#silenceLimitMs) this.#drop('сервер замовк');
      else if (++beats % 6 === 0) this.#send('ps');
    }, 10_000);
  }

  #send(name, data) { this.#socket?.send(encodeEvent(name, data)); }

  /** Ends the connection once, whatever the cause. `null` means that we closed it ourselves. */
  #drop(reason) {
    const socket = this.#socket;
    if (!socket) return;
    this.#socket = null;
    this.ready = false;
    clearInterval(this.#heartbeat);
    clearTimeout(this.#pumpTimer);
    try { socket.close(); } catch { /* it is closed already */ }
    const error = new Error(reason ?? 'з\'єднання закрито');
    this.#settleConnect?.(error);
    for (const request of [...this.#queue.splice(0), ...this.#pending.values()]) request.reject(error);
    if (reason !== null) this.#on.close?.(reason);
  }
}
