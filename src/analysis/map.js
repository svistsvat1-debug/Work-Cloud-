// The map of the market: what a trader looks at before any setup and any indicator. On every timeframe: which way the
// structure and the averages go, how dear the price is within its range, which levels and zones stand above and below it,
// and whether somebody's stops have just been taken. Candles and indicators only add their voices to that.

import { roundStep, strongestLevels } from './chart.js';

const ZONE_AGE = 200; // candles: the market has forgotten older zones
const NEWS = 10; // candles: so long a break of structure and taken stops still matter
const RANGE = 50; // candles that make the range
const SWINGS = 3; // tops and as many bottoms by which the structure is read

/**
 * The map of one timeframe at its last closed candle:
 *  - `trend`: the structure, `average`: the averages of 50 and 200 candles; 1 up, -1 down, 0 neither;
 *  - `clear`: how well the structure can be seen, from -1, every swing lower than the one before, to 1, every swing higher; about 0 in a range;
 *  - `leg`: the last impulse { side, size, back }: its size in average candles and what share of it has been given back, 0 at its very end; or null;
 *  - `broke`: the last break of structure { side, turned, ago }, `turned` when it went against the trend before it; `swept`: taken stops { side, ago },
 *    the side is where the price should go after them; null when they are old;
 *  - `place`: 0 at the bottom of the range, 1 at its top;
 *  - `below` and `above`: what stands in the way, the nearest of every sort: { level, zone: { bottom, top, block }, day, round }, prices or null;
 *  - `rsi` and `body`, the last candle in average ones, for those who ask about indicators too.
 */
export function readFrame(chart, { periodS, name }) {
  const last = chart.n - 1, { t, o, c, atr, rsi, structure, days } = chart, price = c[last], range = atr[last];
  const slow = chart.ema(50)[last], slower = chart.ema(200)[last], top = chart.top(RANGE)[last], bottom = chart.bottom(RANGE)[last];
  const levels = strongestLevels(chart), step = roundStep(chart, last);
  const zones = [...openZones(chart, chart.blocks.zones).map(zone => ({ ...zone, block: true })), ...openZones(chart, chart.gaps.zones).map(zone => ({ ...zone, block: false }))];
  const side = way => {
    const beyond = [days.high[last], days.low[last]].filter(level => way * (level - price) > 0).sort((a, b) => way * (a - b));
    const near = zones.filter(zone => zone.side === -way).sort((a, b) => way * (edge(a, way) - edge(b, way)))[0];
    return {
      level: levels.find(level => way * (level - price) > 0) ?? null, zone: near ? { bottom: near.bottom, top: near.top, block: near.block } : null,
      day: beyond[0] ?? null, round: (way > 0 ? Math.floor(price / step) + 1 : Math.ceil(price / step) - 1) * step,
    };
  };
  return {
    periodS, name, t: t[last], price, range, trend: structure.trend[last], average: price > slow && slow > slower ? 1 : price < slow && slow < slower ? -1 : 0,
    clear: clarity(structure.swings, price), leg: lastLeg(chart),
    broke: latest(last, i => (structure.choch[i] ? { side: structure.choch[i], turned: true } : structure.bos[i] ? { side: structure.bos[i], turned: false } : null)),
    swept: latest(last, i => (structure.sweep[i] ? { side: structure.sweep[i] } : null)),
    place: top > bottom ? (price - bottom) / (top - bottom) : 0.5, below: side(-1), above: side(1), rsi: rsi[last], body: (price - o[last]) / range,
  };
}

/** Rising tops and bottoms against falling ones, as an eye goes along the last swings. The price itself may have already gone beyond the last one. */
function clarity(swings, price) {
  let sum = 0, all = 0;
  for (const side of [1, -1]) {
    const points = swings.filter(swing => swing.side === side).slice(-SWINGS).map(swing => swing.price);
    if (points.length && side * (price - points.at(-1)) > 0) points.push(price);
    for (let i = 1; i < points.length; i++) { sum += Math.sign(points[i] - points[i - 1]); all++; }
  }
  return all ? sum / all : 0;
}

/** The impulse that broke the structure last, measured up to its furthest price. */
function lastLeg({ n, h, l, c, atr, structure: { legs } }) {
  const leg = legs.at(-1);
  if (!leg) return null;
  const { side, from, to } = leg, start = side > 0 ? l[from] : h[from];
  let end = side > 0 ? h[to] : l[to];
  for (let i = to + 1; i < n; i++) end = side > 0 ? Math.max(end, h[i]) : Math.min(end, l[i]);
  const size = Math.abs(end - start);
  return size > 0 ? { side, size: size / atr[n - 1], back: side * (end - c[n - 1]) / size } : null;
}

/** The edge of a zone that the price meets first when it goes that way. */
export const edge = ({ bottom, top }, way) => (way > 0 ? bottom : top);

function latest(last, find) {
  for (let i = last; i > Math.max(0, last - NEWS); i--) {
    const found = find(i);
    if (found) return { ...found, ago: last - i };
  }
  return null;
}

/** Zones the price has not come back to yet. */
function openZones({ n, h, l }, zones) {
  const open = [];
  let top = -Infinity, bottom = Infinity; // of all candles after the zone
  for (let k = zones.length - 1, i = n - 1; k >= 0 && n - 1 - zones[k].known <= ZONE_AGE; k--) {
    for (; i > zones[k].known; i--) { top = Math.max(top, h[i]); bottom = Math.min(bottom, l[i]); }
    if (zones[k].side > 0 ? bottom > zones[k].top : top < zones[k].bottom) open.push(zones[k]);
  }
  return open;
}
