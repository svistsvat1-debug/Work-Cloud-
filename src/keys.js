// The keys of Telegram and of the minds. The owner pastes them into the page /keys, which listens only to those who have the
// secret link. The bot sends one to its owner in Telegram, good for a quarter of an hour; before there is a token, the code
// is SETUP_CODE, a secret of Cloudflare. Keys can be secrets of Cloudflare themselves as well; a pasted one is stronger.

import { byKey } from './ai/chat.js';
import { gemini } from './ai/gemini.js';
import { Mind } from './ai/mind.js';
import { Telegram } from './telegram/api.js';

const TOKEN = /^\d{6,}:[\w-]{30,}$/, KEY = /^[\w.-]{30,}$/;
const INVITED = 15 * 60_000;
const HOME = 'BOT_ADDRESS';

export class Keys {
  #sql; #env; #checks; #now;
  #home;
  #invited = null; // { code, until }: the link that the owner has asked for

  /** @param {{ sql: { exec: Function }, env: Record<string, any>, fetch?: Function, now?: () => number }} options */
  constructor({ sql, env, fetch = globalThis.fetch, now = Date.now }) {
    this.#sql = sql;
    this.#env = env;
    this.#now = now;
    this.#checks = { TELEGRAM_BOT_TOKEN: token => checkTelegram(token, fetch), GEMINI_API_KEY: key => checkMind(key, gemini({ key, fetch })), DEEPSEEK_API_KEY: key => checkMind(key, byKey({ key, fetch })) };
    sql.exec('CREATE TABLE IF NOT EXISTS keys (name TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID');
    this.#home = this.secrets[HOME] ?? null;
  }

  /** The address of the bot on the internet: it learns it from whoever opens its page. */
  get home() { return this.#home; }
  set home(origin) {
    if (origin === this.#home) return;
    this.#home = origin;
    this.#keep(HOME, origin);
  }

  #keep(name, value) { this.#sql.exec('INSERT OR REPLACE INTO keys VALUES (?, ?)', name, value); }

  /** Everything the bot starts with. */
  get secrets() {
    return { ...this.#env, ...Object.fromEntries([...this.#sql.exec('SELECT name, value FROM keys')].map(({ name, value }) => [name, value])) };
  }

  /** A new code for the page, in place of the one before. It is kept only in memory. */
  invite() {
    const code = [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');
    this.#invited = { code, until: this.#now() + INVITED };
    return code;
  }

  #mayPaste(code) { return isSame(code, this.#env.SETUP_CODE) || (this.#invited?.until > this.#now() && isSame(code, this.#invited.code)); }

  /**
   * Checks what was pasted and keeps what works, or may work. An empty field changes nothing.
   * @returns {Promise<Record<string, { saved: boolean, text: string, link?: string }> | null>} by name; null for a wrong code
   */
  async save({ code, ...pasted }) {
    if (!this.#mayPaste(code)) return null;
    const wanted = Object.entries(this.#checks).map(([name, check]) => [name, check, String(pasted[name] ?? '').trim()]).filter(([,, value]) => value);
    return Object.fromEntries(await Promise.all(wanted.map(async ([name, check, value]) => {
      const answer = await check(value);
      if (answer.saved) this.#keep(name, value);
      return [name, answer];
    })));
  }
}

async function checkTelegram(token, fetch) {
  const wrong = { saved: false, text: 'Це не той токен. Скопіюй його в @BotFather ще раз, повністю: цифри, двокрапка й довгий рядок.' };
  if (!TOKEN.test(token)) return wrong;
  try {
    const { username } = await new Telegram({ token, fetch, offset: {} }).call('getMe');
    return { saved: true, text: `Бот @${username} працює. Відкрий його й натисни Start.`, link: `https://t.me/${username}` };
  } catch (error) {
    if (error.code === 401 || error.code === 404) return wrong;
    return { saved: true, text: `Токен збережено, але перевірити його зараз не вийшло: ${error.message}.` };
  }
}

async function checkMind(key, door) {
  const wrong = { saved: false, text: `${door?.name ?? 'Бот'} не прийняв цей ключ. Скопіюй його ще раз, повністю.` };
  if (!KEY.test(key) || !door) return wrong;
  const mind = new Mind({ door });
  try {
    await mind.ask({ system: 'Відповідай одним словом.', prompt: 'Напиши: готово', timeoutMs: 20_000 });
    return { saved: true, text: `${mind.name} відповідає, ключ працює. Модель: ${mind.usage.model}.` };
  } catch (error) {
    return error.badKey ? wrong : { saved: true, text: `Ключ збережено, але ${mind.name} зараз не відповів: ${error.message}.` };
  }
}

/** Compares in a time that does not depend on where the difference is. */
function isSame(given, code) {
  if (!code || typeof given !== 'string' || given.length !== code.length) return false;
  let difference = 0;
  for (let i = 0; i < code.length; i++) difference |= given.charCodeAt(i) ^ code.charCodeAt(i);
  return difference === 0;
}
