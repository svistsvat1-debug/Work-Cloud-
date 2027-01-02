// The picture of a chart: a real PNG, everything in its place, and a failure that does not touch the signal.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, inflateSync } from 'node:zlib';
import { toSeries } from '../src/analysis/series.js';
import { Chart, strongestLevels } from '../src/analysis/setups.js';
import { drawChart } from '../src/telegram/picture.js';

const MINUTE = 60_000, START = Date.UTC(2027, 0, 6, 10);
const clock = t => new Date(t).toISOString().slice(11, 16), day = t => new Date(t).toISOString().slice(5, 10);

/** A wave between 1.10 and 1.12, one turn in 40 candles. */
const wave = count => Array.from({ length: count }, (_, i) => {
  const at = x => 1.11 + 0.01 * Math.sin(x / 40 * 2 * Math.PI), [o, c] = [at(i), at(i + 1)];
  return { t: START + i * 5 * MINUTE, o, h: Math.max(o, c) + 0.0004, l: Math.min(o, c) - 0.0004, c };
});
const chartOf = candles => {
  const x = new Chart(toSeries(candles));
  return { periodS: 300, candles: candles.slice(-80), slow: x.ema(50).slice(-80), slower: x.ema(200).slice(-80), levels: strongestLevels(x) };
};

/** Reads a PNG back: { width, height, at(x, y) } where at() gives a colour. */
function read(png) {
  const view = new DataView(png.buffer, png.byteOffset, png.length), parts = {};
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  for (let at = 8; at < png.length;) {
    const size = view.getUint32(at), type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    assert.equal(view.getUint32(at + 8 + size), crc32(png.subarray(at + 4, at + 8 + size)), `контрольна сума ${type}`);
    parts[type] = png.subarray(at + 8, at + 8 + size);
    at += size + 12;
  }
  assert.ok(parts.IEND);
  const width = new DataView(parts.IHDR.buffer, parts.IHDR.byteOffset).getUint32(0), rows = inflateSync(parts.IDAT), height = rows.length / (width + 1);
  assert.equal(new DataView(parts.IHDR.buffer, parts.IHDR.byteOffset).getUint32(4), height);
  return { width, height, at: (x, y) => [...parts.PLTE.subarray(rows[y * (width + 1) + 1 + x] * 3)].slice(0, 3).map(part => part.toString(16).padStart(2, '0')).join('') };
}
const count = ({ width, height, at }, colour, from = 0) => {
  let found = 0;
  for (let y = 0; y < height; y++) for (let x = from; x < width; x++) if (at(x, y) === colour) found++;
  return found;
};
const [GREEN, RED, YELLOW, GREY] = ['26be6e', 'f04b5a', 'f0be46', '7f8db0'];

test('графік – справжня картинка PNG зі свічками, рівнями й стрілкою в бік угоди', async () => {
  const chart = chartOf(wave(400)), entry = chart.candles.at(-1).c;
  assert.equal(chart.levels.length, 2, 'хвиля розвертається на двох рівнях');
  assert.ok(Math.abs(chart.levels[0] - 1.0996) < 1e-4 && Math.abs(chart.levels[1] - 1.1204) < 1e-4);
  const up = read(await drawChart(chart, { title: 'EUR/USD  M5', digits: 5, side: 1, entry, expiry: 900, clock, day }));
  assert.deepEqual([up.width, up.height], [1000, 600]);
  for (const colour of [GREEN, RED, GREY]) assert.ok(count(up, colour) > 1000, `є ${colour}`);
  assert.equal(count(up, YELLOW), 0);
  const down = read(await drawChart(chart, { title: 'EUR/USD  M5', digits: 5, side: -1, entry, expiry: 900, clock, day }));
  assert.ok(count(up, GREEN, 840) > 2000 && count(up, RED, 840) === 0, 'угода вгору – зелена');
  assert.ok(count(down, RED, 840) > 2000 && count(down, GREEN, 840) === 0, 'угода вниз – червона');
  const top = read(await drawChart(chart, { title: 'EUR/USD  M5', digits: 5, side: 1, entry: Math.max(...chart.candles.map(({ h }) => h)), expiry: 900, clock, day }));
  for (let y = 0; y < 62; y++) for (let x = 0; x < top.width; x++) assert.notEqual(top.at(x, y), GREEN, 'стрілка вміщується навіть від найвищої ціни');
});

test('ціна на справжньому ринку видна, навіть коли вона далеко; графік без руху теж малюється', async () => {
  const chart = chartOf(wave(400));
  const back = read(await drawChart(chart, { title: 'EUR/USD OTC  H1', digits: 5, side: -1, entry: 1.11, expiry: 14_400, real: 1.02, clock, day }));
  assert.ok(count(back, YELLOW) > 2000);
  const flat = Array.from({ length: 300 }, (_, i) => ({ t: START + i * 5 * MINUTE, o: 2, h: 2, l: 2, c: 2 }));
  const still = read(await drawChart(chartOf(flat), { title: 'X', digits: 2, entry: 2, clock, day }));
  assert.ok(count(still, GREEN) > 200);
});
