// A connection that looks after itself: opens on demand and comes back after a failure, waiting longer each time.

import { TerminalClient } from './client.js';

const MAX_DELAY_MS = 30_000;

export class Link {
  #options; #onOpen; #onLost; #keepOpen; #log;
  #client = null;
  #opening = null;
  #closed = false;
  #pastFrames = 0; // frames of the connections that have ended

  /**
   * @param {object} options
   * @param {object} options.client options for TerminalClient (openSocket, on, now...)
   * @param {(client: TerminalClient) => void} [options.onOpen] called after every successful connection
   * @param {boolean} [options.keepOpen] reconnect by itself, for ever; otherwise only when a client is asked for
   */
  constructor({ client, onOpen = () => {}, onLost = () => {}, keepOpen = false, log = () => {} }) {
    this.#options = client;
    this.#onOpen = onOpen;
    this.#onLost = onLost;
    this.#keepOpen = keepOpen;
    this.#log = log;
  }

  get ready() { return this.#client?.ready ?? false; }
  get frames() { return this.#pastFrames + (this.#client?.frames ?? 0); }

  /** A signed-in client; opens the connection when there is none. */
  async client() {
    if (this.ready) return this.#client;
    this.#opening ??= this.#open().finally(() => { this.#opening = null; });
    return this.#opening;
  }

  close() {
    this.#closed = true;
    this.#client?.close();
    this.#forget();
  }

  async #open() {
    for (let attempt = 0; ; attempt++) {
      const client = new TerminalClient({ ...this.#options, on: { ...this.#options.on, close: reason => this.#lost(client, reason) } });
      try {
        await client.connect();
        if (this.#closed) client.close(); else this.#client = client;
      } catch (error) {
        this.#log(`Не вдалося підключитися: ${error.message}`);
        if (!this.#closed && (this.#keepOpen || attempt < 3)) {
          await new Promise(resolve => setTimeout(resolve, Math.min(MAX_DELAY_MS, 1000 * 2 ** attempt) * (0.5 + Math.random() / 2)));
          continue;
        }
        throw error;
      }
      if (this.#closed) throw new Error('з\'єднання вже не потрібне');
      this.#onOpen(client);
      return client;
    }
  }

  #lost(client, reason) {
    if (this.#client !== client) return; // it failed while connecting, #open deals with that
    this.#forget();
    this.#log(`Зв'язок втрачено: ${reason}`);
    this.#onLost();
    if (this.#keepOpen && !this.#closed) this.client().catch(() => {});
  }

  #forget() {
    this.#pastFrames = this.frames;
    this.#client = null;
  }
}
