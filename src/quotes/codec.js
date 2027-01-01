// Compact lossless storage: about 3 bytes per tick instead of about 60 in the server's JSON, and 5-9 bytes per candle.
// Times and prices are stored as differences from the previous ones, as variable-length integers.

const VERSION = 1;

/** @param {[number, number][]} ticks ordered [UTC ms, price] @returns {Uint8Array} */
export function encodeTicks(ticks) {
  const decimals = ticks.reduce((max, [, price]) => Math.max(max, decimalsOf(price)), 0);
  const scale = 10 ** decimals;
  const bytes = [VERSION, decimals];
  writeVarint(bytes, ticks.length);
  let prevTime = 0, prevPrice = 0;
  for (const [t, price] of ticks) {
    const units = Math.round(price * scale);
    writeVarint(bytes, t - prevTime);
    writeVarint(bytes, zigzag(units - prevPrice));
    prevTime = t;
    prevPrice = units;
  }
  return Uint8Array.from(bytes);
}

/** @param {Uint8Array} bytes @returns {[number, number][]} */
export function decodeTicks(bytes) {
  if (bytes[0] !== VERSION) throw new Error(`Невідома версія архіву тіків: ${bytes[0]}`);
  const scale = 10 ** bytes[1];
  const reader = { bytes, i: 2 };
  const ticks = [];
  let t = 0, units = 0;
  for (let left = readVarint(reader); left > 0; left--) {
    t += readVarint(reader);
    units += unzigzag(readVarint(reader));
    ticks.push([t, units / scale]);
  }
  return ticks;
}

/** @param {{ t: number, o: number, h: number, l: number, c: number }[]} candles ordered @returns {Uint8Array} */
export function encodeCandles(candles) {
  const decimals = candles.reduce((max, { o, h, l, c }) => Math.max(max, decimalsOf(o), decimalsOf(h), decimalsOf(l), decimalsOf(c)), 0);
  const units = price => Math.round(price * 10 ** decimals);
  const bytes = [VERSION, decimals];
  writeVarint(bytes, candles.length);
  let prevTime = 0, prevClose = 0;
  for (const candle of candles) {
    const open = units(candle.o), close = units(candle.c);
    writeVarint(bytes, (candle.t - prevTime) / 1000);
    writeVarint(bytes, zigzag(open - prevClose));
    writeVarint(bytes, zigzag(close - open));
    writeVarint(bytes, zigzag(units(candle.h) - Math.max(open, close)));
    writeVarint(bytes, zigzag(Math.min(open, close) - units(candle.l)));
    prevTime = candle.t;
    prevClose = close;
  }
  return Uint8Array.from(bytes);
}

/** @param {Uint8Array} bytes */
export function decodeCandles(bytes) {
  if (bytes[0] !== VERSION) throw new Error(`Невідома версія архіву свічок: ${bytes[0]}`);
  const scale = 10 ** bytes[1];
  const reader = { bytes, i: 2 };
  const candles = [];
  let t = 0, close = 0;
  for (let left = readVarint(reader); left > 0; left--) {
    t += readVarint(reader) * 1000;
    const open = close + unzigzag(readVarint(reader));
    close = open + unzigzag(readVarint(reader));
    const high = Math.max(open, close) + unzigzag(readVarint(reader));
    const low = Math.min(open, close) - unzigzag(readVarint(reader));
    candles.push({ t, o: open / scale, h: high / scale, l: low / scale, c: close / scale });
  }
  return candles;
}

/** Digits after the point, also for tiny prices that print as 1.2e-7. */
export function decimalsOf(price) {
  const [mantissa, exponent = '0'] = String(price).split('e');
  return Math.max(0, (mantissa.split('.')[1]?.length ?? 0) - Number(exponent));
}

// Plain arithmetic instead of bit operations: times and scaled prices do not fit in 32 bits.
const zigzag = n => (n >= 0 ? n * 2 : -n * 2 - 1);
const unzigzag = n => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);

function writeVarint(bytes, n) {
  while (n >= 128) {
    bytes.push((n % 128) + 128);
    n = Math.floor(n / 128);
  }
  bytes.push(n);
}

function readVarint(reader) {
  let n = 0, factor = 1;
  for (;;) {
    const byte = reader.bytes[reader.i++];
    if (byte === undefined) throw new Error('Архів обірваний');
    n += (byte % 128) * factor;
    if (byte < 128) return n;
    factor *= 128;
  }
}
