// Statistics for `npm run study -- boomerang`: every boomerang of the history, how it ended, and how well its chance can be told.

import { EXPIRY, STEP, boomerangAt, chanceOf, excessOf, partOf, readChart } from '../src/analysis/boomerang.js';
import { mergeCandles } from '../src/quotes/candles.js';
import { isOpen } from './clocks.js';

const MINUTE = 60_000;
const LASTS = EXPIRY / 60;
const RULES = ['hour', 'row'], PARTS = ['night', 'morning', 'day', 'evening'];
const STAKES = 6; // the longest series of doubled stakes that is looked at
/** How much every kind of number is held back while few boomerangs speak for it. */
const CAUTION = { rule: 0.001, part: 30, size: 10, pair: 100 };

/**
 * Every boomerang of a pair.
 * @param {Int32Array} rows candles of a minute: [minute since the epoch, o, h, l, c], in order
 * @param {Set<number>} busy minutes since the epoch at which scheduled news comes out
 * @returns {object[]} what boomerangAt() says with `symbol` and `results`, 1 won, -1 lost, 0 neither, null not traded: of the
 *   option opened at once, of the same a minute late; and `again`: of the next ones after it, each opened when the one before has closed
 */
export function findBoomerangs(symbol, rows, busy) {
  const chart = readChart(mergeCandles(candlesOf(rows), STEP)), found = [];
  for (let i = 0; i < chart.n; i++) {
    const one = boomerangAt(chart, i);
    if (!one) continue;
    const at = one.at / MINUTE, result = late => (isOpen(symbol, at + late, LASTS) ? resultOf(rows, at + late, one.side) : null);
    if (Array.from({ length: LASTS + 1 }, (_, minute) => at + minute).some(minute => busy.has(minute))) continue;
    const results = [result(0), result(1)];
    if (results[0] !== null) found.push({ ...one, symbol, results, again: Array.from({ length: 2 * STAKES }, (_, k) => result((k + 1) * LASTS)) });
  }
  return found;
}

function* candlesOf(rows) {
  for (let i = 0; i < rows.length; i += 5) yield { t: rows[i] * MINUTE, o: rows[i + 1], h: rows[i + 2], l: rows[i + 3], c: rows[i + 4] };
}

/** How an option ended that was opened at the beginning of a minute; null when the history has a hole there. */
function resultOf(rows, minute, side) {
  const first = find(rows, minute), last = find(rows, minute + LASTS - 1);
  return first === null || last === null ? null : Math.sign(rows[last + 4] - rows[first + 1]) * side || 0;
}

function find(rows, minute) {
  let low = 0, high = rows.length / 5 - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[5 * middle] < minute) low = middle + 1; else high = middle;
  }
  return rows[5 * low] === minute ? 5 * low : null;
}

/** What chanceOf() needs, from boomerangs of the past. Half of every result counts as if opened at once, half as if a minute late. */
export function fit(found) {
  const decided = found.filter(({ results: [now] }) => now), symbols = [...new Set(decided.map(({ symbol }) => symbol))].sort();
  const names = [...RULES, ...RULES.flatMap(rule => PARTS.map(part => `${rule} ${part}`)), ...RULES.map(rule => `${rule} size`), ...symbols];
  const caution = names.map(name => (RULES.includes(name) ? CAUTION.rule : symbols.includes(name) ? CAUTION.pair : name.endsWith(' size') ? CAUTION.size : CAUTION.part));
  const rows = decided.map(one => names.map(name => (name === `${one.rule} size` ? excessOf(one) : Number([one.rule, `${one.rule} ${partOf(one.at)}`, one.symbol].includes(name)))));
  const weights = regress(rows, decided.map(({ results }) => results.filter(Boolean).reduce((sum, result, _, { length }) => sum + (result + 1) / 2 / length, 0)), caution);
  const of = name => weights[names.indexOf(name)], short = x => Number(x.toFixed(3));
  return {
    rules: Object.fromEntries(RULES.map(rule => [rule, { ...Object.fromEntries(PARTS.map(part => [part, short(of(rule) + of(`${rule} ${part}`))])), size: short(of(`${rule} size`)) }])),
    pairs: Object.fromEntries(symbols.map(symbol => [symbol, short(of(symbol))])),
  };
}

/** Logistic regression, one weight after another until nothing moves any more. */
function regress(rows, targets, caution) {
  const weights = caution.map(() => 0), sums = rows.map(() => 0);
  for (let most = 1, round = 0; most > 1e-6 && round < 500; round++) {
    most = 0;
    weights.forEach((weight, j) => {
      let slope = -caution[j] * weight, curve = caution[j];
      rows.forEach((row, i) => {
        if (!row[j]) return;
        const share = 1 / (1 + Math.exp(-sums[i]));
        slope += row[j] * (targets[i] - share);
        curve += row[j] ** 2 * share * (1 - share);
      });
      const step = slope / curve;
      weights[j] += step;
      rows.forEach((row, i) => { sums[i] += step * row[j]; });
      most = Math.max(most, Math.abs(step));
    });
  }
  return weights;
}

/** Wins and losses of boomerangs, `late`: 0 opened at once, 1 a minute later. */
export const countOf = (found, late = 0) => [1, -1].map(sign => found.filter(({ results }) => results[late] === sign).length);

/** Of several boomerangs at the same time the most likely one, and the next only after that has closed: what one person trades. */
export function oneByOne(found, measured) {
  const likely = new Map(found.map(one => [one, chanceOf(one, one.symbol, measured)])), chosen = [];
  for (const one of [...found].sort((a, b) => a.at - b.at || likely.get(b) - likely.get(a))) {
    if (one.at >= (chosen.at(-1)?.at ?? -Infinity) + LASTS * MINUTE) chosen.push(one);
  }
  return chosen;
}

/** Doubled stakes: [wins, losses] of the first, second, … option of a series, when each waits for the next boomerang. */
export function seriesOf(chosen) {
  const steps = Array.from({ length: STAKES }, () => [0, 0]);
  let step = 0;
  for (const { results: [result] } of chosen) {
    if (!result) continue;
    if (step < STAKES) steps[step][result > 0 ? 0 : 1]++;
    step = result > 0 ? 0 : step + 1;
  }
  return steps;
}

/** The same when the next option is opened on the same pair at once. */
export function seriesAtOnce(found) {
  const steps = Array.from({ length: STAKES }, () => [0, 0]);
  for (const { results: [first], again } of found) {
    let step = 0;
    for (const result of [first, ...again]) {
      if (result === null || step === STAKES) break;
      if (!result) continue;
      steps[step++][result > 0 ? 0 : 1]++;
      if (result > 0) break;
    }
  }
  return steps;
}
