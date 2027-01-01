// Compact lossless storage for raw ticks: about 3 bytes per tick instead of about 60 in the server's JSON.
// Times and prices are stored as differences from the previous tick, as variable-length integers.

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
    if (byte === undefined) throw new Error('Архів тіків обірваний');
    n += (byte % 128) * factor;
    if (byte < 128) return n;
    factor *= 128;
  }
}
