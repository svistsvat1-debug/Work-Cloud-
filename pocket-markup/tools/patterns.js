// Який відсоток патернів відпрацьовує на реальному форексі: звідси список TOP у src/patterns.js.
// node tools/patterns.js таймфрейм_хв файл1.f64 [файл2.f64 …]
// Файл: Float64 [час, o, h, l, c] хвилинних свічок. Вхід на відкритті наступної свічки, угода на 1 та 2 свічки, нічиї не рахуються.
const fs = require('fs');
const { LIST, TOP, patternsAt } = require('../src/patterns.js');
const [, , tf, ...files] = process.argv, P = tf * 60, R = {};
for (const f of files) {
  const buf = fs.readFileSync(f), a = new Float64Array(buf.buffer, buf.byteOffset, buf.length / 8), c = [];
  let q = null, atr = 0;
  for (let i = 0; i < a.length; i += 5) {
    const o = Math.floor(a[i] / P) * P;
    if (!q || q.t !== o) { if (q) c.push(q); q = { t: o, o: a[i + 1], h: a[i + 2], l: a[i + 3], c: a[i + 4] }; }
    else { q.h = Math.max(q.h, a[i + 2]); q.l = Math.min(q.l, a[i + 3]); q.c = a[i + 4]; }
  }
  for (let i = 1; i < c.length - 2; i++) {
    atr += (Math.max(c[i].h, c[i - 1].c) - Math.min(c[i].l, c[i - 1].c) - atr) / Math.min(i, 14);
    if (i < 40 || c[i + 2].t - c[i].t !== 2 * P) continue;
    for (const p of patternsAt(c.slice(i - 29, i + 1), 29, atr)) {
      if (!p.ctx) continue;
      const x = R[p.id] = R[p.id] || [0, 0];
      for (const k of [1, 2]) { const d = (c[i + k].c - c[i + 1].o) * p.dir; if (d) x[d > 0 ? 0 : 1]++; }
    }
  }
}
for (const [id, [w, l]] of Object.entries(R).sort((x, y) => y[1][0] / (y[1][0] + y[1][1]) - x[1][0] / (x[1][0] + x[1][1])))
  console.log(TOP.has(id) ? '*' : ' ', id.padEnd(18), `${((100 * w) / (w + l)).toFixed(1)}%`, `угод ${w + l}`, LIST.find((d) => d.id === id).names.filter(Boolean).join(' / '));
