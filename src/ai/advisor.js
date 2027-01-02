// What the bot asks the minds (see mind.js): an analysis of their own of the clearest pairs, a second opinion on a strong
// signal and answers to the owner's questions. They see exactly what the bot sees and the rules of the knowledge base, and
// nothing about the owner.

import { breakEven } from '../analysis/analyst.js';
import { PRINCIPLES } from '../knowledge/principles.js';
import { SETUP_RULES } from '../knowledge/rules.js';

const ROLE = `Ти – другий аналітик «Торгового бота-сигнальщика» для бінарних опціонів Pocket Option. Ти радиш одній людині, яка не програмує і читає з телефона.
Пиши українською, простими словами, коротко. Спирайся лише на дані із запиту й на правила нижче. Не вигадуй чисел, новин і сетапів, яких немає в даних. Не обіцяй прибутку.
Ймовірності в даних уже пораховані на історії: не збільшуй їх. Якщо доказів немає, скажи про це прямо.

ПРАВИЛА БОТА
${Object.values(PRINCIPLES).map(({ name, text }) => `• ${name}. ${text.join(' ')}`).join('\n').replace(/\{(\d\d:\d\d)\}/g, '$1 UTC')}`;

const OPINION = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['за', 'обережно', 'проти'], description: 'чи варто брати цей сигнал' },
    reason: { type: 'string', description: 'чому, одне-два короткі речення' },
    risk: { type: 'string', description: 'що може зламати цю ідею, одне коротке речення' },
  },
  required: ['verdict', 'reason', 'risk'],
  propertyOrdering: ['verdict', 'reason', 'risk'],
};

const ANALYST = `Ти – досвідчений трейдер. Перед тобою графіки кількох пар Pocket Option. Розбери кожну сам, за цією системою, і не підлаштовуйся ні під кого:
1. Картина: структура на D1, H4, H1 – вищі чи нижчі максимуми й мінімуми, наскільки чітко.
2. Місце: M30 і M15 – імпульс чи корекція, чи стоїть ціна біля зони або рівня, дешево чи дорого в діапазоні.
3. Вхід: чи розвернулись M5, M3, M1 у потрібний бік, чи зняли стопи.
4. Шлях: чи є місце до найближчої перешкоди.
5. Інструменти (свічки, індикатори) – лише наприкінці, вони нічого не вирішують самі.
Якщо картина нечітка, так і скажи: «не бачу». Не вигадуй того, чого немає в даних. Пиши українською, дуже коротко.

ПРАВИЛА
${['structure', 'timeframes', 'levels', 'smart', 'closing', 'expiry'].map(id => `• ${PRINCIPLES[id].name}. ${PRINCIPLES[id].text.join(' ')}`).join('\n').replace(/\{(\d\d:\d\d)\}/g, '$1 UTC')}`;

const WAYS = { вгору: 1, вниз: -1, 'не бачу': 0 };
const ANALYSIS = {
  type: 'object',
  properties: {
    pairs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          number: { type: 'integer', description: 'номер пари із запиту' },
          direction: { type: 'string', enum: Object.keys(WAYS) },
          confidence: { type: 'integer', description: 'від 1 до 10: наскільки чітка картина' },
          entry: { type: 'string', enum: ['добра', 'погана'], description: 'точка входу просто зараз' },
          reason: { type: 'string', description: 'головна причина, до 15 слів' },
        },
        required: ['number', 'direction', 'confidence', 'entry', 'reason'],
      },
    },
  },
  required: ['pairs'],
};
const BAD_ENTRY = 0.3; // of a whole vote

export class Advisor {
  #minds;

  /** @param {import('./mind.js').Mind[]} minds the one that is asked first comes first */
  constructor(minds) { this.#minds = minds; }

  get on() { return this.#minds.some(({ on }) => on); }
  /** Names of the minds there are, and the first trouble when none of them works. */
  get names() { return this.#minds.filter(({ on }) => on).map(({ name }) => name); }
  get problem() {
    const minds = this.#minds.filter(({ on }) => on);
    return minds.length && minds.every(({ problem }) => problem) ? minds[0].problem : null;
  }

  /** How every mind is, for the page of the bot: { name, model, problem }. */
  get state() { return this.#minds.filter(({ on }) => on).map(({ name, usage: { model }, problem }) => ({ name, model, problem })); }

  /** One word from every mind, so that it is known from the start which of them work. */
  async check() {
    await Promise.all(this.#minds.filter(({ on }) => on).map(mind => mind.ask({ system: 'Відповідай одним словом.', prompt: 'Напиши: готово', timeoutMs: 20_000 }).catch(() => {})));
  }

  /**
   * Every mind looks at the same pairs by itself and at the same time.
   * @param {{ side: 1 | -1, sight: object }[]} candidates sight: see Analyst.sight(); the side is never told to the minds
   * @returns {Promise<{ name: string, model: string, side: 1 | 0 | -1, confidence: number, entry: boolean, reason: string }[][]>} for every
   *   candidate the opinions of those who have answered in time
   */
  async analyse(candidates, timeoutMs) {
    const prompt = candidates.map(({ sight }, i) => `ПАРА ${i + 1}\n${JSON.stringify(sight)}`).join('\n\n');
    const answers = await Promise.all(this.#minds.filter(({ on }) => on).map(async mind => {
      const { pairs } = await mind.ask({ system: ANALYST, prompt, schema: ANALYSIS, timeoutMs }).catch(() => ({})); // what went wrong is kept in mind.problem
      return { mind, model: mind.usage.model, pairs: Array.isArray(pairs) ? pairs : [] };
    }));
    return candidates.map((_, i) => answers.flatMap(({ mind: { name }, model, pairs }) => {
      const found = pairs.find(({ number }) => Number(number) === i + 1);
      if (!(found?.direction in WAYS)) return [];
      return [{ name, model, side: WAYS[found.direction], confidence: Math.min(10, Math.max(1, Math.round(Number(found.confidence)) || 1)), entry: found.entry !== 'погана', reason: short(found.reason, 200) }];
    }));
  }

  /**
   * What a mind thinks of a candidate of the analyst.
   * @returns {Promise<{ verdict: string, reason: string, risk: string, name: string, model: string } | null>} null when there is no answer
   */
  async judge(candidate) {
    const { view } = candidate, setups = new Set([...view.agree ?? [], ...view.against ?? []].map(({ id }) => id));
    const prompt = [
      `Оціни цей сигнал.\n${JSON.stringify(describe(candidate))}`,
      setups.size ? `ЩО ОЗНАЧАЮТЬ ЦІ СЕТАПИ\n${[...setups].map(id => `• ${SETUP_RULES[id].name}: ${SETUP_RULES[id].text}`).join('\n')}` : '',
    ].join('\n\n');
    try {
      const { answer: { verdict, reason, risk }, name, model } = await this.#ask({ system: ROLE, prompt, schema: OPINION });
      return OPINION.properties.verdict.enum.includes(verdict) ? { verdict, reason: short(reason, 400), risk: short(risk, 250), name, model } : null;
    } catch {
      return null; // the signal does not wait for it; the reason is kept in mind.problem
    }
  }

  /** Answers a question of the owner. `context`: what the bot knows right now. */
  async answer(question, context) {
    const { answer } = await this.#ask({
      system: `${ROLE}\n\nВідповідай звичайним текстом без розмітки, до 900 символів.`,
      prompt: `ЩО БОТ БАЧИТЬ ЗАРАЗ\n${JSON.stringify(context)}\n\nПИТАННЯ ВЛАСНИКА\n${question}`,
    });
    return short(answer, 3000);
  }

  /** The first mind that answers. */
  async #ask(request) {
    let last = new Error('немає жодної AI');
    for (const mind of this.#minds.filter(({ on }) => on)) {
      try {
        return { answer: await mind.ask(request), name: mind.name, model: mind.usage.model };
      } catch (error) {
        last = error;
      }
    }
    throw last;
  }
}

/** How much the minds stand for a side: from -1, all are sure of the other one, to 1. */
export function support(opinions, side) {
  const votes = opinions.map(({ side: way, confidence, entry }) => side * way * confidence / 10 - (entry ? 0 : BAD_ENTRY));
  return votes.length ? Math.max(-1, votes.reduce((sum, x) => sum + x, 0) / votes.length) : 0;
}

const percent = x => Math.round(x * 1000) / 10;
const way = side => (side > 0 ? 'вгору' : 'вниз');
const short = (text, length) => (String(text ?? '').length > length ? `${String(text).slice(0, length - 1)}…` : String(text ?? ''));

/** A candidate in words and numbers that a language model understands. */
export function describe({ kind, asset, expiry, side, chance, view }) {
  const common = {
    пара: asset.name, ринок: asset.otc ? 'OTC' : 'справжній', напрямок: way(side), 'час угоди, хв': Math.round(expiry / 6) / 10,
    'виплата, %': asset.payout, 'ймовірність, %': percent(chance), 'межа беззбитковості, %': percent(breakEven(asset)),
  };
  if (kind === 'return') {
    return {
      ...common, тип: 'повернення до ринкової ціни', 'днів від минулого повернення': Math.round((view.until - view.last) / 8_640_000) / 10,
      'шанс повернення за час угоди, %': percent(view.back), 'ціна зараз': view.price, 'ціна, до якої має стрибнути': view.target,
    };
  }
  if (kind === 'clock' && view.share) {
    return { ...common, тип: 'звична хвилина: у цей час пара йде в один бік', 'як часто так було в останні місяці, %': percent(view.share[0]), 'за довший час, %': percent(view.share[1]) };
  }
  if (kind === 'clock') {
    return {
      ...common, тип: `рух за годинником, ${view.on === 'paydays' ? 'у дні розрахунків у Японії' : view.on ? 'щотижневий' : 'щоденний'}`, 'скільки разів так і було / ні': [view.wins, view.losses],
      'за останні 60 разів так / ні': [view.freshWins, view.freshLosses], ...(view.note ? { пояснення: view.note } : {}),
    };
  }
  if (kind === 'news') {
    return {
      ...common, тип: view.phase === 'before' ? 'остання хвилина перед новинами' : 'перша хвилина після новин', новини: view.news,
      'скільки разів так і було / ні, якщо відкрити вчасно': [view.wins, view.losses], 'якщо запізнитися на 5 секунд': [view.lateWins, view.lateLosses],
    };
  }
  if (kind === 'boomerang' || kind === 'recoil' || kind === 'lean') {
    const jump = kind === 'boomerang' ? { 'завелика свічка M3, у скільки разів більша за звичайну': Math.round(view.size * 10) / 10 }
      : { 'ривок за хвилин': view.minutes, 'у скільки разів далі, ніж зазвичай': Math.round(view.size * 10) / 10, 'скільки ще пар рухаються так само різко': view.crowd };
    return { ...common, тип: view.on ? 'справжня пара різко рушила, модель чекає продовження' : 'справжня пара різко рушила, модель чекає відскоку', ...jump };
  }
  const setup = ({ id, frame, side: direction, wins, losses, freshWins, freshLosses }) => ({
    сетап: SETUP_RULES[id].name, таймфрейм: frame, напрямок: way(direction), 'на цій парі виграв/програв': [wins, losses], 'з них за 2 дні': [freshWins, freshLosses],
  });
  return {
    ...common, тип: 'технічний', тренд: Object.fromEntries(view.trends.map(({ name, side: direction }) => [name, direction ? way(direction) : 'немає'])),
    ...(view.scenario ? { 'чіткість структури зі 100': Math.round(view.points) } : {}), за: view.agree.slice(0, 8).map(setup), проти: view.against.slice(0, 8).map(setup),
  };
}
