// A stand-in for the servers of Telegram and Google: remembers what the bot sends and plays its owner.

export const OWNER = 7;

export class FakeTelegram {
  messages = new Map(); // id -> { chat, text, buttons, replyTo, silent, versions }: as they look now
  calls = []; // names of all methods
  pictures = []; // { chat, caption, replyTo, png }
  refuse = () => null; // (method, params) => { error_code, description }
  #updates = [];
  #waiting = [];
  #lastMessage = 0;
  #lastUpdate = 0;

  /** In place of the global fetch. */
  fetch = async (url, { body, signal } = {}) => {
    const [, method] = url.match(/^https:\/\/api\.telegram\.org\/bot[^/]+\/(\w+)$/) ?? [];
    if (!method) throw new Error(`несподівана адреса ${url}`);
    const params = body instanceof FormData ? Object.fromEntries(body) : JSON.parse(body ?? '{}');
    this.calls.push(method);
    const refusal = this.refuse(method, params);
    const answer = refusal ? { ok: false, ...refusal } : { ok: true, result: await this.#answer(method, params, signal) };
    return { json: async () => answer };
  };

  /** The owner (or somebody else) writes a message. */
  write(text, from = OWNER) { this.#happened({ message: { message_id: ++this.#lastMessage, from: { id: from }, chat: { id: from, type: 'private' }, text } }); }

  /** The owner presses a button of the last message that has it. */
  press(label) {
    for (const [id, { buttons }] of [...this.messages].reverse()) {
      const button = buttons.flat().find(({ text }) => text.includes(label));
      if (button) return this.#happened({ callback_query: { id: 'x', from: { id: OWNER }, data: button.callback_data, message: { message_id: id, chat: { id: OWNER, type: 'private' } } } });
    }
    throw new Error(`немає кнопки «${label}»`);
  }

  get texts() { return [...this.messages.values()].map(({ text }) => text); }
  get last() { return [...this.messages.values()].at(-1); }

  #happened(update) {
    this.#updates.push({ update_id: ++this.#lastUpdate, ...update });
    this.#waiting.splice(0).forEach(wake => wake());
  }

  async #answer(method, params, signal) {
    switch (method) {
      case 'getUpdates': {
        const fresh = () => this.#updates.filter(({ update_id: id }) => id >= (params.offset ?? 0));
        if (!fresh().length) {
          await new Promise((resolve, reject) => {
            this.#waiting.push(resolve);
            setTimeout(resolve, params.timeout * 1000);
            signal?.addEventListener('abort', () => reject(new Error('aborted')));
          });
        }
        return fresh();
      }
      case 'sendMessage': {
        const id = ++this.#lastMessage;
        this.messages.set(id, { chat: params.chat_id, text: params.text, buttons: params.reply_markup?.inline_keyboard ?? [], replyTo: params.reply_parameters?.message_id, silent: params.disable_notification, versions: [params.text] });
        return { message_id: id };
      }
      case 'sendPhoto': {
        this.pictures.push({ chat: Number(params.chat_id), caption: params.caption, replyTo: JSON.parse(params.reply_parameters).message_id, png: new Uint8Array(await params.photo.arrayBuffer()) });
        return { message_id: ++this.#lastMessage };
      }
      case 'editMessageText': {
        const message = this.messages.get(params.message_id);
        message.text = params.text;
        message.versions.push(params.text);
        message.buttons = params.reply_markup?.inline_keyboard ?? [];
        return true;
      }
      default: return true;
    }
  }
}
