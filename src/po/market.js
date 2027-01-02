// Converts server payloads into clean market records. All times leave this file as UTC milliseconds.

const HOUR = 3_600_000;

/**
 * The server clock runs at UTC+2 all year, with no summer time. Verified against Coinbase BTC-USD minutes
 * on five dates in 2025-2026 (docs/QUOTES.md).
 */
export const SERVER_SHIFT_MS = 2 * HOUR;

/** Server seconds (with a fraction) -> UTC milliseconds. */
export const toUtcMs = serverSeconds => Math.round(serverSeconds * 1000) - SERVER_SHIFT_MS;

/** UTC milliseconds -> server seconds. */
export const toServerSeconds = utcMs => (utcMs + SERVER_SHIFT_MS) / 1000;

/** Highest payout the terminal ever shows, and the bonus each account level adds to the base payout. */
export const MAX_PAYOUT = 92;
export const LEVEL_BONUS = { beginner: 0, pro: 0, master: 2, guru: 4, vip: 6, 'vip-elite': 8 };

export function payoutFor(basePayout, level = 'beginner') {
  if (!(level in LEVEL_BONUS)) throw new Error(`Невідомий рівень акаунта: ${level}`);
  return Math.min(MAX_PAYOUT, basePayout + LEVEL_BONUS[level]);
}

/** Share of winning trades needed just to break even: 1 / (1 + payout). At 92% it is 52.1%, at 70% already 58.8%. */
export const breakEvenWinRate = payout => 1 / (1 + payout / 100);

/** One row of `updateAssets`. Positions were read from the terminal's own client code. */
function parseAsset(row) {
  return {
    id: row[0],
    symbol: row[1],
    name: row[2],
    type: row[3], // currency | cryptocurrency | commodity | stock | index
    digits: row[4],
    payout: row[5], // percent, base level
    otc: row[9] === 1,
    active: row[14] === true,
    expiries: (row[15] ?? []).map(item => item.time), // seconds
    minExpiry: row[17], // seconds
    closesAt: row[16] > 0 ? toUtcMs(row[16]) : null, // when trading ends, if it goes on now and ever ends
    opensAt: row[18] > 0 ? toUtcMs(row[18]) : null, // when it begins again, if it does not go on now
  };
}

/** Whether an option on the pair can live from one moment to another. What the broker has not told counts as open. */
export const isTraded = ({ active, opensAt, closesAt }, from, to) => (active ? !(from < closesAt && to > closesAt) : !(from < opensAt));

/**
 * Translates a decoded server event into a market event, or null when it carries no market data.
 * Kinds: ticks (live), opening (recent ticks sent after subscribing), page (requested history), assets.
 */
export function toMarketEvent(name, data) {
  switch (name) {
    case 'updateStream':
      return { kind: 'ticks', ticks: data.map(([symbol, time, price]) => ({ symbol, t: toUtcMs(time), price })) };
    case 'updateAssets':
      return { kind: 'assets', assets: data.map(parseAsset) };
    case 'updateHistoryNew':
    case 'updateHistoryNewFast':
      return { kind: 'opening', symbol: data.asset, ticks: (data.history ?? []).map(([time, price]) => [toUtcMs(time), price]) };
    case 'loadHistoryPeriodFast':
      return { kind: 'page', symbol: data.asset, index: String(data.index), rows: parsePage(data.data ?? []) };
    default:
      return null;
  }
}

/** History rows are raw ticks ({time, price}) for period 1 and candles for every longer period. */
function parsePage(rows) {
  if (!rows.length) return [];
  if ('price' in rows[0]) return rows.map(row => [toUtcMs(row.time), row.price]);
  return rows.map(row => ({ t: toUtcMs(row.time), o: row.open, h: row.high, l: row.low, c: row.close, changes: row.volume }));
}
