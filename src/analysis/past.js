// The pair's own past: places where the price came the same way as it has come now, and what it did after them.
// A shape and the same shape upside down are one thing, so every old place is used twice. From this the bot chooses the
// time of the option and learns whether the move usually begins at once or after a step back.
// On OTC quotes such places promise nothing (see docs/SIGNALS.md): there they only choose among equal times.

const STEPS = [1, 2, 3, 5, 8, 13, 21, 34]; // candles back: the way the price has come
const CALM = 60; // candles by which the usual step is measured
const NEIGHBOURS = 40; // so many of the most similar places
const DOUBT = 40; // as many imaginary ones, half of them won: a few places must not promise much
const APART = 3; // candles between two of them: neighbours in time are one place

/**
 * @param {{ o: number, c: number }[]} candles closed ones, without gaps in the trade if possible
 * @param {1 | -1} side the way the option is going to be opened
 * @param {number[]} horizons after how many candles it may close
 * @returns {{ places: number, options: { horizon: number, wins: number, losses: number, chance: number }[], path: number[] } | null}
 *   path: where the price was after 1, 2… candles on average, in usual steps, above 0 on our side; null when the past is too short
 */
export function lookBack(candles, side, horizons) {
  const n = candles.length, longest = Math.max(...horizons), close = Float64Array.from(candles, ({ c }) => c), first = CALM + STEPS.at(-1);
  if (n - longest - first < 5 * NEIGHBOURS) return null;
  const step = new Float64Array(n);
  let sum = 0;
  for (let i = 1; i < n; i++) {
    sum += Math.abs(close[i] - close[i - 1]);
    if (i > CALM) sum -= Math.abs(close[i - CALM] - close[i - CALM - 1]);
    step[i] = sum / Math.min(i, CALM);
  }
  const way = (i, k) => (close[i] - close[i - STEPS[k]]) / (step[i] * Math.sqrt(STEPS[k])), now = STEPS.map((_, k) => way(n - 1, k));
  if (!(step[n - 1] > 0)) return null;
  const places = [];
  for (let i = first; i < n - 1 - longest; i++) {
    if (!(step[i] > 0)) continue;
    let same = 0, mirrored = 0;
    for (let k = 0; k < STEPS.length; k++) { const x = way(i, k); same += (x - now[k]) ** 2; mirrored += (x + now[k]) ** 2; }
    places.push(same <= mirrored ? { i, turn: 1, far: same } : { i, turn: -1, far: mirrored });
  }
  const near = [];
  for (const place of places.sort((a, b) => a.far - b.far)) {
    if (near.some(({ i }) => Math.abs(i - place.i) < APART)) continue;
    if (near.push(place) === NEIGHBOURS) break;
  }
  const moved = ({ i, turn }, horizon) => turn * side * (close[i + horizon] - candles[i + 1].o) / step[i];
  const options = horizons.map(horizon => {
    const results = near.map(place => moved(place, horizon)), wins = results.filter(x => x > 0).length, losses = results.filter(x => x < 0).length;
    return { horizon, wins, losses, chance: (wins + DOUBT / 2) / (wins + losses + DOUBT) };
  });
  const path = Array.from({ length: longest }, (_, k) => near.reduce((all, place) => all + moved(place, k + 1), 0) / near.length);
  return { places: near.length, options, path };
}
