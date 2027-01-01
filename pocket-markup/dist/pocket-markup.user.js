// ==UserScript==
// @name         Авторазметка Pocket Option
// @description  FVG, ордер-блоки, уровни, трендовый канал и свечные паттерны поверх графика
// @version      1.3.0
// @match        *://pocketoption.com/*
// @match        *://*.pocketoption.com/*
// @match        *://po.trade/*
// @match        *://*.po.trade/*
// @updateURL    https://raw.githubusercontent.com/svistsvat1-debug/Work-Cloud-/claude/funny-shannon-ikrhj0/pocket-markup/dist/pocket-markup.user.js
// @downloadURL  https://raw.githubusercontent.com/svistsvat1-debug/Work-Cloud-/claude/funny-shannon-ikrhj0/pocket-markup/dist/pocket-markup.user.js
// @run-at       document-end
// @inject-into  page
// @grant        none
// @noframes
// ==/UserScript==

(function () {
const module = undefined;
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
})(window, function () {
  'use strict';

  const DEFAULTS = {
    pivot: 3, // свічок зліва і справа для свінгу
    fvgMin: 0.12, // мінімальний розмір FVG, частка ATR
    away: 0.5, // ціна має відійти від зони хоча б на стільки ATR, щоб повернення рахувалось
    impulse: 1.3, // імпульс, що ламає структуру, ATR
    touch: 0.12, // наскільки близько кінчик тіні має бути до лінії чи рівня, щоб це був дотик, ATR
    view: 60, // вікно для рівнів і каналу: стільки свічок видно на екрані телефона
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
      this.tips = []; // {i,p,k}: кінчики тіней, за якими рахуємо дотики ліній та рівнів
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
      this._tip(i);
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
      if (ch && ch.dir !== -z.dir) {
        const l = z.dir > 0 ? ch.low : ch.high, y = l && lineAt(l, i);
        if (l && over(y, y)) why.push('канал');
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
        this._shapes(i);
      }
    }

    /* місцевий екстремум: вищий (нижчий) за дві свічки з кожного боку */
    _tip(i) {
      const k = i - 2, c = this.c;
      if (k < 2) return;
      let H = true, L = true;
      for (let j = k - 2; j <= i; j++) {
        if (j === k) continue;
        if (c[j].h > c[k].h || (j < k && c[j].h === c[k].h)) H = false;
        if (c[j].l < c[k].l || (j < k && c[j].l === c[k].l)) L = false;
      }
      if (H) this.tips.push({ i: k, p: c[k].h, k: 1 });
      if (L) this.tips.push({ i: k, p: c[k].l, k: -1 });
      if (this.tips.length > 500) this.tips.splice(0, 250);
      this._levels(i);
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
    /*
     * Рівень: ціна, біля якої розвернулись щонайменше дві тіні. Край зони лежить рівно на кінчиках цих тіней.
     * Рівень може один раз змінити бік (опір став підтримкою). Якщо ціна закріплювалась то вище, то нижче, це не рівень.
     */
    _levels(i) {
      const from = max(0, i - this.o.view), a = this.atr[i], tol = this.o.touch * a;
      const ps = this.tips.filter((p) => p.i >= from).sort((x, y) => x.p - y.p);
      const all = [];
      for (let x = 0; x < ps.length; x++) {
        const hit = [];
        for (let y = x; y < ps.length && ps[y].p - ps[x].p <= 2 * tol; y++) hit.push(ps[y]);
        if (hit.length < 2) continue;
        const first = min(...hit.map((t) => t.i)), lastI = max(...hit.map((t) => t.i));
        if (lastI - first < 5) continue;
        let lo = hit[0].p, hi = hit[hit.length - 1].p, cross = 0, side = 0, run = 0;
        for (let j = first; j <= i; j++) {
          const x = this.c[j].c, now = x > hi + tol ? 1 : x < lo - tol ? -1 : 0;
          if (!now || now === side) { run = 0; continue; }
          // одна свічка за рівнем — ще не пробій, дві поспіль — ціна перейшла на інший бік
          if (!side) side = now; else if (++run >= 2) { side = now; run = 0; cross++; }
        }
        if (cross > 1) continue;
        // тонку зону розширюємо в бік тіл, край із дотиками лишається на місці
        const thick = 0.3 * a - (hi - lo), lows = hit.filter((t) => t.k < 0).length * 2 >= hit.length;
        if (thick > 0) { if (lows) hi += thick; else lo -= thick; }
        const p = (lo + hi) / 2;
        all.push({ p, lo, hi, n: hit.length, cross, first, t0: this.c[first].t, lastI, tips: hit });
      }
      // з рівнів, що накладаються, лишаємо той, де дотиків більше
      all.sort((x, y) => y.n - y.cross - (x.n - x.cross) || y.lastI - x.lastI);
      this.levels = [];
      for (const l of all) if (!this.levels.some((q) => l.lo <= q.hi && q.lo <= l.hi)) this.levels.push(l);
    }

    /* усі чесні лінії одного боку: через два кінчики тіней, і жодна свічка після першого дотику не вилазить за лінію */
    _lines(i, kind, from) {
      const a = this.atr[i], tol = this.o.touch * a, c = this.c, out = [];
      const ps = this.tips.filter((p) => p.k === kind && p.i >= from);
      for (let x = 0; x < ps.length - 1; x++) for (let y = x + 1; y < ps.length; y++) {
        const A = ps[x], B = ps[y], k = (B.p - A.p) / (B.i - A.i);
        if (B.i - A.i < 6) continue;
        let ok = true;
        for (let j = A.i; j <= i && ok; j++) {
          const q = A.p + k * (j - A.i), tipOut = kind > 0 ? c[j].h - q : q - c[j].l, closeOut = (c[j].c - q) * kind;
          // на двох останніх свічках дозволяємо прокол тінню, якщо закриття всередині
          if (tipOut > tol && (j < i - 1 || closeOut > 0)) ok = false;
        }
        if (!ok) continue;
        const tips = ps.filter((p) => p.i >= A.i && abs(A.p + k * (p.i - A.i) - p.p) <= tol);
        out.push({ k, i: A.i, p: A.p, n: tips.length, last: tips[tips.length - 1].i, tips, id: `${A.i}-${B.i}` });
      }
      return out;
    }

    /*
     * Канал: верхня і нижня межі незалежно стоять на дотиках (2+ кожна) і йдуть майже паралельно.
     * Якщо пари немає, лишається одна трендова лінія: знизу в рості, зверху в падінні. Другу межу не вигадуємо (null).
     */
    _channel(i) {
      const a = this.atr[i], from = i - this.o.view, prev = this.channel;
      this.channel = null;
      if (i < 20) return;
      const ups = this._lines(i, 1, from), lows = this._lines(i, -1, from);
      let best = null;
      for (const U of ups) for (const L of lows) {
        const s = max(U.i, L.i), len = i - min(U.i, L.i), both = i - s;
        if (both < 10 || both < 0.5 * len) continue;
        const w0 = lineAt(U, s) - lineAt(L, s), w1 = lineAt(U, i) - lineAt(L, i), r = w1 / w0;
        if (w0 < 1.2 * a || w1 < 1.2 * a || r < 0.7 || r > 1.45) continue;
        if (U.k * L.k < 0 && abs(U.k - L.k) * both > a) continue; // межі йдуть у різні боки: це не тренд
        // більше дотиків, вужче, рівніше, свіжіше
        let score = 8 * (min(U.n, 5) + min(L.n, 5)) + 0.4 * min(both, 30) - 2.5 * (w0 + w1) / 2 / a - 14 * abs(Math.log(r)) - 0.4 * (i - U.last) - 0.4 * (i - L.last);
        if (prev && prev.id === `${U.id}|${L.id}`) score += 6; // без потреби не перестрибуємо на інший канал
        if (!best || score > best.score) best = { score, U, L, both };
      }
      if (best) {
        const { U, L, both } = best, m = ((U.k + L.k) / 2) * both / a;
        this.channel = { id: `${U.id}|${L.id}`, dir: m > 1 ? 1 : m < -1 ? -1 : 0, high: U, low: L, band: 0.28 * a };
        return;
      }
      let one = null;
      for (const [list, dir] of [[lows, 1], [ups, -1]]) for (const l of list) {
        const gap = (this.c[i].c - lineAt(l, i)) * dir / a;
        if (l.k * dir * (i - l.i) < 2 * a || l.last - l.i < 8 || gap > 5) continue;
        let score = 8 * min(l.n, 5) + 0.3 * min(i - l.i, 40) - 2.5 * gap - 0.4 * (i - l.last) + (dir === this.dir ? 6 : 0);
        if (prev && prev.id === l.id) score += 6;
        if (!one || score > one.score) one = { score, l, dir };
      }
      if (one) this.channel = { id: one.l.id, dir: one.dir, high: one.dir < 0 ? one.l : null, low: one.dir > 0 ? one.l : null, band: 0.28 * a };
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
        const near = (l, x) => l && abs(x - lineAt(l, i)) <= ch.band + tol;
        if ((dir >= 0 && near(ch.low, lo)) || (dir <= 0 && near(ch.high, hi))) res.push('канал');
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

    /** Найближчі підтримка (нижче ціни) та опір (вище): тільки рівні з 2+ дотиками. Трохи дальший, але сильніший рівень має перевагу. */
    supportResistance(price) {
      const a = this.atrNow() || 1;
      const find = (k) => {
        const cost = (l) => abs(l.p - price) / a - 0.5 * (l.n - 2);
        return this.levels.filter((l) => (l.p - price) * k > 0).sort((x, y) => cost(x) - cost(y))[0] || null;
      };
      return { support: find(-1), resistance: find(1) };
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

/*
 * Шар розмітки поверх графіка Pocket Option.
 * Тільки читає свічки та масштаб із графіка на сторінці й малює на власному canvas.
 * Нічого не натискає, угод не відкриває, нікуди нічого не надсилає.
 */
(function () {
  'use strict';
  if (window.__pocketMarkup) return;

  const { Engine, lineAt } = window.PMEngine || PMEngine;
  const VERSION = '1.3.0';

  /* ---------- налаштування ---------- */

  const DEF = { on: true, fvg: true, ob: true, levels: true, channel: true, structure: false, patterns: 'all', shapes: false, signals: true, sound: true, exp: 'auto', minPower: 1 };
  const KEY = 'pocket-markup-2';
  let cfg = Object.assign({}, DEF);
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* приватний режим */ }
  if (cfg.exp === 0 && !cfg.expSet) cfg.exp = 'auto'; // раніше за замовчуванням була «1 свеча»
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* приватний режим */ } };

  const C = {
    up: '#2fd18b', down: '#ff5d6c', obUp: '#4da3ff', obDown: '#ff9f43',
    level: '#ffe14d', channel: '#b79bff', marker: '#ffffff', muted: '#8fa0b8', bg: 'rgba(14,18,28,.92)',
  };
  const FONT = '600 10px -apple-system, "SF Pro Text", "Noto Sans", sans-serif';
  const FONT_P = '600 11px -apple-system, "SF Pro Text", "Noto Sans", sans-serif';
  const FONT_B = '700 12px -apple-system, "SF Pro Text", "Noto Sans", sans-serif';

  const rgba = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const fmt = (s) => (s < 60 ? `${s} с` : s % 60 ? `${Math.floor(s / 60)} мин ${s % 60} с` : `${s / 60} мин`);

  /* ---------- пошук графіка на сторінці ---------- */

  function findChart() {
    for (const cv of document.querySelectorAll('canvas:not([data-pocket-markup])')) {
      const key = Object.keys(cv).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      let f = key && cv[key];
      for (let d = 0; f && d < 40; d++, f = f.return) {
        const n = f.stateNode;
        if (n && n.plot && n.plot.pointsManager && n.plot.core) return { comp: n, plot: n.plot, canvas: cv };
      }
    }
    return null;
  }

  /* ---------- стан ---------- */

  let chart = null; // {comp, plot, canvas}
  let cv = null, g = null, W = 0, H = 0, DPR = 1;
  let eng = null, feed = null, liveLog = [];
  let sig = '', dirty = true, note = '';
  const perf = { calc: 0, draw: 0, ticks: 0, tickAt: 0 };

  function attach() {
    const found = findChart();
    lost(!found);
    if (!found) { chart = null; return; }
    if (chart && chart.plot === found.plot && cv && cv.isConnected) return;
    detach();
    chart = found;
    cv = document.createElement('canvas');
    cv.setAttribute('data-pocket-markup', '');
    cv.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;';
    g = cv.getContext('2d');
    found.canvas.parentElement.insertBefore(cv, found.canvas.nextSibling);
    mountChip(found.canvas.parentElement);
    const r = found.plot.core.renderer;
    if (r && typeof r.on === 'function') { r.on('postrender', frame); chart.off = () => r.off && r.off('postrender', frame); }
    else {
      let alive = true;
      const loop = () => { if (alive) { frame(); requestAnimationFrame(loop); } };
      requestAnimationFrame(loop);
      chart.off = () => { alive = false; };
    }
    feed = null;
  }

  /* Скрипт працює, а графіка немає: кажемо про це, щоб «нічого не видно» не було загадкою. */
  let missing = null, since = 0;
  function lost(yes) {
    const page = yes && [...document.querySelectorAll('canvas')].some((c) => c.clientHeight > 150); // сторінка з графіком, а не профіль чи каса
    if (!page) { if (missing) missing.remove(); missing = null; since = 0; return; }
    since = since || performance.now();
    if (missing || performance.now() - since < 5000 || !document.body) return;
    missing = document.createElement('div');
    missing.setAttribute('data-pocket-markup-lost', '');
    missing.textContent = 'Разметка: график не найден';
    missing.style.cssText = `position:fixed;left:50%;top:70px;transform:translateX(-50%);z-index:2147482000;pointer-events:none;padding:8px 12px;border-radius:16px;border:1.5px solid ${C.level};background:${C.bg};color:${C.level};font:700 12px -apple-system,"SF Pro Text","Noto Sans",sans-serif;white-space:nowrap`;
    document.body.appendChild(missing);
  }

  function detach() {
    if (chart && chart.off) chart.off();
    if (cv) cv.remove();
    if (chip) chip.remove();
    chart = cv = g = null;
  }

  /* ---------- дані: тики графіка -> свічки -> рушій ---------- */

  function sync() {
    const { plot, comp } = chart;
    const pm = plot.pointsManager;
    const pts = pm && pm.points;
    const el = plot.currentElement;
    if (!pts || pts.length < 20 || !el) { note = 'Загрузка графика…'; return null; }
    if (plot.chartType !== 2 && plot.chartType !== 3) { note = 'Включи тип графика «Свечи»'; return null; }
    const P = el.pointsInElement;
    if (!(P >= 5)) { note = 'Включи тип графика «Свечи»'; return null; }
    note = '';
    const key = `${comp.props.symbol}|${P}`;
    const n = pts.length, lastPt = pts[n - 1];

    const broken = !feed || feed.key !== key || feed.t0 !== pts[0].time || !pts[feed.idx] || Math.floor(pts[feed.idx].time / P) * P !== feed.open;
    if (broken) {
      if (!feed || feed.key !== key) { liveLog = []; banner = null; }
      rebuild(pts, P, key);
      return feed;
    }
    if (feed.n === n && feed.lastV === lastPt.value && feed.lastT === lastPt.time) return feed;

    // новий тик: дочитуємо тільки те, чого ще не бачили
    const t0 = performance.now();
    let start = feed.idx;
    for (let j = feed.idx; j < n; j++) {
      const o = Math.floor(pts[j].time / P) * P;
      if (o !== feed.open) {
        eng.push(bar(pts, start, j, feed.open));
        start = j; feed.open = o; feed.idx = j;
      }
    }
    feed.form = bar(pts, feed.idx, n, feed.open);
    feed.n = n; feed.lastV = lastPt.value; feed.lastT = lastPt.time;
    feed.price = lastPt.value; feed.seen = performance.now();
    const s = eng.tick(lastPt.value, lastPt.time);
    if (s) onSignal(s, P);
    feed.forming = formingNow();
    settle(pts);
    perf.ticks++; perf.calc = performance.now() - t0; perf.tickAt = t0;
    dirty = true;
    return feed;
  }

  function bar(pts, a, b, t) {
    const c = { t, o: pts[a].value, h: -Infinity, l: Infinity, c: pts[b - 1].value };
    for (let j = a; j < b; j++) {
      const x = pts[j].value;
      if (x > c.h) c.h = x;
      if (x < c.l) c.l = x;
    }
    return c;
  }

  function rebuild(pts, P, key) {
    eng = new Engine();
    let a = 0, open = Math.floor(pts[0].time / P) * P, first = true;
    for (let j = 1; j <= pts.length; j++) {
      const o = j < pts.length ? Math.floor(pts[j].time / P) * P : null;
      if (o === open) continue;
      if (o === null) break;
      if (!first) eng.push(bar(pts, a, j, open)); // найперша свічка може бути обрізана
      first = false;
      a = j; open = o;
    }
    const last = pts[pts.length - 1];
    feed = { key, P, t0: pts[0].time, idx: a, open, n: pts.length, lastV: last.value, lastT: last.time, price: last.value, seen: performance.now(), form: bar(pts, a, pts.length, open) };
    feed.forming = formingNow();
    settle(pts);
    dirty = true;
  }

  /* щойно відкрита свічка завжди схожа на харамі чи доджі, тому чекаємо 40% її часу */
  const formingNow = () => (feed.lastT - feed.open >= feed.P * 0.4 ? eng.forming(feed.form) : null);

  /* ---------- час угоди та виплата з панелі платформи ---------- */

  /* «00:03:00» чи «3:00»; для годинника «18:44» означає години й хвилини */
  const secs = (t, clock) => {
    const m = /(\d{1,2}):(\d\d)(?::(\d\d))?/.exec(t || '');
    if (!m) return null;
    const a = +m[1], b = +m[2];
    return m[3] === undefined ? (clock ? a * 3600 + b * 60 : a * 60 + b) : a * 3600 + b * 60 + +m[3];
  };
  const text = (q) => { const e = document.querySelector(q); return e ? e.textContent : ''; };
  let panel = { exp: null, payout: null }, panelAt = -1e9;
  function readPanel() {
    if (performance.now() - panelAt < 500) return panel;
    panelAt = performance.now();
    // другий режим платформи: замість тривалості стоїть час закриття, тоді поруч написано UTC
    const clock = /UTC/.test(text('.block--expiration-inputs'));
    let exp = secs(text('.block--expiration-inputs .value__val'), clock);
    if (exp !== null && clock) {
      const now = secs(text('.current-time__time'), true);
      exp = now === null ? null : (exp - now + 86400) % 86400;
    }
    const pay = /(\d{1,3})%/.exec(text('.payout__text-p'));
    panel = { exp: exp >= 3 ? exp : null, payout: pay ? +pay[1] : null };
    return panel;
  }
  const expiry = (P) => (cfg.exp === 'auto' ? readPanel().exp || P : +cfg.exp || P);

  /* ---------- сигнали та журнал ---------- */

  let banner = null;

  /* Журнал: тільки сигнали, показані наживо, з ціною в момент показу. На історії точну ціну входу не дізнатись. */
  const LOG = 'pocket-markup-log';
  let journal = [];
  try { journal = JSON.parse(localStorage.getItem(LOG) || '[]'); if (!Array.isArray(journal)) journal = []; } catch (e) { journal = []; }
  const saveLog = () => { try { localStorage.setItem(LOG, JSON.stringify(journal)); } catch (e) { /* приватний режим */ } };

  function onSignal(s, P) {
    if (!cfg.signals || s.power < cfg.minPower) return;
    s.exp = expiry(P);
    liveLog.push(s);
    banner = s;
    beep(s.dir);
  }

  const idxAt = (pts, t) => {
    let a = 0, b = pts.length;
    while (a < b) { const m = (a + b) >> 1; if (pts[m].time <= t) a = m + 1; else b = m; }
    return a - 1;
  };

  /* Результат: ціна через час угоди проти ціни в момент сигналу. */
  function settle(pts) {
    const due = liveLog.filter((s) => feed.lastT >= s.t + s.exp);
    if (!due.length) return;
    liveLog = liveLog.filter((s) => !due.includes(s));
    for (const s of due) {
      const end = s.t + s.exp;
      const x = pts[idxAt(pts, end)];
      if (!x || end - x.time > 3) continue; // був обрив зв'язку: справжньої ціни закриття не знаємо
      journal.push({ t: Math.round(s.t), a: feed.key, d: s.dir, e: s.exp, p: s.power, r: Math.sign((x.value - s.price) * s.dir) });
      if (journal.length > 1000) journal = journal.slice(-1000);
      saveLog();
    }
  }

  /* ---------- звук ---------- */

  let audio = null;
  const unlock = () => { // Safari дозволяє звук лише після дотику до екрана
    try {
      const A = window.AudioContext || window.webkitAudioContext;
      if (!A || !cfg.sound) return;
      audio = audio || new A();
      if (audio.state !== 'running') audio.resume();
    } catch (e) { /* без звуку */ }
  };
  for (const t of ['touchend', 'click']) document.addEventListener(t, unlock, { capture: true, passive: true });

  /* два тони: вгору — підвищення, вниз — зниження */
  function beep(dir) {
    if (!cfg.sound || !audio || audio.state !== 'running') return;
    (dir > 0 ? [620, 930] : [930, 620]).forEach((hz, k) => {
      const o = audio.createOscillator(), v = audio.createGain(), t = audio.currentTime + k * 0.16;
      o.type = 'sine'; o.frequency.value = hz;
      v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(0.25, t + 0.02); v.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      o.connect(v); v.connect(audio.destination); o.start(t); o.stop(t + 0.16);
    });
  }

  /* ---------- кадр ---------- */

  function frame() {
    if (!chart || !cv) return;
    try { draw(); } catch (e) { if (!frame.err) { frame.err = e; console.warn('[pocket-markup]', e); } }
  }

  let srv = 0, srvAt = 0;
  function draw() {
    const { plot, canvas } = chart;
    const w = parseFloat(canvas.style.width) || canvas.clientWidth, h = parseFloat(canvas.style.height) || canvas.clientHeight;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (w !== W || h !== H || dpr !== DPR || cv.width !== Math.round(w * dpr)) {
      W = w; H = h; DPR = dpr;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      cv.style.width = `${w}px`; cv.style.height = `${h}px`;
      dirty = true;
    }
    const f = cfg.on ? sync() : null;
    const el = plot.currentElement;
    const now = feed ? feed.lastT + Math.min(2, (performance.now() - feed.seen) / 1000) : 0;
    const left = banner && feed ? Math.ceil(banner.t + banner.exp - now) : 0;
    // «входити зараз» показуємо лише перші секунди після дотику, далі лишається тільки лінія входу
    const fresh = left > 0 && now - banner.t < Math.min(30, Math.max(5, feed.P * 0.1));
    if (plot.currentServerTime !== srv) { srv = plot.currentServerTime; srvAt = performance.now(); }
    const stale = !!f && performance.now() - Math.max(f.seen, srvAt) > STALE;
    const s = f ? `${stale}|${plot.shift}|${plot.secondWidth}|${el.minVal}|${el.maxVal}|${el.height}|${el.bottomMarginPixels}|${left > 0}|${fresh}` : `off${note}`;
    if (!dirty && s === sig) return;
    sig = s; dirty = false;

    const t0 = performance.now();
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.clearRect(0, 0, W, H);
    updateChip(f, fresh, stale);
    if (!f) return;

    const P = f.P, c = eng.c, n = c.length;
    const X = (t) => plot.getXFromTime(t);
    const Y = (v) => el.getYFromValue(v);
    const tOf = (i) => (i < n ? c[i].t : f.open + (i - n) * P);
    const cw = Math.max(2, plot.pointsManager.candleWidth || P * plot.secondWidth * 0.7);
    const floor = (el.height ? el.height + 20 : H) - (el.bottomMarginPixels - 24); // нижче панель угоди; el.height меншає, коли ввімкнено RSI чи інший індикатор знизу
    const R = W - 62; // справа шкала цін
    const view = { X, Y, tOf, cw, R, floor, P, n, f, nowX: X(f.open) + cw / 2 };
    const taken = reserved();
    taken.floor = floor; taken.right = R;

    taken.candles = [];
    for (let i = n; i >= 0; i--) {
      const q = i < n ? c[i] : f.form, x = X(i < n ? q.t : f.open);
      if (x < -cw) break;
      const y = Y(Math.max(q.o, q.c));
      taken.candles.push({ x: x - cw / 2, y, w: cw, h: Math.max(2, Y(Math.min(q.o, q.c)) - y) }, { x: x - 1, y: Y(q.h), w: 2, h: Math.max(2, Y(q.l) - Y(q.h)) });
    }

    g.save();
    g.beginPath(); g.rect(0, 0, W, floor); g.clip();
    g.font = FONT; g.textBaseline = 'middle';
    const entry = cfg.signals && left > 0 && !stale ? placeEntry(view, taken, fresh) : null;
    if (cfg.channel) drawChannel(view);
    const levels = cfg.levels ? drawLevels(view) : [];
    const zones = drawZones(view);
    if (cfg.shapes) drawShapes(view, taken);
    if (cfg.patterns !== 'off') drawPattern(view, taken, entry);
    labelZones(view, entry ? zones.filter((q) => q.z !== banner.zone) : zones, taken);
    labelLevels(view, levels, taken);
    if (cfg.structure) drawStructure(view, taken);
    if (entry) drawEntry(entry);
    g.restore();
    perf.draw = performance.now() - t0;
  }

  /* місця, зайняті кнопками самої платформи: підписи туди не кладемо */
  let held = [], heldAt = 0;
  function reserved() {
    const t = performance.now();
    if (t - heldAt > 1000) {
      heldAt = t;
      const o = chart.canvas.getBoundingClientRect();
      held = [...document.querySelectorAll('.pair-number-wrap, .items, .current-time')].concat(chip || []).map((e) => {
        const q = e.getBoundingClientRect();
        return { x: q.left - o.left - 3, y: q.top - o.top - 2, w: q.width + 6, h: q.height + 4 };
      }).filter((q) => q.w > 6 && q.y < H && q.y + q.h > 0);
    }
    const out = held.slice(), { core, minMaxElement: m } = chart.plot;
    for (const id of m && core.dynamicGraphicsIndex ? [m.maxElementId, m.minElementId] : []) { // ціна максимуму й мінімуму на самому графіку
      const e = (core.dynamicGraphicsIndex[id] || {}).graphics;
      if (!e || !e.visible || typeof e.getBounds !== 'function') continue;
      const q = e.getBounds();
      if (q.width > 10 && q.width < 140 && q.height < 40) out.push({ x: q.x - 2, y: q.y - 2, w: q.width + 4, h: q.height + 4 });
    }
    return out;
  }

  /* ---------- примітиви ---------- */

  const box = (x, y, w, h, r) => {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  };

  const free = (taken, r) => !taken.some((q) => r.x < q.x + q.w && q.x < r.x + r.w && r.y < q.y + q.h && q.y < r.y + r.h);

  /* підпис; пробує кілька місць і не лягає на інший підпис */
  function label(text, color, spots, taken, opt) {
    opt = opt || {};
    g.font = opt.font || FONT;
    const w = g.measureText(text).width + 10, h = opt.h || 15;
    let best = null, cost = Infinity;
    spots.forEach(([x0, y0, extra], k) => {
      const q = { x: Math.max(3, Math.min(x0, taken.right - w)), y: y0, w, h };
      if (y0 < 2 || y0 + h > taken.floor || !free(taken, q)) return;
      const c = hides(taken.candles, q) + (extra === undefined ? k * 12 : extra) + Math.abs(q.x - x0) * 2;
      if (c < cost) { cost = c; best = q; }
    });
    if (!best || cost > (opt.max || Infinity)) return null;
    taken.push(best);
    g.textAlign = 'left';
    if (opt.bare) { g.lineWidth = 3; g.lineJoin = 'round'; g.strokeStyle = 'rgba(14,18,28,.7)'; g.strokeText(text, best.x + 5, best.y + h / 2 + 0.5); }
    else { g.fillStyle = C.bg; box(best.x, best.y, w, h, 4); g.fill(); }
    g.fillStyle = color; g.fillText(text, best.x + 5, best.y + h / 2 + 0.5);
    return best;
  }

  /* скільки пікселів свічок закриє підпис */
  function hides(candles, r) {
    let s = 0;
    for (const c of candles) {
      const w = Math.min(r.x + r.w, c.x + c.w) - Math.max(r.x, c.x), h = Math.min(r.y + r.h, c.y + c.h) - Math.max(r.y, c.y);
      if (w > 0 && h > 0) s += w * h;
    }
    return s;
  }

  /* ---------- шари ---------- */

  /* межа проходить точно через дотики (крапки), товста смуга лежить усередині каналу */
  function drawChannel(v) {
    const ch = eng.channel;
    if (!ch) return;
    const i1 = v.n + Math.ceil((v.R - v.nowX) / (v.P * chart.plot.secondWidth)), x1 = v.X(v.tOf(i1));
    g.save();
    g.beginPath(); g.rect(0, 0, v.R, H); g.clip();
    for (const [l, inside] of [[ch.high, -ch.band], [ch.low, ch.band]]) {
      if (!l) continue;
      const x0 = v.X(v.tOf(l.i)), a = lineAt(l, l.i), b = lineAt(l, i1);
      g.fillStyle = rgba(C.channel, 0.2);
      g.beginPath(); g.moveTo(x0, v.Y(a)); g.lineTo(x1, v.Y(b)); g.lineTo(x1, v.Y(b + inside)); g.lineTo(x0, v.Y(a + inside)); g.fill();
      g.strokeStyle = rgba(C.channel, 0.95); g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(x0, v.Y(a)); g.lineTo(x1, v.Y(b)); g.stroke();
      dots(v, l.tips, C.channel);
    }
    g.restore();
  }

  /* місця, де тінь торкнулась лінії чи рівня */
  function dots(v, tips, col) {
    g.fillStyle = col;
    for (const t of tips) { g.beginPath(); g.arc(v.X(v.tOf(t.i)), v.Y(t.p), 2, 0, 7); g.fill(); }
  }

  /* підтримка й опір: такі самі зони, як FVG та OB; що більше дотиків, то яскравіше */
  function drawLevels(v) {
    const { support, resistance } = eng.supportResistance(v.f.price), out = [];
    for (const [l, name] of [[resistance, 'Сопротивление'], [support, 'Поддержка']]) {
      if (!l) continue;
      const x0 = Math.max(-10, v.X(l.t0)), m = v.Y(l.p), y0 = Math.min(v.Y(l.hi), m - 4), y1 = Math.max(v.Y(l.lo), m + 4);
      if (y1 < 0 || y0 > v.floor || x0 > v.R) continue;
      const strong = l.n >= 3;
      g.fillStyle = rgba(C.level, strong ? 0.2 : 0.11); g.fillRect(x0, y0, v.R - x0, y1 - y0);
      g.strokeStyle = rgba(C.level, strong ? 0.85 : 0.5); g.lineWidth = 1;
      g.strokeRect(x0, y0, v.R - x0, y1 - y0);
      dots(v, l.tips, C.level);
      out.push({ name, y0, y1, up: l === resistance });
    }
    return out;
  }

  function labelLevels(v, levels, taken) {
    g.font = FONT;
    for (const { name, y0, y1, up } of levels) {
      const R = v.R - g.measureText(name).width - 12, mid = (y0 + y1) / 2 - 7.5, out = up ? y0 - 15 : y1 + 1, back = up ? y1 + 1 : y0 - 15;
      // спершу всередині зони, інакше одразу над чи під нею
      const ys = y1 - y0 >= 12 ? [mid, out, back] : [out, back];
      label(name, C.level, ys.reduce((a, y, k) => a.concat([0, 40, 80, 130, 180].map((d) => [Math.max(4, R - d), y, k * 15 + d * 0.3])), []), taken, { bare: true });
    }
  }

  function drawZones(v) {
    const out = [], hot = banner && banner.zone;
    for (const z of eng.visibleZones(v.f.price, cfg.fvg ? 1 : 0, cfg.ob ? 1 : 0)) {
      const ob = z.kind === 'OB', col = ob ? (z.dir > 0 ? C.obUp : C.obDown) : z.dir > 0 ? C.up : C.down;
      const x0 = Math.max(-10, v.X(z.t0) - (ob ? v.cw / 2 : 0)), y0 = v.Y(z.top), y1 = v.Y(z.bot);
      if (y1 < 0 || y0 > v.floor || x0 > v.R) continue;
      const fresh = z.touched === null, h = Math.max(3, y1 - y0), w = v.R - x0;
      g.fillStyle = rgba(col, (fresh ? 0.15 : 0.06) + (z === hot ? 0.12 : 0)); g.fillRect(x0, y0, w, h);
      g.strokeStyle = rgba(col, fresh ? 0.75 : 0.35); g.lineWidth = z === hot ? 1.6 : 1; g.setLineDash(fresh ? [] : [4, 3]);
      if (ob) g.strokeRect(x0, y0, w, h);
      else { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + w, y0); g.moveTo(x0, y1); g.lineTo(x0 + w, y1); g.stroke(); }
      g.setLineDash([]);
      out.push({ z, col, x0, y0, y1: y0 + h });
    }
    return out;
  }

  function labelZones(v, zones, taken) {
    for (const { z, col, y0, y1 } of zones) {
      const a = Math.max(2, y0), b = Math.min(v.floor - 2, y1), R = v.R - 32;
      const yy = b - a >= 10 ? (a + b) / 2 - 7.5 : Math.min(v.floor - 17, z.dir > 0 ? y1 + 1 : y0 - 16);
      label(z.kind, col, [[R, yy], [R - 34, yy], [R, yy + 15], [R, yy - 15], [R - 68, yy]], taken, { bare: true });
    }
  }

  function drawStructure(v, taken) {
    for (const b of eng.breaks.slice(-2)) {
      const x0 = v.X(v.tOf(b.from)), x1 = v.X(v.tOf(b.i)), y = v.Y(b.p);
      if (x1 < 0 || x0 > v.R) continue;
      const col = b.dir > 0 ? C.up : C.down;
      g.strokeStyle = rgba(col, 0.75); g.lineWidth = 1; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); g.setLineDash([]);
      if (x1 - x0 > 26) tiny(b.type, (x0 + x1) / 2, y + (b.dir > 0 ? -7 : 8), col, taken);
    }
    for (const p of eng.pivots.slice(-5)) {
      if (!p.tag) continue;
      const x = v.X(p.t);
      if (x < 0 || x > v.R) continue;
      tiny(p.tag, x, v.Y(p.p) + (p.k > 0 ? -9 : 10), p.tag[0] === 'H' ? C.up : C.down, taken);
    }
  }

  function tiny(text, x, y, col, taken) {
    g.font = '600 9px -apple-system, "SF Pro Text", "Noto Sans", sans-serif';
    const w = g.measureText(text).width + 2, r = { x: x - w / 2, y: y - 6, w, h: 12 };
    if (!free(taken, r) || r.y + 12 > taken.floor) return;
    taken.push(r);
    g.textAlign = 'center'; g.lineWidth = 3; g.strokeStyle = 'rgba(14,18,28,.85)'; g.strokeText(text, x, y);
    g.fillStyle = rgba(col, 0.9); g.fillText(text, x, y);
  }

  function drawShapes(v, taken) {
    const s = eng.shapes[eng.shapes.length - 1];
    if (!s || !s.dir || v.n - s.t > 6) return; // тільки фігура, що склалася щойно
    g.strokeStyle = rgba(C.marker, 0.55); g.lineWidth = 1.3; g.setLineDash([6, 4]); g.lineJoin = 'round';
    let top = null;
    for (const line of s.lines) {
      g.beginPath();
      line.forEach((q, k) => { const x = v.X(v.tOf(q.i)), y = v.Y(q.p); if (k) g.lineTo(x, y); else g.moveTo(x, y); if (!top || (s.dir > 0 ? y > top[1] : y < top[1])) top = [x, y]; });
      g.stroke();
    }
    g.setLineDash([]);
    if (top[0] < 0 || top[0] > v.R || top[1] < 24 || top[1] > v.floor - 20) return;
    const a = s.dir > 0 ? ' ↑' : s.dir < 0 ? ' ↓' : '', x = Math.max(6, top[0] - 30);
    const up = s.dir <= 0;
    label(s.name.replace(/ [↑↓]$/, '') + a, '#e8eef8', [0, 1, 2].reduce((l, k) => l.concat([[x, up ? top[1] - 20 - 17 * k : top[1] + 6 + 17 * k], [x + 50, up ? top[1] - 20 - 17 * k : top[1] + 6 + 17 * k]]), []), taken, { max: 200 });
  }

  /* Один патерн: той, що є зараз. Або на поточній свічці, або на щойно закритій. Минулі не показуємо. */
  function currentPattern(v) {
    const weight = (p) => (p.place ? 100 : 0) + p.w;
    const last = eng.patterns[eng.patterns.length - 1];
    let best = null;
    for (const p of [v.f.forming, last && last.i === v.n - 1 ? last : null]) {
      if (!p) continue;
      let dir = p.dir, place = p.place;
      if (!dir) { // доджи чи волчок мають напрям лише біля зони або рівня, від якої можлива реакція
        const up = eng.placeOf(p.i, p.n, 1, v.f.form), down = eng.placeOf(p.i, p.n, -1, v.f.form);
        if (!up === !down) continue;
        dir = up ? 1 : -1; place = up || down;
      }
      if (cfg.patterns === 'zone' && !place) continue;
      const q = Object.assign({}, p, { dir, place, live: p === v.f.forming });
      if (!best || weight(q) > weight(best)) best = q;
    }
    return best;
  }

  /* тонкий прямокутник по тілах свічок (тіні не входять), назва і стрілка */
  function drawPattern(v, taken, entry) {
    const p = currentPattern(v);
    if (!p || (entry && entry.text && entry.s.dir !== p.dir)) return; // у момент входу на екрані одна стрілка, а не дві протилежні
    const pad = 2.5;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let j = p.i - p.n + 1; j <= p.i; j++) {
      const c = j < v.n ? eng.c[j] : v.f.form, x = v.X(v.tOf(j));
      x0 = Math.min(x0, x - v.cw / 2 - pad); x1 = Math.max(x1, x + v.cw / 2 + pad);
      y0 = Math.min(y0, v.Y(Math.max(c.o, c.c)) - pad); y1 = Math.max(y1, v.Y(Math.min(c.o, c.c)) + pad);
    }
    if (x1 < 0 || x0 > v.R) return;
    if (y1 - y0 < 7) { const m = (y0 + y1) / 2; y0 = m - 3.5; y1 = m + 3.5; } // доджи: тіло майже нульове
    g.strokeStyle = rgba(C.marker, 0.9); g.lineWidth = 1;
    g.setLineDash(p.live ? [3, 2] : []); // пунктир: свічка ще не закрилась
    box(x0, y0, x1 - x0, y1 - y0, 2); g.stroke(); g.setLineDash([]);

    const text = `${p.name.replace(/ [↑↓]$/, '')} ${p.dir > 0 ? '↑' : '↓'}`;
    g.font = FONT_P;
    const w = g.measureText(text).width + 10, x = (x0 + x1) / 2 - w / 2, spots = [];
    // впритул до прямокутника: бажано з боку входу, але краще з іншого боку, ніж далеко
    for (const d of [0, 8, 16, 26, 38]) for (const dx of [0, -w / 4, w / 4, -w / 2 + 12, w / 2 - 12]) for (const up of [p.dir < 0, p.dir > 0]) {
      spots.push([Math.min(x + dx, v.R - w), up ? y0 - 19 - d : y1 + 3 + d, d * 5 + Math.abs(dx) * 0.3 + (up === p.dir < 0 ? 0 : 45)]);
    }
    label(text, p.dir > 0 ? C.up : C.down, spots, taken, { font: FONT_P, h: 16 });
    g.font = FONT;
  }

  /* вхід: займаємо місце під напис, малюємо останнім */
  function placeEntry(v, taken, fresh) {
    const s = banner, y = v.Y(s.price), e = { s, y, x: v.X(s.t), R: v.R };
    if (!fresh) return e;
    const pay = readPanel().payout; // за низької виплати треба вгадувати значно частіше, тож про це варто знати до входу
    e.text = `${s.dir > 0 ? 'ВВЕРХ ↑' : 'ВНИЗ ↓'} ${fmt(s.exp)}${pay && pay < 80 ? ` · выплата ${pay}%` : ''}`;
    g.font = FONT_B;
    const w = g.measureText(e.text).width + 16, h = 24;
    e.r = { x: Math.max(4, Math.min(v.nowX + 10, W - w - 4)), y: Math.max(4, Math.min(v.floor - h - 4, s.dir > 0 ? y + 10 : y - 10 - h)), w, h };
    taken.push(e.r);
    g.font = FONT;
    return e;
  }

  function drawEntry({ s, x, y, R, r, text }) {
    const col = s.dir > 0 ? C.up : C.down;
    g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash([5, 3]);
    g.beginPath(); g.moveTo(x, y); g.lineTo(R, y); g.stroke(); g.setLineDash([]);
    g.fillStyle = col; g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill();
    if (!text) return;
    g.fillStyle = C.bg; box(r.x, r.y, r.w, r.h, 7); g.fill();
    g.lineWidth = 1.5; g.stroke();
    g.font = FONT_B; g.fillStyle = col; g.textAlign = 'left'; g.fillText(text, r.x + 8, r.y + r.h / 2 + 0.5);
  }

  /* ---------- статус на графіку та меню ---------- */

  let chip = null, sheet = null, chipKey = '';

  function mountChip(parent) {
    chip = document.createElement('button');
    chip.type = 'button';
    chip.setAttribute('data-pocket-markup-chip', '');
    chip.setAttribute('aria-label', 'Авторазметка: статус и настройки');
    chip.style.cssText = `position:absolute;right:6px;top:51px;z-index:5;min-width:36px;height:36px;padding:0;display:flex;align-items:center;justify-content:center;border-radius:18px;border:1.5px solid ${C.muted};background:${C.bg};color:#fff;font:700 12px -apple-system,"SF Pro Text","Noto Sans",sans-serif;letter-spacing:.2px;white-space:nowrap;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent`;
    const stop = (e) => e.stopPropagation();
    for (const t of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'mouseup', 'pointerdown']) chip.addEventListener(t, stop, { passive: true });
    chip.addEventListener('click', (e) => { e.stopPropagation(); toggleSheet(); });
    parent.appendChild(chip);
    chipKey = '';
  }

  const ICON = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M5 2v3M5 12v4M13 2v4M13 13v3"/><rect x="3" y="5" width="4" height="7" rx="1"/><rect x="11" y="6" width="4" height="7" rx="1"/></svg>';

  /* кругла кнопка без тексту: сіра — чекаємо, жовта стрілка — ціна біля зони, зелена чи червона — дотик */
  const STALE = 10000; // стоять і ціна, і час сервера: обрив зв'язку, а не тихий ринок
  function updateChip(f, fresh, stale) {
    if (!chip) return;
    let text = '', col = C.muted, big = false;
    if (cfg.on && !f) text = note;
    else if (cfg.on && stale) { text = 'Нет новых цен'; col = C.down; }
    else if (cfg.on && cfg.signals) {
      const nx = fresh ? null : eng.next(f.price), dir = fresh ? banner.dir : nx && nx.atr < 0.5 ? nx.zone.dir : 0;
      if (dir) { text = dir > 0 ? '↑' : '↓'; big = true; col = !fresh ? C.level : dir > 0 ? C.up : C.down; }
    }
    if (text + col === chipKey) return;
    chipKey = text + col;
    if (text) chip.textContent = text; else chip.innerHTML = ICON;
    chip.style.padding = text && !big ? '0 12px' : '0';
    chip.style.fontSize = big ? '20px' : '12px';
    chip.style.borderColor = col; chip.style.color = col === C.muted ? '#dfe6f1' : col;
  }

  function toggleSheet() {
    if (sheet) { sheet.remove(); sheet = null; return; }
    sheet = document.createElement('div');
    sheet.setAttribute('data-pocket-markup-sheet', '');
    sheet.style.cssText = 'position:fixed;inset:0;z-index:2147483000';
    document.body.appendChild(sheet);
    renderSheet();
  }

  function renderSheet() {
    const root = sheet.shadowRoot || sheet.attachShadow({ mode: 'open' });
    const win = journal.filter((x) => x.r > 0).length, all = win + journal.filter((x) => x.r < 0).length;
    const pay = readPanel().payout, even = pay ? 10000 / (100 + pay) : null, one = (x) => x.toFixed(1).replace('.', ',');
    const sw = (k, t) => `<label class="row"><b>${t}</b><input type="checkbox" data-k="${k}" ${cfg[k] ? 'checked' : ''}></label>`;
    const seg = (k, arr) => `<div class="seg">${arr.map(([v, t]) => `<button type="button" data-s="${k}" data-v="${v}" class="${String(cfg[k]) === String(v) ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    root.innerHTML = `<style>
      *{box-sizing:border-box;margin:0}
      .bg{position:absolute;inset:0;background:rgba(4,7,14,.55)}
      .card{position:absolute;left:0;right:0;bottom:0;max-width:520px;margin:auto;max-height:82%;overflow:auto;-webkit-overflow-scrolling:touch;background:#141926;color:#e9eef7;border-radius:18px 18px 0 0;padding:14px 16px calc(18px + env(safe-area-inset-bottom));font:400 15px/1.35 -apple-system,"SF Pro Text","Noto Sans",sans-serif}
      .head{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
      h2{font-size:18px;font-weight:700}
      button{font:inherit;color:inherit;border:0;background:#232b3d;border-radius:10px;min-height:44px;padding:0 14px;cursor:pointer;touch-action:manipulation}
      .row{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:50px;border-bottom:1px solid #222a3b;cursor:pointer}
      .row b{font-weight:600}
      input{appearance:none;-webkit-appearance:none;flex:none;width:48px;height:28px;border-radius:14px;background:#39435a;position:relative;transition:background .15s}
      input:before{content:"";position:absolute;left:3px;top:3px;width:22px;height:22px;border-radius:50%;background:#fff;transition:transform .15s}
      input:checked{background:${C.up}}input:checked:before{transform:translateX(20px)}
      h3{font-size:13px;font-weight:600;color:#94a3ba;margin:16px 0 8px}
      .seg{display:flex;flex-wrap:wrap;gap:6px}.seg button{flex:1 0 auto;font-size:14px;padding:0 11px}
      .seg .on{background:#e9eef7;color:#141926;font-weight:700}
      .stat b{display:block;color:#e9eef7;font-size:15px;margin-bottom:4px}.reset{display:block;margin-top:10px;font-size:14px}.stat{background:#1b2232;border-radius:12px;padding:12px;margin-top:16px;font-size:13.5px;color:#b8c4d6}
      :focus-visible{outline:2px solid #7cb7ff;outline-offset:2px}
      @media (prefers-reduced-motion:reduce){*{transition:none!important}}
    </style>
    <div class="bg"></div>
    <div class="card" role="dialog" aria-modal="true" aria-label="Настройки авторазметки">
      <div class="head"><h2>Авторазметка</h2><button type="button" class="x">Закрыть</button></div>
      ${sw('on', 'Разметка')}
      ${sw('fvg', 'FVG')}
      ${sw('ob', 'Ордер-блоки')}
      ${sw('levels', 'Поддержка и сопротивление')}
      ${sw('channel', 'Трендовый канал')}
      ${sw('signals', 'Сигнал при касании зоны')}
      ${sw('sound', 'Звук сигнала')}
      ${sw('shapes', 'Фигуры')}
      ${sw('structure', 'Структура: HH, HL, BOS')}
      <h3>Свечные паттерны</h3>${seg('patterns', [['all', 'Все'], ['zone', 'От зон и уровней'], ['off', 'Нет']])}
      <h3>Время сделки</h3>${seg('exp', [['auto', 'Как в Auto-close'], [0, '1 свеча'], [60, '1 мин'], [180, '3 мин'], [300, '5 мин'], [600, '10 мин'], [900, '15 мин']])}
      <h3>Сигналы</h3>${seg('minPower', [[1, 'Все'], [2, 'Сильные'], [3, 'Самые сильные']])}
      <div class="stat"><b>${all ? `Твои живые сигналы: ${win} из ${all} (${Math.round((win / all) * 100)}%)` : 'Живых сигналов пока нет'}</b>${even ? `При выплате ${pay}% в ноль выходишь от ${one(even)}%. ` : ''}${all && all < 100 ? 'До 100 сигналов процент случайный. ' : ''}На истории сигналы дают около 50%, как монета: смотри на разметку, а не только на стрелку.${all ? '<button type="button" class="reset">Очистить статистику</button>' : ''}</div>
    </div>`;
    const redo = () => { save(); dirty = true; };
    root.querySelector('.bg').onclick = root.querySelector('.x').onclick = toggleSheet;
    root.querySelectorAll('input').forEach((i) => { i.onchange = () => { cfg[i.dataset.k] = i.checked; redo(); }; });
    const rs = root.querySelector('.reset');
    if (rs) rs.onclick = () => { journal = []; saveLog(); renderSheet(); };
    root.querySelectorAll('[data-s]').forEach((b) => {
      b.onclick = () => {
        const v = b.dataset.v; cfg[b.dataset.s] = isNaN(v) ? v : +v; if (b.dataset.s === 'exp') cfg.expSet = true; redo();
        const y = root.querySelector('.card').scrollTop; renderSheet(); root.querySelector('.card').scrollTop = y;
      };
    });
  }

  /* ---------- старт ---------- */

  window.__pocketMarkup = {
    version: VERSION,
    get state() { return { chart, eng, feed, cfg, perf, banner, journal, panel: readPanel(), audio: audio && audio.state, err: frame.err }; },
    redraw() { dirty = true; },
  };
  attach();
  setInterval(attach, 400);
})();

})();
