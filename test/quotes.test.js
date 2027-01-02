import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PacketDecoder, encodeEvent } from '../src/po/protocol.js';
import { breakEvenWinRate, isTraded, payoutFor, toMarketEvent, toServerSeconds, toUtcMs } from '../src/po/market.js';
import { buildCandles, candleStart, mergeCandles } from '../src/quotes/candles.js';
import { decimalsOf, decodeCandles, decodeTicks, encodeCandles, encodeTicks } from '../src/quotes/codec.js';
import { TickSeries, findGaps } from '../src/quotes/ticks.js';
import { assetRow } from './fake-broker.js';

const recorded = JSON.parse(readFileSync(new URL('./fixtures/quotes.json', import.meta.url)));
const from = toUtcMs(recorded.start), until = toUtcMs(recorded.end);
const seriesOf = symbol => {
  const series = new TickSeries();
  series.merge(recorded.pairs[symbol].ticks.map(([time, price]) => [toUtcMs(time), price]));
  return series;
};

test('подія сервера збирається з текстового заголовка і бінарної частини', () => {
  const decoder = new PacketDecoder();
  assert.equal(decoder.decode('451-["updateStream",{"_placeholder":true,"num":0}]'), null);
  const packet = decoder.decode(new TextEncoder().encode('[["EURUSD_otc",1798826035.375,1.06158]]').buffer);
  assert.deepEqual(toMarketEvent(packet.name, packet.data), {
    kind: 'ticks', ticks: [{ symbol: 'EURUSD_otc', t: Date.UTC(2027, 0, 1, 15, 53, 55, 375), price: 1.06158 }],
  });
});

test('службові пакети розпізнаються, незнайомі нічого не ламають', () => {
  const decoder = new PacketDecoder();
  assert.deepEqual(decoder.decode('0{"pingInterval":25000}'), { type: 'open', data: { pingInterval: 25000 } });
  assert.equal(decoder.decode('2').type, 'ping');
  assert.deepEqual(decoder.decode('42["hello",{"a":1}]'), { type: 'event', name: 'hello', data: { a: 1 } });
  assert.equal(decoder.decode('9?').type, 'unknown');
  assert.equal(toMarketEvent('щось нове', {}), null);
  assert.equal(encodeEvent('changeSymbol', { asset: 'EURUSD_otc', period: 60 }), '42["changeSymbol",{"asset":"EURUSD_otc","period":60}]');
});

test('час сервера (UTC+2) переводиться в UTC без втрати мілісекунд', () => {
  const t = toUtcMs(1798826035.375);
  assert.equal(new Date(t).toISOString(), '2027-01-01T15:53:55.375Z');
  assert.equal(toServerSeconds(t), 1798826035.375);
});

test('виплати: рівень акаунта додає до базової, але не вище 92%', () => {
  const { assets: [asset] } = toMarketEvent('updateAssets', [assetRow('EURUSD_otc', 85)]);
  assert.deepEqual([asset.symbol, asset.payout, asset.otc, asset.active, asset.expiries], ['EURUSD_otc', 85, true, true, [60, 120, 180, 300, 600, 900, 1800, 2700, 3600, 7200, 10_800, 14_400]]);
  assert.equal(payoutFor(85), 85);
  assert.equal(payoutFor(85, 'guru'), 89);
  assert.equal(payoutFor(91, 'vip'), 92);
  assert.throws(() => payoutFor(85, 'король'));
  assert.equal(breakEvenWinRate(92).toFixed(3), '0.521');
});

test('години роботи: угода має встигнути відкритись і закритись, поки пара торгується', () => {
  const opens = Date.UTC(2027, 0, 4, 2, 10), closes = Date.UTC(2027, 0, 4, 20, 45), MINUTE = 60_000;
  const { assets: [always, closed, open] } = toMarketEvent('updateAssets', [assetRow('EURUSD_otc', 85), assetRow('GBPCAD', 73, { active: false, opensAt: opens }), assetRow('EURUSD', 82, { closesAt: closes })]);
  assert.deepEqual([always, closed, open].map(({ opensAt, closesAt }) => [opensAt, closesAt]), [[null, null], [opens, null], [null, closes]]);
  assert.ok(isTraded(always, 0, 1));
  assert.ok(!isTraded(closed, opens - 39 * MINUTE, opens - 38 * MINUTE) && isTraded(closed, opens, opens + MINUTE));
  assert.ok(isTraded(open, closes - MINUTE, closes) && !isTraded(open, closes - MINUTE, closes + MINUTE) && isTraded(open, closes + 4 * 60 * MINUTE, closes + 5 * 60 * MINUTE));
});

for (const symbol of Object.keys(recorded.pairs)) {
  test(`свічки з наших тіків точно такі, як у брокера: ${symbol}`, () => {
    const { closed } = buildCandles(seriesOf(symbol).between(), 60_000, { from, until });
    assert.deepEqual(closed.map(c => [c.t, c.o, c.h, c.l, c.c]), recorded.pairs[symbol].m1.map(([time, ...ohlc]) => [toUtcMs(time), ...ohlc]));
  });

  test(`архів повертає кожен тік без змін і займає близько 3 байтів на тік: ${symbol}`, () => {
    const ticks = seriesOf(symbol).between();
    const bytes = encodeTicks(ticks);
    assert.deepEqual(decodeTicks(bytes), ticks);
    assert.ok(bytes.length / ticks.length < 3.2, `${bytes.length / ticks.length} байтів на тік`);
  });
}

test('довші свічки складаються з коротших без втрат, стискаються й читаються без змін', () => {
  for (const symbol of Object.keys(recorded.pairs)) {
    const ticks = seriesOf(symbol).between();
    const candles = periodMs => buildCandles(ticks, periodMs, { from, until }).closed;
    assert.deepEqual(mergeCandles(candles(5000), 60_000), candles(60_000));
    assert.deepEqual(mergeCandles(candles(10_000), 120_000), candles(120_000));
    const bytes = encodeCandles(candles(5000));
    assert.deepEqual(decodeCandles(bytes), candles(5000));
    assert.ok(bytes.length / candles(5000).length < 9, `${bytes.length / candles(5000).length} байтів на свічку`);
  }
  assert.deepEqual(decodeCandles(encodeCandles([])), []);
});

test('архів: порожній ряд, дуже малі ціни, обірвані дані', () => {
  assert.deepEqual(decodeTicks(encodeTicks([])), []);
  const tiny = [[Date.UTC(2027, 0, 1), 1.2e-7], [Date.UTC(2027, 0, 1, 0, 0, 1), 0.000013555]];
  assert.equal(decimalsOf(1.2e-7), 8);
  assert.deepEqual(decodeTicks(encodeTicks(tiny)), tiny);
  assert.throws(() => decodeTicks(encodeTicks(tiny).slice(0, -1)));
});

test('незавершена або неповна свічка ніколи не вважається закритою', () => {
  const ticks = seriesOf('EURUSD_otc').between();
  const minute = 60_000;
  const result = buildCandles(ticks, minute, { from: from + 1, until: until - 1 });
  assert.deepEqual(result.closed.map(c => c.t), [from + minute, from + 2 * minute]); // the first lost its opening, the last is 1 ms short
  assert.equal(result.forming.t, until); // ticks of the next minute are already here
});

test('4-годинні та денні свічки відкриваються за часом сервера, решта за UTC', () => {
  const t = Date.UTC(2027, 0, 1, 15, 53, 55);
  const open = hours => new Date(candleStart(t, hours * 3_600_000)).toISOString().slice(0, 16);
  assert.equal(open(1), '2027-01-01T15:00');
  assert.equal(open(4), '2027-01-01T14:00');
  assert.equal(open(24), '2026-12-31T22:00');
});

test('ряд тіків: порядок за часом, без дублів, у будь-якій послідовності надходження', () => {
  const ticks = seriesOf('BTCUSD').between();
  const series = new TickSeries();
  ticks.toReversed().forEach(([t, price]) => series.add(t, price));
  assert.deepEqual(series.between(), ticks);
  assert.equal(series.add(...ticks[5]), false);
  assert.equal(series.merge(ticks.slice(3, 40)), 0);
  assert.equal(series.merge([...ticks.slice(-3), [ticks.at(-1)[0] + 500, 1]]), 1);
  assert.deepEqual(series.last, [ticks.at(-1)[0] + 500, 1]);
});

test('ряд тіків забуває старе й пам\'ятає, звідки він повний', () => {
  const series = new TickSeries({ keepMs: 60_000 });
  for (let i = 0; i < 5000; i++) series.add(i * 500, 1);
  assert.ok(series.length < 1200);
  assert.equal(series.between()[0][0], series.trimmedTo);
  assert.ok(series.last[0] - series.trimmedTo >= 60_000);
});

test('пропуск у котировках видно', () => {
  const ticks = seriesOf('EURUSD_otc').between();
  assert.deepEqual(findGaps(ticks), []);
  const torn = ticks.toSpliced(100, 10);
  assert.deepEqual(findGaps(torn), [{ from: ticks[99][0], to: ticks[110][0] }]);
});
