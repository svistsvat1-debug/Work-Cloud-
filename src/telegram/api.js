// Telegram Bot API: sends messages and receives them by long polling, so the bot needs no public address.

const SECOND = 1000;
const POLL_S = 50; // Telegram holds the request until a message comes, at most that long
const STALLED_MS = 150 * SECOND;

export class TelegramError extends Error {
  constructor(method, { error_code: code, description, parameters }) {
    super(`Telegram, ${method}: ${code} ${description}`);
    this.code = code;
    this.retryMs = parameters?.retry_after ? parameters.retry_after * SECOND : null;
  }
}

export class Telegram {
  /** Why no messages can be received right now, or null. */
  problem = null;

  #token; #fetch; #now; #log; #loadOffset; #saveOffset;
  #loop = null; // the current polling loop: { at } tells when it was last alive

  /**
   * @param {object} options
   * @param {string} options.token from @BotFather
   * @param {{ load: () => number | null, save: (offset: number) => void }} options.offset keeps which messages have been read already
   */
  constructor({ token, offset, fetch = globalThis.fetch, now = Date.now, log = () => {} }) {
    this.#token = token;
    this.#fetch = (...request) => fetch(...request);
    this.#now = now;
    this.#log = log;
    this.#loadOffset = offset.load;
    this.#saveOffset = offset.save;
  }

  /** @param {object | FormData} params a form when there is a file among them */
  async call(method, params = {}, timeoutMs = 20 * SECOND) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const response = await this.#fetch(`https://api.telegram.org/bot${this.#token}/${method}`, {
        method: 'POST', signal: abort.signal, ...(params instanceof FormData ? { body: params } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) }),
      });
      const answer = await response.json();
      if (!answer.ok) throw new TelegramError(method, answer);
      return answer.result;
    } catch (error) {
      if (error instanceof TelegramError) throw error;
      throw new Error(`Telegram, ${method}: ${abort.signal.aborted ? 'немає відповіді' : clean(error.message, this.#token)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Sends a message in HTML. Returns its id. Waits once when Telegram asks to slow down. */
  async send(chat, text, { keyboard, buttons, replyTo, silent = false } = {}) {
    const params = {
      chat_id: chat, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, disable_notification: silent,
      ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
      ...(keyboard ? { reply_markup: { keyboard: keyboard.map(row => row.map(label => ({ text: label }))), resize_keyboard: true, is_persistent: true } } : {}),
      ...(buttons ? { reply_markup: inline(buttons) } : {}),
    };
    try {
      return (await this.call('sendMessage', params)).message_id;
    } catch (error) {
      if (!error.retryMs || error.retryMs > 30 * SECOND) throw error;
      await pause(error.retryMs);
      return (await this.call('sendMessage', params)).message_id;
    }
  }

  /** Sends a PNG as an answer to a message, without a sound. */
  async picture(chat, png, caption, replyTo) {
    const form = new FormData();
    const fields = { chat_id: chat, caption, parse_mode: 'HTML', disable_notification: true, reply_parameters: JSON.stringify({ message_id: replyTo, allow_sending_without_reply: true }) };
    for (const [name, value] of Object.entries(fields)) form.set(name, String(value));
    form.set('photo', new Blob([png], { type: 'image/png' }), 'chart.png');
    await this.call('sendPhoto', form);
  }

  /** Replaces the text and the buttons of a message that the bot has sent before. */
  async edit(chat, message, text, buttons = []) {
    try {
      await this.call('editMessageText', {
        chat_id: chat, message_id: message, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: inline(buttons),
      });
    } catch (error) {
      if (!/not modified/.test(error.message)) throw error;
    }
  }

  /** Starts receiving messages, or makes sure that it still works. Called every minute. */
  listen(handle) {
    if (this.#loop && this.#now() - this.#loop.at < STALLED_MS) return;
    this.#loop = { at: this.#now() };
    this.#receive(this.#loop, handle).catch(error => this.#log(error.message));
  }

  stop() { this.#loop = null; }

  async #receive(loop, handle) {
    let offset = this.#loadOffset();
    while (this.#loop === loop) {
      loop.at = this.#now();
      try {
        const updates = await this.call('getUpdates', { offset: offset ?? undefined, timeout: POLL_S, allowed_updates: ['message', 'callback_query'] }, (POLL_S + 15) * SECOND);
        this.problem = null;
        if (this.#loop !== loop) return; // what has come now will be given to the new loop
        for (const update of updates) {
          this.#saveOffset(offset = update.update_id + 1); // before the answer: a message that breaks the bot must not come again and again
          handle(update).catch(error => this.#log(error.message));
        }
      } catch (error) {
        this.problem = explain(error);
        this.#log(error.message);
        if (error.code === 409) await this.call('deleteWebhook').catch(() => {}); // messages go somewhere else: take them back
        await pause(error.retryMs ?? (error.code === 401 || error.code === 404 ? 60 * SECOND : 5 * SECOND));
      }
    }
  }
}

const inline = buttons => ({ inline_keyboard: buttons.map(row => row.map(([text, data]) => (/^https?:/.test(data) ? { text, url: data } : { text, callback_data: data }))) });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const clean = (text, token) => String(text).replaceAll(token, '…');

function explain(error) {
  if (error.code === 401 || error.code === 404) return 'Telegram не приймає токен: перевір секрет TELEGRAM_BOT_TOKEN';
  if (error.code === 409) return 'Токен Telegram використовує ще одна програма';
  return error.message;
}

/** Makes a text safe inside HTML messages. */
export const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
