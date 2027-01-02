const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine, seniorOf } = require('../src/engine.js');
const { GOOD, EXTRA, SETUPS, EDGE, TIME, TOOLS, edge, Desk } = require('../src/signals.js');
const { TOP, LIST } = require('../src/patterns.js');

const ALL = GOOD.concat(SETUPS, EXTRA).map((q) => q.id);

/* випадковий ринок зі сталим зерном; зрідка трапляються різкі ривки */
function market(n, seed, P = 300, t0 = 0) {
  let x = seed, p = 1000;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  return Array.from({ length: n }, (_, i) => {
    const o = p, k = rnd() < 0.04 ? 5 : 1; let h = p, l = p;
    const drift = k > 1 ? (rnd() - 0.5) * 6 : 0;
    for (let j = 0; j < 12; j++) { p += (rnd() - 0.5) * 2 + drift; h = Math.max(h, p); l = Math.min(l, p); }
    return { t: t0 + i * P, o, h, l, c: p };
  });
}
const flat = (n, P, size = 1) => Array.from({ length: n }, (_, i) => { const d = i % 2 ? -size / 2 : size / 2; return { t: i * P, o: 100 - d / 2, h: 100 + size / 2, l: 100 - size / 2, c: 100 + d / 2 }; });
const run = (cs, P, on = ALL, opt) => { const e = new Engine(Object.assign({ senior: (seniorOf(P) || {}).P }, opt)), d = new Desk(e, P, new Set(on)); cs.forEach((c, i) => { e.push(c); d.close(i); }); return { e, d }; };

test('стратегії описані повністю: назва, правило, виміряний відсоток', () => {
  for (const q of GOOD.concat(SETUPS, EXTRA)) assert.ok(q.name && q.rule && typeof q.test === 'function', q.id);
  assert.equal(new Set(ALL).size, ALL.length);
  assert.deepEqual(Object.keys(EDGE).sort(), GOOD.concat(SETUPS).map((q) => q.id).sort());
  for (const [id, r] of Object.entries(EDGE)) for (const [tf, [pct, k]] of Object.entries(r)) {
    assert.ok(TIME[tf * 60], `${id} M${tf}`);
    assert.ok(pct > 52.1 && pct < 60, `${id} M${tf}: вище за нуль при виплаті 92%`);
    assert.ok(Number.isInteger(k) && k >= 1 && k <= 5, `${id} M${tf}: час — ціла кількість свічок`);
  }
  assert.ok(EXTRA.every((q) => q.pct > 40 && q.pct < 52.1));
});

test('ривок угору після тихого ринку: сигнал униз на закритті, час і ціна точні', () => {
  const cs = flat(60, 300), big = { t: 60 * 300, o: 100, h: 104.2, l: 99.9, c: 104 };
  const { d } = run(cs.concat(big), 300, GOOD.map((q) => q.id));
  const s = d.list[d.list.length - 1];
  assert.equal(s.i, 60); assert.equal(s.dir, -1); assert.equal(s.t, 61 * 300); assert.equal(s.exp, TIME[300]); assert.equal(s.price, 104);
  assert.ok(s.ids.includes('big3') && s.ids.includes('liq') && s.power >= 2);
});

test('дзеркальний ринок дає дзеркальні сигнали', () => {
  const cs = market(900, 5), a = run(cs, 300, GOOD.map((q) => q.id)).d.list;
  const b = run(cs.map((c) => ({ t: c.t, o: 2000 - c.o, h: 2000 - c.l, l: 2000 - c.h, c: 2000 - c.c })), 300, GOOD.map((q) => q.id)).d.list;
  assert.ok(a.length > 5);
  assert.deepEqual(b.map((s) => [s.i, -s.dir, s.ids]), a.map((s) => [s.i, s.dir, s.ids]));
});

test('сигнал бачить лише минуле: з обірваною історією він той самий', () => {
  const cs = market(700, 11), full = run(cs, 300).d.list;
  assert.ok(full.length > 20);
  for (const n of [200, 333, 512, 640]) {
    const part = run(cs.slice(0, n), 300).d.list;
    assert.deepEqual(part.map((s) => [s.i, s.dir, s.ids.join()]), full.filter((s) => s.i < n).map((s) => [s.i, s.dir, s.ids.join()]));
  }
});

test('результат: ціна через час угоди; розрив в історії не рахується', () => {
  const cs = flat(60, 60).concat({ t: 3600, o: 100, h: 104.2, l: 99.9, c: 104 });
  const tail = (from, c) => Array.from({ length: 8 }, (_, k) => ({ t: from + k * 60, o: c, h: c + 0.1, l: c - 0.1, c }));
  const res = (more) => run(cs.concat(more), 60, ['big3']).d.list.find((s) => s.i === 60);
  assert.equal(res(tail(3660, 103)).r, 1);
  assert.equal(res(tail(3660, 105)).r, -1);
  assert.equal(res(tail(3660, 104)).r, 0);
  assert.equal(res(tail(3660 + 7200, 103)).r, null);
  assert.equal(res(tail(3660, 103).slice(0, edge('big3', 60)[1] - 1)).r, null, 'угода ще триває');
});

test('одна угода за раз у той самий бік', () => {
  const { d } = run(market(1200, 3, 60), 60, GOOD.map((q) => q.id));
  for (let k = 1; k < d.list.length; k++) if (d.list[k].dir === d.list[k - 1].dir) assert.ok(d.list[k].i - d.list[k - 1].i >= d.list[k - 1].exp / 60);
});

test('стратегії сперечаються: сигналу немає', () => {
  const cs = flat(60, 300).concat({ t: 60 * 300, o: 100, h: 104.2, l: 99.9, c: 104 });
  assert.equal(run(cs, 300, ['big3']).d.list.length, 1);
  assert.equal(run(cs, 300, ['box']).d.list.pop().dir, 1);
  assert.equal(run(cs, 300, ['big3', 'box']).d.list.some((s) => s.i === 60), false);
});

test('на таймфреймах без перевірки сигналів немає', () => {
  for (const P of [5, 15, 30, 1800, 3600]) assert.equal(run(market(400, 9, P), P).d.list.length, 0);
});

test('попередження на незакритій свічці збігається з сигналом, якщо свічка так і закрилась', () => {
  const cs = market(500, 21), e = new Engine(), d = new Desk(e, 300, new Set(GOOD.map((q) => q.id)));
  let n = 0;
  cs.forEach((c, i) => { const p = d.peek(c); e.push(c); const s = d.close(i); if (s) { n++; assert.equal(p.dir, s.dir); assert.deepEqual(p.ids, s.ids); } });
  assert.ok(n > 3);
});

test('динамічна лінія: під мінімумами й над максимумами, минуле не змінюється', () => {
  const cs = market(400, 7), e = new Engine(), was = [];
  cs.forEach((c, i) => { e.push(c); was.push(JSON.stringify(e.line[i])); });
  e.line.forEach((l, i) => { assert.ok(l.lo <= cs[i].l && l.hi >= cs[i].h, `свічка ${i}`); assert.equal(JSON.stringify(l), was[i]); });
  assert.ok(e.line.filter((l, i) => l.lo === cs[i].l).length > 40, 'лінія лягає на кінчики тіней');
});

test('відбій від динамічної лінії: ціна торкнулась і відійшла щонайменше на 1,2 середньої свічки', () => {
  const cs = market(1500, 13), e = new Engine();
  cs.forEach((c) => e.push(c));
  const ok = e.bounces.filter((b) => b.ok === 1);
  assert.ok(ok.length > 20);
  for (const b of ok) {
    assert.equal(b.p, e.line[b.i - 1][b.side > 0 ? 'lo' : 'hi'], 'лінія була відома до дотику');
    assert.ok(cs.slice(b.i + 1).some((c) => ((b.side > 0 ? c.h : c.l) - b.p) * b.side >= 1.2 * b.a));
  }
});

test('ліквідність: BSL над верхом, після тіні за нього вона знята', () => {
  const cs = flat(30, 300).map((c, i) => (i === 15 ? { ...c, h: 103 } : c)), e = new Engine();
  cs.forEach((c) => e.push(c));
  const q = e.pools.find((p) => p.k === 1 && p.p === 103);
  assert.ok(q); assert.equal(q.i, 15); assert.equal(q.swept, null);
  e.push({ t: 9000, o: 100, h: 103.2, l: 99.8, c: 100.2 });
  assert.equal(q.swept, 30); assert.equal(q.back, true);
  const s = run(cs.concat(flat(40, 300).map((c, i) => ({ ...c, t: 9000 + i * 300 })), { t: 21000, o: 100.3, h: 103.2, l: 99.8, c: 100 }), 300, ['sweep']).d.list.pop();
  assert.equal(s.i, 70); assert.equal(s.dir, -1);
});

test('старший таймфрейм складається лише з повних закритих свічок', () => {
  const cs = market(205, 17, 300, 1500), e = new Engine({ senior: 3600 }); // починаємо посеред години
  cs.forEach((c) => e.push(c));
  const s = e.senior.c;
  assert.equal(s[0].t, 3600, 'обрізану першу годину пропускаємо');
  for (const q of s) {
    const m = cs.filter((c) => c.t >= q.t && c.t < q.t + 3600);
    assert.equal(m.length, 12); assert.equal(q.o, m[0].o); assert.equal(q.c, m[11].c);
    assert.equal(q.h, Math.max(...m.map((c) => c.h))); assert.equal(q.l, Math.min(...m.map((c) => c.l)));
  }
  assert.ok(s[s.length - 1].t + 3600 <= cs[cs.length - 1].t + 300);
});

test('лише сильні FVG: великі, свіжі, без дотику', () => {
  let seen = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const e = new Engine();
    for (const c of market(400, seed)) {
      e.push(c);
      for (const z of e.visibleZones(c.c, 1, 0, true)) { seen++; assert.ok(z.size >= 0.3 && z.touched === null && z.dead === null && e.last - z.i0 <= 41); }
    }
  }
  assert.ok(seen > 20);
});

test('рівень лежить між своїми дотиками', () => {
  const e = new Engine();
  for (const c of market(600, 8)) { e.push(c); for (const l of e.levels) assert.ok(l.at >= l.lo && l.at <= l.hi); }
});

test('режим «найкращі патерни» показує лише їх', () => {
  assert.ok([...TOP].every((id) => LIST.some((d) => d.id === id)));
  const e = new Engine({ top: true });
  market(1500, 4).forEach((c) => e.push(c));
  assert.ok(e.patterns.length > 10 && e.patterns.every((p) => p.top && TOP.has(p.id)));
});

test('сетапи: стрімкий прихід до опори, і опора справді є', () => {
  let n = 0;
  for (const seed of [2, 5, 9, 14, 23, 31]) {
    const cs = market(900, seed), { e, d } = run(cs, 300, SETUPS.map((q) => q.id), { top: true });
    for (const s of d.list) {
      n++;
      const a = e.atr[s.i - 1], win = cs.slice(s.i - 5, s.i + 1), two = cs.slice(s.i - 1, s.i + 1);
      const way = s.dir > 0 ? Math.max(...win.map((c) => c.h)) - Math.min(...two.map((c) => c.l)) : Math.max(...two.map((c) => c.h)) - Math.min(...win.map((c) => c.l));
      assert.ok(way >= 4 * a - 1e-9, 'пройшла щонайменше 4 середні свічки');
      assert.ok(s.ids.every((id) => SETUPS.some((q) => q.id === id)));
      assert.ok(s.tools.every((k) => TOOLS[k]));
      const need = { obfvg: ['ob', 'fvg'] };
      for (const id of s.ids) if (need[id]) assert.ok(need[id].every((k) => s.tools.includes(k)), id);
      if (s.ids.includes('cluster')) assert.ok(s.tools.filter((k) => k !== 'line' && k !== 'pattern').length >= 3);
      if (s.ids.some((id) => /Pattern/.test(id))) assert.ok(s.tools.includes('pattern'));
    }
  }
  assert.ok(n > 30, `сетапів: ${n}`);
});

test('рівень без стрімкого руху сигналу не дає', () => {
  const calm = Array.from({ length: 400 }, (_, i) => { const a = 100 + 3 * Math.sin(i / 12), b = 100 + 3 * Math.sin((i + 1) / 12); return { t: i * 300, o: a, c: b, h: Math.max(a, b) + 0.4, l: Math.min(a, b) - 0.4 }; });
  assert.equal(run(calm, 300, SETUPS.map((q) => q.id)).d.list.length, 0);
});

test('сила сигналу — скільки перевірених правил збіглось, популярні не рахуються', () => {
  for (const s of run(market(900, 5), 300).d.list) assert.equal(s.power, s.ids.filter((id) => !EXTRA.some((q) => q.id === id)).length);
});

test('сетап спирається лише на те, що видно на графіку', () => {
  let fvg = 0, level = 0;
  for (const seed of [2, 5, 9, 14, 23, 31]) {
    const cs = market(900, seed), e = new Engine({ senior: seniorOf(300).P, top: true }), d = new Desk(e, 300, new Set(SETUPS.map((q) => q.id)));
    cs.forEach((c, i) => {
      // стан до закриття свічки: саме його людина бачила на екрані
      const near = (edge) => c.l <= edge + 0.2 * (e.atr[i - 1] || 1) && c.h >= edge - 0.2 * (e.atr[i - 1] || 1);
      const fresh = e.zones.some((z) => z.kind === 'FVG' && z.dead === null && z.touched === null && i - z.at <= 40 && near(z.dir > 0 ? z.top : z.bot));
      e.push(c); const s = d.close(i);
      if (!s) return;
      const old = e.senior.zones.some((z) => z.kind === 'FVG' && z.dead === null);
      if (s.tools.includes('fvg')) { fvg++; assert.ok(fresh || old, `FVG на свічці ${i}`); }
      if (s.tools.includes('level')) { level++; assert.ok(e.levels.some((l) => l.n >= 3)); }
    });
  }
  assert.ok(fvg > 5 && level > 5, `${fvg} ${level}`);
});

test('час і відсоток сигналу — виміряні для головного правила на цьому таймфреймі; без переваги правило мовчить', () => {
  for (const P of [60, 180, 300, 900]) for (const s of run(market(900, 9).map((c) => ({ ...c, t: (c.t / 300) * P })), P).d.list) {
    const good = s.ids.filter((id) => EDGE[id]);
    for (const id of good) assert.ok(edge(id, P), `${id} не має спрацьовувати на M${P / 60}`);
    if (!good.length) { assert.equal(s.exp, TIME[P]); continue; }
    const best = Math.max(...good.map((id) => edge(id, P)[0]));
    assert.equal(s.pct, best); assert.deepEqual([s.pct, s.exp], [edge(s.ids[0], P)[0], edge(s.ids[0], P)[1] * P]);
  }
});
