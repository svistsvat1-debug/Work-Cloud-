// Everything the bot says in Telegram. Plain words, short lines: the owner reads from a phone.

import { breakEven, expectedValue, isProven } from '../analysis/analyst.js';
import { GRACE as BOOMERANG_GRACE, lostRows } from '../analysis/boomerang.js';
import { MOVES as TIMES } from '../analysis/expiry.js';
import { STAKES } from '../analysis/journal.js';
import { BOOMERANG } from '../knowledge/boomerang.js';
import { CHAPTERS, PRINCIPLES } from '../knowledge/principles.js';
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
const exactly = (t, zone) => `${clock(t, zone)}:${String(Math.floor(t / 1000) % 60).padStart(2, '0')}`;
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
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60), rest = Math.round(seconds % 60);
  return [
    hours ? `${hours} ${plural(hours, 'година', 'години', 'годин')}` : '', minutes ? `${minutes} ${plural(minutes, 'хвилина', 'хвилини', 'хвилин')}` : '',
    rest ? `${rest} ${plural(rest, 'секунда', 'секунди', 'секунд')}` : '',
  ].filter(Boolean).join(' ');
}

const arrow = side => (side > 0 ? '⬆️' : side < 0 ? '⬇️' : '➖');
const word = side => (side > 0 ? 'ВГОРУ' : 'ВНИЗ');
/** Kinds of signals with their names in the statistics. */
export const KINDS = { boomerang: '🪃 Бумеранг', return: '🟢 Повернення OTC', news: '🟢 Біля новин', clock: '🟢 За годинником', technical: '⚪️ Технічні', turbo: '🚀 Турбо' };
const MARKS = { boomerang: '🪃', return: '🟢', news: '🟢', clock: '🟢', technical: '⚪️', turbo: '🚀' };
const STRONG = 0.6; // a measured advantage below that is small, and the mark says so
const markOf = ({ kind, chance }) => (MARKS[kind] === '🟢' && chance < STRONG ? '🟡' : MARKS[kind]);
const title = asset => escape(asset.name);
/** How often an event of the clock comes, by its `on`, see timesOf(). */
const OFTEN = { 1: 'щопонеділка', 2: 'щовівторка', 3: 'щосереди', 4: 'щочетверга', 5: 'щоп’ятниці', paydays: 'у дні розрахунків у Японії' };
const often = on => OFTEN[on] ?? 'щодня в будні';
const capital = text => text[0].toUpperCase() + text.slice(1);

const isEvent = kind => kind === 'clock' || kind === 'news';
/** Kinds whose option is worth opening only until a certain second. */
export const hasDeadline = kind => isEvent(kind) || kind === 'boomerang';
/** Until when it may still be opened; an event – provided that the option closes at the exact minute. Measured, see docs/SIGNALS.md. */
const deadline = ({ kind, t, details: { phase, at } }) => (kind === 'boomerang' ? at + BOOMERANG_GRACE : t + (kind === 'clock' ? 20 : phase === 'before' ? 40 : 5) * 1000);
export const isOver = (signal, now) => now > deadline(signal);

/** When to open an option that has a deadline. The message is brought up to date once a minute, so it must stay true for the whole of it. */
function opening(signal, zone, now) {
  const { kind, t, closes } = signal, minutes = Math.round((t - now) / MINUTE), last = exactly(deadline(signal), zone);
  if (isOver(signal, now)) return [`⌛️ Час входу, ${clock(t, zone)}, минув. Тепер не відкривай.`];
  if (kind === 'boomerang') return [`⏰ Тисни зараз, найпізніше о <b>${last}</b>`, `⏱ <b>${duration((closes - t) / 1000)}</b>`];
  return [
    now >= t ? `⏰ Тисни зараз, найпізніше о <b>${last}</b>`
      : `⏰ Натисни з <b>${exactly(t, zone)}</b> до ${last}${minutes ? ` (за ${minutes} ${plural(minutes, 'хвилину', 'хвилини', 'хвилин')})` : ''}`,
    `🏁 Закриття о <b>${clock(closes, zone)}</b> (немає вибору години – тривалість ${duration((closes - t) / 1000)}${kind === 'news' ? `, рівно о ${exactly(t, zone)}` : ''})`,
  ];
}

/**
 * The signal itself, as short as it can be; everything else is in whyText(). `now`: when the text is read, which for an event
 * is before the option opens; `opinion`: what Gemini thinks, when it has answered; `next`: the nearest strong moment of Analyst.plan().
 */
export function signalText(signal, asset, { zone, now = signal.t, opinion = null, next = null, chase = false }) {
  const { kind, side, chance, closes, t, details } = signal, time = duration((closes - t) / 1000);
  const reason = { boomerang: boomerangLine, return: returnLine, news: newsLine, clock: clockLine, technical: technicalLine, turbo: technicalLine }[kind];
  return [
    `${markOf(signal)} <b>${title(asset)} ${arrow(side)} ${word(side)}</b>`,
    ...(hasDeadline(kind) ? opening(signal, zone, now) : [`⏱ <b>${time}</b>${kind === 'turbo' ? ', відкривай одразу' : `, до ${moment(closes, zone, now)}`}`]),
    `💰 Виплата ${signal.payout}% (у нулі від ${percent(breakEven(signal), 1)})`,
    isProven(kind) ? `🎯 Шанс <b>${percent(chance)}</b>` : `🎲 Шанс ≈${percent(chance)}, лише для демо`,
    reason(details, asset, side, zone),
    ...(chase ? stakeLine(signal) : []),
    ...(opinion ? [`🤖 Gemini: ${opinion.verdict}`] : []),
    ...(next ? [`🟢 Сильний: ${moment(next.at, zone, now)}, ${title(next.asset)} ${arrow(next.side)} ${percent(next.chance)}`] : []),
  ].join('\n');
}

const boomerangLine = ({ rule, at, size, row }, asset, side, zone) => `🕯 ${rule === 'hour'
  ? `Рівно о ${clock(at, zone)} закрилась свічка M3,` : `${row} ${plural(row, 'свічка', 'свічки', 'свічок')} M3 поспіль в один бік, остання –`} у ${number(size, 1)} раза більша за звичайну`;

/** The stake, when it is not the usual one: the boomerangs before this one were lost. */
function stakeLine({ payout, details: { step } }) {
  if (!step) return [];
  const stake = 2 ** step, left = 1 - (1 - payout / 100) * stake; // what a win leaves after the losses before it, in first stakes
  return [`🔁 Догін ${step}: якщо брав ${step === 1 ? 'минулий Бумеранг' : `${step} минулі Бумеранги`}, став ×${stake}${left > 0 ? '' : '. За такої виплати плюс покриє не всі мінуси'}`];
}

/** For whoever asks for a signal when one has just come by itself. */
export const sentText = (signal, asset, { zone }) => `☝️ Найкращий зараз – той, що я щойно прислав: ${MARKS[signal.kind]} <b>${title(asset)} ${arrow(signal.side)} ${word(signal.side)}</b> на ${duration((signal.closes - signal.t) / 1000)}. Тисни до ${exactly(deadline(signal), zone)}.`;

const clockLine = ({ on, wins, losses }) => `🕑 ${capital(often(on))} в цю хвилину: ${wins} ${among(wins + losses)} разів`;
const newsLine = ({ phase, release, news, wins, losses }, asset, side, zone) => `📰 ${phase === 'before' ? 'Перед новиною' : 'Після новини'} о ${clock(release, zone)} (${news.join('; ')}): ${wins} ${among(wins + losses)} разів`;
const returnLine = ({ last, until, target, price: here, real }, asset) => `🧲 ${number((until - last) / DAY, 1)} дня не поверталась до ${real === null ? 'опорної ціни' : 'ринку'}: тут ${price(asset, here)}, там ${price(asset, target)}`;
function technicalLine({ trends, agree, against }, asset, side) {
  const along = trends.filter(trend => trend.side === side).length;
  return `🧩 Збіглося: ${agree.length} ${plural(agree.length, 'сетап', 'сетапи', 'сетапів')}, тренд на ${along} ${among(trends.length)} таймфреймів. Проти: ${against.length}`;
}

/** Everything that stands behind a signal, for whoever presses «Чому». */
export function whyText(signal, asset, { zone }) {
  const { kind, side, details } = signal;
  const reason = { boomerang: boomerangReason, return: returnReason, news: newsReason, clock: clockReason, technical: technicalReason, turbo: technicalReason }[kind];
  return [
    `🔍 <b>${title(asset)} ${arrow(side)}</b>, ${moment(signal.t, zone, signal.closes)}`, '', ...reason(details, asset, side, zone),
    ...(isEvent(kind) ? ['', ...howToOpen(signal, zone)] : []), ...(details.opinion ? ['', opinionText(details.opinion)] : []),
  ].join('\n');
}

/** How to open an event in the terminal. An option set to close at an exact minute forgives a late hand, one with a duration does not. */
function howToOpen({ kind, t, closes, details: { phase } }, zone) {
  return [
    `👉 Якщо в терміналі час угоди можна перемкнути з тривалості на годину, обери закриття о ${clock(closes, zone)}: тоді ${phase === 'after' ? 'маєш 5 секунд' : 'кілька секунд запізнення нічого не змінять'}.`,
    `Якщо ні, постав тривалість – ${duration((closes - t) / 1000)} – і натисни рівно о ${exactly(t, zone)}.${kind === 'news' ? ' Тут навіть 5 секунд запізнення – забагато.' : ''}`,
  ];
}

const shareOf = ([wins, losses]) => wins / (wins + losses);
const boomerangReason = ({ rule, others }, asset, side) => [
  `Справжня пара за 3 хвилини різко пішла ${side > 0 ? 'вниз' : 'вгору'}. Після таких ривків вона здебільшого трохи вертається, тому ставимо проти.`,
  `${rule === 'hour' ? 'Завелика свічка рівно о цілій годині' : 'Завелика свічка після трьох того самого кольору'}: за 5 хвилин ціна верталась ${BOOMERANG.results[rule][0]} ${among(BOOMERANG.results[rule][0] + BOOMERANG.results[rule][1])} разів (${percent(shareOf(BOOMERANG.results[rule]), 1)}). Шанс у сигналі враховує ще час доби, розмір свічки й пару.`,
  'Хвилина запізнення коштує 1–2%, далі перевага тане.', ...othersLine(others),
  'Як шукати такі свічки самому: «📚 Правила» → «Бумеранг».',
];

const clockReason = ({ on, wins, losses, freshWins, freshLosses, note, others }, asset, side) => [
  `${capital(often(on))} о цій порі пара найчастіше йде ${side > 0 ? 'вгору' : 'вниз'}: так було ${wins} ${among(wins + losses)} разів, за останні 60 – ${freshWins} ${among(freshWins + freshLosses)}.${note ? ` ${note}` : ''}`,
  ...othersLine(others),
];

const newsReason = ({ phase, release, news, wins, losses, lateWins, lateLosses, others }, asset, side, zone) => [
  `📰 О ${clock(release, zone)} вийде: ${news.join('; ')}.`,
  `${phase === 'before' ? 'В останню хвилину перед такими новинами банки відступають, і ціна просідає' : 'Щойно новина вийшла, банки повертаються, і ціна піднімається назад'}: так було ${wins} ${among(wins + losses)} разів, а якщо запізнитися на 5 секунд – ${lateWins} ${among(lateWins + lateLosses)}.`,
  ...othersLine(others),
];

const othersLine = others => (others.length ? [`Якщо виплата тут впала, так само ходять: ${others.slice(0, 3).map(({ name, side }) => `${escape(name)} ${arrow(side)}`).join(', ')}. Бери лише одну: вони рухаються разом.`] : []);

function returnReason({ last, until, back, target, price: here, real, early }, asset) {
  const days = number((until - last) / DAY, 1);
  return [
    `Пара вже ${days} дня не поверталась до ${real === null ? 'своєї опорної ціни' : 'справжньої ціни'}: тут ${price(asset, here)}, ${real === null ? 'опора' : 'на ринку'} ${price(asset, target)}.`,
    `Шанс, що стрибне назад за цей час, – ${percent(back)}. Якщо ні, угода 50 на 50.`,
    ...(early ? ['💡 Виплата зараз невисока. Часто вона за годину піднімається до 85–92%, і тоді угода вигідніша.'] : []),
  ];
}

const MOST = { agree: 6, against: 4 }; // setups in the text, the weightiest first
function technicalReason({ trends, agree, against }) {
  const some = (name, list, most) => (list.length ? [`<b>${name}: ${list.length}</b>`, ...list.slice(0, most).map(setupLine), ...(list.length > most ? [`… і ще ${list.length - most}`] : [])] : []);
  return [
    `Тренд: ${trendLine(trends)}`, ...some('За', agree, MOST.agree), ...some('Проти', against, MOST.against),
    ...(agree[0]?.window ? [whyLine(agree[0])] : []), // signals of older versions do not have it
  ];
}

const MOVES = { burst: 'пробій діє', turn: 'розворот триває', back: 'повернення до середини триває', trend: 'рух за трендом триває', figure: 'фігура відпрацьовує' };
/** Why the option lasts as long as it does. */
function whyLine({ frame, expiry, window: { move, pace, room } }) {
  const [from, to] = TIMES[move], calm = pace > 1.4 ? 'Ринок зараз спокійніший, ніж звичайно, тому беру довше.' : pace < 0.7 ? 'Ринок зараз жвавіший, ніж звичайно, тому беру коротше.' : '';
  const near = room !== null && room < 2 ? `До сильного рівня – лише ${number(room, 1)} звичайної свічки, тож довго не чекаю.` : '';
  return [`⏳ Чому ${duration(expiry)}: ${MOVES[move]} зазвичай ${from}–${to} ${plural(to, 'свічка', 'свічки', 'свічок')} ${frame}.`, calm, near].filter(Boolean).join(' ');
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

/** @param {{ lesson?: object | null, chase?: boolean }} extras lesson: what the bot takes from it, see Experience.learn(); chase: whether the owner doubles lost stakes */
export function resultText(signal, asset, { wins, losses }, { lesson = null, chase = false } = {}) {
  const way = signal.closed === null ? '' : `: ${price(asset, signal.price)} → ${price(asset, signal.closed)}`;
  return [
    `${RESULTS[signal.result]} – ${title(asset)} ${arrow(signal.side)}${way}`,
    ...(wins + losses ? [`${MARKS[signal.kind]} За 30 днів: ${wins} ${among(wins + losses)} у плюс (${percent(wins / (wins + losses))})`] : []),
    ...(chase && signal.kind === 'boomerang' ? nextStake(signal) : []),
    ...(lesson ? [`🧠 ${lessonLine(lesson)}`] : []),
  ].join('\n');
}

function nextStake({ result, details: { step } }) {
  if (result === 'win') return step ? ['🔁 Догін спрацював. Далі знову звичайна ставка.'] : [];
  const next = result === 'loss' ? step + 1 : step;
  if (next === STAKES) return [`🛑 Це вже ${STAKES}-й мінус поспіль: таке буває раз на ${lostRows(BOOMERANG.series.next, STAKES).every} серій. Далі знову звичайна ставка.`];
  return next ? [`🔁 Наступний Бумеранг – ставка ×${2 ** next}. Одразу на цій парі не відігруйся: там догін виграє рідше.`] : [];
}

function lessonLine({ right, wrong, shift }) {
  if (shift !== undefined) return `Урок: до шансу таких сигналів тепер ${signed(shift * 100)}%`;
  const names = ids => `${ids.slice(0, 2).map(id => SETUP_RULES[id].name).join(', ')}${ids.length > 2 ? ` і ще ${ids.length - 2}` : ''}`;
  return [...(right.length ? [`Вірю більше: ${names(right)}.`] : []), ...(wrong.length ? [`Менше: ${names(wrong)}.`] : [])].join(' ');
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
  if (BOOMERANGS_A_WEEK[minChance]) parts.push(`🪃 <b>Бумеранг</b> розкладу не має: ≈${BOOMERANGS_A_WEEK[minChance]} на тиждень, у будні, найчастіше рівно о цілій годині.`);
  parts.push('Сигнал прийде сам, коли настане час.');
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

/** @param {{ stats: Record<string, object>, rows: object }} report stats: Journal.stats() for every kind of KINDS; rows: Journal.rows() of the boomerang */
export function statsText({ stats, rows, open, lessons, health, zone }) {
  const block = (name, { signals, wins, losses, ties, expected, profit }) => (signals ? [
    `${name}: <b>${wins} ${among(wins + losses)}</b> у плюс${wins + losses ? ` (${percent(wins / (wins + losses))})` : ''}${ties ? `, повернень ставки: ${ties}` : ''}`,
    ...(expected === null ? [] : [`   обіцяв ${percent(expected)}, підсумок ${signed(profit)} ставки`]),
  ].join('\n') : `${name}: ще немає закритих`);
  return [
    '📊 <b>Мої сигнали за 30 днів</b>', '',
    ...Object.entries(KINDS).flatMap(([kind, name]) => [block(name, stats[kind]), ...(kind === 'boomerang' && rows.won + rows.lost
      ? [`   ставками 1-2-4: плюсом закрито ${rows.won} ${among(rows.won + rows.lost)} серій, підсумок ${signed(rows.profit)} ставки`] : [])]),
    `⏳ Відкритих: ${open}`, '',
    `За виплати 92% у нулі виходиш від 52,1%. До 50 сигналів відсоток ще нічого не доводить.`, '',
    `🧠 Пам’ять: ${lessons.signals.toLocaleString('uk-UA')} перевірених входів, останній урок – ${lessons.until ? `${date(lessons.until, zone)}, ${clock(lessons.until, zone)}` : 'ще попереду'}.`,
    ...(health.expected >= 1 ? [`🧲 Повернення до ринку за 9 днів: ${health.seen}, за правилом мало бути ${number(health.expected, 0)}.`] : []),
  ].join('\n');
}

/** @param {object} learned see Experience.summary() */
export function learnedText({ count, best, worst, pairs: known, shifts }, { signals, until }, { zone }) {
  const row = ([id, wins, losses]) => `• ${SETUP_RULES[id]?.name ?? escape(id)} – ${wins} ${among(wins + losses)}`;
  const block = (name, rows) => (rows.length ? ['', `<b>${name}</b>`, ...rows.slice(0, 5).map(row)] : []);
  return [
    `🧠 <b>Чого я навчився на власних сигналах: ${count}</b>`,
    ...(count ? [] : ['', 'Поки нічого: жоден сигнал ще не закрився.']),
    ...(shifts.length ? ['', '<b>Поправка до обіцяного шансу</b>', ...shifts.map(([kind, wins, losses, shift]) => `${KINDS[kind]}: ${wins} ${among(wins + losses)} у плюс, ${signed(shift * 100)}%`)] : []),
    ...block('Вірю більше', best), ...block('Вірю менше', worst), ...block('Пари', known), '',
    `📚 А ще щодня вчусь на всіх парах одразу: у пам’яті ${signals.toLocaleString('uk-UA')} входів, останній урок – ${until ? `${date(until, zone)}, ${clock(until, zone)}` : 'ще попереду'}.`,
    'Власний досвід вирішує між майже рівними кандидатами. Кілька угод – це ще везіння, тому довіра змінюється потроху, а давнє поступово забувається.',
  ].join('\n');
}

const RATED = { least: 10_000, best: 10 }; // a setup needs so many entries behind it to be called good or bad
/** @param {{ otc: [string, number, number][], real: [string, number, number][] }} rankings see Memory.ranking() */
export function ratingText({ otc, real }) {
  const rows = list => list.filter(([, wins, losses]) => wins + losses >= RATED.least).slice(0, RATED.best)
    .map(([id, wins, losses], i) => `${i + 1}. ${SETUP_RULES[id]?.name ?? escape(id)} – ${percent(wins / (wins + losses), 1)}`);
  const total = Math.round([...otc, ...real].reduce((sum, [, wins, losses]) => sum + wins + losses, 0) / 1e6);
  return [
    `🏆 <b>Що справді щось показує</b>`, `${Object.keys(SETUP_RULES).length} сетапів, ${total} млн входів на котировках Pocket Option.`, '',
    '<b>Справжній ринок</b>', ...rows(real), 'Найкращі тут ловлять повернення ціни після надмірного руху. Але за виплати 83% треба щонайменше 54,6%.', '',
    '<b>OTC</b>', ...rows(otc), 'Треба від 52,1%. На OTC ніхто не кращий за монетку: різниця – це випадковість.',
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

const principleButton = id => [PRINCIPLES[id].name, `principle:${id}`];
export const rulesMenu = () => ({
  text: `📚 <b>База знань</b>\n\nЗверху – стратегія, якою можна торгувати самому. Далі – як я думаю, а знизу – ${Object.keys(SETUP_RULES).length} сетапів, які впізнаю на графіку. Біля кожного: правило, джерело і чесний результат перевірки.`,
  buttons: [
    ...['boomerang', 'chase'].map(id => [principleButton(id)]),
    ...pairs(Object.entries(CHAPTERS).map(([id, { name }]) => [name, `chapter:${id}`]), 1),
    ...pairs(Object.entries(FAMILIES).map(([id, name]) => [name, `family:${id}`]), 2),
  ],
});

export const chapterMenu = id => ({ text: `<b>${CHAPTERS[id].name}</b>\n\nОбери тему:`, buttons: [...CHAPTERS[id].principles.map(principle => [principleButton(principle)]), [['‹ До бази знань', 'rules']]] });

/** One principle. A time in its text, like {20:45}, is UTC there and becomes the time of the owner. */
export function principlePage(id, { zone, now }) {
  const { name, text, sources } = PRINCIPLES[id], today = Math.floor(now / DAY) * DAY;
  const local = text.join('\n\n').replace(/\{(\d\d):(\d\d)\}/g, (_, hours, minutes) => clock(today + hours * 60 * MINUTE + minutes * MINUTE, zone));
  const chapter = Object.keys(CHAPTERS).find(key => CHAPTERS[key].principles.includes(id));
  return { text: `📖 <b>${name}</b>\n\n${local}\n\n${sourceLine(sources)}`, buttons: [[['‹ Назад', chapter ? `chapter:${chapter}` : 'rules']]] };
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

/** How many returns a week every threshold brings, measured on three months of all pairs; and how many boomerangs, on 22 months. */
const RETURNS_A_WEEK = { 0.55: 40, 0.58: 26, 0.6: 16, 0.65: 6, 0.7: 3, 0.75: 2 };
const BOOMERANGS_A_WEEK = { 0.55: 9, 0.58: 8, 0.6: 6, 0.65: 1 };

/** `events`: how many events of this week are above the threshold. */
export function settingsMenu(settings, { now, ai, events }) {
  const { zone, auto, minChance, minPayout, quiet, morning, chase } = settings;
  return {
    text: '⚙️ <b>Налаштування</b>\n\nНатисни на рядок, щоб змінити.',
    buttons: [
      [[`🔔 Автосигнали: ${auto ? 'увімкнено' : 'вимкнено'}`, 'set:auto']],
      [[`🎯 Сильні – від ${percent(minChance)}, ≈${RETURNS_A_WEEK[minChance] + (BOOMERANGS_A_WEEK[minChance] ?? 0) + events} на тиждень`, 'set:minChance']],
      [[`🔁 Догони в Бумерангу: ${chase ? 'ставки 1-2-4' : 'ставка завжди рівна'}`, 'set:chase']],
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

const BOTH_RULES = Object.values(BOOMERANG.results).reduce(([a, b], [c, d]) => [a + c, b + d]);
const deals = ([wins, losses]) => `${wins + losses} ${plural(wins + losses, 'угоди', 'угод', 'угод')}`;

/** Sent once after an update that has changed the keyboard, see VERSION in bot.js. */
export const UPDATE = `🆕 <b>Я оновився.</b>

🪃 <b>Новий сильний сигнал «Бумеранг».</b> Найпрохідніша зі свічкових та індикаторних стратегій, які я перебрав: за 6 років у плюс ${percent(shareOf(BOTH_RULES), 1)} із ${deals(BOTH_RULES)}. У будні пришлю сам і підкажу ставку для догонів 1-2-4. Торгувати нею можна й без мене: правила – «📚 Правила» → «Бумеранг».
🔁 <b>Догони порахував</b>: скільки виграє кожен і скільки серій не відпрацює до 3-го й до 6-го – «📚 Правила» → «Догони».

Кнопки внизу тепер такі:

📈 <b>Сигнал</b> – найкращий з усіх, які зараз є. Спершу шукаю сильні. Якщо їх немає, беру найвищу виплату, а серед рівних – пару, де збігається найбільше таймфреймів і сетапів.

Окремі режими, якщо хочеш сам обрати час угоди:
🚀 <b>Турбо</b> – 15–30 секунд, лише OTC
⚡️ <b>Скальпінг</b> – 1–5 хвилин
⏱ <b>Короткі</b> – 5–30 хвилин
🕰 <b>Довгі</b> – від 45 хвилин до 4 годин

🔍 Сигнал тепер короткий, повний розбір і чому саме такий час – за кнопкою «Чому».
🧠 Вчуся на кожній угоді: після результату змінюю довіру до сетапів і пар.
📚 Сетапів тепер ${Object.keys(SETUP_RULES).length}, у кожного є джерело й чесний результат.`;

export const HELLO = `👋 <b>Я – Торговий бот-сигнальщик.</b> Працюю лише для тебе.

Читаю всі котировки Pocket Option напряму, щохвилини перевіряю кожну пару й раджу: пара, вгору чи вниз, на який час.

🟢 <b>Сильний сигнал</b> – є перевага, яку я виміряв на історії. Це хвилина до й після важливих новин; хвилина, в яку справжня пара більшість днів іде в той самий бік; OTC-ціна, що ось-ось повернеться до ринкової. Такі приходять самі, у будні.
🪃 <b>Бумеранг</b> – теж сильний: після завеликої свічки справжня пара здебільшого вертається. Тиснути треба одразу, за хвилину вже пізно. Цю стратегію можеш торгувати й сам: «📚 Правила» → «Бумеранг».
🟡 <b>Слабший</b> – перевага того самого виду, але невелика: шанс нижче 60%. Сам не приходить, лише за кнопкою «📈 Сигнал».
⚪️ <b>Технічний сигнал</b> – Smart Money, рівні, тренди, Фібоначчі, індикатори. На OTC це 50 на 50, тому лише для демо.

📈 <b>Сигнал</b> дає найкраще з усього. 🚀 ⚡️ ⏱ 🕰 – окремі режими: від 15 секунд до 4 годин.

Прибутку не обіцяю: рахую кожен свій сигнал і показую чесну статистику.`;

/** Lays buttons out in rows. */
export function pairs(buttons, columns) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += columns) rows.push(buttons.slice(i, i + columns));
  return rows;
}
