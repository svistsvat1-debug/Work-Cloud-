// One connection to the quote server: guest sign-in, heartbeat, live subscriptions and history requests.
// It never signs in to a trading account and has no code that could place a trade.

import { PacketDecoder, encodeEvent } from './protocol.js';
import { toMarketEvent, toServerSeconds } from './market.js';

/** The most one request returns: 2000 seconds of raw ticks, or 150 candles. */
export const MAX_TICKS_SPAN_S = 2000;
export const MAX_CANDLES = 150;

/**
 * The server answers 120 history requests per connection in a clock minute and silently ignores the rest.
 * We stay below that in any window a little longer than a minute, so nothing depends on the exact phase of its clock.
 */
const QUOTA = 115;
const QUOTA_WINDOW_MS = 61_000;

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** The demo page gives every visitor a random name of ten characters. It is neither a secret nor an account. */
function guestToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), n => LETTERS[n % LETTERS.length]).join('');
}

export class TerminalClient {
  ready = false;
  frames = 0; // received frames: Cloudflare bills them

  #openSocket; #now; #on; #limits;
  #socket = null;
  #decoder = new PacketDecoder();
  #queue = []; // history requests waiting for their turn
  #pending = new Map(); // history requests on their way: index -> { resolve, reject }
  #sentAt = []; // when the requests of the current quota window were sent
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
   */
  constructor({ openSocket, on = {}, now = Date.now, maxParallel = 8, answerTimeoutMs = 6000, signInTimeoutMs = 12_000 }) {
    this.#openSocket = openSocket;
    this.#on = on;
    this.#now = now;
    this.#limits = { maxParallel, answerTimeoutMs, signInTimeoutMs };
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

  /** Raw ticks [UTC ms, price] of up to 2000 seconds before `before` (UTC ms). The server keeps them for about 12 hours. */
  ticks(symbol, before, seconds) { return this.#request(symbol, before, Math.min(seconds, MAX_TICKS_SPAN_S), 1); }

  /** Up to 150 candles of `periodS` seconds, the newest one opening at or before `before` (UTC ms). */
  candles(symbol, before, periodS, count = MAX_CANDLES) { return this.#request(symbol, before, count * periodS, periodS); }

  async #request(symbol, before, offset, period) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await new Promise((resolve, reject) => {
          if (!this.ready) return reject(new Error('немає з\'єднання'));
          this.#queue.push({ symbol, time: toServerSeconds(before), offset, period, resolve, reject });
          this.#pump();
        });
      } catch (error) {
        if (!this.ready || attempt === 3) throw error;
      }
    }
  }

  /** Sends queued requests as fast as the quota allows. */
  #pump() {
    clearTimeout(this.#pumpTimer);
    while (this.#queue.length && this.#pending.size < this.#limits.maxParallel) {
      const now = this.#now();
      while (this.#sentAt[0] <= now - QUOTA_WINDOW_MS) this.#sentAt.shift();
      if (this.#sentAt.length >= QUOTA) {
        this.#pumpTimer = setTimeout(() => this.#pump(), this.#sentAt[0] + QUOTA_WINDOW_MS - now);
        return;
      }
      this.#sentAt.push(now);
      this.#dispatch(this.#queue.shift());
    }
  }

  #dispatch({ symbol, time, offset, period, resolve, reject }) {
    this.#sequence = (this.#sequence + 1) % 900;
    const index = Number(`${Math.floor(time)}${100 + this.#sequence}`); // the server returns it with the answer
    const finish = settle => value => {
      clearTimeout(timer);
      this.#pending.delete(String(index));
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
