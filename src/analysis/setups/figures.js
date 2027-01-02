// Figures that the swings of a chart draw.

import { both, crosses, each, lineAt, rejects, sign, swingsOf, turnsOf, withSwings } from '../chart.js';
import { regression } from '../series.js';

export const FIGURES = [
  {
    id: 'doubleTop', family: 'figures', find: x => withSwings(x, (i, highs, lows) => {
      const figure = (peaks, [neck], side) => peaks.length > 1 && neck && neck.at < peaks[0].at && neck.at > peaks[1].at
        && Math.abs(peaks[0].price - peaks[1].price) < 0.5 * x.atr[i] && side * (peaks[0].price - neck.price) > 2 * x.atr[i] && crosses(x, i, neck.price, -side);
      return figure(highs, lows, 1) ? -1 : figure(lows, highs, -1) ? 1 : 0;
    }),
  },
  {
    id: 'headShoulders', family: 'figures', find: x => withSwings(x, (i, highs, lows) => {
      const figure = ([right, head, left], [a, b], side) => {
        if (!left || !b || !(b.at > left.at && b.at < head.at && a.at > head.at && a.at < right.at)) return false;
        const shoulders = Math.abs(right.price - left.price) < x.atr[i] && side * (head.price - Math.max(side * right.price, side * left.price) * side) > 0.7 * x.atr[i];
        return shoulders && crosses(x, i, side > 0 ? Math.min(a.price, b.price) : Math.max(a.price, b.price), -side);
      };
      return figure(highs, lows, 1) ? -1 : figure(lows, highs, -1) ? 1 : 0;
    }),
  },
  {
    id: 'triangle', family: 'figures', find: x => withSwings(x, (i, highs, lows) => {
      if (highs.length < 2 || lows.length < 2 || highs[0].price >= highs[1].price || lows[0].price <= lows[1].price) return 0;
      return crosses(x, i, highs[0].price, 1) ? 1 : crosses(x, i, lows[0].price, -1) ? -1 : 0;
    }),
  },
  {
    id: 'flag', family: 'figures', find: x => {
      let pole = null;
      return each(x, 20, i => {
        const move = x.c[i] - x.o[i - 4];
        if (Math.abs(move) > 3.5 * x.atr[i - 5]) {
          const side = sign(move);
          pole = { side, at: i, top: side > 0 ? x.h[i] : x.l[i], start: x.o[i - 4] };
          return 0;
        }
        if (!pole) return 0;
        const { side, at, top, start } = pole;
        const age = i - at, deep = side * (x.c[i] - (top + start) / 2) < 0;
        if (age > 15 || deep) { pole = null; return 0; }
        if (side * (x.c[i] - top) > 0) { pole = null; return age >= 3 ? side : 0; }
        return 0;
      });
    },
  },
  {
    // Falling wedge: both edges go down, the lower one more gently, and the price closes above the upper one.
    id: 'wedge', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      let used = null;
      return i => {
        const { highs: [b, a], lows: [d, c] } = at(i);
        if (!a || !c || b === used || !(a.price > b.price && c.price > d.price)) return false;
        const upper = (a.price - b.price) / (b.at - a.at), lower = (c.price - d.price) / (d.at - c.at);
        const out = upper > 1.2 * lower && lineAt(a, b, d.at) > d.price && x.c[i] > lineAt(a, b, i) && x.c[i - 1] <= lineAt(a, b, i - 1);
        if (out) used = b;
        return out;
      };
    }),
  },
  {
    // Rectangle: two highs on one level and two lows on another, and a close above the upper one.
    id: 'rectangle', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      return i => {
        const { highs: [b, a], lows: [d, c] } = at(i), near = 0.5 * x.atr[i];
        return a && c && Math.abs(a.price - b.price) < near && Math.abs(c.price - d.price) < near && b.price - d.price > 2 * x.atr[i]
          && crosses(x, i, Math.max(a.price, b.price), 1);
      };
    }),
  },
  {
    id: 'tripleTop', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      return i => {
        const { highs, lows: [c, b, a] } = at(i);
        if (!a || Math.max(a.price, b.price, c.price) - Math.min(a.price, b.price, c.price) > 0.8 * x.atr[i]) return false;
        const necks = highs.filter(swing => swing.at > a.at && swing.at < c.at).map(({ price }) => price), neck = Math.max(...necks);
        return necks.length > 1 && neck - c.price > 1.5 * x.atr[i] && crosses(x, i, neck, 1);
      };
    }),
  },
  {
    // 1-2-3: the lowest low of 50 candles, a high after it, a higher low, and a close above that high.
    id: 'oneTwoThree', family: 'figures', find: both(52, x => {
      const at = turnsOf(x), lowest = x.bottom(50);
      return i => {
        const { points: [three, two, one] } = at(i);
        return one?.side === -1 && three.price > one.price && x.l[one.at] <= lowest[one.at] && two.price - one.price > 1.5 * x.atr[i] && crosses(x, i, two.price, 1);
      };
    }),
  },
  {
    // Quasimodo: a low, a lower low, a higher high, and the price comes back to the first low, the left shoulder.
    id: 'quasimodo', family: 'figures', find: both(1, x => {
      const at = turnsOf(x);
      let level = null, until = 0;
      return i => {
        const { points: [high, head, neck, shoulder], fresh } = at(i);
        if (fresh && shoulder?.side === -1 && head.price < shoulder.price && high.price > neck.price) [level, until] = [shoulder.price, i + 60];
        if (level === null || i > until || x.c[i] < level - 0.5 * x.atr[i]) { level = null; return false; }
        const held = x.l[i] <= level && x.c[i] > level && x.c[i] > x.o[i];
        if (held) level = null;
        return held;
      };
    }),
  },
  {
    // Cup with a handle: two equal rims far apart, a deep round low between them, a shallow handle, and a close above the rim.
    id: 'cupHandle', family: 'figures', find: both(1, x => {
      const { swings } = x.structure, highs = [];
      let next = 0, cup = null;
      return i => {
        for (; next < swings.length && swings[next].known <= i; next++) {
          if (swings[next].side < 0) continue;
          const right = swings[next], near = 0.7 * x.atr[i];
          for (const left of highs) { // the nearest one that is not lower; what lies between them is lower than both
            if (left.price < right.price - near) continue;
            let bottom = Infinity;
            for (let k = left.at + 1; k < right.at; k++) bottom = Math.min(bottom, x.l[k]);
            if (left.price < right.price + near && right.at - left.at >= 15 && right.price - bottom > 3 * x.atr[i]) cup = { rim: Math.max(left.price, right.price), bottom, at: right.at };
            break;
          }
          highs.unshift(right);
          if (highs.length > 30) highs.pop();
        }
        if (!cup) return false;
        if (i - cup.at > 40 || x.l[i] < cup.rim - 0.5 * (cup.rim - cup.bottom)) { cup = null; return false; } // the handle is too long or too deep
        const out = crosses(x, i, cup.rim, 1);
        if (out) cup = null;
        return out;
      };
    }),
  },
  {
    // Wolfe wave: a falling wedge of five points where the fifth pokes below the line through the first and the third.
    id: 'wolfe', family: 'figures', find: both(1, x => {
      const at = turnsOf(x);
      let wave = null;
      return i => {
        const { points: [four, three, two, one], fresh } = at(i);
        if (fresh && four?.side === 1 && one && three.price < one.price && four.price < two.price && four.price > one.price) wave = { one, three, until: i + 60 };
        if (!wave || i > wave.until) return false;
        const line = lineAt(wave.one, wave.three, i);
        if (x.c[i] < line - x.atr[i]) { wave = null; return false; }
        const back = x.l[i] < line && x.c[i] > line && x.c[i] > x.o[i];
        if (back) wave = null;
        return back;
      };
    }),
  },
  {
    // Megaphone: each high is higher and each low lower than the last. The line through the lows holds the price.
    id: 'broadening', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      return i => {
        const { highs: [b, a], lows: [d, c] } = at(i);
        return a && c && b.price > a.price && d.price < c.price && b.price - d.price > 2 * x.atr[i] && rejects(x, i, lineAt(c, d, i), 0.2 * x.atr[i]) === 1;
      };
    }),
  },
  {
    // Diamond: the swings grow and then shrink again, and the price closes above the line through the last two highs.
    id: 'diamond', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      let used = null;
      return i => {
        const { highs: [c, b, a], lows: [f, e, d] } = at(i);
        if (!a || !d || c === used || !(b.price > a.price && b.price > c.price && e.price < d.price && e.price < f.price)) return false;
        const out = x.c[i] > lineAt(b, c, i) && x.c[i - 1] <= lineAt(b, c, i - 1);
        if (out) used = c;
        return out;
      };
    }),
  },
  {
    // Saucer: twenty candles fall, twenty lie flat, twenty rise, all of them without jumps.
    id: 'rounding', family: 'figures', find: both(62, x => {
      const { slope, deviation } = regression(x.c, 20), way = i => 20 * slope[i] / x.atr[i], smooth = i => deviation[i] < x.atr[i];
      const bowl = i => way(i - 40) < -1 && Math.abs(way(i - 20)) < 1 && way(i) > 1 && smooth(i - 40) && smooth(i - 20) && smooth(i);
      let was = true;
      return i => { const now = bowl(i), fresh = now && !was; was = now; return fresh; };
    }),
  },
  {
    // Pennant: after a pole of five candles the price squeezes, and then it closes above the second half of the pause.
    id: 'pennant', family: 'figures', find: both(25, x => {
      let pole = null;
      const edges = (from, to) => { let top = -Infinity, bottom = Infinity; for (let k = from; k < to; k++) { top = Math.max(top, x.h[k]); bottom = Math.min(bottom, x.l[k]); } return [top, bottom]; };
      return i => {
        const move = x.c[i] - x.o[i - 4];
        if (move > 3 * x.atr[i - 5]) { pole = { at: i, half: x.c[i] - move / 2 }; return false; }
        if (!pole || i - pole.at > 15 || x.l[i] < pole.half) { pole = null; return false; }
        if (i - pole.at < 5) return false;
        const middle = Math.ceil((pole.at + 1 + i) / 2), [top, bottom] = edges(pole.at + 1, middle), [high, low] = edges(middle, i);
        const out = high < top && low > bottom && x.c[i] > high;
        if (out) pole = null;
        return out;
      };
    }),
  },
  {
    // V: a fall of four ranges within eight candles, and half of it is taken back just as quickly.
    id: 'vTurn', family: 'figures', find: both(40, x => {
      const lowest = x.bottom(20), highest = x.top(8);
      return i => {
        for (let k = i - 1; k >= i - 8; k--) if (x.l[k] === lowest[i]) return highest[k] - x.l[k] > 4 * x.atr[i] && crosses(x, i, (highest[k] + x.l[k]) / 2, 1);
        return false;
      };
    }),
  },
  {
    // Bump and run: the price falls along a line, then breaks away from it at least twice as far as before, and closes back above the line.
    id: 'bumpAndRun', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      let line = null; // { a, b, lead, deep }: two highs, how far the price was below their line between them and after them
      return i => {
        const { highs: [b, a], fresh } = at(i);
        if (fresh > 0 && a?.price > b.price && !(line?.deep >= 2 * line?.lead)) {
          line = { a, b, lead: 0, deep: 0 };
          for (let k = a.at; k <= b.at; k++) line.lead = Math.max(line.lead, lineAt(a, b, k) - x.l[k]);
          for (let k = b.at + 1; k < i; k++) line.deep = Math.max(line.deep, lineAt(a, b, k) - x.l[k]);
        }
        if (!line) return false;
        const level = lineAt(line.a, line.b, i);
        if (x.c[i] > level) { const ran = line.deep >= 2 * line.lead; line = null; return ran; }
        line.deep = Math.max(line.deep, level - x.l[i]);
        return false;
      };
    }),
  },
  {
    // Three rising valleys: three lows, each higher than the last, and a close above every high between them.
    id: 'threeValleys', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      return i => {
        const { highs, lows: [c, b, a] } = at(i);
        if (!a || !(c.price > b.price && b.price > a.price)) return false;
        const peak = Math.max(...highs.filter(swing => swing.at > a.at).map(({ price }) => price));
        return peak > c.price + 1.5 * x.atr[i] && crosses(x, i, peak, 1);
      };
    }),
  },
  { id: 'pipeBottom', family: 'figures', find: spikes(1) },
  { id: 'hornBottom', family: 'figures', find: spikes(2) },
  {
    // Elliott: after waves 1, 2 and 3 the fourth has ended above the top of the first, and the fifth is still to come.
    id: 'elliottFourth', family: 'figures', find: both(1, x => {
      const at = turnsOf(x);
      return i => {
        const { points: [four, three, two, one, zero], fresh } = at(i);
        if (!fresh || !zero || four.side > 0 || !(two.price > zero.price && four.price > one.price)) return false;
        const back = (three.price - four.price) / (three.price - two.price);
        return three.price - two.price > one.price - zero.price && back > 0.2 && back < 0.6;
      };
    }),
  },
  {
    // Elliott: five waves down are over. The second is shorter than the first, the third not the shortest, the fourth does not reach the first.
    id: 'elliottFifth', family: 'figures', find: both(1, x => {
      const at = turnsOf(x);
      return i => {
        const { points: [five, four, three, two, one, zero], fresh } = at(i);
        return fresh && zero && five.side < 0 && five.price < three.price && three.price < one.price && two.price < zero.price && four.price < one.price
          && two.price - three.price > Math.min(zero.price - one.price, four.price - five.price);
      };
    }),
  },
  {
    // Falling channel: a line through two highs and its parallel under the lowest low between them. The lower edge holds the price.
    id: 'channelEdge', family: 'figures', find: both(1, x => {
      const at = swingsOf(x);
      let channel = null;
      return i => {
        const { highs: [b, a], fresh } = at(i);
        if (fresh > 0) {
          channel = a?.price > b.price ? { a, b, width: 0 } : null;
          for (let k = a?.at; channel && k <= b.at; k++) channel.width = Math.max(channel.width, lineAt(a, b, k) - x.l[k]);
        }
        return channel !== null && i - channel.b.at <= 60 && rejects(x, i, lineAt(channel.a, channel.b, i) - channel.width, 0.2 * x.atr[i]) === 1;
      };
    }),
  },
  {
    // Minervini's volatility contraction: in a rise each pullback is shallower than the last one, and then the price passes the last high.
    id: 'contraction', family: 'figures', find: both(52, x => {
      const at = swingsOf(x), slow = x.ema(50);
      return i => {
        const { highs: [b, a], lows: [d, c] } = at(i);
        if (!a || !c || !(a.at < c.at && c.at < b.at && b.at < d.at)) return false;
        const first = a.price - c.price, second = b.price - d.price;
        return first > 2 * x.atr[i] && second < 0.7 * first && d.price > c.price && b.price < a.price + 0.2 * first && slow[i] > slow[i - 10] && crosses(x, i, b.price, 1);
      };
    }),
  },
];

/** Two candles with long wicks down, next to each other or one apart, deeper than everything around them, and then a close above both. */
function spikes(apart) {
  return both(24, x => {
    const lowest = x.bottom(20);
    let level = NaN, at = -Infinity;
    return i => {
      const b = i - 1, a = b - apart, deep = Math.max(x.l[a], x.l[b]), free = deep + 0.25 * x.atr[i];
      if (x.l[a - 1] > free && x.l[i] > free && (apart < 2 || x.l[a + 1] > free) && Math.abs(x.l[a] - x.l[b]) < 0.3 * x.atr[i] && Math.min(x.l[a], x.l[b]) === lowest[i]) [level, at] = [Math.max(x.h[a], x.h[b]), i];
      const out = i - at <= 5 && x.c[i] > level;
      if (out) at = -Infinity;
      return out;
    };
  });
}
