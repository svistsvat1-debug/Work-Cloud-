/*
 * Сигнальник: стратегії та сетапи з чіткими правилами. Рішення тільки після закриття свічки.
 *
 * GOOD   — повернення ціни після надто різкого руху.
 * SETUPS — ціна стрімко дійшла до опори, намальованої на графіку: рівня, зони, ліквідності.
 * EXTRA  — популярні стратегії з YouTube та форумів. Правила реалізовані чесно, але переваги вони не мають.
 *          За замовчуванням вимкнені, відсоток із перевірки (M5) показано поруч.
 *
 * Відсотки рахують tools/strategies.js і tools/edge.js: реальний форекс 2020–2026, 8 валютних пар.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PMSignals = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const max = Math.max, min = Math.min, abs = Math.abs, sign = Math.sign;

  /*
   * Виміряна перевага: правило → таймфрейм у хвилинах → [відсоток вгаданих, час угоди у свічках].
   * Немає запису — на цьому таймфреймі переваги не видно, і правило там мовчить. Таблицю рахує tools/edge.js.
   */
  const EDGE = {
    run3: { 1: [54.2, 2], 2: [54.5, 3], 3: [55.4, 1], 5: [54.4, 1], 10: [56, 1], 15: [53.7, 1] },
    heat: { 1: [55.3, 3], 2: [54.8, 5], 3: [56.5, 1], 5: [55.1, 2], 10: [52.7, 1], 15: [54.3, 1] },
    big3: { 1: [55.1, 2], 2: [53.3, 1], 3: [54.7, 1], 5: [54.8, 1], 10: [52.5, 1], 15: [53.4, 1] },
    move4: { 1: [54.6, 2], 2: [54, 5], 3: [55.1, 1], 5: [53.3, 1], 10: [53.5, 1], 15: [53.2, 1] },
    band: { 1: [53.6, 2], 2: [54.1, 2], 3: [54.3, 2], 5: [54.2, 2], 10: [54.3, 1], 15: [53.4, 1] },
    liq: { 1: [53.2, 2], 2: [53.7, 3], 3: [53.8, 2], 5: [54.2, 1], 10: [54.1, 1], 15: [53.3, 1] },
    clusterBig: { 1: [53.4, 2], 2: [52.9, 1], 3: [53.3, 1], 5: [53.8, 1] },
    obfvg: { 2: [52.9, 1], 3: [55, 2], 5: [53.8, 1] },
    poolZone: { 1: [53.4, 2], 2: [53.1, 3], 3: [52.9, 1], 5: [53.7, 1] },
    cluster: { 3: [53, 1], 5: [52.8, 1] },
    levelZone: { 1: [52.8, 2], 2: [52.6, 3], 5: [52.6, 1] },
    levelPattern: { 3: [53.3, 1] },
    zonePattern: { 3: [53.2, 2], 5: [52.6, 1] },
    poolPattern: { 3: [53.1, 2], 5: [52.6, 1] },
    clusterPattern: { 3: [53.1, 2] },
  };
  const TIME = { 60: 120, 120: 240, 180: 180, 300: 300, 600: 600, 900: 900 }; // таймфрейми сигнальника; час — для популярних стратегій без власного запису
  const edge = (id, P) => (EDGE[id] && EDGE[id][P / 60]) || null;

  /*
   * x — закрита свічка та все, що відомо на її закритті:
   * s колір (1/-1), body тіло в середніх розмахах (ATR 14 до цієї свічки), run свічок одного кольору поспіль,
   * move рух за 3 свічки в ATR, z відстань від середньої 20 свічок у відхиленнях, rsi RSI(7) у бік руху, far закриття за екстремумом 50 свічок.
   */
  const GOOD = [
    { id: 'run3', name: 'Ривок із трьох', rule: '3+ свічки одного кольору, остання від 2 середніх свічок', test: (x) => (x.run >= 3 && x.body >= 2 ? -x.s : 0) },
    { id: 'heat', name: 'Перегрів', rule: 'Велика свічка від 2 середніх, RSI(7) вище 90 чи нижче 10', test: (x) => (x.body >= 2 && x.rsi > 90 ? -x.s : 0) },
    { id: 'big3', name: 'Ривок', rule: 'Тіло свічки від 3 середніх свічок', test: (x) => (x.body >= 3 ? -x.s : 0) },
    { id: 'move4', name: 'Розгін', rule: 'За 3 свічки ціна пройшла від 4 середніх свічок', test: (x) => (x.move >= 4 ? -x.s : 0) },
    { id: 'band', name: 'За смугою', rule: 'Закриття за 2,5 смуги Боллінджера, RSI(7) вище 80 чи нижче 20', test: (x) => (x.z >= 2.5 && x.rsi > 80 ? -x.s : 0) },
    { id: 'liq', name: 'Ривок за ліквідність', rule: 'Сильна свічка закрилась за максимумом чи мінімумом 50 свічок', test: (x) => (x.far && x.body >= 1.5 ? -x.s : 0) },
  ];

  const EXTRA = [
    { id: 'three', pct: 51.5, name: '3 свічки одного кольору', rule: 'Рівно 3 поспіль, вхід у протилежний бік', test: (x) => (x.run === 3 ? -x.s : 0) },
    { id: 'line', pct: 49.4, name: 'Відбій від динамічної лінії', rule: 'Тінь торкнулась лінії, свічка закрилась від неї', test: (x, e, i) => {
      const b = e.bounces[e.bounces.length - 1];
      return b && b.i === i && b.side === x.s ? x.s : 0;
    } },
    { id: 'senior', pct: 48.7, name: 'Відбій від старшого рівня', rule: 'Тінь зайшла в рівень старшого таймфрейму, закриття назад', test: (x, e) => {
      for (const l of e.senior ? e.senior.levels : []) {
        if (x.s > 0 && x.c.l <= l.hi && x.c.l >= l.lo - 0.3 * x.a && x.c.c > l.hi && x.p.c > l.hi) return 1;
        if (x.s < 0 && x.c.h >= l.lo && x.c.h <= l.hi + 0.3 * x.a && x.c.c < l.lo && x.p.c < l.lo) return -1;
      }
      return 0;
    } },
    { id: 'sweep', pct: 51, name: 'Зняття ліквідності', rule: 'Тінь зняла BSL чи SSL, свічка закрилась назад', test: (x, e, i) => {
      const q = e.pools.find((p) => p.swept === i && p.back);
      return q ? -q.k : 0;
    } },
    { id: 'zone', pct: 48.8, name: 'Ретест FVG чи ордер-блоку', rule: 'Перший дотик до зони, свічка закрилась у її бік', test: (x, e, i) => {
      const z = e.zones.find((q) => q.touched === i && q.dead === null && q.dir === x.s);
      return z ? z.dir : 0;
    } },
    { id: 'bos', pct: 47.7, name: 'Злам структури', rule: 'Закриття за останнім верхом чи низом, вхід за рухом', test: (x, e, i) => {
      const b = e.breaks[e.breaks.length - 1];
      return b && b.i === i ? b.dir : 0;
    } },
    { id: 'pattern', pct: 51.1, name: 'Патерн біля рівня', rule: 'Топ-патерн біля зони, рівня чи каналу', test: (x, e, i) => {
      const p = e.patterns[e.patterns.length - 1];
      return p && p.i === i && p.top && p.place ? p.dir : 0;
    } },
    { id: 'box', pct: 47.6, name: 'Коробка 5 свічок', rule: 'Закриття за межами попередніх 5 свічок, вхід за рухом', test: (x) => (x.out ? x.s : 0) },
  ];

  /*
   * Інструменти розмітки, що підтверджують вхід у бік d: саме ця свічка дійшла до опори. Лише те, що видно на графіку: рівні від 3 дотиків, рівні та зони старшого таймфрейму, міцні зони.
   * Для входу вгору опора знизу, для входу вниз — зверху.
   */
  const TOOLS = { pool: 'ліквідність', old: 'старший рівень', level: 'рівень', ob: 'OB', fvg: 'FVG', line: 'лінія', channel: 'канал', pattern: 'патерн' };
  function confirm(e, i, d, c) {
    const a = e.atr[i - 1], tip = d > 0 ? c.l : c.h, from = e.c[i - 1].c, out = [];
    const at = (edge) => (from - edge) * d > 0 && (tip - edge) * d <= 0.1 * a;
    const zone = (kind) => (z) => z.kind === kind && z.dir === d && z.i0 < i - 1 && (z.dead === null || z.dead === i) && e.solid(z, i) && at(d > 0 ? z.top : z.bot);
    const old = e.senior, was = e.line[i - 1], ch = e.channel, side = ch && (d > 0 ? ch.low : ch.high), p = e.patterns[e.patterns.length - 1];
    if (e.pools.some((q) => q.k === -d && (q.swept === null || q.swept === i) && (tip - q.p) * d < 0)) out.push('pool');
    if (old && old.levels.some((l) => l.n >= 2 && at(d > 0 ? l.hi : l.lo))) out.push('old');
    if (e.levels.some((l) => l.n >= 3 && at(d > 0 ? l.hi : l.lo))) out.push('level');
    for (const k of ['OB', 'FVG']) if (e.zones.some(zone(k)) || (old && old.zones.some((z) => z.kind === k && z.dir === d && z.dead === null && old.solid(z, old.last) && at(d > 0 ? z.top : z.bot)))) out.push(k.toLowerCase());
    if (was && at(d > 0 ? was.lo : was.hi)) out.push('line');
    if (side && at(side.p + side.k * (i - side.i))) out.push('channel');
    if (p && p.i === i && p.dir === d && p.top) out.push('pattern');
    return out;
  }

  /*
   * Сетапи: сигнал від самої розмітки. Ціна дійшла до опори (рівень, зона, ліквідність) і показала реакцію.
   * at — до чого дійшла саме ця свічка, near — до чого дійшла за останні 3 свічки, p — патерн у бік входу, back — свічка закрилась у бік входу.
   */
  const any = (set, ...k) => k.some((q) => set.includes(q));
  const ZONE = ['ob', 'fvg'], LEVEL = ['level', 'old'];
  const SETUPS = [
    { id: 'clusterBig', name: 'Три опори, сильна свічка', rule: 'Велика свічка влетіла одразу в три інструменти', test: (q) => q.m >= 3 && !q.back && q.body >= 1.2 },
    { id: 'obfvg', name: 'OB + FVG', rule: 'Ціна прийшла в ордер-блок і FVG одночасно', test: (q) => any(q.at, 'ob') && any(q.at, 'fvg') },
    { id: 'poolZone', name: 'Ліквідність + зона', rule: 'Зняла BSL чи SSL прямо в OB чи FVG', test: (q) => any(q.at, 'pool') && any(q.at, ...ZONE) },
    { id: 'cluster', name: 'Три опори', rule: 'Одна свічка дійшла до трьох інструментів', test: (q) => q.m >= 3 },
    { id: 'levelZone', name: 'Рівень + зона', rule: 'Рівень і OB чи FVG в одному місці', test: (q) => any(q.at, ...LEVEL) && any(q.at, ...ZONE) },
    { id: 'levelPattern', name: 'Рівень + патерн', rule: 'Дійшла до рівня й дала патерн із топ-15', test: (q) => q.p && any(q.near, ...LEVEL) },
    { id: 'zonePattern', name: 'Зона + патерн', rule: 'Дійшла до OB чи FVG і дала патерн із топ-15', test: (q) => q.p && any(q.near, ...ZONE) },
    { id: 'poolPattern', name: 'Ліквідність + патерн', rule: 'Зняла BSL чи SSL і дала патерн із топ-15', test: (q) => q.p && any(q.near, 'pool') },
    { id: 'clusterPattern', name: 'Три опори + патерн', rule: 'Дійшла до трьох інструментів і дала патерн', test: (q) => q.p && q.nm >= 3 },
  ];
  const RUSH = 4; // ціна має прийти до опори стрімко: від 4 середніх свічок за останні 6; повільний підхід не працює

  const WEAK = ['line', 'pattern']; // показуємо, але у збіги не рахуємо: на відсоток вони не впливають

  /* скільки ціна пройшла до опори за останні 6 свічок */
  const rush = (e, i, d, c) => {
    let far = d > 0 ? c.h : c.l;
    for (let j = i - 5; j < i; j++) far = d > 0 ? max(far, e.c[j].h) : min(far, e.c[j].l);
    return (far - (d > 0 ? min(c.l, e.c[i - 1].l) : max(c.h, e.c[i - 1].h))) * d;
  };
  const strong = (set) => set.filter((k) => !WEAK.includes(k));
  /* усе, що сетапам треба знати про свічку c для входу в бік d; past — до чого ціна дійшла на двох попередніх свічках */
  function view(e, i, d, x, at, past) {
    const near = [...new Set(at.concat(...past))];
    return { at, near, m: strong(at).length, nm: strong(near).length, p: at.includes('pattern'), back: x.s === d, body: x.body, rush: rush(e, i, d, x.c) / x.a };
  }

  class Desk {
    /** eng: рушій; P: секунд у свічці; on: множина увімкнених стратегій */
    constructor(eng, P, on) {
      this.e = eng; this.P = P; this.on = on;
      this.exp = TIME[P] || 0;
      this.u = 0; this.v = 0; // RSI
      this.past = { 1: [[], []], '-1': [[], []] }; // до чого ціна дійшла на двох попередніх свічках, окремо для входу вгору і вниз
      this.list = []; // сигнали на історії: {i, t, dir, ids, price, exp, r}
    }

    /* все, що треба правилам, для свічки c з номером i */
    _x(c, i, u, v) {
      const cs = this.e.c, a = this.e.atr[i - 1];
      if (i < 51 || !a) return null;
      const s = sign(c.c - c.o), p = cs[i - 1];
      if (!s) return null;
      let m = c.c, q = 0, run = 1, hi = -Infinity, lo = Infinity, bh = -Infinity, bl = Infinity;
      for (let j = i - 19; j < i; j++) m += cs[j].c;
      m /= 20;
      for (let j = i - 19; j < i; j++) q += (cs[j].c - m) ** 2;
      q = Math.sqrt((q + (c.c - m) ** 2) / 20);
      while (sign(cs[i - run].c - cs[i - run].o) === s && run < 20) run++;
      for (let j = i - 50; j < i; j++) { hi = max(hi, cs[j].h); lo = min(lo, cs[j].l); }
      for (let j = i - 5; j < i; j++) { bh = max(bh, cs[j].h); bl = min(bl, cs[j].l); }
      const r = (100 * u) / (u + v || 1);
      return {
        c, p, a, s, run, body: abs(c.c - c.o) / a, move: ((c.c - cs[i - 3].c) * s) / a, z: q ? ((c.c - m) * s) / q : 0,
        rsi: s > 0 ? r : 100 - r, far: s > 0 ? c.c > hi : c.c < lo, out: s > 0 ? c.c > bh && p.c <= bh : c.c < bl && p.c >= bl,
      };
    }

    _rsi(c, i) {
      const d = i ? c.c - this.e.c[i - 1].c : 0;
      return [this.u + (max(d, 0) - this.u) / 7, this.v + (max(-d, 0) - this.v) / 7];
    }

    /* усі правила, що спрацювали на свічці x: {q, dir, kind}; at — інструменти для обох напрямків */
    _hits(x, i, at, all) {
      const hit = [];
      for (const q of all) { const dir = this.on.has(q.id) && q.test(x, this.e, i); if (dir) hit.push({ q, dir }); }
      for (const d of [1, -1]) {
        const v = view(this.e, i, d, x, at[d], this.past[d]);
        if (v.rush >= RUSH) for (const q of SETUPS) if (this.on.has(q.id) && q.test(v)) hit.push({ q, dir: d });
      }
      return hit;
    }

    _fire(x, i, at, all) {
      const hit = this._hits(x, i, at, all).filter((h) => EXTRA.includes(h.q) || edge(h.q.id, this.P));
      if (!hit.length || hit.some((h) => h.dir !== hit[0].dir)) return null; // правила сперечаються: сигналу немає
      const good = hit.filter((h) => !EXTRA.includes(h.q)), pct = (h) => (good.length ? edge(h.q.id, this.P)[0] : h.q.pct), main = (good.length ? good : hit).reduce((a, b) => (pct(b) > pct(a) ? b : a));
      // power — скільки перевірених правил збіглось: стратегій і сетапів разом
      return { dir: main.dir, ids: [main.q.id].concat(hit.filter((h) => h !== main).map((h) => h.q.id)), name: main.q.name, pct: pct(main), exp: good.length ? edge(main.q.id, this.P)[1] * this.P : this.exp, power: good.length, tools: at[main.dir], x };
    }

    _at(i, c) { return { 1: confirm(this.e, i, 1, c), '-1': confirm(this.e, i, -1, c) }; }

    /** Свічка i закрилась (рушій її вже порахував). Повертає сигнал або null. */
    close(i) {
      const c = this.e.c[i];
      [this.u, this.v] = this._rsi(c, i);
      for (let k = this.list.length - 1; k >= 0 && !this.list[k].done; k--) this._settle(this.list[k], i);
      const x = this.exp && this._x(c, i, this.u, this.v);
      if (!x) { this.past = { 1: [[], this.past[1][0]], '-1': [[], this.past[-1][0]] }; return null; }
      const at = this._at(i, c), s = this._fire(x, i, at, GOOD.concat(EXTRA));
      for (const d of [1, -1]) this.past[d] = [at[d], this.past[d][0]];
      if (!s) return null;
      const last = this.list[this.list.length - 1];
      if (last && last.dir === s.dir && i - last.i < last.exp / this.P) return null; // та сама угода ще триває
      Object.assign(s, { i, t: c.t + this.P, t0: c.t, price: c.c, r: null, done: false });
      this.list.push(s);
      return s;
    }

    _settle(s, i) {
      if (i < s.i + s.exp / this.P) return;
      const end = this.e.c[s.i + s.exp / this.P];
      s.done = true;
      s.r = this.e.c[i].t - s.t0 > s.exp + 2 * this.P || !end ? null : sign((end.c - s.price) * s.dir) || 0; // null: в історії розрив, ціни закриття немає
    }

    /** Свічка ще не закрилась, але правила вже виконуються: попередження, не сигнал. */
    peek(c) {
      const i = this.e.c.length;
      if (!this.exp) return null;
      const [u, v] = this._rsi(c, i), x = this._x(c, i, u, v);
      return x && this._fire(x, i, this._at(i, c), GOOD);
    }

    /** Результат на завантаженій історії цього графіка. */
    score(from) {
      let win = 0, all = 0;
      for (const s of this.list) if (s.r && (!s.power || s.pct >= from)) { all++; if (s.r > 0) win++; }
      return { win, all };
    }
  }

  return { GOOD, EXTRA, SETUPS, EDGE, TIME, TOOLS, edge, Desk };
});
