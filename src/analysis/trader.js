// The system of a trader who looks at one chart after another. For every pair he goes from the days down to the minutes:
//  1. the picture: where the structure of D1, H4 and H1 goes and how well it can be seen;
//  2. the place: what M30 and M15 are doing, an impulse or a correction, and which zone or level the price stands at;
//  3. the entry: whether the price on M5, M3 and M1 has stepped back and can be taken cheaply, or has already run away;
//  4. the way: how far the next obstacle is;
//  5. the tools: setups, candles and indicators, only after all that.
// Every step gives points, a hundred altogether. The pair whose picture is the clearest gets the signal. How often such
// pictures won on history is another question, and the answer to it is in `chance`, not in the points.

import { edge } from './map.js';

/** What every step is worth, and the timeframes it is read from, the most important first. */
export const STEPS = {
  picture: { most: 35, frames: { H1: 15, H4: 12, D1: 8 } },
  place: { most: 25, frames: { M15: 7, M30: 6 }, zone: 7, cheap: 5 },
  entry: { most: 20, frames: { M5: 6, M3: 5, M1: 5 }, swept: 4 },
  way: { most: 10 },
  tools: { most: 10 },
};
const FRESH = { M5: 4, M3: 5, M1: 8 }; // candles: so long a break on a small timeframe is news
const NEAR = 0.5; // average candles: so near to a zone the price stands at it
const DEEP = [0.3, 0.8]; // what share of an impulse a healthy correction takes back
const EDGE = 0.25; // the lowest or the highest quarter of the range
const ROOM = [0.5, 2]; // average candles of M5 to the next obstacle: nothing to gain, enough room
const VOICES = 8; // so many more voices for than against are worth all points of the tools

const SEEN = 0.25; // of the points of the picture: from there on the big charts show a direction
const NEEDED = ['M1', 'M5', 'M15', 'H1'];

const clamp = (x, least, most) => Math.min(most, Math.max(least, x));

/** What stands on the side of the deal behind the price: { sort, name, price, bottom, top } or null. */
function support({ name, price, range, below, above }, side) {
  const { zone, level, day } = side > 0 ? below : above, gap = at => Math.abs(at - price) / range;
  if (zone && gap(edge(zone, -side)) <= NEAR) return { sort: zone.block ? 'block' : 'gap', name, bottom: zone.bottom, top: zone.top };
  if (level !== null && gap(level) <= 1 + NEAR) return { sort: 'level', name, price: level }; // a level is looked for at least one candle away
  return day !== null && gap(day) <= NEAR ? { sort: 'day', name, price: day } : null;
}

/** The nearest thing in the way of the deal, in average candles of M5: { sort, name, gap } or null. */
function obstacle(maps, side, unit) {
  const found = [];
  for (const { name, price, below, above } of maps) {
    const { zone, level, day } = side > 0 ? above : below;
    for (const [sort, at] of [['zone', zone && edge(zone, side)], ['level', level], ['day', day]]) if (at !== null && side * (at - price) > 0) found.push({ sort, name, price: at, gap: side * (at - price) / unit });
  }
  return found.sort((a, b) => a.gap - b.gap)[0] ?? null;
}

/**
 * Reads a pair for one side: { side, points, steps, scenario } and what stands behind the points, for whoever asks why.
 * @param {Record<string, object>} maps readFrame() of every timeframe by its name; some may be missing
 * @param {{ for: number, against: number }} voices how many setups speak for this side and against it
 */
export function read(maps, side, voices) {
  const have = names => names.map(name => maps[name]).filter(Boolean);
  const along = frames => have(Object.keys(frames)).reduce((sum, map) => sum + frames[map.name] * clamp(side * (map.clear + map.trend) / 2, -1, 1), 0);
  const steps = {};

  steps.picture = along(STEPS.picture.frames);

  const middle = have(['M15', 'M30']), zone = have(['M15', 'M30', 'H1']).map(map => support(map, side)).find(Boolean) ?? null;
  const resting = middle.find(({ leg }) => leg?.side === side && leg.back >= DEEP[0] && leg.back <= DEEP[1]), correction = resting ? { name: resting.name, back: resting.leg.back } : null;
  const dear = ({ place }) => (side > 0 ? place : 1 - place), cheap = middle.find(map => dear(map) <= EDGE)?.name ?? null, stretched = middle.find(map => dear(map) >= 1 - EDGE / 2)?.name ?? null;
  steps.place = along(STEPS.place.frames) + (zone ? STEPS.place.zone : 0) + (correction || cheap ? STEPS.place.cheap : stretched ? -STEPS.place.cheap : 0);

  // Measured on six years of real pairs: whoever runs after a move that the small timeframes have just made loses more often than a coin.
  const small = have(Object.keys(STEPS.entry.frames)), swept = have(['M15', 'M5', 'M3']).find(map => map.swept?.side === side)?.name ?? null;
  const turned = small.filter(({ name, broke }) => broke?.side === side && broke.ago <= FRESH[name]).map(({ name }) => name);
  steps.entry = small.reduce((sum, map) => sum + STEPS.entry.frames[map.name] * (1 - 2 * dear(map)), 0) + (swept ? STEPS.entry.swept : 0);
  const back = small.filter(map => dear(map) <= EDGE).map(({ name }) => name), away = small.filter(map => dear(map) >= 1 - EDGE).map(({ name }) => name);

  const ahead = obstacle(have(['M5', 'M15', 'M30', 'H1']), side, maps.M5.range);
  steps.way = STEPS.way.most * (ahead ? clamp((ahead.gap - ROOM[0]) / (ROOM[1] - ROOM[0]), 0, 1) * 2 - 1 : 1);

  steps.tools = STEPS.tools.most * clamp((voices.for - voices.against) / VOICES, -1, 1);

  const found = { side, points: Object.values(steps).reduce((sum, x) => sum + x, 0), steps, zone, correction, cheap, stretched, back, away, turned, swept, ahead };
  return { ...found, scenario: scenarioOf(found, maps) };
}

/** What the trader expects, in one word; what it means is told in texts.js, and how long it takes in expiry.js. */
function scenarioOf({ side, steps, correction, cheap, turned, swept }, maps) {
  const share = steps.picture / STEPS.picture.most;
  if (share >= SEEN) return correction || cheap ? (turned.length ? 'continuation' : 'correction') : maps.M15.leg?.side === side ? 'impulse' : 'trend';
  if (swept && turned.length) return 'reversal';
  return cheap ? 'edge' : share <= -SEEN ? 'counter' : 'range';
}

/**
 * The clearer of both sides; `lead`: how many points clearer it is than the other one. null without the charts that matter.
 * @param {{ side: 1 | -1 }[]} voices the setups that have just appeared
 */
export function decide(maps, voices) {
  if (!NEEDED.every(name => maps[name])) return null;
  const count = side => voices.filter(voice => voice.side === side).length;
  const [up, down] = [1, -1].map(side => read(maps, side, { for: count(side), against: count(-side) }));
  const [best, other] = up.points >= down.points ? [up, down] : [down, up];
  return { ...best, lead: best.points - other.points };
}
