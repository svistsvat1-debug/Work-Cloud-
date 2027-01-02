// The chart that comes with a signal: candles, averages, levels, the entry and the time until the option closes.
// Drawn into a PNG dot by dot, because a server has no canvas; the letters are a small bitmap font.

const WIDTH = 1000, HEIGHT = 600;
const TOP = 62, BOTTOM = 48, LEFT = 14;
const AHEAD = [3, 14]; // candles of empty space for the life of the option, at least and at most
const LETTER = 6; // dots between two letters of size 1, whose height is 7
const ARROW = 78;
const DAY = 86_400_000;

const INKS = {
  paper: 0x131722, future: 0x1d2435, grid: 0x2a3247, text: 0xe6e9f0, faint: 0x8b95ad, up: 0x26be6e, down: 0xf04b5a,
  slow: 0x5b8def, slower: 0x9a78d8, level: 0x7f8db0, real: 0xf0be46,
};
const INDEX = Object.fromEntries(Object.keys(INKS).map((name, i) => [name, i]));

/** Seven rows of five dots for every sign, each row is a digit of base 32. */
const FONT = {
  0: 'EHJLPHE', 1: '4C4444E', 2: 'EH1248V', 3: 'V2421HE', 4: '26AIV22', 5: 'VGU11HE', 6: '68GUHHE', 7: 'V124888', 8: 'EHHEHHE', 9: 'EHHF12C',
  A: 'EHHVHHH', B: 'UHHUHHU', C: 'EHGGGHE', D: 'SIHHHIS', E: 'VGGUGGV', F: 'VGGUGGG', G: 'EHGNHHF', H: 'HHHVHHH', I: 'E44444E', J: '72222IC',
  K: 'HIKOKIH', L: 'GGGGGGV', M: 'HRLLHHH', N: 'HHPLJHH', O: 'EHHHHHE', P: 'UHHUGGG', Q: 'EHHHLID', R: 'UHHUKIH', S: 'FGGE11U', T: 'V444444',
  U: 'HHHHHHE', V: 'HHHHHA4', W: 'HHHLLLA', X: 'HHA4AHH', Y: 'HHHA444', Z: 'V1248GV', '.': '00000CC', ':': '0CC0CC0', '/': '01248G0',
  '-': '000V000', '+': '044V440', '%': 'OP248J3', '&': 'CIK8LID', '\'': '4480000',
};

class Canvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.dots = new Uint8Array(width * height);
  }

  rect(x, y, width, height, ink) {
    const from = Math.max(0, Math.round(x)), to = Math.min(this.width, Math.round(x + width));
    for (let row = Math.max(0, Math.round(y)); row < Math.min(this.height, Math.round(y + height)); row++) {
      if (to > from) this.dots.fill(INDEX[ink], row * this.width + from, row * this.width + to);
    }
  }

  line(x1, y1, x2, y2, ink) {
    const steps = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1));
    for (let i = 0; i <= steps; i++) this.rect(x1 + (x2 - x1) * i / steps - 1, y1 + (y2 - y1) * i / steps - 1, 2, 2, ink);
  }

  dashes(x1, x2, y, ink) {
    for (let x = x1; x < x2; x += 16) this.rect(x, y - 1, Math.min(9, x2 - x), 2, ink);
  }

  text(x, y, text, ink, size) {
    [...text].forEach((sign, i) => [...FONT[sign] ?? ''].forEach((row, j) => {
      for (let bit = 0; bit < 5; bit++) if (parseInt(row, 32) >> (4 - bit) & 1) this.rect(x + (i * LETTER + bit) * size, y + j * size, size, size, ink);
    }));
  }

  arrow(x, y, side, ink) {
    const head = 26;
    this.rect(x - 5, side > 0 ? y - ARROW + head : y, 10, ARROW - head, ink);
    for (let i = 0; i < head; i++) this.rect(x - i * 0.75, side > 0 ? y - ARROW + i : y + ARROW - i, i * 1.5 + 1, 1, ink);
  }

  async png() {
    const rows = new Uint8Array((this.width + 1) * this.height); // every row begins with the number of its filter: 0, none
    for (let y = 0; y < this.height; y++) rows.set(this.dots.subarray(y * this.width, (y + 1) * this.width), y * (this.width + 1) + 1);
    const packed = await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, this.width);
    view.setUint32(4, this.height);
    header.set([8, 3], 8); // eight bits a dot, each is a number in the palette
    const palette = Uint8Array.from(Object.values(INKS).flatMap(ink => [ink >> 16, ink >> 8 & 255, ink & 255]));
    const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', header), chunk('PLTE', palette), chunk('IDAT', new Uint8Array(packed)), chunk('IEND', new Uint8Array(0))];
    const out = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
    parts.reduce((at, part) => { out.set(part, at); return at + part.length; }, 0);
    return out;
  }
}

function chunk(type, data) {
  const out = new Uint8Array(data.length + 12), view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set([...type].map(letter => letter.charCodeAt(0)), 4);
  out.set(data, 8);
  view.setUint32(data.length + 8, checksum(out.subarray(4, data.length + 8)));
  return out;
}

/** CRC-32, which every part of a PNG must end with. */
function checksum(bytes) {
  let sum = -1;
  for (const byte of bytes) {
    sum ^= byte;
    for (let bit = 0; bit < 8; bit++) sum = sum >>> 1 ^ (sum & 1 ? 0xedb88320 : 0);
  }
  return ~sum >>> 0;
}

/** 1, 2 or 5 with zeros: the step between the lines of the grid, about `lines` of them on the whole height. */
function niceStep(range, lines) {
  const rough = range / lines, ten = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].find(x => x * ten >= rough) * ten;
}

/** Where a moment is on the chart, in candles from the left edge. */
function placeOf(moment, candles, step) {
  const i = Math.max(0, candles.findLastIndex(({ t }) => t <= moment));
  return i + Math.min(1, Math.max(0, (moment - candles[i].t) / step));
}

/**
 * @param {object} chart see Analyst.chart(): { periodS, candles, slow, slower, levels }
 * @param {{ title: string, digits: number, side?: 1 | -1, entry?: number, expiry?: number, opened?: number | null, real?: number | null, clock: (t: number) => string, day: (t: number) => string }} about
 *   expiry: seconds; opened: when the option was opened, null for right now; real: the price of the same pair on the real market, for a return;
 *   clock and day: the time as the owner sees it
 * @returns {Promise<Uint8Array>} PNG
 */
export function drawChart({ periodS, candles, slow, slower, levels }, { title, digits, side = 0, entry = null, expiry = 0, opened = null, real = null, clock, day }) {
  const canvas = new Canvas(WIDTH, HEIGHT);
  const prices = [...candles.flatMap(({ h, l }) => [h, l]), ...[entry, real].filter(Number.isFinite)];
  const margin = (Math.max(...prices) - Math.min(...prices) || prices[0] * 1e-4) * 0.07;
  let high = Math.max(...prices) + margin, low = Math.min(...prices) - margin;
  const show = price => price.toFixed(digits);
  const right = WIDTH - show(high).length * LETTER * 3 - 22, bottom = HEIGHT - BOTTOM;
  const room = (ARROW + 20) / (bottom - TOP); // the arrow must fit in between the entry and the edge
  if (side > 0) high = Math.max(high, (entry - room * low) / (1 - room));
  if (side < 0) low = Math.min(low, (entry - room * high) / (1 - room));
  const life = expiry / periodS, begins = opened === null ? candles.length : placeOf(opened, candles, periodS * 1000); // in candles
  const ahead = side ? Math.min(AHEAD[1], Math.max(opened === null ? AHEAD[0] : 1, Math.ceil(begins + life - candles.length))) : 1;
  const step = (right - LEFT) / (candles.length + ahead), body = Math.max(2, Math.floor(step * 0.66));
  const x = i => LEFT + (i + 0.5) * step;
  const y = price => TOP + (high - price) / (high - low) * (bottom - TOP);
  const width = Math.min(candles.length + ahead - begins, life) * step, from = LEFT + begins * step;

  if (side) canvas.rect(from, TOP, width, bottom - TOP, 'future');
  const grid = niceStep(high - low, 6);
  const taken = [entry, real].filter(Number.isFinite).map(y); // their labels must not be written over
  for (let price = Math.ceil(low / grid) * grid; price < high; price += grid) {
    canvas.rect(LEFT, y(price), right - LEFT, 1, 'grid');
    if (taken.every(other => Math.abs(other - y(price)) > 26)) canvas.text(right + 12, y(price) - 10, show(price), 'faint', 3);
  }
  const every = [5, 10, 15, 30, 60, 120, 240, 360, 720, 1440, 4320].find(minutes => minutes * 60 / periodS * step > 150) * 60_000;
  for (let i = 1, free = 60; i < candles.length; i++) { // the first candle of every such stretch; a closed market makes some of them short
    const { t } = candles[i];
    if (Math.floor(t / every) === Math.floor(candles[i - 1].t / every) || x(i) < free || x(i) > right - 50) continue;
    canvas.rect(x(i), TOP, 1, bottom - TOP, 'grid');
    canvas.text(x(i) - 2.5 * LETTER * 3, bottom + 14, (every < DAY ? clock : day)(t), 'faint', 3);
    free = x(i) + 120;
  }
  for (const price of levels) if (y(price) > TOP && y(price) < bottom) canvas.rect(LEFT, y(price) - 1, right - LEFT, 2, 'level');
  for (const [average, ink] of [[slower, 'slower'], [slow, 'slow']]) {
    for (let i = 1; i < candles.length; i++) {
      const [a, b] = [average[i - 1], average[i]].map(y);
      if ([a, b].every(at => at > TOP && at < bottom)) canvas.line(x(i - 1), a, x(i), b, ink);
    }
  }
  candles.forEach(({ o, h, l, c }, i) => {
    const ink = c >= o ? 'up' : 'down';
    canvas.rect(x(i) - 1, y(h), 2, y(l) - y(h), ink);
    canvas.rect(x(i) - body / 2, y(Math.max(o, c)), body, Math.max(2, Math.abs(y(o) - y(c))), ink);
  });
  const tag = (price, ink) => {
    canvas.dashes(LEFT, right, y(price), ink);
    canvas.rect(right + 4, y(price) - 16, WIDTH - right - 4, 32, ink);
    canvas.text(right + 12, y(price) - 10, show(price), 'paper', 3);
  };
  if (Number.isFinite(real)) tag(real, 'real');
  if (Number.isFinite(entry)) tag(entry, side < 0 ? 'down' : side > 0 ? 'up' : 'text');
  if (side) canvas.arrow(Math.min(right - 24, opened === null ? from + ahead * step / 2 : from), y(entry) - side * 12, side, side > 0 ? 'up' : 'down');
  canvas.text(LEFT + 2, 18, title.toUpperCase(), 'text', 4);
  return canvas.png();
}
