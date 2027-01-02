// How often the price of a real pair comes back after a candle too big for its chart, see src/analysis/boomerang.js. Made by cli/study.js.
// rules, pairs: what the chance is put together from, in log-odds: the kind of the candle and the part of the day, how much
// bigger than necessary it was, the pair. results, series: wins and losses between 08:00 and 20:45 UTC, for the texts;
// series: of the first, second, … option of a row of doubled stakes, each on the next boomerang or on the same pair at once.
export const BOOMERANG = {
  from: 1607029200000,
  until: 1798837200000,
  rules: {
    hour: { night: 0.258, morning: 0.604, day: 0.416, evening: 0.542, size: 0.365 },
    row: { night: 0.265, morning: 0.434, day: 0.365, evening: 0.214, size: 0.131 },
  },
  pairs: {
    AUDCAD: 0.028,
    AUDCHF: -0.046,
    AUDJPY: 0.027,
    AUDUSD: -0.031,
    CADCHF: 0.009,
    CADJPY: 0.004,
    CHFJPY: 0.054,
    EURCHF: 0.057,
    EURGBP: 0.071,
    EURJPY: -0.028,
    EURUSD: -0.005,
    GBPAUD: -0.02,
    GBPCAD: 0.071,
    GBPCHF: -0.033,
    GBPJPY: -0.022,
    GBPUSD: 0.018,
    USDCAD: -0.055,
    USDCHF: -0.064,
    USDJPY: -0.034,
  },
  results: {
    hour: [2154, 1185],
    row: [1085, 727],
  },
  series: {
    next: [[1095, 689], [422, 267], [156, 111], [63, 48], [29, 19], [11, 8]],
    same: [[3289, 1932], [1084, 843], [481, 361], [185, 176], [94, 81], [44, 37]],
  },
};
