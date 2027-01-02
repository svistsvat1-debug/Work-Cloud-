// The setups the bot knows. Each one reads closed candles and answers for every candle: 1 the price should go up,
// -1 it should go down, 0 nothing to say. The rules in words, their sources and how they really performed
// on the quotes of Pocket Option are in the knowledge base (src/knowledge).

import { CANDLES } from './setups/candles.js';
import { FIGURES } from './setups/figures.js';
import { INDICATORS } from './setups/indicators.js';
import { LEVELS } from './setups/levels.js';
import { OSCILLATORS } from './setups/oscillators.js';
import { PRICE_ACTION } from './setups/price-action.js';
import { SESSIONS } from './setups/sessions.js';
import { SMART_MONEY } from './setups/smart-money.js';
import { TREND } from './setups/trend.js';
import { VOLATILITY } from './setups/volatility.js';
import { YOUTUBE } from './setups/youtube.js';

/** @type {{ id: string, family: string, find: (chart: import('./chart.js').Chart) => Int8Array }[]} family: a key of FAMILIES in src/knowledge/rules.js */
export const SETUPS = [...SMART_MONEY, ...LEVELS, ...TREND, ...OSCILLATORS, ...VOLATILITY, ...INDICATORS, ...CANDLES, ...FIGURES, ...PRICE_ACTION, ...SESSIONS, ...YOUTUBE];
