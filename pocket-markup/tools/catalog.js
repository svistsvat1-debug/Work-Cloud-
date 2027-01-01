// Каталог патернів картинкою: node tools/catalog.js > catalog.html. Малюнки — ті самі приклади, що перевіряє npm test.
const { LIST, patternsAt } = require('../src/patterns.js');
const { candles } = require('../test/pattern-examples.js');

const card = (d, dir) => {
  const cs = candles(d.id, dir).slice(-(d.exN + 6)), p = patternsAt(candles(d.id, dir), candles(d.id, dir).length - 1, 1).find((q) => q.id === d.id && q.dir === dir);
  const hi = Math.max(...cs.map((c) => c.h)), lo = Math.min(...cs.map((c) => c.l)), W = 200, H = 120, s = Math.min(15, (W - 20) / cs.length), x0 = (W - s * cs.length) / 2, k = Math.min(30, (H - 16) / (hi - lo)), y = (v) => H / 2 + ((hi + lo) / 2 - v) * k;
  const bar = cs.map((c, i) => { const x = x0 + i * s + s / 2, col = c.c >= c.o ? '#47b83b' : '#ff4426', t = y(Math.max(c.o, c.c)), b = y(Math.min(c.o, c.c)); return `<path d="M${x} ${y(c.h)}V${y(c.l)}" stroke="${col}"/><rect x="${x - s * 0.36}" y="${t}" width="${s * 0.72}" height="${Math.max(1.4, b - t)}" fill="${col}"/>`; }).join('');
  const box = cs.slice(-p.n), t = y(Math.max(...box.map((c) => Math.max(c.o, c.c)))) - 3, b = y(Math.min(...box.map((c) => Math.min(c.o, c.c)))) + 3, l = x0 + (cs.length - p.n) * s;
  return `<figure><svg viewBox="0 0 ${W} ${H}">${bar}<rect x="${l - 1}" y="${t}" width="${s * p.n + 2}" height="${Math.max(7, b - t)}" rx="2" fill="none" stroke="#fff" stroke-width="1.1"/></svg><figcaption class="${dir > 0 ? 'u' : 'd'}">${p.name} ${dir > 0 ? '↑' : '↓'}${d.gap ? '<i>потрібен розрив ціни</i>' : ''}</figcaption></figure>`;
};
const seen = new Set(), defs = LIST.filter((d) => !seen.has(d.id) && seen.add(d.id)).map((d) => Object.assign({ exN: require('../test/pattern-examples.js').ex[d.id].length - 1 }, d));
const groups = [['1 свічка', 1, 1], ['2 свічки', 2, 2], ['3 свічки', 3, 3], ['4 і більше свічок', 4, 99]];
const only = process.argv[2] ? [groups[+process.argv[2] - 1]] : groups;
process.stdout.write(`<!doctype html><meta charset="utf-8"><title>Каталог патернів</title><style>body{margin:0;background:#171b28;color:#fff;font:600 13px -apple-system,"Noto Sans",sans-serif;padding:14px;width:812px}h2{font-size:20px;margin:8px 4px 12px}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}figure{margin:0;background:#1f2536;border-radius:10px;padding:6px 6px 9px;text-align:center}svg{display:block;width:100%}.u{color:#2fd18a}.d{color:#ff5f6d}i{display:block;font:400 11px -apple-system,"Noto Sans",sans-serif;color:#94a3ba;margin-top:2px}</style>${only.map(([t, a, b]) => `<h2>${t}</h2><div class="g">${defs.filter((d) => d.exN >= a && d.exN <= b).flatMap((d) => [1, -1].filter((k) => d.names[k > 0 ? 0 : 1]).map((k) => card(d, k))).join('')}</div>`).join('')}`);
