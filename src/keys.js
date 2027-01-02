// The keys of Telegram and Gemini. The owner pastes them into the page /keys, which listens only to those who have the
// secret link: its code is SETUP_CODE, a secret of Cloudflare. Without that secret the page is switched off. Keys can be
// secrets of Cloudflare themselves as well; a pasted one is stronger.

import { Gemini } from './ai/gemini.js';
import { Telegram } from './telegram/api.js';

const TOKEN = /^\d{6,}:[\w-]{30,}$/, KEY = /^[\w.-]{30,}$/;

export class Keys {
  #sql; #env; #checks;

  /** @param {{ sql: { exec: Function }, env: Record<string, any>, fetch?: Function }} options */
  constructor({ sql, env, fetch = globalThis.fetch }) {
    this.#sql = sql;
    this.#env = env;
    this.#checks = { TELEGRAM_BOT_TOKEN: token => checkTelegram(token, fetch), GEMINI_API_KEY: key => checkGemini(key, fetch) };
    sql.exec('CREATE TABLE IF NOT EXISTS keys (name TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID');
  }

  /** Everything the bot starts with. */
  get secrets() {
    return { ...this.#env, ...Object.fromEntries([...this.#sql.exec('SELECT name, value FROM keys')].map(({ name, value }) => [name, value])) };
  }

  /**
   * Checks what was pasted and keeps what works, or may work. An empty field changes nothing.
   * @returns {Promise<Record<string, { saved: boolean, text: string, link?: string }> | null>} by name; null for a wrong code
   */
  async save({ code, ...pasted }) {
    if (!isSame(code, this.#env.SETUP_CODE)) return null;
    const wanted = Object.entries(this.#checks).map(([name, check]) => [name, check, String(pasted[name] ?? '').trim()]).filter(([,, value]) => value);
    return Object.fromEntries(await Promise.all(wanted.map(async ([name, check, value]) => {
      const answer = await check(value);
      if (answer.saved) this.#sql.exec('INSERT OR REPLACE INTO keys VALUES (?, ?)', name, value);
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

async function checkGemini(key, fetch) {
  const wrong = { saved: false, text: 'Google не прийняв цей ключ. Скопіюй його ще раз, повністю.' };
  if (!KEY.test(key)) return wrong;
  const gemini = new Gemini({ key, fetch });
  try {
    await gemini.ask({ system: 'Відповідай одним словом.', prompt: 'Напиши: готово', timeoutMs: 20_000 });
    return { saved: true, text: `Gemini відповів, ключ працює. Модель: ${gemini.usage.model}.` };
  } catch (error) {
    return error.fatal && /ключ/.test(error.message) ? wrong : { saved: true, text: `Ключ збережено, але Gemini зараз не відповів: ${error.message}.` };
  }
}

/** Compares in a time that does not depend on where the difference is. */
function isSame(given, code) {
  if (!code || typeof given !== 'string' || given.length !== code.length) return false;
  let difference = 0;
  for (let i = 0; i < code.length; i++) difference |= given.charCodeAt(i) ^ code.charCodeAt(i);
  return difference === 0;
}
