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
export const day = (t, zone) => format(zone, { day: '2-digit', month: '2-digit' }).format(t);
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
/** Kinds of signals with their names in the statistics. */
export const KINDS = { return: '🟢 Повернення OTC', news: '🟢 Біля новин', clock: '🟢 За годинником', technical: '⚪️ Технічні' };
const MARKS = { return: '🟢', news: '🟢', clock: '🟢', technical: '⚪️' };
const STRONG = 0.6; // a measured advantage below that is small, and the mark says so
const markOf = ({ kind, chance }) => (kind !== 'technical' && chance < STRONG ? '🟡' : MARKS[kind]);
const title = asset => escape(asset.name);
/** How often an event of the clock comes, by its `on`, see timesOf(). */
const OFTEN = { 1: 'щопонеділка', 2: 'щовівторка', 3: 'щосереди', 4: 'щочетверга', 5: 'щоп’ятниці', paydays: 'у дні розрахунків у Японії' };
const often = on => OFTEN[on] ?? 'щодня в будні';
const capital = text => text[0].toUpperCase() + text.slice(1);

const LATE_S = { clock: 15, news: 0 }; // how many seconds after its moment an event may still be opened
export const isOver = ({ kind, t }, now) => now > t + LATE_S[kind] * 1000;

/** When to open an event. The message is brought up to date once a minute, so it must stay true for the whole of it. */
function opening({ kind, t }, zone, now) {
  const at = clock(t, zone), minutes = Math.round((t - now) / MINUTE);
  if (isOver({ kind, t }, now)) return `⌛️ Час входу, ${at}:00, минув. Тепер не відкривай.`;
  if (now >= t) return `⏰ Відкривай зараз, найпізніше о <b>${at}:${LATE_S[kind]}</b>`;
  return `⏰ Відкрий рівно о <b>${at}:00</b>${minutes ? ` – за ${minutes} ${plural(minutes, 'хвилину', 'хвилини', 'хвилин')}` : ''}`;
}

/**
 * The signal itself. `now`: when the text is read, which for an event is before the option opens;
 * `opinion`: what Gemini thinks, when it has answered; `next`: the nearest strong moment of Analyst.plan().
 */
export function signalText(signal, asset, { zone, now = signal.t, opinion = null, next = null }) {
  const { kind, side, chance, closes, t, details } = signal;
  const proven = kind !== 'technical';
  const reason = { return: returnReason, news: newsReason, clock: clockReason, technical: technicalReason }[kind];
  const lines = [
    `${markOf(signal)} <b>${title(asset)} ${arrow(side)} ${word(side)}</b>`,
    ...(kind in LATE_S ? [opening(signal, zone, now)] : []),
    `⏱ <b>${duration((closes - t) / 1000)}</b>, до ${moment(closes, zone, now)}`,
    `💰 Виплата ${signal.payout}%, у нулі – від ${percent(breakEven(signal), 1)}`,
    proven ? `🎯 Ймовірність <b>${percent(chance)}</b>, у середньому ${signed(expectedValue(chance, signal.payout) * 100, 0)}% до ставки` : `🎲 Ймовірність ≈${percent(chance)}: доведеної переваги немає, лише для демо`,
    '', ...reason(details, asset, side, zone),
  ];
  if (opinion) lines.push('', opinionText(opinion));
  if (next) lines.push('', `🟢 Найближчий сильний момент: ${moment(next.at, zone, now)}, ${title(next.asset)} ${arrow(next.side)} ${percent(next.chance)}.`);
  return lines.join('\n');
}

function clockReason({ on, wins, losses, freshWins, freshLosses, note, others }, asset, side) {
  return [
    `${capital(often(on))} о цій порі пара найчастіше йде ${side > 0 ? 'вгору' : 'вниз'}: так було ${wins} ${among(wins + losses)} разів, за останні 60 – ${freshWins} ${among(freshWins + freshLosses)}.${note ? ` ${note}` : ''}`,
    'Запізнишся більш як на 15 секунд – пропусти.',
    ...othersLine(others),
  ];
}

function newsReason({ phase, release, news, wins, losses, lateWins, lateLosses, others }, asset, side, zone) {
  const before = phase === 'before', out = `${clock(release, zone)}:00`;
  return [
    `📰 О ${clock(release, zone)} вийде: ${news.join('; ')}.`,
    `${before ? 'В останню хвилину перед такими новинами банки відступають, і ціна просідає' : 'Щойно новина вийшла, банки повертаються, і ціна піднімається назад'}: так було ${wins} ${among(wins + losses)} разів. Якщо натиснути на 5 секунд пізніше – ${lateWins} ${among(lateWins + lateLosses)}.`,
    `Час звіряй із годинником у терміналі${before ? ', краще на секунду раніше, ніж пізніше' : ''}. Запізнишся більш як на 5 секунд – пропусти.`,
    ...(before ? [`💡 Якщо термінал дає вибрати годину закриття, постав ${out}: тоді ввійти можна й на пів хвилини раніше.`] : []),
    ...othersLine(others),
  ];
}

const othersLine = others => (others.length ? [`Якщо виплата тут впала, так само ходять: ${others.slice(0, 3).map(({ name, side }) => `${escape(name)} ${arrow(side)}`).join(', ')}. Бери лише одну: вони рухаються разом.`] : []);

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

/** Under the picture of a chart: what the lines mean. `real`: for a return, the price on the real market, or null when the pair is not traded there. */
export const chartText = (frame, side, real) => `<b>${frame}</b>. ${real === undefined
  ? `${side ? 'Пунктир – ціна входу' : 'Пунктир – ціна зараз'}, сірі лінії – рівні, криві – середні EMA 50 (синя) і EMA 200 (фіолетова).`
  : `${side > 0 ? 'Зелений' : 'Червоний'} пунктир – ціна входу, жовтий – ${real === null ? 'опорна ціна' : 'ціна на справжньому ринку'}. Туди пара повертається одним стрибком.`}`;

const RESULTS = { win: '✅ Плюс', loss: '❌ Мінус', tie: '↩️ Повернення ставки', unknown: '❔ Результат невідомий: не було котировок' };

export function resultText(signal, asset, stats) {
  const way = signal.closed === null ? '' : `: ${price(asset, signal.price)} → ${price(asset, signal.closed)}`;
  const score = stats.wins + stats.losses ? `\n${MARKS[signal.kind]} Рахунок за 30 днів: ${stats.wins} ${among(stats.wins + stats.losses)} у плюс (${percent(stats.wins / (stats.wins + stats.losses))})` : '';
  return `${RESULTS[signal.result]} – ${title(asset)} ${arrow(signal.side)}${way}${score}`;
}

export const returnedText = (signal, asset, { price: after }) => `⚡️ ${title(asset)} щойно повернулась до ринку: ${price(asset, after)}. ${signal.side * (after - signal.price) > 0 ? 'Угода тепер далеко в плюсі, чекай закриття.' : 'На жаль, у другий бік.'}`;

/** @param {object[]} plan see Analyst.plan() */
export function planText(plan, { zone, now, minChance, progress }) {
  const parts = [`📅 <b>Найближчі сильні моменти</b> (від ${percent(minChance)})`];
  const releases = Map.groupBy(plan.filter(({ kind }) => kind === 'news'), ({ view }) => view.release);
  if (releases.size) {
    const option = ({ asset, at, side, chance }) => `${clock(at, zone)} ${arrow(side)} ${title(asset)} ${percent(chance)}`;
    parts.push(`<b>Біля новин, на 1 хвилину</b>\n${[...releases].map(([release, items]) => `${date(release, zone)}: ${items.map(option).join(', ')}\n   <i>${items[0].view.news.join('; ')}</i>`).join('\n')}`);
  }
  const events = Map.groupBy(plan.filter(({ kind }) => kind === 'clock'), ({ view }) => view.on);
  for (const [on, items] of events) {
    const once = new Map(items.map(item => [`${clock(item.at, zone)} ${item.asset.symbol}`, item]).reverse()); // the nearest of the week
    const line = ([, { asset, at, side, chance, expiry }]) => `${clock(at, zone)} ${arrow(side)} ${title(asset)}, ${duration(expiry)} – ${percent(chance)}`;
    parts.push(`<b>${capital(often(on))}${on === 'paydays' ? ` (${date(items[0].at, zone)})` : ''}</b>\n${[...once].sort(([a], [b]) => a.localeCompare(b)).map(line).join('\n')}`);
  }
  const returns = plan.filter(({ kind }) => kind === 'return'), days = new Map();
  for (const item of returns) days.set(date(item.at, zone), [...(days.get(date(item.at, zone)) ?? []), item]);
  const line = ({ asset, at, side, chance, early }) => {
    const due = at <= now + 30 * MINUTE;
    return `${due ? 'зараз' : clock(at, zone)} ${arrow(side)} ${title(asset)} – ${percent(chance)}${due ? `, виплата ${asset.payout}%${early ? ' – чекаю на кращу' : ''}` : ''}`;
  };
  if (progress.known < progress.total / 2) parts.push(`Повернення OTC ще рахую: готово ${progress.known} з ${progress.total} пар. Спробуй за кілька хвилин.`);
  else if (returns.length) {
    parts.push(...[...days].map(([day, items]) => `<b>${day}, на 4 години</b>\n${items.slice(0, 12).map(line).join('\n')}${items.length > 12 ? `\n… і ще ${items.length - 12}` : ''}`),
      'Якщо пара повернеться до ринку раніше, її момент зникне. Якщо виплата низька, я спершу почекаю на кращу.');
  }
  if (!plan.length) parts.push('Найближчими днями таких немає. Можна знизити поріг у налаштуваннях.');
  else parts.push('Сигнал прийде сам, коли настане час.');
  return parts.join('\n\n');
}

export const calendarText = end => `📰 Мій календар новин закінчується ${date(end, 'UTC')}. Попроси ШІ дописати дні на наступний рік, інакше сигналів біля новин не буде.`;

/** The free plan is renewed at midnight UTC, so a bot that comes back right then has most likely used it up. */
export function absenceText(from, now, zone) {
  const DAY = 86_400_000, newDay = Math.floor(now / DAY) * DAY;
  const reason = from < newDay && now - newDay < 15 * 60_000
    ? `Найімовірніше, скінчився безплатний денний ліміт Cloudflare. Він спільний для всіх твоїх програм там і оновлюється щодня о ${clock(newDay, zone)}.`
    : 'Причину може бути видно в Cloudflare: trading-signal-bot → Logs.';
  return `⏸ Мене було вимкнено: ${moment(from, zone, now)} – ${clock(now, zone)}. Сигналів за цей час не було. ${reason}`;
}

/** @param {object} stats Journal.stats() of the kind */
export const brokenPromiseText = (kind, { wins, losses, expected }) => `⚠️ <b>${KINDS[kind]}</b>: за 30 днів у плюс ${wins} ${among(wins + losses)}, а я обіцяв близько ${Math.round(expected * (wins + losses))}. Випадково так майже не буває: перевага могла зникнути. Поки що бери такі сигнали лише на демо.`;

/** @param {{ stats: Record<string, object> }} report stats: Journal.stats() for every kind of KINDS */
export function statsText({ stats, open, lessons, health, zone }) {
  const block = (name, { signals, wins, losses, ties, expected, profit }) => (signals ? [
    `${name}: <b>${wins} ${among(wins + losses)}</b> у плюс${wins + losses ? ` (${percent(wins / (wins + losses))})` : ''}${ties ? `, повернень ставки: ${ties}` : ''}`,
    ...(expected === null ? [] : [`   обіцяв ${percent(expected)}, підсумок ${signed(profit)} ставки`]),
  ].join('\n') : `${name}: ще немає закритих`);
  return [
    '📊 <b>Мої сигнали за 30 днів</b>', '',
    ...Object.entries(KINDS).map(([kind, name]) => block(name, stats[kind])),
    `⏳ Відкритих: ${open}`, '',
    `За виплати 92% у нулі виходиш від 52,1%. До 50 сигналів відсоток ще нічого не доводить.`, '',
    `🧠 Пам’ять: ${lessons.signals.toLocaleString('uk-UA')} перевірених входів, останній урок – ${lessons.until ? `${date(lessons.until, zone)}, ${clock(lessons.until, zone)}` : 'ще попереду'}.`,
    ...(health.expected >= 1 ? [`🧲 Повернення до ринку за 9 днів: ${health.seen}, за правилом мало бути ${number(health.expected, 0)}.`] : []),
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

export function pairText({ asset, frozen, back, events, technical, trends }, last, { zone, opinion = null }) {
  const lines = [
    `💱 <b>${title(asset)}</b>`,
    `Ціна ${last ? `${price(asset, last[1])} (${clock(last[0], zone)})` : 'невідома'}, виплата ${asset.payout}%${asset.active ? '' : ' – зараз закрита'}`,
    `Тренд: ${trendLine(trends)}`, '',
  ];
  if (frozen) lines.push('🧊 Ціна цієї пари стоїть на місці вже щонайменше годину. Не торгуй нею.', '');
  if (back) lines.push(`🧲 Повернення до ринку: ${back.view.direction > 0 ? 'вгору' : 'вниз'} до ${price(asset, back.view.target)}. ${returnReason(back.view, asset).at(0)} Ймовірність угоди на ${duration(back.expiry)} – ${percent(back.chance)}.`, '');
  for (const { kind, phase, on, at, side, expiry, chance } of events) {
    const when = kind === 'clock' ? `🕑 ${capital(often(on))} о ${clock(at, zone)}` : `📰 ${phase === 'before' ? 'Перед новинами' : 'Одразу після новин'}, найближчі – ${date(at, zone)} о ${clock(at, zone)}`;
    lines.push(`${when} ${arrow(side)} на ${duration(expiry)} – ${percent(chance)}`, '');
  }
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

/** How many returns a week every threshold brings, measured on three months of all pairs. */
const RETURNS_A_WEEK = { 0.55: 40, 0.58: 26, 0.6: 16, 0.65: 6, 0.7: 3, 0.75: 2 };

/** `events`: how many events of this week are above the threshold. */
export function settingsMenu(settings, { now, ai, events }) {
  const { zone, auto, minChance, minPayout, quiet, morning } = settings;
  return {
    text: '⚙️ <b>Налаштування</b>\n\nНатисни на рядок, щоб змінити.',
    buttons: [
      [[`🔔 Автосигнали: ${auto ? 'увімкнено' : 'вимкнено'}`, 'set:auto']],
      [[`🎯 Сильні – від ${percent(minChance)}, ≈${RETURNS_A_WEEK[minChance] + events} на тиждень`, 'set:minChance']],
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

🟢 <b>Сильний сигнал</b> – є перевага, яку я виміряв на історії. Їх три види: хвилина до й після важливих новин; хвилина, в яку справжня пара більшість днів іде в той самий бік; OTC-ціна, що ось-ось повернеться до ринкової. Такі приходять самі, у будні.
🟡 <b>Слабший</b> – перевага того самого виду, але невелика: шанс нижче 60%. Сам не приходить, лише за кнопкою «📈 Сигнал».
⚪️ <b>Технічний сигнал</b> – Smart Money, рівні, тренди, Фібоначчі, індикатори. На OTC це 50 на 50, тому лише для демо.

Прибутку не обіцяю: рахую кожен свій сигнал і показую чесну статистику.`;

/** Lays buttons out in rows. */
export function pairs(buttons, columns) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += columns) rows.push(buttons.slice(i, i + columns));
  return rows;
}
