// Everything the bot says in Telegram. Plain words, short lines: the owner reads from a phone.

import { breakEven, isProven } from '../analysis/analyst.js';
import { GRACE as BOOMERANG_GRACE } from '../analysis/boomerang.js';
import { GRACE as RECOIL_GRACE } from '../analysis/recoil.js';
import { MOVES as TIMES } from '../analysis/expiry.js';
import { STAKES } from '../analysis/journal.js';
import { STEPS } from '../analysis/trader.js';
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
export const KINDS = { boomerang: '🪃 Бумеранг', recoil: '⚡️ Відскок', return: '🟢 Повернення OTC', news: '🟢 Біля новин', clock: '🟢 За годинником', lean: '🟡 Слабка перевага', technical: '⚪️ Технічні', turbo: '🚀 Турбо' };
const MARKS = { boomerang: '🪃', recoil: '⚡️', return: '🟢', news: '🟢', clock: '🟢', lean: '🟡', technical: '⚪️', turbo: '🚀' };
const FLAG_VIDEO = 'https://youtu.be/GuTC0hEv7B8';
const STRONG = 0.6; // a measured advantage below that is small, and the mark says so
const markOf = ({ kind, chance }) => (MARKS[kind] === '🟢' && chance < STRONG ? '🟡' : MARKS[kind]);
const title = asset => escape(asset.name);
/** How often an event of the clock comes, by its `on`, see timesOf(). */
const OFTEN = { 1: 'щопонеділка', 2: 'щовівторка', 3: 'щосереди', 4: 'щочетверга', 5: 'щоп’ятниці', paydays: 'у дні розрахунків у Японії' };
const often = on => OFTEN[on] ?? 'щодня в будні';
const capital = text => text[0].toUpperCase() + text.slice(1);

const isEvent = kind => kind === 'clock' || kind === 'news';
/** How long after the jump an option on its way back is still worth opening. */
const GRACES = { boomerang: BOOMERANG_GRACE, recoil: RECOIL_GRACE, lean: 1.5 * RECOIL_GRACE }; // the last one is asked for at any second of the minute
/** Kinds whose option is worth opening only until a certain second. */
export const hasDeadline = kind => isEvent(kind) || kind in GRACES;
/** Until when it may still be opened; an event – provided that the option closes at the exact minute. Measured, see docs/SIGNALS.md. */
const deadline = ({ kind, t, details: { phase, at, share } }) => (kind in GRACES ? at + GRACES[kind] : t + (share ? 10 : kind === 'clock' ? 20 : phase === 'before' ? 40 : 5) * 1000);
export const isOver = (signal, now) => now > deadline(signal);

/** When to open an option that has a deadline. The message is brought up to date once a minute, so it must stay true for the whole of it. */
function opening(signal, zone, now) {
  const { kind, t } = signal, minutes = Math.round((t - now) / MINUTE), last = exactly(deadline(signal), zone);
  if (isOver(signal, now)) return '⌛️ Час минув, не відкривай';
  if (kind in GRACES || now >= t) return `⏰ Відкрий зараз, до <b>${last}</b>`;
  return `⏰ Відкрий о <b>${exactly(t, zone)}</b>${minutes ? `, за ${minutes} ${plural(minutes, 'хвилину', 'хвилини', 'хвилин')}` : ''}`;
}

/**
 * The signal as its owner wants it: the pair, the way, the time, and how likely it is. What the bot has thought about it
 * stays in whyText() until he asks. `now`: when the text is read, which for an event is before the option opens.
 */
export function signalText(signal, asset, { zone, now = signal.t }) {
  const { kind, side, chance, closes, t, details: { points } } = signal;
  return [
    `${markOf(signal)} <b>${title(asset)}</b> · ${percent(chance)}`, `${arrow(side)} <b>${word(side)}</b>`, `⏱ <b>${duration((closes - t) / 1000)}</b>`,
    ...(hasDeadline(kind) ? [opening(signal, zone, now)] : []), ...(kind === 'technical' && points !== undefined ? [`🧭 Структура ${Math.round(points)} зі 100`] : []),
  ].join('\n');
}

/** For whoever asks for a signal when one has just come by itself. */
export const sentText = (signal, asset, { zone }) => `☝️ Найкращий зараз – той, що я щойно прислав: ${MARKS[signal.kind]} <b>${title(asset)} ${arrow(signal.side)} ${word(signal.side)}</b> на ${duration((signal.closes - signal.t) / 1000)}. Тисни до ${exactly(deadline(signal), zone)}.`;

/** Everything that stands behind a signal, for whoever presses «Чому». */
export function whyText(signal, asset, { zone }) {
  const { kind, side, details } = signal;
  const reason = { boomerang: boomerangReason, recoil: recoilReason, lean: leanReason, return: returnReason, news: newsReason, clock: clockReason, technical: details.steps ? systemReason : setupsReason, turbo: setupsReason }[kind];
  return [
    `🔍 <b>${title(asset)} ${arrow(side)}</b>, ${moment(signal.t, zone, signal.closes)}`, '', ...reason(details, asset, side, zone),
    ...(isEvent(kind) ? ['', ...howToOpen(signal, zone)] : []), '', `💰 Виплата ${signal.payout}%: у нулі від ${percent(breakEven(signal), 1)}, тут ${isProven(kind) ? '' : '≈'}${percent(signal.chance)}${isProven(kind) ? '' : kind === 'lean' ? ', запасу майже немає' : ', лише для демо'}.`,
    ...(details.minds?.length ? ['', '<b>AI дивилась на ті самі графіки окремо:</b>', ...details.minds.map(mindLine)] : []), ...(details.opinion ? ['', opinionText(details.opinion)] : []),
  ].join('\n');
}

/** How to open an event in the terminal. An option set to close at an exact minute forgives a late hand, one with a duration does not. */
function howToOpen({ kind, t, closes, details: { phase, share } }, zone) {
  return [
    `🏁 Найнадійніше – режим «Flag»: натисни на поле часу в терміналі, перемкни «Standard» на «Flag» і постав закриття рівно о <b>${clock(closes, zone)}</b> (<a href="${FLAG_VIDEO}">ролик Pocket Option</a>). ${phase === 'before'
      ? `Тоді секунда входу майже не важить: відкривай будь-коли з ${exactly(t - MINUTE, zone)} до ${exactly(closes - 10_000, zone)}.` : `Тоді ${phase === 'after' ? 'маєш 5 секунд' : 'кілька секунд запізнення нічого не змінять'}.`}`,
    `Без нього постав тривалість – ${duration((closes - t) / 1000)} – і натисни рівно о ${exactly(t, zone)}.${kind === 'news' ? ' Тут навіть 5 секунд запізнення – забагато.' : share ? ' Перші 10 секунд запізнення нічого не міняють, а 20 коштують уже 5%.' : ''}`,
  ];
}

const shareOf = ([wins, losses]) => wins / (wins + losses);
const boomerangReason = ({ rule, at, size, row, others }, asset, side, zone) => [
  `🕯 ${rule === 'hour' ? `Рівно о ${clock(at, zone)} закрилась свічка M3,` : `${row} ${plural(row, 'свічка', 'свічки', 'свічок')} M3 поспіль в один бік, остання –`} у ${number(size, 1)} раза більша за звичайну.`,
  `Справжня пара за 3 хвилини різко пішла ${side > 0 ? 'вниз' : 'вгору'}. Після таких ривків вона здебільшого трохи вертається, тому ставимо проти.`,
  `${rule === 'hour' ? 'Завелика свічка рівно о цілій годині' : 'Завелика свічка після трьох того самого кольору'}: за 5 хвилин ціна верталась ${BOOMERANG.results[rule][0]} ${among(BOOMERANG.results[rule][0] + BOOMERANG.results[rule][1])} разів (${percent(shareOf(BOOMERANG.results[rule]), 1)}). Шанс у сигналі – посередині між двома думками: перша зважає на час доби, розмір свічки й пару, друга – модель «Відскоку».`,
  'Хвилина запізнення коштує 1–2%, далі перевага тане.', ...othersLine(others),
  'Як шукати такі свічки самому: «📚 Правила» → «Бумеранг».',
];

const recoilReason = ({ minutes, size, crowd, others }, asset, side) => [
  `⚡️ За ${minutes} ${plural(minutes, 'хвилину', 'хвилини', 'хвилин')} пара пішла ${side > 0 ? 'вниз' : 'вгору'} у ${number(size, 1)} раза далі, ніж зазвичай.${crowd ? ` Так само різко рухаються ще ${crowd} ${plural(crowd, 'пара', 'пари', 'пар')}.` : ''} Після такого ривка справжня пара часто трохи вертається, тому ставимо проти.`,
  'Не кожен ривок вертається, тому шанс рахує модель. Вона вивчила 5,2 мільйона різких рухів 19 пар за 6 років: дивиться на годину й хвилину, пару, розмір ривка, місце ціни за добу, чи рухаються інші пари і як ця пара поводилась о цій самій хвилині в минулі дні.',
  'Перевірка наосліп, 2024–2026: сигнали від 60% – 1461 угода, у плюс 66,4%; на хвилину пізніше – 65,3%. Останній рік: 65,4%.', ...othersLine(others),
];

const leanReason = ({ minutes, size, crowd, on }, asset, side) => [
  `⚡️ За ${minutes} ${plural(minutes, 'хвилину', 'хвилини', 'хвилин')} пара пішла ${side > 0 === on ? 'вгору' : 'вниз'} у ${number(size, 1)} раза далі, ніж зазвичай.${crowd ? ` Так само різко рухаються ще ${crowd} ${plural(crowd, 'пара', 'пари', 'пар')}.` : ''} Модель «Відскоку» бачить невелику перевагу в тому, що ціна ${on ? 'піде далі' : 'трохи вернеться'}.`,
  'Сильного сигналу зараз немає, а це найкраще з того, що є: справжня пара, де ціна не випадкова. Наосліп на 2024–2026 такі угоди були у плюс у 55%, на хвилину пізніше – у 54%. Після виплати це майже нуль, тому велику ставку сюди не став. Сильні сигнали приходять самі.',
];

const WAY = 0.03; // log odds: what the price has done before an event is worth a word when it moves the chance by almost a percent
const habitReason = ({ share: [lately, long], others }, asset, side) => [
  `Звична хвилина: в останні місяці ця пара о цій порі йшла ${side > 0 ? 'вгору' : 'вниз'} у ${percent(lately)} днів, а за довший час – у ${percent(long)}. Я сам знаходжу такі хвилини й щовечора перевіряю, чи звичка ще жива.`,
  'Шанс у сигналі нижчий за ці числа, бо найкращі хвилини минулого завжди виглядають трохи краще, ніж вони є.', ...othersLine(others),
];
const clockReason = ({ on, wins, losses, freshWins, freshLosses, note, others, way = 0, share }, asset, side) => (share ? habitReason({ share, others }, asset, side) : [
  `${capital(often(on))} о цій порі пара найчастіше йде ${side > 0 ? 'вгору' : 'вниз'}: так було ${wins} ${among(wins + losses)} разів, за останні 60 – ${freshWins} ${among(freshWins + freshLosses)}.${note ? ` ${note}` : ''}`,
  ...wayLine(way), ...othersLine(others),
]);
const wayLine = way => (Math.abs(way) < WAY ? [] : [way > 0 ? 'Перед цим ціна йшла в інший бік, і так воно збувається частіше.' : 'Ціна вже трохи пройшла в цей бік заздалегідь, тому шанс я знизив.']);

const newsReason = ({ phase, release, news, wins, losses, lateWins, lateLosses, others, way = 0 }, asset, side, zone) => [
  `📰 О ${clock(release, zone)} вийде: ${news.join('; ')}.`,
  `${phase === 'before' ? 'В останню хвилину перед такими новинами банки відступають, і ціна просідає' : 'Щойно новина вийшла, банки повертаються, і ціна піднімається назад'}: так було ${wins} ${among(wins + losses)} разів, а якщо запізнитися на 5 секунд – ${lateWins} ${among(lateWins + lateLosses)}.`,
  ...wayLine(way), ...othersLine(others),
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
function setupsReason({ trends, agree, against }) {
  const some = (name, list, most) => (list.length ? [`<b>${name}: ${list.length}</b>`, ...list.slice(0, most).map(setupLine), ...(list.length > most ? [`… і ще ${list.length - most}`] : [])] : []);
  return [
    `Тренд: ${trendLine(trends)}`, ...some('За', agree, MOST.agree), ...some('Проти', against, MOST.against),
    ...(agree[0]?.window ? [whyLine(agree[0])] : []), // signals of older versions do not have it
  ];
}

/** What the bot expects, see scenarioOf() in trader.js. */
const SCENARIOS = {
  impulse: 'імпульс за старшим трендом ще триває', continuation: 'корекція закінчилась, тренд іде далі', correction: 'корекція в тренді, ціна на хорошому місці для входу', trend: 'рух за старшим трендом',
  reversal: 'зняли стопи й розвернулись', edge: 'відбій від краю діапазону', counter: 'відкат проти старшого тренду', range: 'боковик, старші таймфрейми без чіткого напрямку',
};
const ZONES_OF = { block: 'ордер-блоку', gap: 'розриву (FVG)', level: 'рівня', day: 'вчорашнього екстремуму' };
const TOOLS = 4; // setups named in the last step

/** The analysis step by step, in the order of a trader: the big picture, the place, the entry, the way, and tools at the very end. */
function systemReason(view, asset, side) {
  const { steps, points, scenario, trends, zone, correction, cheap, stretched, back, away, turned, swept, ahead, agree, voices } = view;
  const step = (sign, name, id, ...words) => `${sign} <b>${name} ${signedPoints(steps[id])}/${STEPS[id].most}.</b> ${words.filter(Boolean).map(capital).join('. ')}.`;
  const at = ({ price: level, bottom, top }) => (level === undefined ? `${price(asset, bottom)}–${price(asset, top)}` : price(asset, level));
  const obstacle = ahead && { zone: 'зони', level: side > 0 ? 'опору' : 'підтримки', day: `вчорашнього ${side > 0 ? 'максимуму' : 'мінімуму'}` }[ahead.sort];
  return [
    `🧭 <b>Структура ${Math.round(points)} зі 100.</b> ${capital(SCENARIOS[scenario])}.`, '',
    step('1️⃣', 'Картина', 'picture', trendLine(trends.filter(({ name }) => name in STEPS.picture.frames).toReversed())),
    step('2️⃣', 'Місце', 'place', trendLine(trends.filter(({ name }) => name in STEPS.place.frames).toReversed()), zone && `ціна біля ${ZONES_OF[zone.sort]}${zone.sort === 'day' ? '' : ` ${zone.name}`} ${at(zone)}`,
      correction && `на ${correction.name} відкат забрав ${percent(correction.back)} імпульсу`, cheap && `ціна ${side > 0 ? 'внизу' : 'вгорі'} діапазону ${cheap}`, !correction && !cheap && stretched && `ціна вже ${side > 0 ? 'вгорі' : 'внизу'} діапазону ${stretched}, місце дорогувате`),
    step('3️⃣', 'Вхід', 'entry', back.length && `на ${back.join(', ')} ціна відкотилась, заходимо дешево`, away.length && `на ${away.join(', ')} ціна вже відбігла`, !back.length && !away.length && 'на M5, M3, M1 ціна посередині хвилі',
      turned.length && `${turned.join(', ')} щойно ${turned.length > 1 ? 'зламали' : 'зламав'} структуру в наш бік`,
      swept && `на ${swept} зняли стопи ${side > 0 ? 'знизу' : 'зверху'}`),
    step('4️⃣', 'Шлях', 'way', ahead ? `до ${obstacle}${ahead.sort === 'day' ? '' : ` ${ahead.name}`} ${price(asset, ahead.price)} – ${number(ahead.gap, 1)} звичайної свічки M5` : 'попереду перешкод не видно'),
    step('5️⃣', 'Інструменти', 'tools', `${voices.for} за, ${voices.against} проти${agree.length ? `: ${agree.slice(0, TOOLS).map(({ id, frame }) => `${SETUP_RULES[id].name} ${frame}`).join(', ')}` : ''}`),
    '', timeLine(view, asset),
  ];
}
/** What is kept of a technical candidate: all steps of the analysis, but only the weightiest setups. */
export const planOf = ({ expiry, view: { agree, against, ...view } }) => ({ ...view, expiry, voices: { for: agree.length, against: against.length }, agree: agree.slice(0, MOST.agree), against: against.slice(0, MOST.against) });
const signedPoints = x => (Math.round(x) < 0 ? `−${Math.abs(Math.round(x))}` : Math.round(x));

/** Why the option lasts as long as it does: what such moves need, and what this pair did in similar places. */
function timeLine({ time: { frame, periodS, window: { move, room }, past }, expiry }, { otc }) {
  const [from, to] = TIMES[move], after = candles => duration(candles * periodS).replace('хвилина', 'хвилину').replace('година', 'годину');
  return [
    `⏳ <b>Час: ${duration(expiry)}.</b> ${capital(MOVES[move])} зазвичай ${from}–${to} ${plural(to, 'свічка', 'свічки', 'свічок')} ${frame}.`, room !== null && room < 2 && `До сильного рівня – лише ${number(room, 1)} свічки ${frame}, тож довго не чекаю.`,
    past && `У ${past.places} схожих місцях минулого цієї пари в наш бік ціна була: ${past.options.map(({ horizon, wins, losses }) => `через ${after(horizon)} – ${wins} ${among(wins + losses)}`).join(', ')}.`,
    past && past.path.at(-1) > 0 && (past.path[0] < 0 ? 'Там вона спершу трохи відкочувалась.' : 'Там вона йшла в наш бік одразу.'),
    past && otc && 'На OTC такі збіги випадкові.',
  ].filter(Boolean).join(' ');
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

export const opinionText = ({ verdict, reason, risk, name = 'Gemini', model }) => `🤖 ${name}: <b>${verdict}</b>. ${escape(reason)}${risk ? `\n⚠️ ${escape(risk)}` : ''}${model ? `\n<i>${escape(model)}</i>` : ''}`;

/** What every mind has seen on the same charts by itself. */
const mindLine = ({ name, model, side, confidence, entry, reason }) => `🤖 <b>${escape(name)}</b> ${side ? `${arrow(side)} ${confidence}/10` : '➖ не бачить напрямку'}, вхід ${entry ? 'добрий' : 'поганий'}. ${escape(reason)}\n<i>${escape(model ?? '')}</i>`;

/** Under the picture of a chart: what the lines mean. `real`: for a return, the price on the real market, or null when the pair is not traded there. */
export const chartText = (frame, side, real) => `<b>${frame}</b>. ${real === undefined
  ? `${side ? 'Пунктир – ціна входу' : 'Пунктир – ціна зараз'}, сірі лінії – рівні, криві – середні EMA 50 (синя) і EMA 200 (фіолетова).`
  : `${side > 0 ? 'Зелений' : 'Червоний'} пунктир – ціна входу, жовтий – ${real === null ? 'опорна ціна' : 'ціна на справжньому ринку'}. Туди пара повертається одним стрибком.`}`;

const RESULTS = { win: '✅ Плюс', loss: '❌ Мінус', tie: '↩️ Повернення ставки', unknown: '❔ Результат невідомий, не було котировок' };

/** @param {{ chase?: boolean }} options chase: whether the owner doubles lost stakes */
export function resultText(signal, asset, { chase = false } = {}) {
  return [`${RESULTS[signal.result]} · ${title(asset)} ${arrow(signal.side)}`, ...(chase && signal.details.step !== undefined ? nextStake(signal) : [])].join('\n');
}

function nextStake({ result, details: { step } }) {
  const next = result === 'win' ? 0 : result === 'loss' ? step + 1 : step;
  if (next === STAKES) return [`🛑 Це вже ${STAKES}-й мінус поспіль, далі знову звичайна ставка`];
  return next ? [`🔁 Наступний Бумеранг чи Відскок – ставка ×${2 ** next}`] : [];
}

const OBSTACLES = { level: side => (side > 0 ? 'опір' : 'підтримку'), day: side => `вчорашній ${side > 0 ? 'максимум' : 'мінімум'}`, round: () => 'круглу ціну' };
/** A reason of review() in words: the price itself first, indicators last. */
const REASONS = {
  close: ({ by }, { asset }) => `🎯 <b>Точка входу.</b> Не вистачило ${price(asset, by)}: це майже нічия.`,
  early: ({ after, price: better }, { asset }) => `🎯 <b>Точка входу.</b> Зарано: через ${duration(after / 1000)} ціна була кращою, ${price(asset, better)}. Звідти угода закрилась би в плюс.`,
  short: ({ after }) => `⏱ <b>Час.</b> Напрямок справдився, але пізніше: плюс був через ${duration(after / 1000)} після входу.`,
  structure: ({ name, at, turned }, { zone }) => `🏗 <b>Структура.</b> О ${clock(at, zone)} на ${name} ціна пробила структуру проти нас${turned ? ' і розвернула її' : ''}.`,
  swept: ({ name }, { side }) => `🧲 <b>Smart Money.</b> Перед входом на ${name} зняли стопи ${side > 0 ? 'зверху' : 'знизу'}, а після цього ціна частіше йде ${side > 0 ? 'вниз' : 'вгору'}.`,
  zone: ({ name, bottom, top, block }, { asset }) => `🧲 <b>Smart Money.</b> На шляху стояв ${block ? 'ордер-блок' : 'розрив (FVG)'} ${name}: ${price(asset, bottom)}–${price(asset, top)}. Звідти ціна й розвернулась.`,
  level: ({ sort, name, price: level }, { asset, side }) => `🧱 <b>Рівень.</b> Ціна вперлась у ${OBSTACLES[sort](side)} ${price(asset, level)}${sort === 'level' ? ` (${name})` : ''}.`,
  trend: ({ names }) => `📈 <b>Тренд.</b> ${names.join(', ')} ${names.length > 1 ? 'йшли' : 'йшов'} проти нас.`,
  jump: ({ at, size, news }, { zone }) => `💥 <b>Ціна.</b> О ${clock(at, zone)} різкий рух проти нас, у ${number(size, 1)} раза більший за звичайну свічку${news ? ': саме вийшла новина' : ''}.`,
  rsi: ({ name, rsi }, { side }) => `📊 <b>Індикатори.</b> RSI на ${name} був ${Math.round(rsi)}: уже ${side > 0 ? 'перекуплено' : 'перепродано'}.`,
};

/** Why an option was lost, for whoever presses «Чому мінус». `reasons`: see review(). */
export function lossText(signal, asset, reasons, { zone }) {
  const { side, t, closes, price: opened, closed, kind, chance } = signal;
  const found = reasons.map(reason => REASONS[reason.id](reason, { asset, side, zone }));
  return [
    `❌ <b>${title(asset)} ${arrow(side)}</b>, ${exactly(t, zone)} → ${exactly(closes, zone)}`, `Вхід ${price(asset, opened)}, закриття ${price(asset, closed)}.`, '',
    ...(found.length ? found : ['На графіку причини не видно: структура, рівні й тренд не заважали. Це звичайний випадковий рух.']), '',
    asset.otc && kind !== 'return' ? 'Це OTC: тут ціну малює сам брокер, випадково. Графік показує, як так вийшло, але наперед цього не видно.'
      : `Навіть за шансу ${percent(chance)} у мінус закривається кожен ${number(1 / (1 - chance), 1)}-й такий сигнал.`,
    'З однієї угоди висновків не роблю.',
  ].join('\n');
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
  if (JUMPS_A_WEEK[minChance]) parts.push(`🪃 <b>Бумеранг</b> і ⚡️ <b>Відскок</b> розкладу не мають: ≈${JUMPS_A_WEEK[minChance]} на тиждень, у будні, найчастіше біля цілої години.`);
  parts.push(`Сигнал прийде сам, коли настане час.${events.size ? ' Якщо перед подією ціна вже втекла в той самий бік, я її пропущу.' : ''}`);
  return parts.join('\n\n');
}

export const calendarText = end => `📰 Мій календар новин закінчується ${date(end, 'UTC')}. Попроси ШІ дописати дні на наступний рік, інакше сигналів біля новин не буде.`;

/** How the strong signals of the last day and week ended, in one line; null when there were none. Each is { wins, losses, profit }. */
export function weekText(day, week) {
  const result = ({ wins, losses, profit }) => `${wins} ${among(wins + losses)} у плюс, ${signed(profit)} ставки`;
  if (!(week.wins + week.losses)) return null;
  return `📊 Сильні сигнали. ${day.wins + day.losses ? `За добу: ${result(day)}. ` : ''}За тиждень: ${result(week)}.`;
}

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

/** @param {{ stats: Record<string, object>, rows: object, minds: object }} report stats: Journal.stats() for every kind of KINDS; rows: Journal.rows() of the boomerang and the recoil; minds: Journal.minds() */
export function statsText({ stats, rows, minds, open, lessons, health, zone }) {
  const block = (name, { signals, wins, losses, ties, expected, profit }) => (signals ? [
    `${name}: <b>${wins} ${among(wins + losses)}</b> у плюс${wins + losses ? ` (${percent(wins / (wins + losses))})` : ''}${ties ? `, повернень ставки: ${ties}` : ''}`,
    ...(expected === null ? [] : [`   обіцяв ${percent(expected)}, підсумок ${signed(profit)} ставки`]),
  ].join('\n') : `${name}: ще немає закритих`);
  const result = ([wins, losses]) => `${wins} ${among(wins + losses)}`;
  return [
    '📊 <b>Мої сигнали за 30 днів</b>', '',
    ...Object.entries(KINDS).flatMap(([kind, name]) => [block(name, stats[kind]), ...(kind === 'recoil' && rows.won + rows.lost
      ? [`   Бумеранг і Відскок ставками 1-2-4: плюсом закрито ${rows.won} ${among(rows.won + rows.lost)} серій, підсумок ${signed(rows.profit)} ставки`] : [])]),
    ...Object.entries(minds).map(([name, { with: yes, against: no }]) => `🤖 ${escape(name)}: коли згодна зі мною – ${result(yes)}, коли ні – ${result(no)}`), `⏳ Відкритих: ${open}`, '',
    `За виплати 92% у нулі виходиш від 52,1%. До 50 сигналів відсоток ще нічого не доводить.`, '',
    `🧠 Пам’ять: ${lessons.signals.toLocaleString('uk-UA')} перевірених входів, останній урок – ${lessons.until ? `${date(lessons.until, zone)}, ${clock(lessons.until, zone)}` : 'ще попереду'}.`,
    ...(health.expected >= 1 ? [`🧲 Повернення до ринку за 9 днів: ${health.seen}, за правилом мало бути ${number(health.expected, 0)}.`] : []),
  ].join('\n');
}

/** Groups of the reasons of review(), in the order in which a loss is looked at. */
const CAUSES = {
  '🎯 точка входу': ['close', 'early', 'short'], '🏗 структура зламалась проти нас': ['structure'], '🧲 Smart Money: зони й зняті стопи': ['swept', 'zone'], '🧱 рівень на шляху': ['level'],
  '📈 старші таймфрейми проти': ['trend'], '💥 різкий рух': ['jump'], '📊 індикатори': ['rsi'],
};

/**
 * What the losses of a month have in common, and what the bot has learned from all candles of all pairs.
 * @param {{ losses: object[][], shifts: [string, number, number, number][], signals: number, until: number | null }} known losses: the reasons
 *   of every loss that has been looked into, see review(); shifts: see Experience.shifts(); signals and until: what the daily lessons have brought
 */
export function learnedText({ losses, shifts, signals, until }, { zone }) {
  const have = ids => losses.filter(reasons => reasons.some(({ id }) => ids.includes(id))).length;
  const rows = [...Object.entries(CAUSES).map(([name, ids]) => [name, have(ids)]), ['❔ причини не видно', losses.filter(reasons => !reasons.length).length]].filter(([, count]) => count);
  return [
    `🧠 <b>Розбір мінусів за 30 днів: ${losses.length}</b>`, '',
    ...(losses.length ? [...rows.map(([name, count]) => `${name} – ${count}`), '', 'В одному мінусі буває кілька причин. Це лише розбір: з окремих угод я висновків не роблю й жодному індикатору через них не вірю більше чи менше.']
      : ['Мінусів ще не було або їх поки не розібрано.']), '',
    `📚 <b>Вчуся щодня на всіх свічках усіх пар</b>: у пам’яті ${signals.toLocaleString('uk-UA')} входів, останній урок – ${until ? `${date(until, zone)}, ${clock(until, zone)}` : 'ще попереду'}. Лише такі великі числа змінюють довіру до правил.`,
    ...(shifts.length ? ['', '<b>Поправка до обіцяного шансу</b> (після 30 сигналів одного виду)', ...shifts.map(([kind, wins, losses, shift]) => `${KINDS[kind]}: ${wins} ${among(wins + losses)} у плюс, ${signed(shift * 100)}%`)] : []),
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
  if (technical) lines.push(`⚪️ <b>${arrow(technical.side)} ${word(technical.side)} на ${duration(technical.expiry)}</b>, ≈${percent(technical.chance)}`, ...systemReason(planOf(technical), asset, technical.side));
  else if (!frozen) lines.push('Замало свічок, щоб розібрати графік. Спробуй за кілька хвилин.');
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

/** How many returns a week every threshold brings, measured on three months of all pairs; and how many boomerangs and recoils, in the blind test of 2024-2026. */
const RETURNS_A_WEEK = { 0.55: 40, 0.58: 26, 0.6: 16, 0.65: 6, 0.7: 3, 0.75: 2 };
const JUMPS_A_WEEK = { 0.55: 59, 0.58: 22, 0.6: 12, 0.65: 2 };

/** `events`: how many events of this week are above the threshold. */
export function settingsMenu(settings, { now, ai, events }) {
  const { zone, auto, minChance, minPayout, quiet, morning, chase } = settings;
  return {
    text: '⚙️ <b>Налаштування</b>\n\nНатисни на рядок, щоб змінити.',
    buttons: [
      [[`🔔 Автосигнали: ${auto ? 'увімкнено' : 'вимкнено'}`, 'set:auto']],
      [[`🎯 Сильні – від ${percent(minChance)}, ≈${RETURNS_A_WEEK[minChance] + (JUMPS_A_WEEK[minChance] ?? 0) + events} на тиждень`, 'set:minChance']],
      [[`🔁 Догони в Бумерангу й Відскоку: ${chase ? 'ставки 1-2-4' : 'ставка завжди рівна'}`, 'set:chase']],
      [[`💰 Виплата для технічних – від ${minPayout}%`, 'set:minPayout']],
      [[`🌙 Тиша: ${quiet ? `${quiet[0]}:00–${quiet[1]}:00` : 'вимкнено'}`, 'set:quiet']],
      [[`☀️ Ранковий план о 8:00: ${morning ? 'увімкнено' : 'вимкнено'}`, 'set:morning']],
      [[`🤖 AI: ${!ai.on ? 'немає ключа' : !settings.ai ? 'вимкнено' : `${ai.names.join(' + ')}${ai.problem ? ', є помилка' : ''}`}`, 'set:ai']],
      [['🔑 Ключі', 'keys']],
      [[`🌍 Час: ${ZONES[zone] ?? zone}, ${clock(now, zone)}`, 'zones']],
    ],
  };
}

export const keysText = ready => (ready ? '🔑 Тут можна вставити чи змінити ключі: Telegram, Gemini, DeepSeek. Посилання діє 15 хвилин. У чат ключі не пиши.'
  : 'Ще не знаю своєї адреси в інтернеті. Відкрий мою сторінку на Cloudflare один раз і натисни ще.');

export const zonesMenu = now => ({
  text: '🌍 Котра в тебе зараз година?',
  buttons: pairs(Object.entries(ZONES).map(([zone, name]) => [`${name} ${clock(now, zone)}`, `zone:${zone}`]), 2),
});

/** Sent once after an update, see VERSION in bot.js. */
export const UPDATE = `🆕 <b>Я оновився.</b>

⚡️ «Відскок» став точнішим: тепер він пам’ятає, як пара поводилась о цій самій хвилині в минулі дні. Наосліп на 2024–2026: 1461 угода, у плюс 66% (було 63%).
🕑 Я щовечора вчуся на дні, що минув: які хвилини доби ведуть пару в один бік. Якщо знайдеться нова надійна (від 70%), надішлю її сам.`;

export const HELLO = `👋 <b>Я – Торговий бот-сигнальщик.</b> Працюю лише для тебе.

Читаю всі котировки Pocket Option напряму, щохвилини перевіряю кожну пару й кажу коротко: пара, вгору чи вниз, на який час. Чому саме так – за кнопкою «🔍 Чому».

🟢 <b>Сильний</b> – є перевага, виміряна на історії. Приходить сам, у будні.
🪃 <b>Бумеранг</b> і ⚡️ <b>Відскок</b> – теж сильні: справжня пара різко стрибнула і має трохи вернутись. Тисни одразу.
🟡 <b>Слабший</b> – справжня пара, де перевага є, але шанс нижче 60%. Лише за кнопкою.
⚪️ <b>Технічний</b> – структура, Smart Money, рівні, свічки, індикатори. На OTC це 50 на 50, тому лише для демо.

📈 <b>Сигнал</b> дає найкраще з усього. 🚀 ⚡️ ⏱ 🕰 – окремі режими: від 15 секунд до 4 годин.

Прибутку не обіцяю: рахую кожен свій сигнал і показую чесну статистику.`;

/** Lays buttons out in rows. */
export function pairs(buttons, columns) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += columns) rows.push(buttons.slice(i, i + columns));
  return rows;
}
