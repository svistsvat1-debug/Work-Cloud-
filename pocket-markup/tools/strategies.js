// Перевірка стратегій і сетапів на реальному форексі. Правила беруться з самого сигнальника, без копій.
// node tools/strategies.js файл.f64 таймфрейм_хв рік_від рік_до результат.json
// Файл: Float64 [час, o, h, l, c] хвилинних свічок. Вхід: ціна першої хвилини після закриття свічки. Нічиї не рахуються.
// Ключ результату: «правило|час угоди у свічках», «nN|час» (N — скільки перевірених правил збіглось), «gA:B|час» (A стратегій і B сетапів).
const fs = require('fs');
const { Engine, seniorOf } = require('../src/engine.js');
const { GOOD, EXTRA, SETUPS, Desk } = require('../src/signals.js');
const [, , file, tf, y0, y1, outFile] = process.argv, P = tf * 60, K = tf <= 2 ? [1, 2, 3, 5, 10] : [1, 2, 3, 4, 6];
const buf = fs.readFileSync(file), a = new Float64Array(buf.buffer, buf.byteOffset, buf.length / 8), T0 = Date.UTC(+y0, 0, 1) / 1e3, T1 = Date.UTC(+y1, 0, 1) / 1e3;
const on = new Set(GOOD.concat(EXTRA, SETUPS).map((q) => q.id));
const R = {}, put = (k, r) => { const x = R[k] = R[k] || [0, 0]; x[r > 0 ? 0 : 1]++; };
const at = (t, from) => { let j = from; while (j < a.length && a[j] < t) j += 5; return j < a.length && a[j] - t <= 60 ? a[j + 1] : null; };
let next = 0, count = false;
const hits = Desk.prototype._hits;
Desk.prototype._hits = function (x, i, tools, all) { // підглядаємо за правилами в момент закриття свічки
  const hit = hits.call(this, x, i, tools, all), t = x.c.t + P;
  if (!count || !hit.length || x.c.t < T0 || (t % 86400) / 3600 >= 20) return hit;
  const open = at(t, next), move = open === null ? [] : K.map((k) => { const z = at(t + k * P, next); return z === null ? 0 : Math.sign(z - open); });
  const good = hit.filter((h) => !EXTRA.includes(h.q)), agree = good.length && good.every((h) => h.dir === good[0].dir);
  move.forEach((m, j) => {
    if (!m) return;
    for (const h of hit) put(`${h.q.id}|${K[j]}`, m * h.dir);
    if (!agree) return;
    const st = good.filter((h) => GOOD.includes(h.q)).length, se = good.length - st;
    put(`n${Math.min(9, good.length)}|${K[j]}`, m * good[0].dir);
    put(`g${Math.min(4, st)}:${Math.min(5, se)}|${K[j]}`, m * good[0].dir);
    put(`${st ? 'стратегія' : ''}${st && se ? '+' : ''}${se ? 'сетап' : ''}|${K[j]}`, m * good[0].dir);
  });
  return hit;
};
const cs = [], idx = []; // свічки таймфрейму та місце у файлі, де кожна закрилась
for (let i = 0; i < a.length && a[i] < T1; i += 5) {
  if (a[i] < T0 - 20 * 86400) continue;
  const o = Math.floor(a[i] / P) * P, q = cs[cs.length - 1];
  if (!q || q.t !== o) { if (q) idx.push(i); cs.push({ t: o, o: a[i + 1], h: a[i + 2], l: a[i + 3], c: a[i + 4] }); }
  else { if (a[i + 2] > q.h) q.h = a[i + 2]; if (a[i + 3] < q.l) q.l = a[i + 3]; q.c = a[i + 4]; }
}
/* шматками, як на телефоні: 800 свічок історії, далі 4000 свічок перевірки */
for (let from = 0; from < idx.length; from += 4000) {
  const e = new Engine({ senior: seniorOf(P).P, top: true }), desk = new Desk(e, P, on), start = Math.max(0, from - 800);
  for (let k = start; k < Math.min(idx.length, from + 4000); k++) { count = k >= from; next = idx[k]; e.push(cs[k]); desk.close(e.last); }
}
fs.writeFileSync(outFile, JSON.stringify({ tf: +tf, n: idx.length, R }));
