// Everything the bot says in Telegram. Plain words, short lines: the owner reads from a phone.

import { breakEven, expectedValue } from '../analysis/analyst.js';
import { PRINCIPLES } from '../knowledge/principles.js';
import { FAMILIES, SETUP_RULES } from '../knowledge/rules.js';
import { escape } from './api.js';

const MINUTE = 60_000;
const DAY = 86_400_000;

/** Places to choose the time from. Names of zones, so that summer time changes by itself. */
export const ZONES = {
  'Europe/Kyiv': 'Київ', 'Europe/Warsaw': 'Варшава', 'Europe/Berlin': 'Берлін', 'Europe/Prague': 'Прага', 'Europe/Rome': 'Рим', 'Europe/Madrid': 'Мадрид',
  'Europe/London': 'Лондон', 'Europe/Lisbon': 'Лісабон', 'Europe/Istanbul': 'Стамбул', 'Asia/Dubai': 'Дубай', 'America/New_York': 'Нью-Йорк', 'America/Los_Angeles': 'Лос-Анджелес',
};

const formats = new Map();
function format(zone, options) {
  const key = zone + JSON.stringify(options);
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat('uk-UA', { timeZone: zone, ...options }));
  return formats.get(key);
}
export const clock = (t, zone) => format(zone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
export const date = (t, zone) => format(zone, { weekday: 'short', day: '2-digit', month: '2-digit' }).format(t);
/** «20:45», and with the day when it is not today. */
export const moment = (t, zone, now) => (date(t, zone) === date(now, zone) ? clock(t, zone) : `${date(t, zone)}, ${clock(t, zone)}`);

/** 0.5208 -> «52,1%»; whole percents are enough for a promise, tenths for a border. */
export const percent = (x, digits = 0) => `${(x * 100).toFixed(digits).replace('.', ',')}%`;
const number = (x, digits) => x.toFixed(digits).replace('.', ',');
const signed = (x, digits = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${number(Math.abs(x), digits)}`;
export const price = (asset, x) => number(x, asset.digits);

/** The right form of a Ukrainian noun: 1 сигнал, 2 сигнали, 5 сигналів. */
export function plural(n, one, few, many) {
  const tens = Math.abs(n) % 100, ones = tens % 10;
  return tens > 10 && tens < 20 ? many : ones === 1 ? one : ones > 1 && ones < 5 ? few : many;
}

export function duration(seconds) {
  const minutes = Math.round(seconds / 60), hours = Math.floor(minutes / 60), rest = minutes % 60;
  const words = [hours ? `${hours} ${plural(hours, 'година', 'години', 'годин')}` : '', rest ? `${rest} ${plural(rest, 'хвилина', 'хвилини', 'хвилин')}` : ''];
  return words.filter(Boolean).join(' ');
}

const arrow = side => (side > 0 ? '⬆️' : side < 0 ? '⬇️' : '➖');
const word = side => (side > 0 ? 'ВГОРУ' : 'ВНИЗ');
const MARKS = { return: '🟢', technical: '⚪️' };
const title = asset => escape(asset.name);

/** The signal itself. `opinion`: what Gemini thinks, when it has answered; `next`: the nearest strong moment of Analyst.plan(). */
export function signalText(signal, asset, { zone, now = signal.t, opinion = null, next = null }) {
  const { kind, side, chance, closes, t, details } = signal;
  const lines = [
    `${MARKS[kind]} <b>${title(asset)} ${arrow(side)} ${word(side)}</b>`,
    `⏱ <b>${duration((closes - t) / 1000)}</b>, до ${moment(closes, zone, now)}`,
    `💰 Виплата ${signal.payout}%, у нулі – від ${percent(breakEven(signal), 1)}`,
    kind === 'return' ? `🎯 Ймовірність <b>${percent(chance)}</b>, у середньому ${signed(expectedValue(chance, signal.payout) * 100, 0)}% до ставки` : `🎲 Ймовірність ≈${percent(chance)}: доведеної переваги немає, лише для демо`,
    '',
    ...(kind === 'return' ? returnReason(details, asset) : technicalReason(details)),
  ];
  if (opinion) lines.push('', opinionText(opinion));
  if (next) lines.push('', `🟢 Найближчий сильний момент: ${moment(next.at, zone, now)}, ${title(next.asset)} ${arrow(next.side)} ${percent(next.chance)}.`);
  return lines.join('\n');
}

function returnReason({ last, until, back, target, price: here, real, early }, asset) {
  const days = number((until - last) / DAY, 1);
  return [
    `Пара вже ${days} дня не поверталась до ${real === null ? 'своєї опорної ціни' : 'справжньої ціни'}: тут ${price(asset, here)}, ${real === null ? 'опора' : 'на ринку'} ${price(asset, target)}.`,
    `Шанс, що стрибне назад за цей час, – ${percent(back)}. Якщо ні, угода 50 на 50.`,
    ...(early ? ['💡 Виплата зараз невисока. Часто вона за годину піднімається до 85–92%, і тоді угода вигідніша.'] : []),
  ];
}

const MAX_SETUPS = 4;
function technicalReason({ trends, agree, against }) {
  return [
    `Тренд: ${trendLine(trends)}`,
    ...agree.slice(0, MAX_SETUPS).map(setupLine),
    ...(agree.length > MAX_SETUPS ? [`… і ще ${agree.length - MAX_SETUPS} за`] : []),
    ...(against.length ? [`Проти: ${against.slice(0, 3).map(({ id, frame }) => `${SETUP_RULES[id].name} (${frame})`).join(', ')}`] : []),
  ];
}

export const trendLine = trends => (trends.length ? trends.map(({ name, side }) => `${name} ${arrow(side)}`).join('  ') : 'замало свічок');

/** «• M5 Пін-бар: тут 31 із 60, за 2 дні 4 з 6». */
export function setupLine({ id, frame, side, wins, losses, freshWins, freshLosses }) {
  const fresh = freshWins + freshLosses ? `, за 2 дні ${freshWins} ${among(freshWins + freshLosses)}` : '';
  const record = wins + losses ? `: на цій парі ${wins} ${among(wins + losses)}${fresh}` : ': на цій парі ще не траплявся';
  return `• ${frame} ${arrow(side)} ${SETUP_RULES[id].name}${record}`;
}
const among = n => `з ${n}`;

export const opinionText = ({ verdict, reason, risk, model }) => `🤖 Gemini: <b>${verdict}</b>. ${escape(reason)}${risk ? `\n⚠️ ${escape(risk)}` : ''}${model ? `\n<i>${escape(model)}</i>` : ''}`;

const RESULTS = { win: '✅ Плюс', loss: '❌ Мінус', tie: '↩️ Повернення ставки', unknown: '❔ Результат невідомий: не було котировок' };

export function resultText(signal, asset, stats) {
  const way = signal.closed === null ? '' : `: ${price(asset, signal.price)} → ${price(asset, signal.closed)}`;
  const score = stats.wins + stats.losses ? `\n${MARKS[signal.kind]} Рахунок за 30 днів: ${stats.wins} ${among(stats.wins + stats.losses)} у плюс (${percent(stats.wins / (stats.wins + stats.losses))})` : '';
  return `${RESULTS[signal.result]} – ${title(asset)} ${arrow(signal.side)}${way}${score}`;
}

export const returnedText = (signal, asset, { price: after }) => `⚡️ ${title(asset)} щойно повернулась до ринку: ${price(asset, after)}. ${signal.side * (after - signal.price) > 0 ? 'Угода тепер далеко в плюсі, чекай закриття.' : 'На жаль, у другий бік.'}`;

export function planText(plan, { zone, now, minChance, progress }) {
  const head = `📅 <b>Найближчі сильні моменти</b> (від ${percent(minChance)})`;
  if (progress.known < progress.total / 2) return `${head}\n\nЩе збираю історію пар: готово ${progress.known} з ${progress.total}. Спробуй за кілька хвилин.`;
  if (!plan.length) return `${head}\n\nНайближчими днями таких немає. Можна знизити поріг у налаштуваннях.`;
  const days = new Map();
  for (const item of plan) days.set(date(item.at, zone), [...(days.get(date(item.at, zone)) ?? []), item]);
  const line = ({ asset, at, side, chance, early }) => {
    const due = at <= now + 30 * MINUTE;
    return `${due ? 'зараз' : clock(at, zone)} ${arrow(side)} ${title(asset)} – ${percent(chance)}${due ? `, виплата ${asset.payout}%${early ? ' – чекаю на кращу' : ''}` : ''}`;
  };
  const body = [...days].map(([day, items]) => `<b>${day}</b>\n${items.slice(0, 12).map(line).join('\n')}${items.length > 12 ? `\n… і ще ${items.length - 12}` : ''}`);
  return `${head}\n\n${body.join('\n\n')}\n\nЯкщо пара повернеться до ринку раніше, її момент зникне. Сигнал прийде сам, коли настане час. Якщо виплата тоді низька, я спершу почекаю на кращу.`;
}

export function statsText({ strong, technical, open, lessons, health, zone }) {
  const block = (name, { signals, wins, losses, ties, expected, profit }) => (signals ? [
    `${name}: <b>${wins} ${among(wins + losses)}</b> у плюс${wins + losses ? ` (${percent(wins / (wins + losses))})` : ''}${ties ? `, повернень ставки: ${ties}` : ''}`,
    ...(expected === null ? [] : [`   обіцяв ${percent(expected)}, підсумок ${signed(profit)} ставки`]),
  ].join('\n') : `${name}: ще немає закритих`);
  return [
    '📊 <b>Мої сигнали за 30 днів</b>', '',
    block('🟢 Сильні', strong), block('⚪️ Технічні', technical),
    `⏳ Відкритих: ${open}`, '',
    `За виплати 92% у нулі виходиш від 52,1%. До 50 сигналів відсоток ще нічого не доводить.`, '',
    `🧠 Пам’ять: ${lessons.signals.toLocaleString('uk-UA')} перевірених входів, останній урок – ${lessons.until ? `${date(lessons.until, zone)}, ${clock(lessons.until, zone)}` : 'ще попереду'}.`,
    `🧲 Повернення до ринку за 9 днів: ${health.seen}, за правилом мало бути ${number(health.expected, 0)}.`,
  ].join('\n');
}

export function pairsText(assets, now, zone) {
  const otc = assets.filter(({ otc }) => otc).length;
  const row = asset => `${asset.payout}%  ${title(asset)}`;
  return [
    `💱 <b>Відкрито ${assets.length} ${plural(assets.length, 'пара', 'пари', 'пар')}</b>: OTC ${otc}, справжніх ${assets.length - otc} (${clock(now, zone)})`, '',
    '<b>Найкращі виплати</b>', ...assets.slice(0, 25).map(row), '',
    'Напиши назву пари, наприклад <code>EURUSD</code> або <code>Apple OTC</code>, і я розберу її.',
  ].join('\n');
}

export function pairText({ asset, back, technical, trends }, last, { zone, opinion = null }) {
  const lines = [
    `💱 <b>${title(asset)}</b>`,
    `Ціна ${last ? `${price(asset, last[1])} (${clock(last[0], zone)})` : 'невідома'}, виплата ${asset.payout}%${asset.active ? '' : ' – зараз закрита'}`,
    `Тренд: ${trendLine(trends)}`, '',
  ];
  if (back) lines.push(`🧲 Повернення до ринку: ${back.view.direction > 0 ? 'вгору' : 'вниз'} до ${price(asset, back.view.target)}. ${returnReason(back.view, asset).at(0)} Ймовірність угоди на ${duration(back.expiry)} – ${percent(back.chance)}.`, '');
  if (technical) lines.push(`⚪️ Сетапи зараз ${arrow(technical.side)}, на ${duration(technical.expiry)}, ≈${percent(technical.chance)}:`, ...technical.view.agree.slice(0, 6).map(setupLine), ...technical.view.against.slice(0, 4).map(setupLine));
  else lines.push('Свіжих сетапів на графіку немає.');
  if (opinion) lines.push('', opinionText(opinion));
  return lines.join('\n');
}

export const rulesMenu = () => ({
  text: '📚 <b>База знань</b>\n\nЗверху – як я думаю, знизу – сетапи, які впізнаю на графіку. Біля кожного: правило, джерело і чесний результат перевірки.',
  buttons: [
    ...pairs(Object.entries(PRINCIPLES).map(([id, { name }]) => [name, `principle:${id}`]), 1),
    ...pairs(Object.entries(FAMILIES).map(([id, name]) => [name, `family:${id}`]), 2),
  ],
});

export function principleText(id) {
  const { name, text, sources } = PRINCIPLES[id];
  return `📖 <b>${name}</b>\n\n${text.join('\n\n')}\n\n${sourceLine(sources)}`;
}

export const familyMenu = (family, setups) => ({
  text: `${FAMILIES[family]}\n\nОбери сетап:`,
  buttons: [...pairs(setups.filter(setup => setup.family === family).map(({ id }) => [SETUP_RULES[id].name, `rule:${id}`]), 2), [['‹ До бази знань', 'rules']]],
});

/** @param {{ name: string, otc: [number, number], real: [number, number] }[]} results per timeframe */
export function ruleText(id, results) {
  const { name, text, sources } = SETUP_RULES[id];
  const share = ([wins, losses]) => (wins + losses ? `${percent(wins / (wins + losses), 1)} з ${Math.round(wins + losses).toLocaleString('uk-UA')}` : 'не перевірено');
  return [
    `📖 <b>${name}</b>`, '', text, 'Для руху вниз – дзеркально.', '',
    '<b>Як часто виграє на котировках Pocket Option</b>', ...results.map(({ name: frame, otc, real }) => `${frame}: OTC ${share(otc)}; справжні ${share(real)}`),
    'Потрібно щонайменше 52,1%.', '', sourceLine(sources),
  ].join('\n');
}

const sourceLine = sources => `Джерело: ${sources.map(([name, url]) => (url ? `<a href="${url}">${escape(name)}</a>` : escape(name))).join(', ')}`;

export function settingsMenu(settings, { now, ai }) {
  const { zone, auto, minChance, minPayout, quiet, morning } = settings;
  return {
    text: '⚙️ <b>Налаштування</b>\n\nНатисни на рядок, щоб змінити.',
    buttons: [
      [[`🔔 Автосигнали: ${auto ? 'увімкнено' : 'вимкнено'}`, 'set:auto']],
      [[`🎯 Сильний сигнал – від ${percent(minChance)}`, 'set:minChance']],
      [[`💰 Виплата для технічних – від ${minPayout}%`, 'set:minPayout']],
      [[`🌙 Тиша: ${quiet ? `${quiet[0]}:00–${quiet[1]}:00` : 'вимкнено'}`, 'set:quiet']],
      [[`☀️ Ранковий план о 8:00: ${morning ? 'увімкнено' : 'вимкнено'}`, 'set:morning']],
      [[`🤖 Gemini: ${!ai.on ? 'немає ключа' : ai.problem ? 'є помилка' : settings.ai ? 'увімкнено' : 'вимкнено'}`, 'set:ai']],
      [[`🌍 Час: ${ZONES[zone] ?? zone}, ${clock(now, zone)}`, 'zones']],
    ],
  };
}

export const zonesMenu = now => ({
  text: '🌍 Котра в тебе зараз година?',
  buttons: pairs(Object.entries(ZONES).map(([zone, name]) => [`${name} ${clock(now, zone)}`, `zone:${zone}`]), 2),
});

export const HELLO = `👋 <b>Я – Торговий бот-сигнальщик.</b> Працюю лише для тебе.

Читаю всі котировки Pocket Option напряму, щохвилини перевіряю кожну пару й раджу: пара, вгору чи вниз, на який час.

🟢 <b>Сильний сигнал</b> – є перевага, яку я виміряв на історії: OTC-ціна ось-ось повернеться до ринкової. Такі приходять самі, зазвичай у будні.
⚪️ <b>Технічний сигнал</b> – Smart Money, рівні, тренди, Фібоначчі, індикатори. На OTC це 50 на 50, тому лише для демо.

Прибутку не обіцяю: рахую кожен свій сигнал і показую чесну статистику.`;

/** Lays buttons out in rows. */
export function pairs(buttons, columns) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += columns) rows.push(buttons.slice(i, i + columns));
  return rows;
}
