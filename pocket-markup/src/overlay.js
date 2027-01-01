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
