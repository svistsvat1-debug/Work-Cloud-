const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine, patternsAt, lineAt } = require('../src/engine.js');

const mk = (rows, t0 = 0, P = 60) => rows.map(([o, h, l, c], i) => ({ t: t0 + i * P, o, h, l, c, v: 10 }));

/* випадковий ринок зі сталим зерном: відкриття = попереднє закриття, як на OTC */
function market(n, seed) {
  let x = seed, p = 1000;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  return Array.from({ length: n }, (_, i) => {
    const o = p; let h = p, l = p;
    for (let k = 0; k < 12; k++) { p += (rnd() - 0.5) * 2; h = Math.max(h, p); l = Math.min(l, p); }
    return { t: i * 60, o, h, l, c: p, v: 12 };
  });
}

/* висхідний ринок: відкат, імпульс із FVG, пробій верху */
function upWithGap() {
  const rows = []; let p = 100;
  const step = (d, w = 0.3) => { rows.push([p, Math.max(p, p + d) + w, Math.min(p, p + d) - w, p + d]); p += d; };
  for (let k = 0; k < 4; k++) { for (let i = 0; i < 5; i++) step(1); for (let i = 0; i < 4; i++) step(-0.7); }
  step(0.5); step(4, 0.2); step(1.2, 0.1); step(1); step(0.8);
  return mk(rows);
}

test('FVG: зона між максимумом 1-ї та мінімумом 3-ї свічки', () => {
  const cs = upWithGap(), e = new Engine();
  cs.forEach((c) => e.push(c));
  const z = e.zones.filter((q) => q.kind === 'FVG' && q.dir === 1 && q.dead === null).pop();
  assert.ok(z, 'має бути жива бичача FVG');
  const i = z.i0;
  assert.equal(z.bot, cs[i - 1].h);
  assert.equal(z.top, cs[i + 1].l);
});

test('правило користувача: рух вгору, FVG, повернення до зони = сигнал ВВЕРХ рівно на дотику', () => {
  const e = new Engine();
  upWithGap().forEach((c) => e.push(c));
  const z = e.zones.filter((q) => q.kind === 'FVG' && q.dir === 1 && q.touched === null).sort((a, b) => b.top - a.top)[0];
  assert.equal(e.dir, 1);
  assert.equal(e.tick(z.top + 0.05, 5000), null, 'до дотику сигналу немає');
  const s = e.tick(z.top - 0.01, 5001);
  assert.ok(s); assert.equal(s.dir, 1); assert.equal(s.t, 5001); assert.equal(s.zone, z);
  assert.equal(e.tick(z.top - 0.02, 5002), null, 'повторного сигналу від тієї ж зони немає');
});

test('дзеркально: спадний ринок дає сигнал ВНИЗ', () => {
  const e = new Engine();
  upWithGap().forEach((c) => e.push({ ...c, o: 200 - c.o, c: 200 - c.c, h: 200 - c.l, l: 200 - c.h }));
  const z = e.zones.filter((q) => q.kind === 'FVG' && q.dir === -1 && q.touched === null).sort((a, b) => a.bot - b.bot)[0];
  const s = e.tick(z.bot + 0.01, 1);
  assert.ok(s); assert.equal(s.dir, -1);
});

test('сигнал із тика не дублюється, коли та сама свічка закривається', () => {
  const e = new Engine(), cs = upWithGap();
  cs.forEach((c) => e.push(c));
  const z = e.zones.filter((q) => q.kind === 'FVG' && q.dir === 1 && q.touched === null).sort((a, b) => b.top - a.top)[0];
  e.tick(z.top - 0.01, 1);
  const n = e.signals.length, p = cs[cs.length - 1].c;
  e.push({ t: 9999, o: p, h: p, l: z.top - 0.02, c: z.top + 0.1, v: 5 });
  assert.equal(e.signals.length, n);
});

test('FVG, яку ціна повністю перекрила, зникає', () => {
  const e = new Engine(), cs = upWithGap();
  cs.forEach((c) => e.push(c));
  const z = e.zones.filter((q) => q.kind === 'FVG' && q.dir === 1 && q.dead === null).pop(), p = cs[cs.length - 1].c;
  e.push({ t: 9999, o: p, h: p, l: z.bot - 0.1, c: z.bot + 0.2, v: 5 });
  assert.notEqual(z.dead, null);
});

test('розмітка не перемальовується: минулі сигнали, зони та пробої не змінюються від нових свічок', () => {
  for (const seed of [7, 42, 2027]) {
    const cs = market(600, seed), full = new Engine(), part = new Engine();
    const snap = (e, k) => JSON.stringify([
      e.signals.filter((s) => s.i < k).map((s) => [s.i, s.dir, s.price, s.power]),
      e.zones.filter((z) => z.at < k && z.at > k - 50).map((z) => [z.kind, z.dir, z.top, z.bot, z.at]),
      e.breaks.filter((b) => b.i < k).map((b) => [b.i, b.type, b.dir]),
    ]);
    cs.slice(0, 400).forEach((c) => part.push(c));
    cs.slice(0, 430).forEach((c) => full.push(c));
    assert.ok(part.signals.length > 5);
    assert.equal(snap(full, 400), snap(part, 400));
  }
});

test('зона не дає сигналу на свічці, на якій сама утворилась', () => {
  const e = new Engine();
  market(1500, 5).forEach((c) => e.push(c));
  assert.ok(e.signals.length > 20);
  for (const s of e.signals) assert.ok(s.i > s.zone.at);
});

test('свічкові патерни', () => {
  const flat = [[100, 100.6, 99.4, 100.1], [100.1, 100.7, 99.5, 100]];
  const fall = [[104, 104.2, 102.8, 103], [103, 103.2, 101.8, 102], [102, 102.2, 100.8, 101], [101, 101.2, 99.8, 100]];
  const rise = fall.map(([o, h, l, c]) => [200 - o, 200 - l, 200 - h, 200 - c]);
  const has = (rows, name) => { const cs = mk(rows); const r = patternsAt(cs, cs.length - 1, 1.2).map((p) => p.name); assert.ok(r.includes(name), `${name}: ${r}`); };
  has([...fall, [100, 100.15, 98.2, 100.1]].map((r, i, a) => (i === a.length - 1 ? [100, 100.35, 98, 100.3] : r)), 'Молот');
  has([...rise, [100, 102, 99.9, 99.7]].map((r, i, a) => (i === a.length - 1 ? [100, 102, 99.65, 99.7] : r)), 'Падающая звезда');
  has([...fall, [100, 101.6, 99.8, 101.5]], 'Бычье поглощение');
  has([...rise, [100, 100.2, 98.4, 98.5]], 'Медвежье поглощение');
  has([...fall, [100, 100.1, 98.4, 98.5], [98.5, 98.75, 98.25, 98.65], [98.65, 99.9, 98.55, 99.8]], 'Утренняя звезда');
  has([...rise, [100, 101.6, 99.9, 101.5], [101.5, 101.75, 101.25, 101.35], [101.35, 101.45, 100.1, 100.2]], 'Вечерняя звезда');
  has([...flat, [100, 101.1, 99.9, 101], [101, 102.1, 100.9, 102], [102, 103.1, 101.9, 103]], 'Три белых солдата');
  has([...flat, [100, 100.1, 98.9, 99], [99, 99.1, 97.9, 98], [98, 98.1, 96.9, 97]], 'Три чёрные вороны');
  has([[99.5, 100.4, 99.3, 100.2], [100.2, 100.4, 99.4, 99.6], [99.6, 100.1, 99.1, 99.63]], 'Доджи');
});

test('швидкість: тик обробляється швидше за 1 мс', () => {
  const e = new Engine();
  market(1000, 9).forEach((c) => e.push(c));
  const p = e.c[e.last].c, t = process.hrtime.bigint();
  for (let k = 0; k < 1000; k++) { e.tick(p, k); e.forming({ t: 1, o: p, h: p + 1, l: p - 1, c: p + 0.5, v: 3 }); }
  const ms = Number(process.hrtime.bigint() - t) / 1e6 / 1000;
  assert.ok(ms < 1, `${ms} мс`);
});

test('підтримка та опір: лише рівні, яких тіні торкнулись двічі або більше', () => {
  let seen = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const e = new Engine(), cs = market(120, seed);
    cs.forEach((c) => e.push(c));
    const price = cs[cs.length - 1].c, a = e.atrNow(), { support: s, resistance: r } = e.supportResistance(price);
    for (const [z, k] of [[s, -1], [r, 1]]) {
      if (!z) continue;
      seen++;
      assert.ok((z.p - price) * k > 0, 'рівень з правильного боку');
      assert.ok(z.tips.length >= 2, 'мінімум два дотики');
      for (const t of z.tips) assert.ok(t.p === (t.k > 0 ? cs[t.i].h : cs[t.i].l) && t.p >= z.lo - 1e-9 && t.p <= z.hi + 1e-9, 'кінчик тіні лежить у зоні');
      assert.ok(z.tips.some((t) => Math.abs(t.p - z.lo) < 1e-9 || Math.abs(t.p - z.hi) < 1e-9), 'край зони рівно на кінчику тіні');
      assert.ok(z.hi - z.lo <= 0.31 * a);
    }
  }
  assert.ok(seen > 20);
});

test('канал: обидві межі точно на тінях, по 2+ дотики, і свічки за них не вилазять', () => {
  let seen = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const e = new Engine(), cs = market(120, seed);
    cs.forEach((c) => e.push(c));
    const ch = e.channel, n = cs.length, tol = 0.12 * e.atrNow() + 1e-9;
    if (!ch) continue;
    seen++;
    assert.ok(ch.high || ch.low);
    for (const [l, k] of [[ch.high, 1], [ch.low, -1]]) {
      if (!l) { assert.equal(ch.dir, k > 0 ? 1 : -1, 'одна лінія: знизу в рості, зверху в падінні'); continue; }
      const tip = (j) => (k > 0 ? cs[j].h : cs[j].l);
      assert.ok(l.tips.length >= 2);
      assert.equal(l.tips.filter((t) => Math.abs(lineAt(l, t.i) - tip(t.i)) < 1e-6).length >= 2, true, 'мінімум два дотики точно в точку');
      for (const t of l.tips) assert.ok(Math.abs(lineAt(l, t.i) - tip(t.i)) <= tol);
      for (let j = l.i; j < n - 2; j++) assert.ok((tip(j) - lineAt(l, j)) * k <= tol, 'свічка за межею');
    }
  }
  assert.ok(seen > 15, `каналів: ${seen}`);
});

test('ціна на новому максимумі: опору зверху немає, нічого не вигадуємо', () => {
  const e = new Engine(), cs = market(80, 3);
  cs.forEach((c) => e.push(c));
  const top = Math.max(...cs.map((c) => c.h));
  const { support, resistance } = e.supportResistance(top + 1);
  assert.equal(resistance, null);
  assert.ok(!support || support.p < top + 1);
});
