// The whole bot on this computer, exactly as it runs in the cloud. Run: npm start
// The keys are read from the environment or from the file .dev.vars (never commit it):
//   TELEGRAM_BOT_TOKEN=...
//   GEMINI_API_KEY=...
//   DEEPSEEK_API_KEY=...    (or a key of Groq or OpenRouter)

import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { Bot } from '../src/bot.js';
import { openNodeSocket } from '../src/po/sockets.js';
import { nextCycle } from '../src/quotes/recorder.js';
import { openStorage } from './sqlite.js';

if (existsSync('.dev.vars')) loadEnvFile('.dev.vars');
const say = text => console.log(`${new Date().toISOString().slice(11, 19)} UTC  ${text}`);

const bot = new Bot({ sql: openStorage('bot.sqlite'), openSocket: openNodeSocket, secrets: process.env, log: say });
say('Торговий бот-сигнальщик працює. Зупинити: Ctrl+C');

let shown = '';
for (;;) {
  try {
    await bot.update();
    const { telegram, ai } = bot.problems(), { known, total } = bot.returns.progress();
    const state = [`пар: ${bot.feed.active().length}`, `історія повернень: ${known} з ${total}`, `Telegram: ${telegram ?? 'працює'}`, `AI: ${ai ?? 'працює'}`].join(' · ');
    if (state !== shown) say(shown = state);
    await bot.work();
  } catch (error) {
    say(`Помилка: ${error.message}`);
  }
  await new Promise(resolve => setTimeout(resolve, nextCycle(Date.now()) - Date.now()));
}
