/*
 * Ядро аналізу. Чиста логіка без браузера: отримує свічки, віддає розмітку.
 * Правило: кожен розрахунок бачить лише те, що було відомо на той момент
 * (свічки додаються по одній через push), тому розмітка не перемальовується заднім числом.
 *
 * Свічка: { t: час відкриття (с), o, h, l, c, v: тиковий об'єм }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PMEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULTS = {
    pivot: 3, // свічок зліва і справа для свінгу
    fvgMin: 0.12, // мінімальний розмір FVG, частка ATR
    away: 0.5, // ціна має відійти від зони хоча б на стільки ATR, щоб повернення рахувалось
    impulse: 1.3, // імпульс, що ламає структуру, ATR
    levelTol: 0.35, // ширина рівня, ATR
    lookback: 150, // вікно для рівнів та об'єму
  };

  const max = Math.max, min = Math.min, abs = Math.abs;

  /* ---------- свічкові патерни ---------- */

  const body = (c) => abs(c.c - c.o);
  const range = (c) => c.h - c.l;
  const up = (c) => c.c > c.o;
  const down = (c) => c.c < c.o;
  const upper = (c) => c.h - max(c.o, c.c);
  const lower = (c) => min(c.o, c.c) - c.l;
  const mid = (c) => (c.o + c.c) / 2;
  const top = (c) => max(c.o, c.c);
  const bot = (c) => min(c.o, c.c);

  /**
   * Усі патерни, що закінчуються свічкою i. a = ATR на цей момент.
   * dir: 1 вгору, -1 вниз, 0 нейтральний. n = скільки свічок обводити. w = вага (важливіший перемагає).
   * Патерни, які вимагають розриву ціни (gap), описані без нього: на Pocket Option
   * наступна свічка відкривається там, де закрилась попередня.
   */
  function patternsAt(cs, i, a) {
    const out = [];
    const c = cs[i], b1 = cs[i - 1], b2 = cs[i - 2], b3 = cs[i - 3], b4 = cs[i - 4];
    if (!c || !b2 || !(a > 0)) return out;
    const add = (name, dir, n, w) => out.push({ name, dir, n, w, i });
    // рух перед патерном довжиною n свічок
    const before = (n) => {
      const e = i - n, s = max(0, e - 5);
      if (e - s < 2) return 0;
      const d = cs[e].c - cs[s].o;
      return d > 0.8 * a ? 1 : d < -0.8 * a ? -1 : 0;
    };
    const R = range(c), B = body(c), U = upper(c), L = lower(c);
    const long = (x) => body(x) >= 0.6 * a && body(x) >= 0.55 * range(x);
    const small = (x) => body(x) <= 0.3 * a;
    const doji = (x) => range(x) >= 0.25 * a && body(x) <= 0.1 * range(x);
    const near = (x, y, k) => abs(x - y) <= (k || 0.08) * a;

    /* 1 свічка */
    if (R >= 0.4 * a) {
      const p = before(1);
      const isDoji = B <= 0.1 * R;
      if (isDoji) {
        if (L >= 0.65 * R && U <= 0.12 * R) add('Доджи-стрекоза', 1, 1, 42);
        else if (U >= 0.65 * R && L <= 0.12 * R) add('Доджи-надгробие', -1, 1, 42);
        else if (R >= 1.1 * a) add('Длинноногий доджи', 0, 1, 26);
        else add('Доджи', 0, 1, 20);
      } else if (L >= 2 * B && L >= 0.55 * R && U <= 0.2 * R) {
        if (p <= 0) add('Молот', 1, 1, 50);
        else add('Повешенный', -1, 1, 40);
      } else if (U >= 2 * B && U >= 0.55 * R && L <= 0.2 * R) {
        if (p >= 0) add('Падающая звезда', -1, 1, 50);
        else add('Перевёрнутый молот', 1, 1, 40);
      } else if (B >= 0.92 * R && B >= 1.1 * a) {
        add(up(c) ? 'Марубозу ↑' : 'Марубозу ↓', up(c) ? 1 : -1, 1, 34);
      } else if (up(c) && B >= 0.9 * a && L <= 0.04 * R && p < 0) add('Захват за пояс ↑', 1, 1, 36);
      else if (down(c) && B >= 0.9 * a && U <= 0.04 * R && p > 0) add('Захват за пояс ↓', -1, 1, 36);
      else if (B <= 0.3 * R && U >= 0.25 * R && L >= 0.25 * R) add('Волчок', 0, 1, 14);
    }

    /* 2 свічки */
    {
      const p = before(2), x = b1;
      const Bx = body(x);
      if (up(c) && down(x) && B > Bx * 1.05 && c.c > x.o && c.o <= x.c + 0.05 * a && B >= 0.5 * a && Bx >= 0.12 * a)
        add('Бычье поглощение', 1, 2, p < 0 ? 64 : 56);
      if (down(c) && up(x) && B > Bx * 1.05 && c.c < x.o && c.o >= x.c - 0.05 * a && B >= 0.5 * a && Bx >= 0.12 * a)
        add('Медвежье поглощение', -1, 2, p > 0 ? 64 : 56);
      if (down(x) && long(x) && up(c) && c.c > mid(x) && c.c < x.o && p <= 0 && B >= 0.4 * a && L <= 0.35 * R)
        add('Просвет в облаках', 1, 2, 54);
      if (up(x) && long(x) && down(c) && c.c < mid(x) && c.c > x.o && p >= 0 && B >= 0.4 * a && U <= 0.35 * R)
        add('Завеса из тёмных облаков', -1, 2, 54);
      if (long(x) && top(c) <= top(x) + 0.03 * a && bot(c) >= bot(x) - 0.03 * a && B <= 0.45 * Bx) {
        const cross = doji(c);
        if (down(x) && p <= 0) add(cross ? 'Крест харами ↑' : up(c) ? 'Харами ↑' : 'Поникший голубь', 1, 2, cross ? 47 : 44);
        if (up(x) && p >= 0) add(cross ? 'Крест харами ↓' : down(c) ? 'Харами ↓' : 'Ястреб', -1, 2, cross ? 47 : 44);
      }
      if (near(c.l, x.l, 0.06) && down(x) && up(c) && p < 0 && R >= 0.5 * a && range(x) >= 0.5 * a) add('Пинцет снизу', 1, 2, 52);
      if (near(c.h, x.h, 0.06) && up(x) && down(c) && p > 0 && R >= 0.5 * a && range(x) >= 0.5 * a) add('Пинцет сверху', -1, 2, 52);
      if (c.h < x.h && c.l > x.l && range(x) >= 0.9 * a) add('Внутренний бар', 0, 2, 16);
      if (c.h > x.h && c.l < x.l && R >= 1.3 * a && B >= 0.4 * R) add(up(c) ? 'Внешний бар ↑' : 'Внешний бар ↓', up(c) ? 1 : -1, 2, 38);
      if (down(x) && down(c) && near(c.c, x.c, 0.04) && p < 0 && long(x)) add('Равные закрытия ↑', 1, 2, 30);
      if (up(x) && up(c) && near(c.c, x.c, 0.04) && p > 0 && long(x)) add('Равные закрытия ↓', -1, 2, 30);
      if (down(x) && long(x) && up(c) && B >= 0.12 * a && p < 0 && c.c <= mid(x) && c.c > x.c + 0.2 * Bx && c.c < x.o && B > 0.45 * Bx * 0.5)
        add('Толчок ↓', -1, 2, 18);
    }

    /* 3 свічки */
    {
      const p = before(3), x = b2, y = b1;
      if (down(x) && long(x) && body(y) <= 0.35 * body(x) && up(c) && c.c > mid(x) && top(y) <= mid(x) && B >= 0.5 * a)
        add(doji(y) ? 'Утренняя доджи-звезда' : 'Утренняя звезда', 1, 3, 74);
      if (up(x) && long(x) && body(y) <= 0.35 * body(x) && down(c) && c.c < mid(x) && bot(y) >= mid(x) && B >= 0.5 * a)
        add(doji(y) ? 'Вечерняя доджи-звезда' : 'Вечерняя звезда', -1, 3, 74);
      const solid = (s) => body(s) >= 0.5 * a && body(s) >= 0.6 * range(s);
      if (up(x) && up(y) && up(c) && solid(x) && solid(y) && solid(c) && y.c > x.c && c.c > y.c) {
        if (body(c) < body(y) && body(y) < body(x) && U > 0.3 * R) add('Отбитое наступление', -1, 3, 46);
        else add('Три белых солдата', 1, 3, 68);
      }
      if (down(x) && down(y) && down(c) && solid(x) && solid(y) && solid(c) && y.c < x.c && c.c < y.c) add('Три чёрные вороны', -1, 3, 68);
      const inside = top(y) <= top(x) && bot(y) >= bot(x) && body(y) <= 0.6 * body(x);
      if (down(x) && long(x) && inside && up(y) && up(c) && c.c > x.o) add('Три внутри ↑', 1, 3, 66);
      if (up(x) && long(x) && inside && down(y) && down(c) && c.c < x.o) add('Три внутри ↓', -1, 3, 66);
      const engUp = down(x) && up(y) && y.c > x.o && y.o <= x.c + 0.05 * a && body(y) > body(x) && body(x) >= 0.12 * a;
      const engDn = up(x) && down(y) && y.c < x.o && y.o >= x.c - 0.05 * a && body(y) > body(x) && body(x) >= 0.12 * a;
      if (engUp && up(c) && c.c > y.c && p <= 0) add('Три снаружи ↑', 1, 3, 70);
      if (engDn && down(c) && c.c < y.c && p >= 0) add('Три снаружи ↓', -1, 3, 70);
      if (doji(x) && doji(y) && doji(c)) add('Три звезды', p < 0 ? 1 : p > 0 ? -1 : 0, 3, 48);
      if (down(x) && up(y) && down(c) && near(x.c, c.c, 0.05) && y.c > x.o && p < 0) add('Сэндвич ↑', 1, 3, 45);
      if (up(x) && down(y) && up(c) && near(x.c, c.c, 0.05) && y.c < x.o && p > 0) add('Сэндвич ↓', -1, 3, 45);
    }

    /* 4–5 свічок */
    if (b3 && b4) {
      if (up(b3) && up(b2) && up(b1) && b2.c > b3.c && b1.c > b2.c && down(c) && c.o >= b1.c - 0.05 * a && c.c < b3.o) add('Тройной удар ↑', 1, 4, 72);
      if (down(b3) && down(b2) && down(b1) && b2.c < b3.c && b1.c < b2.c && up(c) && c.o <= b1.c + 0.05 * a && c.c > b3.o) add('Тройной удар ↓', -1, 4, 72);
      const midSmall = [b3, b2, b1].every((x) => small(x) || body(x) <= 0.4 * body(b4));
      if (midSmall && up(b4) && long(b4) && long(c) && up(c) && c.c > b4.c && [b3, b2, b1].every((x) => x.l >= b4.l && x.c <= b4.h)) add('Три метода ↑', 1, 5, 76);
      if (midSmall && down(b4) && long(b4) && long(c) && down(c) && c.c < b4.c && [b3, b2, b1].every((x) => x.h <= b4.h && x.c >= b4.l)) add('Три метода ↓', -1, 5, 76);
      if (down(b4) && long(b4) && down(b3) && b2.c < b3.c + 0.1 * a && b1.c < b2.c + 0.1 * a && small(b2) && small(b1) && up(c) && long(c) && c.c > b3.o) add('Отрыв ↑', 1, 5, 62);
      if (up(b4) && long(b4) && up(b3) && b2.c > b3.c - 0.1 * a && b1.c > b2.c - 0.1 * a && small(b2) && small(b1) && down(c) && long(c) && c.c < b3.o) add('Отрыв ↓', -1, 5, 62);
    }
    return out.sort((x, y) => y.w - x.w);
  }

  /* ---------- рушій ---------- */

  class Engine {
    constructor(opt) {
      this.o = Object.assign({}, DEFAULTS, opt || {});
      this.c = [];
      this.atr = [];
      this.pivots = []; // {i,t,p,k:1 верх/-1 низ,tag}
      this.zones = []; // FVG та OB
      this.levels = [];
      this.breaks = []; // BOS / CHoCH
      this.patterns = [];
      this.shapes = []; // графічні фігури
      this.signals = [];
      this.channel = null;
      this.dir = 0;
      this.hi = null; // останній підтверджений верх
      this.lo = null;
    }

    get last() { return this.c.length - 1; }
    atrNow() { return this.atr[this.atr.length - 1] || 0; }

    /** Додати ЗАКРИТУ свічку. */
    push(c) {
      const i = this.c.length;
      if (i > 0) this._bar(c, i);
      this.c.push(c);
      this._atr(i);
      this._pivot(i);
      this._break(i);
      this._fvg(i);
      this._pattern(i);
    }

    /** Новий тик усередині свічки, що ще не закрилась. Повертає сигнал, якщо він з'явився саме зараз. */
    tick(price, time) {
      if (!this.c.length) return null;
      return this._touch(price, price, price, this.c.length, time, true);
    }

    _atr(i) {
      const c = this.c[i], p = this.c[i - 1];
      const tr = p ? max(c.h, p.c) - min(c.l, p.c) : c.h - c.l;
      const prev = this.atr[i - 1];
      const n = min(i + 1, 14);
      this.atr.push(prev === undefined ? tr : prev + (tr - prev) / n);
    }

    /* закрита свічка проти зон, відомих ДО неї */
    _bar(c, i) {
      this._touch(c.l, c.h, c.o, i, c.t, false);
      for (const z of this.zones) {
        if (z.dead !== null) continue;
        if (z.kind === 'FVG') {
          if (z.dir > 0 ? c.l <= z.bot : c.h >= z.top) z.dead = i;
        } else if (z.dir > 0 ? c.c < z.bot : c.c > z.top) z.dead = i;
      }
    }

    _touch(lo, hi, open, i, time, live) {
      const a = this.atrNow();
      let best = null;
      for (const z of this.zones) {
        if (z.dead !== null || z.touched !== null) continue;
        const edge = z.dir > 0 ? z.top : z.bot;
        const hit = z.dir > 0 ? lo <= edge : hi >= edge;
        if (hit) {
          z.touched = i;
          // ціна пробила зону наскрізь одним рухом: це не реакція
          const through = z.dir > 0 ? open < z.bot : open > z.top;
          if (!through && z.ext >= this.o.away * a && this.dir === z.dir && this.trend() !== -z.dir) {
            const why = this._why(z, i);
            const s = {
              i, t: time, dir: z.dir, zone: z, live, why,
              price: live ? lo : z.dir > 0 ? min(edge, open) : max(edge, open),
              power: min(3, 1 + why.length),
            };
            if (!best || s.power > best.power) best = s;
          }
        }
        z.ext = max(z.ext, z.dir > 0 ? hi - edge : edge - lo);
      }
      if (!best) return null;
      const prev = this.signals[this.signals.length - 1];
      if (prev && prev.i === i) return null;
      this.signals.push(best);
      return best;
    }

    /* що підсилює зону, крім тренду */
    _why(z, i) {
      const a = this.atrNow(), tol = 0.3 * a, why = [];
      const over = (b, t) => t >= z.bot - tol && b <= z.top + tol;
      if (this.zones.some((q) => q !== z && q.kind !== z.kind && q.dir === z.dir && q.dead === null && over(q.bot, q.top))) why.push(z.kind === 'FVG' ? 'OB' : 'FVG');
      if (this.levels.some((l) => over(l.p, l.p))) why.push('уровень');
      const ch = this.channel;
      if (ch && ch.dir === z.dir) {
        const y = z.dir > 0 ? lineAt(ch.low, i) : lineAt(ch.high, i);
        if (over(y, y)) why.push('канал');
      }
      return why;
    }

    _pivot(i) {
      const n = this.o.pivot, k = i - n, c = this.c;
      if (k < n) return;
      let isH = true, isL = true;
      for (let j = k - n; j <= i; j++) {
        if (j === k) continue;
        if (c[j].h > c[k].h || (j < k && c[j].h === c[k].h)) isH = false;
        if (c[j].l < c[k].l || (j < k && c[j].l === c[k].l)) isL = false;
      }
      if (isH) this._swing(k, c[k].h, 1);
      if (isL) this._swing(k, c[k].l, -1);
      if (isH || isL) {
        this._levels(i);
        this._shapes(i);
      }
      this._channel(i);
    }

    _swing(k, p, kind) {
      const same = this.pivots.filter((q) => q.k === kind).pop();
      const pv = { i: k, t: this.c[k].t, p, k: kind, tag: '' };
      if (same) pv.tag = kind > 0 ? (p > same.p ? 'HH' : 'LH') : p > same.p ? 'HL' : 'LL';
      this.pivots.push(pv);
      const prev = kind > 0 ? this.hi : this.lo;
      // після пробою або нового екстремуму орієнтуємось на свіжий свінг
      if (kind > 0) this.hi = { i: k, p, broken: false };
      else this.lo = { i: k, p, broken: false };
      return prev;
    }

    _break(i) {
      const x = this.c[i].c, a = this.atr[i];
      for (const dir of [1, -1]) {
        const s = dir > 0 ? this.hi : this.lo;
        if (!s || s.broken || (dir > 0 ? x <= s.p : x >= s.p)) continue;
        s.broken = true;
        this.breaks.push({ i, from: s.i, p: s.p, dir, type: this.dir === dir ? 'BOS' : 'CHoCH' });
        this.dir = dir;
        this._ob(i, s.i, dir, a);
      }
    }

    /* ордер-блок: остання протилежна свічка перед імпульсом, що зламав структуру */
    _ob(i, from, dir, a) {
      const c = this.c;
      let m = from;
      for (let j = from; j <= i; j++) if (dir > 0 ? c[j].l <= c[m].l : c[j].h >= c[m].h) m = j;
      const move = dir > 0 ? c[i].h - c[m].l : c[m].h - c[i].l;
      if (move < this.o.impulse * a) return;
      let k = -1;
      for (const j of [m, m + 1, m - 1, m - 2, m - 3]) {
        if (j < 0 || j >= i) continue;
        if (dir > 0 ? down(c[j]) : up(c[j])) { k = j; break; }
      }
      if (k < 0) return;
      let t = c[k].h, b = c[k].l;
      if (t - b > 1.3 * a) { if (dir > 0) t = c[k].o; else b = c[k].o; }
      if (t - b < 0.05 * a || this.zones.some((z) => z.kind === 'OB' && z.i0 === k && z.dir === dir)) return;
      const last = c[i];
      if (dir > 0 ? last.c <= t : last.c >= b) return;
      this.zones.push({ kind: 'OB', dir, top: t, bot: b, i0: k, t0: c[k].t, at: i, touched: null, dead: null, ext: this._extSince(k + 1, i, dir, dir > 0 ? t : b) });
    }

    _extSince(f, i, dir, edge) {
      let e = 0;
      for (let j = f; j <= i; j++) e = max(e, dir > 0 ? this.c[j].h - edge : edge - this.c[j].l);
      return e;
    }

    _fvg(i) {
      if (i < 3) return;
      const a = this.atr[i], x = this.c[i - 2], y = this.c[i - 1], z = this.c[i];
      const put = (dir, b, t) => this.zones.push({
        kind: 'FVG', dir, top: t, bot: b, i0: i - 1, t0: y.t, at: i, touched: null, dead: null,
        ext: dir > 0 ? z.h - t : b - z.l,
      });
      if (z.l - x.h >= this.o.fvgMin * a && up(y)) put(1, x.h, z.l);
      else if (x.l - z.h >= this.o.fvgMin * a && down(y)) put(-1, z.h, x.l);
      if (this.zones.length > 400) this.zones = this.zones.filter((q) => q.dead === null || i - q.dead < 60);
    }

    /* рівні: кілька розворотів в одній ціні + скільки об'єму там пройшло */
    _levels(i) {
      const from = i - this.o.lookback, a = this.atr[i], tol = this.o.levelTol * a;
      const ps = this.pivots.filter((p) => p.i >= from).sort((x, y) => x.p - y.p);
      const groups = [];
      for (const p of ps) {
        const g = groups[groups.length - 1];
        if (g && p.p - g.sum / g.n <= tol && p.p - g.lo <= 2 * tol) { g.n++; g.sum += p.p; g.hi = p.p; g.first = min(g.first, p.i); g.lastI = max(g.lastI, p.i); }
        else groups.push({ n: 1, sum: p.p, lo: p.p, hi: p.p, first: p.i, lastI: p.i });
      }
      const prof = this._profile(max(0, from), i);
      this.poc = prof.poc;
      this.levels = groups.filter((g) => g.n >= 2).map((g) => {
        const p = g.sum / g.n, half = max(0.1 * a, (g.hi - g.lo) / 2);
        return { p, lo: p - half, hi: p + half, n: g.n, first: g.first, t0: this.c[g.first].t, lastI: g.lastI, vol: prof.at(p, tol) };
      });
    }

    /* профіль об'єму: об'єм свічки розкладаємо рівномірно по її діапазону */
    _profile(f, i) {
      let lo = Infinity, hi = -Infinity;
      for (let j = f; j <= i; j++) { lo = min(lo, this.c[j].l); hi = max(hi, this.c[j].h); }
      const N = 60, step = (hi - lo) / N || 1, bins = new Float64Array(N);
      for (let j = f; j <= i; j++) {
        const c = this.c[j], s = max(0, min(N - 1, ((c.l - lo) / step) | 0)), e = max(s, min(N - 1, ((c.h - lo) / step) | 0));
        const v = (c.v || 1) / (e - s + 1);
        for (let b = s; b <= e; b++) bins[b] += v;
      }
      let sum = 0, pk = 0;
      for (let b = 0; b < N; b++) { sum += bins[b]; if (bins[b] > bins[pk]) pk = b; }
      const avg = sum / N || 1;
      return {
        poc: { p: lo + (pk + 0.5) * step, vol: bins[pk] / avg },
        at: (p, tol) => {
          const s = max(0, ((p - tol - lo) / step) | 0), e = min(N - 1, ((p + tol - lo) / step) | 0);
          let m = 0;
          for (let b = s; b <= e; b++) m = max(m, bins[b]);
          return m / avg;
        },
      };
    }

    /* канал: лінія через два свінги, яку ціна не ламала, + паралель з іншого боку */
    _channel(i) {
      const a = this.atr[i], dir = this.dir;
      this.channel = null;
      if (!dir || i < 20) return;
      const kind = dir > 0 ? -1 : 1, from = i - 90;
      const ps = this.pivots.filter((p) => p.k === kind && p.i >= from);
      let best = null;
      for (let x = 0; x < ps.length - 1; x++) for (let y = x + 1; y < ps.length; y++) {
        const A = ps[x], B = ps[y];
        const k = (B.p - A.p) / (B.i - A.i);
        if (B.i - A.i < 6 || k * dir <= 0) continue;
        let ok = true, touches = 0, far = 0;
        for (let j = A.i; j <= i; j++) {
          const q = A.p + k * (j - A.i), c = this.c[j];
          const beyond = dir > 0 ? q - bot(c) : top(c) - q;
          if (beyond > 0.35 * a) { ok = false; break; }
          far = max(far, dir > 0 ? c.h - q : q - c.l);
        }
        if (!ok) continue;
        for (const p of ps) if (p.i >= A.i && abs(A.p + k * (p.i - A.i) - p.p) <= 0.3 * a) touches++;
        const score = touches * 14 + (i - A.i) - (i - B.i) * 0.5 - far / a;
        if (far > 1.2 * a && (!best || score > best.score)) best = { score, k, A, far, touches };
      }
      if (!best) return;
      const base = { k: best.k, i: best.A.i, p: best.A.p };
      const other = { k: best.k, i: best.A.i, p: best.A.p + dir * best.far };
      this.channel = { dir, low: dir > 0 ? base : other, high: dir > 0 ? other : base, from: best.A.i, touches: best.touches, band: 0.28 * a };
    }

    /* графічні фігури за свінгами */
    _shapes(i) {
      const a = this.atr[i], hs = this.pivots.filter((p) => p.k > 0).slice(-4), ls = this.pivots.filter((p) => p.k < 0).slice(-4);
      const put = (name, dir, f, t, lines) => {
        const prev = this.shapes[this.shapes.length - 1];
        if (prev && prev.name === name && (prev.f === f || prev.t >= f)) { if (prev.f === f) { prev.t = t; prev.lines = lines; prev.at = i; } return; }
        this.shapes.push({ name, dir, f, t, lines, at: i });
      };
      // вершина -> западина -> вершина: точка повороту між двома свінгами
      const turn = (x, y, kind) => {
        let m = x.i;
        for (let j = x.i; j <= y.i; j++) if (kind > 0 ? this.c[j].l < this.c[m].l : this.c[j].h > this.c[m].h) m = j;
        return { i: m, p: kind > 0 ? this.c[m].l : this.c[m].h };
      };
      const zig = (arr, kind) => [arr.reduce((a, q, n) => a.concat(n ? [turn(arr[n - 1], q, kind)] : [], [{ i: q.i, p: q.p }]), [])];
      const eq = (x, y) => abs(x.p - y.p) <= 0.3 * a;
      const depth = (x, y, kind) => {
        let d = 0;
        const ref = (x.p + y.p) / 2;
        for (let j = x.i; j <= y.i; j++) d = max(d, kind > 0 ? ref - this.c[j].l : this.c[j].h - ref);
        return d;
      };
      for (const [arr, kind] of [[hs, 1], [ls, -1]]) {
        const [x, y, z] = arr.slice(-3);
        const A = arr[arr.length - 2], B = arr[arr.length - 1];
        if (!A || B.i < i - this.o.pivot) continue;
        if (z && eq(x, y) && eq(y, z) && z.i - x.i >= 10 && depth(x, z, kind) >= 1.5 * a) put(kind > 0 ? 'Тройная вершина' : 'Тройное дно', -kind, x.i, z.i, zig([x, y, z], kind));
        else if (z && (y.p - x.p) * kind > 0.8 * a && (y.p - z.p) * kind > 0.8 * a && abs(x.p - z.p) <= 0.8 * a) put(kind > 0 ? 'Голова и плечи' : 'Перевёрнутые голова и плечи', -kind, x.i, z.i, zig([x, y, z], kind));
        else if (eq(A, B) && B.i - A.i >= 5 && depth(A, B, kind) >= 1.6 * a) put(kind > 0 ? 'Двойная вершина' : 'Двойное дно', -kind, A.i, B.i, zig([A, B], kind));
      }
      const h1 = hs[hs.length - 2], h2 = hs[hs.length - 1], l1 = ls[ls.length - 2], l2 = ls[ls.length - 1];
      if (h1 && l1 && max(h2.i, l2.i) - min(h1.i, l1.i) <= 45 && max(h1.i, l1.i) < min(h2.i, l2.i)) {
        const dh = (h2.p - h1.p) / a, dl = (l2.p - l1.p) / a, f = min(h1.i, l1.i), t = max(h2.i, l2.i), L = [[h1, h2], [l1, l2]];
        if (abs(dh) < 0.3 && dl > 0.7) put('Восходящий треугольник', 1, f, t, L);
        else if (abs(dl) < 0.3 && dh < -0.7) put('Нисходящий треугольник', -1, f, t, L);
        else if (dh < -0.6 && dl > 0.6) put('Треугольник', 0, f, t, L);
        else if (dh > 0.4 && dl > dh + 0.6) put('Клин ↓', -1, f, t, L);
        else if (dl < -0.4 && dh < dl - 0.6) put('Клин ↑', 1, f, t, L);
      }
      if (this.shapes.length > 40) this.shapes.splice(0, 20);
    }

    /* біля чого стоїть патерн: '' якщо ні біля чого */
    placeOf(i, n, dir, extra) {
      const at = (j) => (j < this.c.length ? this.c[j] : extra);
      let lo = Infinity, hi = -Infinity;
      for (let j = i - n + 1; j <= i; j++) { lo = min(lo, at(j).l); hi = max(hi, at(j).h); }
      const a = this.atrNow(), tol = 0.2 * a;
      const edgeIn = (b, t) => (dir >= 0 && lo <= t + tol && lo >= b - tol) || (dir <= 0 && hi >= b - tol && hi <= t + tol);
      const res = [];
      for (const z of this.zones) {
        // реакція рахується від свіжої зони: до неї торкнулись щойно, цим самим патерном
        if (z.touched === null || z.touched < i - n || z.at > i - n + 1 || z.i0 >= i - n + 1 || (z.dead !== null && z.dead < i - n + 1) || (dir && z.dir !== dir)) continue;
        if (!res.includes(z.kind) && edgeIn(z.bot, z.top)) res.push(z.kind);
      }
      if (this.levels.some((l) => edgeIn(l.lo, l.hi))) res.push('уровень');
      const ch = this.channel;
      if (ch) {
        const yl = lineAt(ch.low, i), yh = lineAt(ch.high, i);
        if ((dir >= 0 && abs(lo - yl) <= ch.band + tol) || (dir <= 0 && abs(hi - yh) <= ch.band + tol)) res.push('канал');
      }
      return res.slice(0, 2).join('+');
    }

    _pattern(i) {
      const p = patternsAt(this.c, i, this.atr[i])[0];
      if (!p) return;
      p.t = this.c[i].t;
      p.t0 = this.c[i - p.n + 1].t;
      p.place = this.placeOf(i, p.n, p.dir);
      // новий важливіший патерн накриває попередній на тих самих свічках, слабший не додається
      for (let k = this.patterns.length - 1; k >= 0; k--) {
        const q = this.patterns[k];
        if (q.i <= i - p.n) break;
        const qs = (q.place ? 100 : 0) + q.w, ps = (p.place ? 100 : 0) + p.w;
        if (qs > ps) return;
        this.patterns.splice(k, 1);
      }
      this.patterns.push(p);
      if (this.patterns.length > 300) this.patterns.splice(0, 100);
    }

    /** Патерн на свічці, яка ще формується. */
    forming(f) {
      const i = this.c.length;
      const cs = this.c.slice(-5).concat(f);
      const p = patternsAt(cs, cs.length - 1, this.atrNow())[0];
      if (!p) return null;
      p.i = i; p.t = f.t; p.t0 = cs[cs.length - p.n].t;
      p.place = this.placeOf(i, p.n, p.dir, f);
      return p;
    }

    /** 1 вгору, -1 вниз, 0 флет: за двома останніми верхами та низами. */
    trend() {
      const h = this.pivots.filter((p) => p.k > 0).slice(-1)[0], l = this.pivots.filter((p) => p.k < 0).slice(-1)[0];
      if (!h || !l) return 0;
      if (h.tag === 'HH' && l.tag === 'HL') return 1;
      if (h.tag === 'LH' && l.tag === 'LL') return -1;
      return 0;
    }

    /** Зони для показу: живі, найближчі до ціни. */
    visibleZones(price, nFvg, nOb) {
      const a = this.atrNow();
      const pick = (kind, dir, n) => {
        const out = [];
        const list = this.zones.filter((z) => z.kind === kind && z.dir === dir && z.dead === null && (z.touched === null || dist(z, price) < a))
          .sort((x, y) => dist(x, price) - dist(y, price));
        // зони, що накладаються, показуємо один раз
        for (const z of list) if (out.length < n && !out.some((q) => z.bot < q.top && z.top > q.bot)) out.push(z);
        return out;
      };
      return [].concat(pick('OB', 1, nOb), pick('OB', -1, nOb), pick('FVG', 1, nFvg), pick('FVG', -1, nFvg));
    }

    /** Найближча зона, куди ціна може прийти з сигналом. */
    next(price) {
      const a = this.atrNow();
      let best = null;
      for (const z of this.zones) {
        if (z.dead !== null || z.touched !== null || z.dir !== this.dir || this.trend() === -z.dir || z.ext < this.o.away * a) continue;
        const d = z.dir > 0 ? price - z.top : z.bot - price;
        if (d >= 0 && (!best || d < best.d)) best = { zone: z, d, atr: d / a };
      }
      return best;
    }
  }

  const dist = (z, p) => (p > z.top ? p - z.top : p < z.bot ? z.bot - p : 0);
  const lineAt = (l, i) => l.p + l.k * (i - l.i);

  return { Engine, patternsAt, lineAt, DEFAULTS };
});
