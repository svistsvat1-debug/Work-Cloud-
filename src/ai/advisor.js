// What the bot asks Gemini: a second opinion on the best candidates and answers to the owner's questions.
// Gemini sees exactly what the bot has found and the rules of the knowledge base, and nothing about the owner.

import { breakEven } from '../analysis/analyst.js';
import { PRINCIPLES } from '../knowledge/principles.js';
import { SETUP_RULES } from '../knowledge/rules.js';

const ROLE = `Ти – другий аналітик «Торгового бота-сигнальщика» для бінарних опціонів Pocket Option. Ти радиш одній людині, яка не програмує і читає з телефона.
Пиши українською, простими словами, коротко. Спирайся лише на дані із запиту й на правила нижче. Не вигадуй чисел, новин і сетапів, яких немає в даних. Не обіцяй прибутку.
Ймовірності в даних уже пораховані на історії: не збільшуй їх. Якщо доказів немає, скажи про це прямо.

ПРАВИЛА БОТА
${Object.values(PRINCIPLES).map(({ name, text }) => `• ${name}. ${text.join(' ')}`).join('\n')}`;

const OPINION = {
  type: 'object',
  properties: {
    choice: { type: 'integer', description: 'номер найкращого кандидата зі списку' },
    verdict: { type: 'string', enum: ['за', 'обережно', 'проти'], description: 'чи варто брати обраного кандидата' },
    reason: { type: 'string', description: 'чому, одне-два короткі речення' },
    risk: { type: 'string', description: 'що може зламати цю ідею, одне коротке речення' },
  },
  required: ['choice', 'verdict', 'reason', 'risk'],
  propertyOrdering: ['choice', 'verdict', 'reason', 'risk'],
};

export class Advisor {
  #gemini;

  constructor(gemini) { this.#gemini = gemini; }

  /**
   * Lets Gemini choose among the candidates of the analyst.
   * @returns {Promise<{ choice: number, verdict: string, reason: string, risk: string } | null>} null when there is no answer
   */
  async choose(candidates) {
    if (!this.#gemini.on || !candidates.length) return null;
    const setups = new Set(candidates.flatMap(({ view }) => (view.agree ? [...view.agree, ...view.against] : [])).map(({ id }) => id));
    const prompt = [
      candidates.length > 1 ? 'Обери з кандидатів одного найкращого й оціни його.' : 'Оціни цього кандидата.',
      `КАНДИДАТИ\n${candidates.map((candidate, i) => `${i}. ${JSON.stringify(describe(candidate))}`).join('\n')}`,
      setups.size ? `ЩО ОЗНАЧАЮТЬ ЦІ СЕТАПИ\n${[...setups].map(id => `• ${SETUP_RULES[id].name}: ${SETUP_RULES[id].text}`).join('\n')}` : '',
    ].join('\n\n');
    try {
      const answer = await this.#gemini.ask({ system: ROLE, prompt, schema: OPINION });
      if (!Number.isInteger(answer.choice) || !candidates[answer.choice] || !OPINION.properties.verdict.enum.includes(answer.verdict)) return null;
      return { choice: answer.choice, verdict: answer.verdict, reason: short(answer.reason, 400), risk: short(answer.risk, 250) };
    } catch {
      return null; // the signal does not wait for Gemini; the reason is kept in gemini.problem
    }
  }

  /** Answers a question of the owner. `context`: what the bot knows right now. */
  async answer(question, context) {
    const text = await this.#gemini.ask({
      system: `${ROLE}\n\nВідповідай звичайним текстом без розмітки, до 900 символів.`,
      prompt: `ЩО БОТ БАЧИТЬ ЗАРАЗ\n${JSON.stringify(context)}\n\nПИТАННЯ ВЛАСНИКА\n${question}`,
    });
    return short(text, 3000);
  }
}

const percent = x => Math.round(x * 1000) / 10;
const way = side => (side > 0 ? 'вгору' : 'вниз');
const short = (text, length) => (String(text ?? '').length > length ? `${String(text).slice(0, length - 1)}…` : String(text ?? ''));

/** A candidate in words and numbers that a language model understands. */
export function describe({ kind, asset, expiry, side, chance, view }) {
  const common = {
    пара: asset.name, ринок: asset.otc ? 'OTC' : 'справжній', напрямок: way(side), 'час угоди, хв': expiry / 60,
    'виплата, %': asset.payout, 'ймовірність, %': percent(chance), 'межа беззбитковості, %': percent(breakEven(asset)),
  };
  if (kind === 'return') {
    return {
      ...common, тип: 'повернення до ринкової ціни', 'днів від минулого повернення': Math.round((view.until - view.last) / 8_640_000) / 10,
      'шанс повернення за час угоди, %': percent(view.back), 'ціна зараз': view.price, 'ціна, до якої має стрибнути': view.target,
    };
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
  const setup = ({ id, frame, side: direction, wins, losses, freshWins, freshLosses }) => ({
    сетап: SETUP_RULES[id].name, таймфрейм: frame, напрямок: way(direction), 'на цій парі виграв/програв': [wins, losses], 'з них за 2 дні': [freshWins, freshLosses],
  });
  return {
    ...common, тип: 'технічний', тренд: Object.fromEntries(view.trends.map(({ name, side: direction }) => [name, direction ? way(direction) : 'немає'])),
    за: view.agree.map(setup), проти: view.against.map(setup),
  };
}
