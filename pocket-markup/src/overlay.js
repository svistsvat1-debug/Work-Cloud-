/*
 * Шар розмітки поверх графіка Pocket Option.
 * Тільки читає свічки та масштаб із графіка на сторінці й малює на власному canvas.
 * Нічого не натискає, угод не відкриває, нікуди нічого не надсилає.
 */
(function () {
  'use strict';
  if (window.__pocketMarkup) return;

  const { Engine, lineAt, seniorOf } = window.PMEngine || PMEngine;
  const { GOOD, EXTRA, SETUPS, TIME, edge, Desk } = window.PMSignals || PMSignals;
  const VERSION = '__VERSION__';

  /* ---------- налаштування ---------- */

  const DEF = { on: true, fvg: true, ob: true, levels: true, channel: true, structure: true, patterns: 'top', preview: true, shapes: false, signals: false, sound: true, exp: 'auto', minPower: 1,
    strong: true, trail: true, edge: 'lo', senior: true, pools: true, desk: true, marks: true, otc: false, from: 0, plans: GOOD.concat(SETUPS).map((q) => q.id) };
  const KEY = 'pocket-markup-2';
  let cfg = Object.assign({}, DEF);
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* приватний режим */ }
  if (!cfg.v5) { // 1.5: сигнал лише після закриття свічки та лише найкращі патерни; решта вмикається в меню
    cfg.signals = false; if (cfg.patterns !== 'off') cfg.patterns = 'top';
    cfg.v5 = true;
  }
  if (!Array.isArray(cfg.plans)) cfg.plans = DEF.plans.slice();
  if (cfg.exp === 0 && !cfg.expSet) cfg.exp = 'auto'; // раніше за замовчуванням була «1 свеча»
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* приватний режим */ } };

  const C = {
    up: '#2fd18b', down: '#ff5d6c', obUp: '#4da3ff', obDown: '#ff9f43',
    level: '#ffe14d', pool: '#63dcff', channel: '#b79bff', marker: '#ffffff', muted: '#8fa0b8', bg: 'rgba(14,18,28,.92)',
  };
  const FONT = '600 10px -apple-system, "SF Pro Text", "Noto Sans", sans-serif';
  const FONT_P = '600 11px -apple-system, "SF Pro Text", "Noto Sans", sans-serif';
  const FONT_B = '700 12px -apple-system, "SF Pro Text", "Noto Sans", sans-serif';

  const rgba = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const fmt = (s) => (s < 60 ? `${s} с` : s % 60 ? `${Math.floor(s / 60)} хв ${s % 60} с` : `${s / 60} хв`);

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
  let eng = null, desk = null, feed = null, liveLog = [];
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
    const undo = chart.off, back = steady(found.plot);
    chart.off = () => { undo(); back(); };
    feed = null;
  }

  /*
   * Коли зліва додається історія, платформа зсуває картинку на довжину нових даних і помиляється приблизно на свічку.
   * Ставимо точний зсув, щоб графік стояв на місці.
   */
  function steady(plot) {
    const add = plot.addPoints, pm = plot.pointsManager, mv = plot.shiftAnimator;
    if (typeof add !== 'function' || !mv || typeof mv.setToValue !== 'function') return () => {};
    plot.addPoints = function (list) {
      const was = pm.startPoint && pm.points.length ? pm.startPoint.time : 0, x = plot.shift, out = add.apply(this, arguments);
      try {
        const now = pm.startPoint.time;
        if (was && now < was && list.length > 1) { const to = x + (was - now) * plot.secondWidth; mv.fromValue = to; mv.setToValue(to); }
      } catch (e) { /* лишаємо зсув платформи */ }
      return out;
    };
    return () => { delete plot.addPoints; };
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
    missing.textContent = 'Розмітка: графік не знайдено';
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
    if (!pts || pts.length < 20 || !el) { note = 'Завантаження графіка…'; return null; }
    if (plot.chartType !== 2 && plot.chartType !== 3) { note = 'Увімкни тип графіка «Свічки»'; return null; }
    const P = el.pointsInElement;
    if (!(P >= 5)) { note = 'Увімкни тип графіка «Свічки»'; return null; }
    note = '';
    const key = `${comp.props.symbol}|${P}`;
    const n = pts.length, lastPt = pts[n - 1];

    if (feed && feed.key === key && pts[0].time < feed.t0) { // зліва довантажилась історія: місця зсунулись, розмітка та сама
      feed.idx = idxAt(pts, feed.idxT - 1e-6) + 1; feed.t0 = pts[0].time; feed.n = 0; feed.more = true;
    }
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
        const s = desk.close(eng.last);
        // свічка закрилась щойно, на очах: після обриву зв'язку чи згортання Safari старих сигналів не показуємо
        if (s && o === feed.open + P && lastPt.time - s.t < ENTER) onDesk(s, pts[j]);
        start = j; feed.open = o; feed.idx = j; feed.idxT = pts[j].time;
      }
    }
    feed.form = bar(pts, feed.idx, n, feed.open);
    feed.n = n; feed.lastV = lastPt.value; feed.lastT = lastPt.time;
    feed.price = lastPt.value; feed.seen = performance.now();
    const s = eng.tick(lastPt.value, lastPt.time);
    if (s) onSignal(s, P);
    feed.forming = formingNow();
    feed.soon = soonNow();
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
    const old = seniorOf(P);
    eng = new Engine({ senior: old ? old.P : 0, top: cfg.patterns === 'top' });
    desk = new Desk(eng, P, new Set(cfg.plans));
    // далі ніж MOST свічок назад рахувати немає сенсу: на телефоні це лише зайва робота
    let a = Math.max(0, idxAt(pts, (Math.floor(pts[pts.length - 1].time / P) - MOST) * P)), open = Math.floor(pts[a].time / P) * P, first = true;
    for (let j = a + 1; j <= pts.length; j++) {
      const o = j < pts.length ? Math.floor(pts[j].time / P) * P : null;
      if (o === open) continue;
      if (o === null) break;
      if (!first) { eng.push(bar(pts, a, j, open)); desk.close(eng.last); } // найперша свічка може бути обрізана
      first = false;
      a = j; open = o;
    }
    const last = pts[pts.length - 1];
    feed = { key, P, old, t0: pts[0].time, idx: a, idxT: pts[a].time, open, n: pts.length, lastV: last.value, lastT: last.time, price: last.value, seen: performance.now(), form: bar(pts, a, pts.length, open) };
    feed.forming = formingNow();
    settle(pts);
    dirty = true;
  }

  /* Патерн на незакритій свічці ще зміниться: на 40% її часу до закриття доживає третина, на 80% — половина.
     Тому прогноз показуємо лише наприкінці свічки і тільки якщо він тримається, а не блимає. */
  function formingNow() {
    if (!cfg.preview || feed.lastT - feed.open < feed.P * 0.8) { feed.fKey = ''; return null; }
    const p = eng.forming(feed.form), key = p ? p.id + p.dir : '';
    if (key !== feed.fKey) { feed.fKey = key; feed.fSince = feed.lastT; }
    return p && feed.lastT - feed.fSince >= Math.min(1.5, feed.P * 0.03) ? p : null;
  }

  /* Правила вже виконуються, але свічка ще не закрилась: «готуйся» в останній чверті її часу. */
  function soonNow() {
    const p = allowed() === '' && feed.lastT - feed.open >= feed.P * 0.75 ? desk.peek(feed.form) : null, d = p && p.pct >= cfg.from ? p.dir : 0;
    if (d !== feed.sDir) { feed.sDir = d; feed.sSince = feed.lastT; }
    return d && feed.lastT - feed.sSince >= 1.5 ? d : 0;
  }

  /*
   * Старші рівні й перевірка стратегій потребують більше історії, ніж видно на екрані.
   * Просимо її в самого графіка тією ж функцією, яку він викликає під час гортання назад: по одному запиту, з обмеженням.
   */
  const MOST = 1500;
  let deep = { key: '', n: 0 };
  function deepen() {
    const plot = chart && chart.plot;
    if (!chart || !feed || !cfg.on || document.hidden) return;
    if (deep.key !== feed.key) deep = { key: feed.key, n: 0, t0: 0 };
    const want = Math.min(1200, Math.max(600, feed.old ? (60 * feed.old.P) / feed.P : 0)), have = (feed.open - feed.t0) / feed.P;
    const busy = typeof plot.hasLoadingRegions === 'function' && plot.hasLoadingRegions();
    const over = have >= want || deep.n >= 10 || typeof plot.loadRegion !== 'function' || plot.enableLoadRegion === false;
    if (over) { if (feed.more && !busy && eng.c.length < want) { feed = null; dirty = true; } return; } // усе завантажено: один перерахунок
    if (busy || deep.t0 === feed.t0) { if (++deep.wait > 60) deep.n = 99; return; }
    deep.t0 = feed.t0; deep.wait = 0; deep.n++;
    try { plot.loadRegion(feed.t0); } catch (e) { deep.n = 99; }
  }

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

  /* ---------- сигнальник ---------- */

  const ENTER = 10; // стільки секунд після закриття свічки вхід ще має сенс: далі перевага тане
  const pctOf = (s) => (isOtc() ? 50 : s.pct);
  const one = (x) => x.toFixed(1).replace('.', ',').replace(',0', '');

  const symbol = () => String((chart && chart.comp.props.symbol) || '');
  const isOtc = () => /otc/i.test(symbol());
  const FX = /^#?(AUD|CAD|CHF|EUR|GBP|JPY|NZD|USD){2}$/i;
  /** '' — сигнали працюють, інакше пояснення, чому ні */
  function allowed() {
    if (!cfg.desk) return 'вимкнено';
    if (!feed || !TIME[feed.P]) return 'лише на M1–M15';
    if (isOtc()) return cfg.otc ? '' : 'на OTC переваги немає';
    if (!FX.test(symbol())) return 'лише валютні пари';
    return '';
  }

  function onDesk(s, pt) {
    if (allowed() !== '' || (s.power && s.pct < cfg.from) || (!isOtc() && quiet(s.t))) return;
    const pay = readPanel().payout, pct = pctOf(s);
    const b = { t: pt.time, dir: s.dir, exp: s.exp, price: pt.value, power: s.power, plan: s, pct, poor: !!pay && pct <= 10000 / (100 + pay) };
    liveLog.push(b); banner = b;
    if (!b.poor) beep(b.dir);
  }
  const quiet = (t) => t % 86400 >= 72000 && t % 86400 < 82800; // 20–23 UTC: ринок тонкий, ці години не перевірені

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
      journal.push({ t: Math.round(s.t), a: feed.key, d: s.dir, e: s.exp, p: s.power, s: s.plan ? s.plan.ids[0] : undefined, r: Math.sign((x.value - s.price) * s.dir) });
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
    const fresh = left > 0 && now - banner.t < (banner.plan ? ENTER : Math.min(30, Math.max(5, feed.P * 0.1)));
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
    const entry = left > 0 && !stale && (banner.plan ? cfg.desk : cfg.signals) ? placeEntry(view, taken, fresh) : null;
    const levels = (cfg.senior ? drawLevels(view, eng.senior) : []).concat(cfg.levels ? drawLevels(view, eng) : []);
    const zones = drawZones(view);
    if (cfg.channel) drawChannel(view);
    if (cfg.trail) drawLine(view);
    const pools = cfg.pools ? drawPools(view) : [];
    if (cfg.shapes) drawShapes(view, taken);
    if (cfg.patterns !== 'off') drawPattern(view, taken, entry);
    labelZones(view, entry ? zones.filter((q) => q.z !== banner.zone) : zones, taken);
    labelLevels(view, levels, taken);
    for (const q of pools) label(q.text, C.pool, q.spots, taken, { bare: true });
    if (cfg.marks && allowed() === '') drawMarks(view, taken);
    if (cfg.structure) drawStructure(view, taken);
    if (entry) drawEntry(entry);
    g.restore();
    perf.draw = performance.now() - t0;
  }

  /* місця, зайняті кнопками самої платформи: підписи туди не кладемо */
  let held = [], heldAt = 0, words = [];
  function reserved() {
    const t = performance.now();
    if (t - heldAt > 1000) {
      heldAt = t;
      const o = chart.canvas.getBoundingClientRect();
      held = [...document.querySelectorAll('.pair-number-wrap, .items, .current-time')].concat(chip || []).map((e) => {
        const q = e.getBoundingClientRect();
        return { x: q.left - o.left - 3, y: q.top - o.top - 2, w: q.width + 6, h: q.height + 4 };
      }).filter((q) => q.w > 6 && q.y < H && q.y + q.h > 0);
      // «Час закриття» платформа пише на самому графіку
      const st = chart.plot.core.stage;
      words = ((st && st.children) || []).flatMap((q) => q.children || []).filter((e) => typeof e.text === 'string' && typeof e.getBounds === 'function');
    }
    const out = held.slice(), { core, minMaxElement: m } = chart.plot;
    for (const e of words) {
      if (!e.visible || !e.parent) continue;
      const q = e.getBounds();
      if (q.y < 70 && q.x < W - 66 && q.width > 4) out.push({ x: q.x - 3, y: q.y - 1, w: q.width + 6, h: q.height + 2 });
    }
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

  /* динамічна лінія по мінімумах свічок (за бажанням і по максимумах); крапки — підтверджені відбої */
  function drawLine(v) {
    const L = eng.line, from = Math.max(0, v.n - Math.ceil((v.nowX + 20) / (v.P * chart.plot.secondWidth)) - 1);
    const on = (i, side) => cfg.edge === 'both' || (cfg.edge === 'turn' ? L[i].d === side : side > 0);
    for (const side of [1, -1]) {
      const key = side > 0 ? 'lo' : 'hi', col = side > 0 ? C.up : C.down, soft = Math.min(14, 0.5 * (v.Y(0) - v.Y(eng.atrNow()))) * side;
      for (let i = from; i < v.n; i++) {
        if (!on(i, side)) continue;
        const pts = [];
        for (; i < v.n && on(i, side); i++) pts.push([v.X(v.tOf(i)), v.Y(L[i][key])]);
        if (i === v.n) pts.push([v.nowX + 6, pts[pts.length - 1][1]]);
        const path = () => pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.beginPath(); path(); // м'яка смуга з боку, де стоїть підтримка
        for (let k = pts.length - 1; k >= 0; k--) g.lineTo(pts[k][0], pts[k][1] + soft);
        g.fillStyle = rgba(col, 0.13); g.fill();
        g.beginPath(); path(); g.strokeStyle = rgba(col, 0.95); g.lineWidth = 2; g.lineJoin = 'round'; g.stroke();
      }
    }
    for (const b of eng.bounces) {
      if (b.ok !== 1 || !on(b.i, b.side)) continue;
      const x = v.X(v.tOf(b.i));
      if (x < 0 || x > v.R) continue;
      g.fillStyle = b.side > 0 ? C.up : C.down; g.strokeStyle = C.bg; g.lineWidth = 1.5;
      g.beginPath(); g.arc(x, v.Y(L[b.i][b.side > 0 ? 'lo' : 'hi']), 3.5, 0, 7); g.fill(); g.stroke();
    }
  }

  /* ліквідність: BSL над верхами, SSL під низами; зняту показуємо ще кілька свічок */
  function drawPools(v) {
    const out = [];
    for (const q of eng.liquidity(v.f.price)) {
      const gone = q.swept !== null, x0 = Math.max(0, v.X(q.t)), x1 = gone ? v.X(v.tOf(q.swept)) : v.R, y = v.Y(q.p);
      if (x1 < 0 || x0 > v.R || y < 0 || y > v.floor) continue;
      g.strokeStyle = rgba(C.pool, gone ? 0.5 : 0.9); g.lineWidth = q.n > 1 ? 2 : 1.3; g.setLineDash([2, 4]); g.lineCap = 'round';
      g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); g.setLineDash([]); g.lineCap = 'butt';
      const text = `${q.k > 0 ? 'BSL' : 'SSL'}${q.n > 1 ? ` ×${q.n}` : ''}${gone ? ' знято' : ''}`, a = q.k > 0 ? y - 15 : y + 1, b = q.k > 0 ? y + 1 : y - 15, R = gone ? x1 - 30 : v.R - 70;
      out.push({ text, spots: [[R, a], [R - 60, a], [R, b], [R - 120, a], [R - 60, b], [Math.max(4, x0), a]] });
    }
    return out;
  }

  /* сигнали стратегій на історії: стрілка входу та результат */
  function drawMarks(v, taken) {
    for (const s of desk.list) {
      if (!s.r || (s.power && s.pct < cfg.from)) continue;
      const x = v.X(s.t0), c = eng.c[s.i];
      if (x < 0 || x > v.R) continue;
      const y = s.dir > 0 ? v.Y(c.l) + 10 : v.Y(c.h) - 9;
      tiny(`${s.dir > 0 ? '↑' : '↓'}${s.r > 0 ? '✓' : '✗'}`, x, y, s.r > 0 ? C.up : C.down, taken);
    }
  }

  /* місця, де тінь торкнулась лінії чи рівня */
  function dots(v, tips, col) {
    g.fillStyle = col;
    for (const t of tips) { g.beginPath(); g.arc(v.X(v.tOf(t.i)), v.Y(t.p), 2, 0, 7); g.fill(); }
  }

  /* підтримка й опір: рівень — одна лінія через точки дотику; старший таймфрейм товстіший */
  function drawLevels(v, e) {
    if (!e) return [];
    const old = e !== eng, { support, resistance } = e.supportResistance(v.f.price, cfg.strong && !old ? 3 : 2), out = [], tf = old ? ` ${v.f.old.name}` : '';
    for (const [l, name] of [[resistance, `Опір${tf}`], [support, `Підтримка${tf}`]]) {
      if (!l) continue;
      const x0 = Math.max(-10, v.X(l.t0)), y = v.Y(l.at);
      if (y < 0 || y > v.floor || x0 > v.R) continue;
      g.strokeStyle = rgba(C.level, old || l.n >= 3 ? 0.95 : 0.65); g.lineWidth = old ? 2.5 : 1.5;
      g.beginPath(); g.moveTo(x0, y); g.lineTo(v.R, y); g.stroke();
      if (!old) dots(v, l.tips, C.level);
      out.push({ name, y0: y, y1: y, up: l === resistance });
    }
    return out;
  }

  function labelLevels(v, levels, taken) {
    g.font = FONT;
    for (const { name, y0, y1, up } of levels) {
      const R = v.R - g.measureText(name).width - 12, ys = up ? [y0 - 16, y1 + 2] : [y1 + 2, y0 - 16];
      label(name, C.level, ys.reduce((a, y, k) => a.concat([0, 40, 80, 130, 180].map((d) => [Math.max(4, R - d), y, k * 15 + d * 0.3])), []), taken, { bare: true });
    }
  }

  function drawZones(v) {
    const out = [], hot = banner && banner.zone;
    const own = eng.visibleZones(v.f.price, cfg.fvg ? 1 : 0, cfg.ob ? 1 : 0, cfg.strong);
    const big = cfg.senior && eng.senior ? eng.senior.visibleZones(v.f.price, cfg.fvg ? 1 : 0, cfg.ob ? 1 : 0, true) : [];
    const same = (z, q) => z.kind === q.kind && z.dir === q.dir && z.bot <= q.top && z.top >= q.bot;
    // зона збіглась зі старшою: лишаємо точнішу й позначаємо, що її підтверджує старший графік
    for (const z of big.filter((q) => !own.some((z) => same(z, q))).concat(own)) {
      const ob = z.kind === 'OB', col = ob ? (z.dir > 0 ? C.obUp : C.obDown) : z.dir > 0 ? C.up : C.down;
      const x0 = Math.max(-10, v.X(z.t0) - (ob ? v.cw / 2 : 0)), y0 = v.Y(z.top), y1 = v.Y(z.bot);
      if (y1 < 0 || y0 > v.floor || x0 > v.R) continue;
      const fresh = z.touched === null, h = Math.max(3, y1 - y0), w = v.R - x0;
      g.fillStyle = rgba(col, (fresh ? 0.15 : 0.06) + (z === hot ? 0.12 : 0)); g.fillRect(x0, y0, w, h);
      g.strokeStyle = rgba(col, fresh ? 0.75 : 0.35); g.lineWidth = z === hot ? 1.6 : 1; g.setLineDash(fresh ? [] : [4, 3]);
      if (ob) g.strokeRect(x0, y0, w, h);
      else { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + w, y0); g.moveTo(x0, y1); g.lineTo(x0 + w, y1); g.stroke(); }
      g.setLineDash([]);
      out.push({ z, col, x0, y0, y1: y0 + h, name: big.includes(z) ? `${z.kind} ${v.f.old.name}` : big.some((q) => same(z, q)) ? `${z.kind} + ${v.f.old.name}` : z.kind });
    }
    return out;
  }

  function labelZones(v, zones, taken) {
    for (const { z, col, y0, y1, name } of zones) {
      g.font = FONT;
      const a = Math.max(2, y0), b = Math.min(v.floor - 2, y1), R = v.R - Math.max(32, g.measureText(name).width + 12);
      const yy = b - a >= 10 ? (a + b) / 2 - 7.5 : Math.min(v.floor - 17, z.dir > 0 ? y1 + 1 : y0 - 16);
      label(name, col, [[R, yy], [R - 34, yy], [R, yy + 15], [R, yy - 15], [R - 68, yy]], taken, { bare: true });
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
    for (const p of eng.pivots.slice(-8)) {
      const x = v.X(p.t);
      if (x < 0 || x > v.R) continue;
      tiny(p.k > 0 ? 'H' : 'L', x, v.Y(p.p) + (p.k > 0 ? -9 : 10), p.k > 0 ? C.up : C.down, taken);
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

  /* Один патерн: на щойно закритій свічці, тримається, доки йде наступна. Минулі не показуємо. */
  function currentPattern(v) {
    const last = eng.patterns[eng.patterns.length - 1];
    const ok = (p) => (p && (cfg.patterns !== 'zone' || p.place) ? p : null);
    const done = ok(last && last.i === v.n - 1 ? last : null), live = ok(v.f.forming);
    return live && (!done || live.score > done.score) ? Object.assign({ live: true }, live) : done;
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
    g.strokeStyle = rgba(C.marker, p.live ? 0.6 : 0.95); g.lineWidth = 1;
    g.setLineDash(p.live ? [3, 2] : []); // пунктир і «?»: свічка ще не закрилась
    box(x0, y0, x1 - x0, y1 - y0, 2); g.stroke(); g.setLineDash([]);

    const text = `${p.name}${p.live ? '?' : ''} ${p.dir > 0 ? '↑' : '↓'}`;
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
    if (s.plan) {
      const more = s.power - 1, set = readPanel().exp;
      e.text = `${s.dir > 0 ? 'ВГОРУ ↑' : 'ВНИЗ ↓'} ${fmt(s.exp)}`;
      e.sub = s.poor ? (isOtc() ? 'OTC: близько 50%, лише тест' : `Виплата ${readPanel().payout}%: замало, пропусти`) : set && set !== s.exp ? `Постав час угоди ${fmt(s.exp)}` : `${s.plan.name}${more > 0 ? ` і ще ${more}` : ''} · ${one(s.pct)}%`;
      e.col = s.poor ? C.muted : null;
      g.font = FONT; const w2 = g.measureText(e.sub).width;
      g.font = FONT_B; const w = Math.max(w2, g.measureText(e.text).width) + 18, h = 40;
      e.r = { x: Math.max(4, Math.min(v.nowX + 10, W - w - 4)), y: Math.max(4, Math.min(v.floor - h - 4, s.dir > 0 ? y + 10 : y - 10 - h)), w, h };
      taken.push(e.r); g.font = FONT;
      return e;
    }
    const pay = readPanel().payout; // за низької виплати треба вгадувати значно частіше, тож про це варто знати до входу
    e.text = `${s.dir > 0 ? 'ВГОРУ ↑' : 'ВНИЗ ↓'} ${fmt(s.exp)}${pay && pay < 80 ? ` · виплата ${pay}%` : ''}`;
    g.font = FONT_B;
    const w = g.measureText(e.text).width + 16, h = 24;
    e.r = { x: Math.max(4, Math.min(v.nowX + 10, W - w - 4)), y: Math.max(4, Math.min(v.floor - h - 4, s.dir > 0 ? y + 10 : y - 10 - h)), w, h };
    taken.push(e.r);
    g.font = FONT;
    return e;
  }

  function drawEntry({ s, x, y, R, r, text, sub, col }) {
    col = col || (s.dir > 0 ? C.up : C.down);
    g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash([5, 3]);
    g.beginPath(); g.moveTo(x, y); g.lineTo(R, y); g.stroke(); g.setLineDash([]);
    g.fillStyle = col; g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill();
    if (!text) return;
    g.fillStyle = C.bg; box(r.x, r.y, r.w, r.h, 7); g.fill();
    g.lineWidth = 1.5; g.stroke();
    g.font = FONT_B; g.fillStyle = col; g.textAlign = 'left'; g.fillText(text, r.x + 8, r.y + (sub ? 13 : r.h / 2) + 0.5);
    if (sub) { g.font = FONT; g.fillStyle = '#dfe6f1'; g.fillText(sub, r.x + 8, r.y + 28); }
  }

  /* ---------- статус на графіку та меню ---------- */

  let chip = null, sheet = null, chipKey = '';

  function mountChip(parent) {
    chip = document.createElement('button');
    chip.type = 'button';
    chip.setAttribute('data-pocket-markup-chip', '');
    chip.setAttribute('aria-label', 'Авторозмітка: статус і налаштування');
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
    else if (cfg.on && stale) { text = 'Немає нових цін'; col = C.down; }
    else if (cfg.on && fresh && banner.plan) { text = banner.dir > 0 ? '↑' : '↓'; big = true; col = banner.poor ? C.muted : banner.dir > 0 ? C.up : C.down; }
    else if (cfg.on && f.soon) { text = `Готуйся ${f.soon > 0 ? '↑' : '↓'}`; col = C.level; }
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

  const WHY = {
    'вимкнено': 'Сигнали вимкнені.',
    'лише на M1–M15': 'На цьому таймфреймі сигналів немає: перевагу підтверджено лише на M1–M15.',
    'на OTC переваги немає': 'Це OTC-пара, сигнали мовчать. На OTC жодна стратегія не вгадує частіше за монету. Відкрий звичайну пару, наприклад EUR/USD без OTC (працюють у будні).',
    'лише валютні пари': 'Сигнали перевірені лише на валютних парах. Для цього активу їх немає.',
  };

  let tab = 'draw';
  function renderSheet() {
    const root = sheet.shadowRoot || sheet.attachShadow({ mode: 'open' });
    const pay = readPanel().payout, even = pay ? 10000 / (100 + pay) : null;
    const sw = (k, t, sub) => `<label class="row"><span><b>${t}</b>${sub ? `<small>${sub}</small>` : ''}</span><input type="checkbox" data-k="${k}" ${cfg[k] ? 'checked' : ''}></label>`;
    const seg = (k, arr) => `<div class="seg">${arr.map(([v, t]) => `<button type="button" data-s="${k}" data-v="${v}" class="${String(cfg[k]) === String(v) ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    const P = feed && TIME[feed.P] ? feed.P : 300, M = `M${P / 60}`; // відсоток і час угоди — для відкритого таймфрейму
    const plan = (q) => {
      const e = q.pct ? [q.pct] : edge(q.id, P);
      return `<label class="row${e ? '' : ' mute'}"><span><b>${q.name}</b><small>${e ? q.rule : `На ${M} переваги немає, тому мовчить`}</small></span><i>${e ? `${one(e[0])}%${e[1] ? `<small>${fmt(e[1] * P)}</small>` : ''}` : ''}</i><input type="checkbox" data-p="${q.id}" ${cfg.plans.includes(q.id) ? 'checked' : ''}></label>`;
    };
    const plans = (list) => list.slice().sort((a, b) => (edge(b.id, P) || [0])[0] - (edge(a.id, P) || [0])[0]).map(plan).join('');
    const TABS = {
      draw: () => `${sw('on', 'Розмітка')}
        ${sw('trail', 'Динамічна підтримка', 'Йде по свічках, крапки — відбої')}
        ${sw('senior', 'Старший таймфрейм', 'Рівні, ордер-блоки й FVG зі старшого графіка')}
        ${sw('levels', 'Підтримка й опір')}
        ${sw('fvg', 'FVG')}
        ${sw('ob', 'Ордер-блоки')}
        ${sw('pools', 'Ліквідність: BSL, SSL')}
        ${sw('structure', 'Структура: H, L, BOS, CHoCH')}
        ${sw('channel', 'Трендовий канал')}
        ${sw('shapes', 'Фігури')}
        <h3>Динамічна лінія</h3>${seg('edge', [['lo', 'По мінімумах'], ['both', 'Мін і макс'], ['turn', 'За трендом']])}
        <h3>Рівні, FVG та ордер-блоки</h3>${seg('strong', [['true', 'Тільки міцні'], ['false', 'Усі']])}
        <h3>Свічкові патерни</h3>${seg('patterns', [['top', 'Топ-15'], ['all', 'Усі'], ['zone', 'Біля зон і рівнів'], ['off', 'Вимкнено']])}
        ${sw('preview', 'Прогноз до закриття свічки')}`,
      signal: () => {
        const why = WHY[allowed()], h = desk ? desk.score(cfg.from) : { win: 0, all: 0 };
        const win = journal.filter((x) => x.r > 0).length, all = win + journal.filter((x) => x.r < 0).length;
        return `${why ? `<div class="stat note">${why}</div>` : ''}
        ${sw('desk', 'Сигнали', 'Стратегії та сетапи. Після закриття свічки: напрямок і час угоди')}
        ${sw('marks', 'Результати на історії', 'Стрілка входу з ✓ або ✗')}
        ${sw('sound', 'Звук сигналу')}
        ${sw('otc', 'Сигнали на OTC', 'Для тесту: там близько 50%, як монета')}
        <h3>Які сигнали показувати</h3>${seg('from', [[0, 'Усі'], [53, 'Від 53%'], [54, 'Від 54%']])}
        <div class="stat"><b>${h.all && !why ? `На цьому графіку: ${h.win} з ${h.all} (${Math.round((h.win / h.all) * 100)}%)${h.all < 100 ? ', замало для висновку' : ''}` : 'На цьому графіку сигналів не було'}</b>
        ${all ? `Твої живі сигнали: ${win} з ${all} (${Math.round((win / all) * 100)}%). ` : ''}${even ? `При виплаті ${pay}% у нуль виходиш від ${one(even)}%. ` : ''}Відсоток правила виміряно на реальному форексі 2020–2026. Це перевага на сотнях угод, а не гарантія для однієї.${all ? '<button type="button" class="reset">Очистити статистику</button>' : ''}</div>
        <h3>Інше</h3>
        ${sw('signals', 'Сигнал при дотику до зони', 'Стара функція: близько 50%')}
        ${cfg.signals ? `<h3>Час угоди для дотику</h3>${seg('exp', [['auto', 'Як в Auto-close'], [0, '1 свічка'], [60, '1 хв'], [180, '3 хв'], [300, '5 хв'], [600, '10 хв'], [900, '15 хв']])}
        <h3>Сила зони</h3>${seg('minPower', [[1, 'Усі'], [2, 'Сильні'], [3, 'Найсильніші']])}` : ''}`;
      },
      plans: () => `<div class="stat">Для ${M}: частка вгаданих угод на реальному форексі 2020–2026 і час угоди, який дав найкращий результат. При виплаті 92% у нуль виходиш від 52,1%.</div>
        <h3>Сетапи: ціна стрімко дійшла до опори</h3>${plans(SETUPS)}
        <h3>Стратегії: повернення після різкого руху</h3>${plans(GOOD)}
        <h3>Популярні, але без переваги</h3>${EXTRA.map(plan).join('')}`,
    };
    root.innerHTML = `<style>
      *{box-sizing:border-box;margin:0}
      .bg{position:absolute;inset:0;background:rgba(4,7,14,.55)}
      .card{position:absolute;left:0;right:0;bottom:0;max-width:520px;margin:auto;max-height:82%;overflow:auto;-webkit-overflow-scrolling:touch;background:#141926;color:#e9eef7;border-radius:18px 18px 0 0;padding:0 16px calc(18px + env(safe-area-inset-bottom));font:400 15px/1.35 -apple-system,"SF Pro Text","Noto Sans",sans-serif}
      .top{position:sticky;top:0;z-index:1;background:#141926;padding:14px 0 10px}
      .head{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
      h2{font-size:18px;font-weight:700}
      button{font:inherit;color:inherit;border:0;background:#232b3d;border-radius:10px;min-height:44px;padding:0 14px;cursor:pointer;touch-action:manipulation}
      .row{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:50px;padding:7px 0;border-bottom:1px solid #222a3b;cursor:pointer}
      .row span{flex:1}.row b{font-weight:600}.row small{display:block;font-size:12.5px;color:#94a3ba}.row.mute{opacity:.5}.row i{text-align:right;font-style:normal;font-variant-numeric:tabular-nums;color:#b8c4d6}
      input{appearance:none;-webkit-appearance:none;flex:none;width:48px;height:28px;border-radius:14px;background:#39435a;position:relative;transition:background .15s}
      input:before{content:"";position:absolute;left:3px;top:3px;width:22px;height:22px;border-radius:50%;background:#fff;transition:transform .15s}
      input:checked{background:${C.up}}input:checked:before{transform:translateX(20px)}
      h3{font-size:13px;font-weight:600;color:#94a3ba;margin:16px 0 8px}
      .seg{display:flex;flex-wrap:wrap;gap:6px}.seg button{flex:1 0 auto;font-size:14px;padding:0 11px}
      .seg .on{background:#e9eef7;color:#141926;font-weight:700}
      .stat b{display:block;color:#e9eef7;font-size:15px;margin-bottom:4px}.reset{display:block;margin-top:10px;font-size:14px}.stat{background:#1b2232;border-radius:12px;padding:12px;margin-top:16px;font-size:13.5px;color:#b8c4d6}
      .note{margin:0 0 6px;color:#e9eef7;border:1px solid ${C.level}}
      :focus-visible{outline:2px solid #7cb7ff;outline-offset:2px}
      @media (prefers-reduced-motion:reduce){*{transition:none!important}}
    </style>
    <div class="bg"></div>
    <div class="card" role="dialog" aria-modal="true" aria-label="Налаштування авторозмітки">
      <div class="top"><div class="head"><h2>Авторозмітка</h2><button type="button" class="x">Закрити</button></div>
      <div class="seg">${[['draw', 'Розмітка'], ['signal', 'Сигнали'], ['plans', 'Стратегії']].map(([k, t]) => `<button type="button" data-t="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
      ${TABS[tab]()}
    </div>`;
    const again = (top) => { const y = root.querySelector('.card').scrollTop; renderSheet(); root.querySelector('.card').scrollTop = top ? 0 : y; };
    const redo = () => { save(); dirty = true; };
    root.querySelector('.bg').onclick = root.querySelector('.x').onclick = toggleSheet;
    root.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { tab = b.dataset.t; again(true); }; });
    root.querySelectorAll('[data-k]').forEach((i) => { i.onchange = () => { cfg[i.dataset.k] = i.checked; redo(); if (tab === 'signal') again(); }; });
    root.querySelectorAll('[data-p]').forEach((i) => {
      i.onchange = () => { cfg.plans = cfg.plans.filter((x) => x !== i.dataset.p).concat(i.checked ? i.dataset.p : []); feed = null; redo(); };
    });
    const rs = root.querySelector('.reset');
    if (rs) rs.onclick = () => { journal = []; saveLog(); again(); };
    root.querySelectorAll('[data-s]').forEach((b) => {
      b.onclick = () => {
        const v = b.dataset.v, k = b.dataset.s;
        cfg[k] = v === 'true' ? true : v === 'false' ? false : isNaN(v) ? v : +v;
        if (k === 'exp') cfg.expSet = true;
        if (k === 'patterns') feed = null; // інший набір патернів: рахуємо заново
        redo(); again();
      };
    });
  }

  /* ---------- старт ---------- */

  window.__pocketMarkup = {
    version: VERSION,
    get state() { return { chart, eng, desk, feed, deep, why: allowed(), cfg, perf, banner, journal, panel: readPanel(), audio: audio && audio.state, err: frame.err }; },
    redraw() { dirty = true; },
  };
  attach();
  setInterval(attach, 400);
  setInterval(deepen, 150);
})();
