/*
 * Шар розмітки поверх графіка Pocket Option.
 * Тільки читає свічки та масштаб із графіка на сторінці й малює на власному canvas.
 * Нічого не натискає, угод не відкриває, нікуди нічого не надсилає.
 */
(function () {
  'use strict';
  if (window.__pocketMarkup) return;

  const { Engine, lineAt } = window.PMEngine || PMEngine;
  const VERSION = '__VERSION__';

  /* ---------- налаштування ---------- */

  const DEF = { on: true, fvg: true, ob: true, levels: true, channel: true, structure: true, patterns: 'zone', shapes: true, signals: true, exp: 0, minPower: 1 };
  const KEY = 'pocket-markup';
  let cfg = Object.assign({}, DEF);
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* приватний режим */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* приватний режим */ } };

  const C = {
    up: '#2fd18b', down: '#ff5d6c', obUp: '#4da3ff', obDown: '#ff9f43',
    level: '#f2cf63', channel: '#b79bff', marker: '#ffffff', muted: '#8fa0b8', bg: 'rgba(14,18,28,.92)',
  };
  const FONT = '600 10px -apple-system, "SF Pro Text", "Noto Sans", sans-serif';
  const FONT_B = '700 12px -apple-system, "SF Pro Text", "Noto Sans", sans-serif';

  const rgba = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const fmt = (s) => (s < 60 ? `${s} с` : s % 60 ? `${Math.floor(s / 60)} мин ${s % 60} с` : `${s / 60} мин`);

  /* ---------- пошук графіка на сторінці ---------- */

  function findChart() {
    for (const cv of document.querySelectorAll('canvas.plot, .chart-container canvas')) {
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

  function detach() {
    if (chart && chart.off) chart.off();
    if (cv) cv.remove();
    if (chip) chip.remove();
    chart = cv = g = null;
  }

  /* ---------- дані: тики графіка -> свічки -> рушій ---------- */

  const volumeMap = (pm) => {
    const m = new Map();
    for (const v of pm.volumes || []) m.set(v.time, v.value);
    return m;
  };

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
      rebuild(pts, P, key, volumeMap(pm));
      return feed;
    }
    if (feed.n === n && feed.lastV === lastPt.value && feed.lastT === lastPt.time) return feed;

    // новий тик: дочитуємо тільки те, чого ще не бачили
    const t0 = performance.now();
    let start = feed.idx;
    for (let j = feed.idx; j < n; j++) {
      const o = Math.floor(pts[j].time / P) * P;
      if (o !== feed.open) {
        const done = bar(pts, start, j, feed.open);
        const v = (pm.volumes || []).find((x) => x.time === feed.open);
        done.v = v ? v.value : done.v;
        eng.push(done);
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
    const c = { t, o: pts[a].value, h: -Infinity, l: Infinity, c: pts[b - 1].value, v: 0, n: b - a };
    let prev = null;
    for (let j = a; j < b; j++) {
      const x = pts[j].value;
      if (x > c.h) c.h = x;
      if (x < c.l) c.l = x;
      if (x !== prev) c.v++;
      prev = x;
    }
    return c;
  }

  function rebuild(pts, P, key, vol) {
    eng = new Engine();
    let a = 0, open = Math.floor(pts[0].time / P) * P, first = true;
    for (let j = 1; j <= pts.length; j++) {
      const o = j < pts.length ? Math.floor(pts[j].time / P) * P : null;
      if (o === open) continue;
      if (o === null) break;
      const c = bar(pts, a, j, open);
      if (vol.has(open)) c.v = vol.get(open);
      if (!first) eng.push(c); // найперша свічка може бути обрізана
      first = false;
      a = j; open = o;
    }
    const last = pts[pts.length - 1];
    feed = { key, P, t0: pts[0].time, idx: a, open, n: pts.length, lastV: last.value, lastT: last.time, price: last.value, seen: performance.now(), form: bar(pts, a, pts.length, open) };
    // сигнали, які вже були показані наживо, мають пріоритет над перерахованими
    for (const s of liveLog) {
      const k = eng.signals.findIndex((q) => q.t <= s.t && s.t < q.t + P);
      if (k >= 0) { s.i = eng.signals[k].i; s.zone = eng.signals[k].zone; eng.signals[k] = s; }
    }
    feed.forming = formingNow();
    settle(pts);
    dirty = true;
  }

  /* щойно відкрита свічка завжди схожа на харамі чи доджі, тому чекаємо 40% її часу */
  const formingNow = () => (feed.lastT - feed.open >= feed.P * 0.4 ? eng.forming(feed.form) : null);

  /* ---------- сигнали та чесна статистика ---------- */

  let banner = null;

  const expiry = () => cfg.exp || (feed ? feed.P : 60);

  function onSignal(s, P) {
    s.exp = cfg.exp || P;
    liveLog.push(s);
    if (s.power >= cfg.minPower) banner = s;
    if (navigator.vibrate) navigator.vibrate(60);
  }

  const idxAt = (pts, t) => {
    let a = 0, b = pts.length;
    while (a < b) { const m = (a + b) >> 1; if (pts[m].time <= t) a = m + 1; else b = m; }
    return a - 1;
  };

  /* Результат кожного сигналу: ціна через час експірації проти ціни входу. */
  function settle(pts) {
    const P = feed.P, e = expiry(), c = eng.c;
    let win = 0, loss = 0;
    for (const s of eng.signals) {
      if (s.res !== undefined && s.resE === (s.live ? s.exp : e)) { /* вже пораховано */ } else {
        s.res = undefined;
        const E = s.live ? s.exp : e;
        let out = null;
        if (s.live) {
          if (feed.lastT >= s.t + E) out = pts[idxAt(pts, s.t + E)].value;
        } else if (c[s.i] && c[s.i].n > 8) {
          // є справжні тики: шукаємо момент дотику і ціну рівно через E секунд
          const f = idxAt(pts, c[s.i].t - 0.001) + 1;
          let k = f;
          while (k < pts.length && pts[k].time < c[s.i].t + P && (s.dir > 0 ? pts[k].value > s.price : pts[k].value < s.price)) k++;
          const x = pts[k];
          if (x && feed.lastT >= x.time + E) { s.price = x.value; out = pts[idxAt(pts, x.time + E)].value; }
        } else if (E % P === 0) {
          const k = s.i + E / P;
          if (c[k]) out = c[k].c;
        }
        if (out !== null) { s.res = Math.sign((out - s.price) * s.dir); s.resE = E; }
      }
      if (s.power < cfg.minPower) continue;
      if (s.res > 0) win++;
      if (s.res < 0) loss++;
    }
    feed.stat = { win, loss };
  }

  /* ---------- кадр ---------- */

  function frame() {
    if (!chart || !cv) return;
    try { draw(); } catch (e) { if (!frame.err) { frame.err = e; console.warn('[pocket-markup]', e); } }
  }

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
    const s = f ? `${plot.shift}|${plot.secondWidth}|${el.minVal}|${el.maxVal}|${el.bottomMarginPixels}|${left}` : `off${note}`;
    if (!dirty && s === sig) return;
    sig = s; dirty = false;

    const t0 = performance.now();
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.clearRect(0, 0, W, H);
    updateChip(f, left);
    if (!f) return;

    const P = f.P, c = eng.c, n = c.length;
    const X = (t) => plot.getXFromTime(t);
    const Y = (v) => el.getYFromValue(v);
    const tOf = (i) => (i < n ? c[i].t : f.open + (i - n) * P);
    const cw = Math.max(2, plot.pointsManager.candleWidth || P * plot.secondWidth * 0.7);
    const floor = H - (el.bottomMarginPixels - 24); // нижче панель угоди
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
    const marks = cfg.signals ? signalMarks(view, taken, left) : [];
    if (cfg.channel) drawChannel(view, taken);
    if (cfg.levels) drawLevels(view);
    const zones = drawZones(view);
    if (cfg.shapes) drawShapes(view, taken);
    if (cfg.patterns !== 'off') drawPatterns(view, taken);
    labelZones(view, zones, taken);
    if (cfg.levels) labelLevels(view, taken);
    if (cfg.structure) drawStructure(view, taken);
    drawMarks(marks);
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
    return held.slice();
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
    spots.forEach(([x0, y0], k) => {
      const q = { x: Math.max(3, Math.min(x0, taken.right - w)), y: y0, w, h };
      if (y0 < 2 || y0 + h > taken.floor || !free(taken, q)) return;
      const c = hides(taken.candles, q) + k * 12 + Math.abs(q.x - x0) * 2;
      if (c < cost) { cost = c; best = q; }
    });
    if (!best || cost > (opt.max || Infinity)) return null;
    taken.push(best);
    g.fillStyle = C.bg; box(best.x, best.y, w, h, 4); g.fill();
    g.fillStyle = color; g.textAlign = 'left'; g.fillText(text, best.x + 5, best.y + h / 2 + 0.5);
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

  /* обводка маркером строго по тілах свічок: один східчастий контур на весь патерн, тіні не входять */
  function marker(cols, color, dashed, strong, step) {
    const k = step < 12 ? 0.7 : 1; // на дрібному масштабі маркер тонший
    const pts = [];
    for (const c of cols) pts.push([c.x0, c.y0], [c.x1, c.y0]);
    for (const c of cols.slice().reverse()) pts.push([c.x1, c.y1], [c.x0, c.y1]);
    const path = (d) => {
      const at = (i) => pts[(i + pts.length) % pts.length], m = (p, q) => [(p[0] + q[0]) / 2 + d, (p[1] + q[1]) / 2 - d];
      g.beginPath();
      g.moveTo(...m(at(-1), at(0)));
      pts.forEach((p, i) => {
        const a = at(i - 1), b = at(i + 1), r = Math.min(4, Math.hypot(p[0] - a[0], p[1] - a[1]) / 2, Math.hypot(b[0] - p[0], b[1] - p[1]) / 2);
        if (r > 0.3) g.arcTo(p[0] + d, p[1] - d, m(p, b)[0], m(p, b)[1], r); else g.lineTo(p[0] + d, p[1] - d);
      });
      g.closePath();
    };
    g.save();
    g.lineJoin = g.lineCap = 'round';
    g.setLineDash(dashed ? [4, 4] : []);
    if (strong) { g.shadowColor = rgba(color, 0.5); g.shadowBlur = 5; }
    g.strokeStyle = rgba(color, strong ? 1 : 0.5); g.lineWidth = (strong ? 2 : 1.2) * k;
    path(0); g.stroke();
    if (strong && !dashed) { g.shadowBlur = 0; g.strokeStyle = rgba(color, 0.3); g.lineWidth = 1.2 * k; path(1.1 * k); g.stroke(); }
    g.restore();
  }

  /* ---------- шари ---------- */

  function drawChannel(v, taken) {
    const ch = eng.channel;
    if (!ch) return;
    const i0 = ch.from, i1 = v.n + Math.ceil((v.R - v.nowX) / (v.P * chart.plot.secondWidth));
    const x0 = v.X(v.tOf(i0)), x1 = v.X(v.tOf(i1));
    const y = (l, i, off) => v.Y(lineAt(l, i) + (off || 0));
    g.save();
    g.beginPath(); g.rect(0, 0, v.R, H); g.clip();
    g.fillStyle = rgba(C.channel, 0.06);
    g.beginPath(); g.moveTo(x0, y(ch.high, i0)); g.lineTo(x1, y(ch.high, i1)); g.lineTo(x1, y(ch.low, i1)); g.lineTo(x0, y(ch.low, i0)); g.fill();
    for (const [l, main] of [[ch.low, ch.dir > 0], [ch.high, ch.dir < 0]]) {
      // межа каналу: не тонка лінія, а зона, де чекаємо реакцію
      g.fillStyle = rgba(C.channel, main ? 0.24 : 0.15);
      g.beginPath(); g.moveTo(x0, y(l, i0, ch.band)); g.lineTo(x1, y(l, i1, ch.band)); g.lineTo(x1, y(l, i1, -ch.band)); g.lineTo(x0, y(l, i0, -ch.band)); g.fill();
      g.strokeStyle = rgba(C.channel, main ? 0.95 : 0.6); g.lineWidth = main ? 1.8 : 1.2;
      g.beginPath(); g.moveTo(x0, y(l, i0)); g.lineTo(x1, y(l, i1)); g.stroke();
    }
    g.setLineDash([2, 5]); g.strokeStyle = rgba(C.channel, 0.35); g.lineWidth = 1;
    const mid = (i) => (y(ch.low, i) + y(ch.high, i)) / 2;
    g.beginPath(); g.moveTo(x0, mid(i0)); g.lineTo(x1, mid(i1)); g.stroke();
    g.restore();
    const ix = Math.max(i0, v.n - Math.round((v.nowX - 8) / (v.P * chart.plot.secondWidth)));
    const l = ch.dir > 0 ? ch.low : ch.high, yy = y(l, ix) + (ch.dir > 0 ? 8 : -22);
    label(ch.dir > 0 ? 'Тренд ↑' : 'Тренд ↓', C.channel, [[Math.max(6, v.X(v.tOf(ix))), yy], [Math.max(6, v.X(v.tOf(ix)) + 50), yy]], taken);
  }

  /* по два рівні з кожного боку; рівні, що злипаються, не дублюємо */
  function nearLevels(v) {
    const p = v.f.price, gap = 0.8 * eng.atrNow(), out = [];
    for (const side of [1, -1]) {
      const list = eng.levels.filter((l) => (l.p >= p ? 1 : -1) === side).sort((x, y) => Math.abs(x.p - p) - Math.abs(y.p - p));
      let k = 0;
      for (const l of list) if (k < 2 && !out.some((q) => Math.abs(q.l.p - l.p) < gap)) { out.push({ l, side, first: !k }); k++; }
    }
    return out;
  }

  function drawLevels(v) {
    v.levels = nearLevels(v);
    for (const { l } of v.levels) {
      const x0 = Math.max(0, v.X(l.t0)), y0 = v.Y(l.hi), y1 = v.Y(l.lo), ym = v.Y(l.p);
      if (y1 < 0 || y0 > v.floor || x0 > v.R) continue;
      const power = Math.min(1, (l.n - 1) / 4 + (l.vol > 1.3 ? 0.25 : 0));
      g.fillStyle = rgba(C.level, 0.05 + 0.08 * power); g.fillRect(x0, y0, v.R - x0, Math.max(2, y1 - y0));
      g.strokeStyle = rgba(C.level, 0.4 + 0.5 * power); g.lineWidth = 1 + 0.6 * power; g.setLineDash(l.n >= 3 ? [] : [6, 4]);
      g.beginPath(); g.moveTo(x0, ym); g.lineTo(v.R, ym); g.stroke(); g.setLineDash([]);
    }
    v.poc = null;
    if (!eng.poc) return;
    const y = v.Y(eng.poc.p);
    if (y < 0 || y > v.floor || v.levels.some(({ l }) => Math.abs(v.Y(l.p) - y) < 10)) return;
    v.poc = y;
    g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 2.4; g.setLineDash([1, 6]); g.lineCap = 'round';
    g.beginPath(); g.moveTo(0, y); g.lineTo(v.R, y); g.stroke(); g.setLineDash([]); g.lineCap = 'butt';
  }

  const along = (v, y, h) => [6, 70, 130, 190].reduce((a, x) => a.concat([[x, y - h - 2], [x, y + 2]]), []);

  function labelLevels(v, taken) {
    for (const { l, side } of v.levels) {
      const y = v.Y(l.p);
      if (y > 0 && y < v.floor) label(`${side > 0 ? 'Сопротивление' : 'Поддержка'} ×${l.n}${l.vol > 1.3 ? ' · объём' : ''}`, C.level, along(v, y, 15), taken, { max: 90 });
    }
    if (v.poc !== null) label('Макс. объём', '#cfd8e6', along(v, v.poc, 15), taken, { max: 60 });
  }

  function drawZones(v) {
    const out = [], hot = banner && banner.zone;
    for (const z of eng.visibleZones(v.f.price, cfg.fvg ? 2 : 0, cfg.ob ? 1 : 0)) {
      const ob = z.kind === 'OB', col = ob ? (z.dir > 0 ? C.obUp : C.obDown) : z.dir > 0 ? C.up : C.down;
      const x0 = Math.max(-10, v.X(z.t0) - (ob ? v.cw / 2 : 0)), y0 = v.Y(z.top), y1 = v.Y(z.bot);
      if (y1 < 0 || y0 > v.floor || x0 > v.R) continue;
      const fresh = z.touched === null, h = Math.max(3, y1 - y0), w = v.R - x0;
      g.fillStyle = rgba(col, (fresh ? 0.2 : 0.07) + (z === hot ? 0.14 : 0)); g.fillRect(x0, y0, w, h);
      g.strokeStyle = rgba(col, fresh ? 0.95 : 0.4); g.lineWidth = z === hot ? 2 : 1.2; g.setLineDash(fresh ? [] : [4, 3]);
      if (ob) g.strokeRect(x0, y0, w, h);
      else { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + w, y0); g.moveTo(x0, y1); g.lineTo(x0 + w, y1); g.stroke(); }
      g.setLineDash([]);
      out.push({ z, col, x0, y0, y1: y0 + h });
    }
    return out;
  }

  function labelZones(v, zones, taken) {
    for (const { z, col, y0, y1 } of zones) {
      const a = Math.max(2, y0), b = Math.min(v.floor - 2, y1), R = v.R - 42;
      const yy = b - a >= 15 ? (a + b) / 2 - 7.5 : Math.min(v.floor - 17, z.dir > 0 ? y1 + 2 : y0 - 17);
      label(`${z.kind} ${z.dir > 0 ? '↑' : '↓'}`, col, [[R, yy], [R - 44, yy], [R, yy + 16], [R, yy - 16], [R - 88, yy]], taken);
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
    if (!s || v.n - s.t > 25) return;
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

  function drawPatterns(v, taken) {
    const all = cfg.patterns === 'all';
    const list = eng.patterns.filter((p) => v.n - p.i < 60 && (all || (p.place && p.w >= 20)));
    const fm = v.f.forming;
    if (fm && (all || (fm.place && fm.w >= 20))) list.push(Object.assign({ live: true }, fm));
    // спершу найсвіжіші: їхні підписи важливіші
    const pad = Math.min(4, Math.max(1.5, v.cw * 0.22)), step = v.P * chart.plot.secondWidth;
    let named = 0;
    for (const p of list.reverse()) {
      const cols = [];
      for (let j = p.i - p.n + 1; j <= p.i; j++) {
        const c = j < v.n ? eng.c[j] : v.f.form, x = v.X(v.tOf(j));
        let t = v.Y(Math.max(c.o, c.c)) - pad, d = v.Y(Math.min(c.o, c.c)) + pad;
        if (d - t < 7) { const m = (t + d) / 2; t = m - 3.5; d = m + 3.5; } // доджи: тіло майже нульове
        cols.push({ x0: x - v.cw / 2 - pad, x1: x + v.cw / 2 + pad, y0: t, y1: d });
      }
      for (let j = 1; j < cols.length; j++) {
        const q = cols[j - 1], c = cols[j], m = (q.x1 + c.x0) / 2;
        q.x1 = c.x0 = m;
        // сусідні тіла не торкаються по висоті: з'єднуємо, щоб контур не розірвався
        if (c.y0 > q.y1 - 3) c.y0 = q.y1 - 3; else if (c.y1 < q.y0 + 3) c.y1 = q.y0 + 3;
      }
      const x0 = cols[0].x0, x1 = cols[cols.length - 1].x1;
      if (x1 < 0 || x0 > v.R) continue;
      const y0 = Math.min(...cols.map((c) => c.y0)), y1 = Math.max(...cols.map((c) => c.y1));
      const thin = () => marker(cols, C.marker, p.live, false, step);
      if (named >= (all ? 5 : 4)) { thin(); continue; }
      const name = p.name.replace(/ [↑↓]$/, ''), arrow = p.dir > 0 ? ' ↑' : p.dir < 0 ? ' ↓' : '';
      const text = `${name}${arrow}${p.place ? ` · ${p.place}` : ''}${p.live ? ' …' : ''}`;
      g.font = FONT;
      const w = g.measureText(text).width + 10, x = (x0 + x1) / 2 - w / 2, a = y0 - 18, b = y1 + 3;
      const spots = [];
      for (const k of [0, 1, 2, 3]) for (const dx of [0, -w / 3, w / 3]) spots.push([x + dx, p.dir > 0 ? b + 17 * k : a - 17 * k]);
      spots.push([x, p.dir > 0 ? a : b]);
      const at = label(text, p.dir > 0 ? C.up : p.dir < 0 ? C.down : '#ffffff', spots, taken, { max: 260 });
      if (!at) { thin(); continue; }
      named++;
      marker(cols, C.marker, p.live, true, step);
      // коротка виноска, якщо підпис не впритул
      const cx = (x0 + x1) / 2, far = at.y > y1 + 8 ? [y1 + 1, at.y] : at.y + 15 < y0 - 8 ? [y0 - 1, at.y + 15] : null;
      if (far) { g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(cx, far[0]); g.lineTo(Math.max(at.x + 4, Math.min(at.x + at.w - 4, cx)), far[1]); g.stroke(); }
    }
  }

  /* спершу займаємо місце під позначки сигналів, малюємо їх останніми */
  function signalMarks(v, taken, left) {
    const out = [];
    for (const s of eng.signals.slice(-12)) {
      if (s.power < cfg.minPower || (banner === s && left > 0)) continue;
      const x = v.X(v.tOf(s.i));
      if (x < 0 || x > v.R) continue;
      const c = s.i < v.n ? eng.c[s.i] : v.f.form, y = s.dir > 0 ? v.Y(c.l) + 14 : v.Y(c.h) - 14;
      out.push({ s, x, y }); taken.push({ x: x - 8, y: y - 8, w: 16, h: 16 });
    }
    if (banner && left > 0) {
      const s = banner, y = v.Y(s.price), text = `${s.dir > 0 ? '▲ ВВЕРХ' : '▼ ВНИЗ'} · ${fmt(s.exp)}`;
      g.font = FONT_B;
      const w = g.measureText(text).width + 18, h = 26;
      const r = { x: Math.max(4, Math.min(v.nowX + 12, W - w - 4)), y: Math.max(4, Math.min(v.floor - h - 4, s.dir > 0 ? y + 12 : y - 12 - h)), w, h };
      taken.push(r); out.push({ s, r, y, text, x: v.X(s.t), R: v.R });
    }
    g.font = FONT;
    return out;
  }

  function drawMarks(marks) {
    for (const { s, x, y, r, text, R } of marks) {
      if (r) {
        const col = s.dir > 0 ? C.up : C.down;
        g.strokeStyle = col; g.lineWidth = 1.5; g.setLineDash([5, 3]);
        g.beginPath(); g.moveTo(x, y); g.lineTo(R, y); g.stroke(); g.setLineDash([]);
        g.fillStyle = col; g.beginPath(); g.arc(x, y, 4.5, 0, 7); g.fill();
        g.save(); g.shadowColor = rgba(col, 0.6); g.shadowBlur = 10;
        g.fillStyle = C.bg; box(r.x, r.y, r.w, r.h, 8); g.fill(); g.restore();
        g.strokeStyle = col; g.lineWidth = 1.8; box(r.x, r.y, r.w, r.h, 8); g.stroke();
        g.font = FONT_B; g.fillStyle = col; g.textAlign = 'left'; g.fillText(text, r.x + 9, r.y + r.h / 2 + 0.5);
        continue;
      }
      g.fillStyle = C.bg; g.strokeStyle = s.res > 0 ? C.up : s.res < 0 ? C.down : C.muted; g.lineWidth = 1.4;
      g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill(); g.stroke();
      // стрілка = напрямок, колір = результат
      g.lineWidth = 1.7; g.lineCap = g.lineJoin = 'round'; g.beginPath();
      g.moveTo(x, y + 3.3 * s.dir); g.lineTo(x, y - 3.3 * s.dir);
      g.moveTo(x - 2.6, y - 0.8 * s.dir); g.lineTo(x, y - 3.4 * s.dir); g.lineTo(x + 2.6, y - 0.8 * s.dir);
      g.stroke(); g.lineCap = 'butt';
    }
  }

  /* ---------- статус на графіку та меню ---------- */

  let chip = null, sheet = null, chipKey = '';

  function mountChip(parent) {
    chip = document.createElement('button');
    chip.type = 'button';
    chip.setAttribute('data-pocket-markup-chip', '');
    chip.setAttribute('aria-label', 'Авторазметка: статус и настройки');
    chip.style.cssText = `position:absolute;right:6px;top:51px;z-index:5;min-height:33px;padding:0 12px;border-radius:17px;border:1.5px solid ${C.muted};background:${C.bg};color:#fff;font:700 12px -apple-system,"SF Pro Text","Noto Sans",sans-serif;letter-spacing:.2px;white-space:nowrap;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent`;
    const stop = (e) => e.stopPropagation();
    for (const t of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'mouseup', 'pointerdown']) chip.addEventListener(t, stop, { passive: true });
    chip.addEventListener('click', (e) => { e.stopPropagation(); toggleSheet(); });
    parent.appendChild(chip);
    chipKey = '';
  }

  function updateChip(f, left) {
    if (!chip) return;
    let text = 'ЖДИ', col = C.muted;
    if (!cfg.on) text = 'ВЫКЛ.';
    else if (!f) text = note || '…';
    else if (banner && left > 0 && cfg.signals) {
      col = banner.dir > 0 ? C.up : C.down;
      text = `${banner.dir > 0 ? 'ВВЕРХ ↑' : 'ВНИЗ ↓'} ${left} с`;
    } else if (cfg.signals) {
      const nx = eng.next(f.price);
      if (nx && nx.atr < 0.5) { col = C.level; text = `ГОТОВЬСЯ ${nx.zone.dir > 0 ? '↑' : '↓'}`; }
    } else text = 'РАЗМЕТКА';
    if (text + col === chipKey) return;
    chipKey = text + col;
    chip.textContent = text; chip.style.borderColor = col; chip.style.color = col === C.muted ? '#dfe6f1' : col;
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
    const st = (feed && feed.stat) || { win: 0, loss: 0 }, all = st.win + st.loss;
    const sw = (k, t, d) => `<label class="row"><span><b>${t}</b><i>${d}</i></span><input type="checkbox" data-k="${k}" ${cfg[k] ? 'checked' : ''}></label>`;
    const seg = (k, arr) => `<div class="seg">${arr.map(([v, t]) => `<button type="button" data-s="${k}" data-v="${v}" class="${String(cfg[k]) === String(v) ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    root.innerHTML = `<style>
      *{box-sizing:border-box;margin:0}
      .bg{position:absolute;inset:0;background:rgba(4,7,14,.55)}
      .card{position:absolute;left:0;right:0;bottom:0;max-width:520px;margin:auto;max-height:82%;overflow:auto;-webkit-overflow-scrolling:touch;background:#141926;color:#e9eef7;border-radius:18px 18px 0 0;padding:14px 16px calc(18px + env(safe-area-inset-bottom));font:400 15px/1.35 -apple-system,"SF Pro Text","Noto Sans",sans-serif}
      .head{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
      h2{font-size:18px;font-weight:700}
      button{font:inherit;color:inherit;border:0;background:#232b3d;border-radius:10px;min-height:44px;padding:0 14px;cursor:pointer;touch-action:manipulation}
      .row{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:50px;border-bottom:1px solid #222a3b;cursor:pointer}
      .row b{font-weight:600;display:block}.row i{font-style:normal;font-size:12.5px;color:#94a3ba}
      input{appearance:none;-webkit-appearance:none;flex:none;width:48px;height:28px;border-radius:14px;background:#39435a;position:relative;transition:background .15s}
      input:before{content:"";position:absolute;left:3px;top:3px;width:22px;height:22px;border-radius:50%;background:#fff;transition:transform .15s}
      input:checked{background:${C.up}}input:checked:before{transform:translateX(20px)}
      h3{font-size:13px;font-weight:600;color:#94a3ba;margin:16px 0 8px}
      .seg{display:flex;flex-wrap:wrap;gap:6px}.seg button{flex:1 0 auto;font-size:14px;padding:0 11px}
      .seg .on{background:#e9eef7;color:#141926;font-weight:700}
      .stat{background:#1b2232;border-radius:12px;padding:12px;margin-top:10px;font-size:14px}.stat b{font-size:20px;display:block}
      small{display:block;color:#94a3ba;font-size:12.5px;margin-top:4px}
      :focus-visible{outline:2px solid #7cb7ff;outline-offset:2px}
      @media (prefers-reduced-motion:reduce){*{transition:none!important}}
    </style>
    <div class="bg"></div>
    <div class="card" role="dialog" aria-modal="true" aria-label="Настройки авторазметки">
      <div class="head"><h2>Авторазметка</h2><button type="button" class="x">Закрыть</button></div>
      <div class="stat">${all ? `<b>${Math.round((st.win / all) * 100)}% (${st.win} из ${all})</b>Сигналы на этом графике, экспирация ${fmt(expiry())}<small>При выплате 92% выход в ноль начинается с 52,1%.${all < 100 ? ' Сделок мало: процент пока случайный.' : ''}</small>` : '<b>Данных пока нет</b>Статистика появится, когда на графике будут завершённые сигналы.'}</div>
      ${sw('on', 'Разметка', 'Включить или скрыть всё')}
      ${sw('fvg', 'FVG', 'По две ближайшие зоны с каждой стороны')}
      ${sw('ob', 'Ордер-блоки', 'Последняя свеча перед импульсом')}
      ${sw('levels', 'Уровни и объём', 'Поддержка, сопротивление, максимум объёма')}
      ${sw('channel', 'Трендовый канал', 'Границы канала показаны зонами')}
      ${sw('structure', 'Структура', 'HH, HL, BOS, CHoCH')}
      ${sw('shapes', 'Фигуры', 'Двойная вершина, треугольник, плечи')}
      ${sw('signals', 'Сигналы', 'ВВЕРХ или ВНИЗ при касании зоны')}
      <h3>Свечные паттерны</h3>${seg('patterns', [['zone', 'От уровней и зон'], ['all', 'Все'], ['off', 'Нет']])}
      <h3>Экспирация сигнала</h3>${seg('exp', [[0, '1 свеча'], [3, '3 с'], [5, '5 с'], [15, '15 с'], [30, '30 с'], [60, '1 мин'], [120, '2 мин'], [180, '3 мин'], [300, '5 мин']])}
      <h3>Сила сигнала</h3>${seg('minPower', [[1, 'Все'], [2, 'Зона + подтверждение'], [3, 'Только сильнейшие']])}
      <small style="margin-top:16px">Проверка на 37 000 свечей M1 (19 OTC-активов): сигналы дали 50–51%, этого мало для прибыли. Стрелка показывает касание зоны, а не гарантию. Версия ${VERSION}</small>
    </div>`;
    const redo = () => { save(); dirty = true; if (feed && chart) { for (const s of eng.signals) if (!s.live) s.res = undefined; settle(chart.plot.pointsManager.points); } };
    root.querySelector('.bg').onclick = root.querySelector('.x').onclick = toggleSheet;
    root.querySelectorAll('input').forEach((i) => { i.onchange = () => { cfg[i.dataset.k] = i.checked; redo(); }; });
    root.querySelectorAll('[data-s]').forEach((b) => {
      b.onclick = () => {
        const v = b.dataset.v; cfg[b.dataset.s] = isNaN(v) ? v : +v; redo();
        const y = root.querySelector('.card').scrollTop; renderSheet(); root.querySelector('.card').scrollTop = y;
      };
    });
  }

  /* ---------- старт ---------- */

  window.__pocketMarkup = {
    version: VERSION,
    get state() { return { chart, eng, feed, cfg, perf, banner, err: frame.err }; },
    redraw() { dirty = true; },
  };
  attach();
  setInterval(attach, 400);
})();
