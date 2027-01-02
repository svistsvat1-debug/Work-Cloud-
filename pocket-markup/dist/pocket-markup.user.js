// ==UserScript==
// @name         Авторазметка Pocket Option
// @description  Сигнали за перевіреними стратегіями, динамічна підтримка, сильні рівні, FVG, ордер-блоки, ліквідність і патерни поверх графіка
// @version      1.5.0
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
 * Каталог японських свічкових патернів.
 *
 * Кожен патерн описаний один раз, у бичачій версії (стрілка вгору). Ведмежа отримується дзеркалом ціни,
 * тому обидва боки завжди працюють за тим самим правилом.
 *
 * a = середній розмах 14 свічок ДО патерна: «довга» й «мала» рахуються від звичайної свічки цього графіка.
 * need: rev  — розворот, перед патерном має бути рух у протилежний бік (або зона, рівень, канал у тому місці);
 *       cont — продовження, перед патерном має бути рух у той самий бік;
 *       with — рух перед патерном не протилежний;
 *       any  — рух перед патерном не важливий.
 * lead: скільки перших свічок патерна ще належать попередньому руху.
 * w: важливість. Якщо на свічці склалось кілька патернів, показуємо найважливіший.
 * gap: патерн неможливий без розриву ціни. На OTC розривів немає, там він не з'явиться.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PMPatterns = factory();
})(window, function () {
  'use strict';

  const max = Math.max, min = Math.min, abs = Math.abs;

  const view = (c, k) => {
    const o = c.o * k, cl = c.c * k, h = k > 0 ? c.h : -c.l, l = k > 0 ? c.l : -c.h;
    const top = max(o, cl), bot = min(o, cl), R = h - l, B = top - bot;
    return { o, h, l, c: cl, top, bot, mid: (o + cl) / 2, R, B, U: h - top, L: bot - l, up: cl > o, down: cl < o };
  };

  const LIST = [];
  const add = (id, names, n, w, need, test, opt) => LIST.push(Object.assign({ id, names: Array.isArray(names) ? names : [names, names], n, w, need, test, lead: 0 }, opt));

  /* ---- спільні ознаки; a — звичайна свічка ---- */
  const long = (x, a) => x.B >= 0.6 * a && x.B >= 0.5 * x.R;
  const small = (x, a) => x.B <= 0.3 * a;
  const doji = (x, a) => x.R >= 0.15 * a && (x.B <= 0.1 * x.R || x.B <= 0.03 * a);
  const near = (p, q, a, k) => abs(p - q) <= (k || 0.06) * a;
  const inBody = (p, x, a) => p >= x.bot - 0.03 * a && p <= x.top + 0.03 * a;
  const engulfs = (c, x, a) => c.bot <= x.bot + 0.06 * a && c.top >= x.top - 0.06 * a && c.B >= 1.1 * x.B;
  const GAP = 0.12; // найменший розрив, який видно на екрані
  const inside = (c, x) => c.h <= x.h && c.l >= x.l;

  /* ================= 1 свічка ================= */

  add('hammer', ['Молот', 'Падаюча зірка'], 1, 50, 'rev', ([c], a) => !doji(c, a) && c.R >= 0.7 * a && c.L >= 2 * c.B && c.U <= 0.12 * c.R);
  add('takuri', ['Молот такурі', null], 1, 52, 'rev', ([c], a) => !doji(c, a) && c.L >= 1.2 * a && c.L >= 3 * c.B && c.U <= 0.05 * c.R);
  add('invertedHammer', ['Перевернутий молот', 'Повішений'], 1, 46, 'rev', ([c], a) => !doji(c, a) && c.R >= 0.7 * a && c.U >= 2 * c.B && c.L <= 0.12 * c.R);
  add('dragonfly', ['Доджі-бабка', 'Доджі-надгробок'], 1, 48, 'rev', ([c], a) => doji(c, a) && c.R >= 0.6 * a && c.L >= 0.7 * c.R);
  add('gravestoneLow', ['Доджі-надгробок', 'Доджі-бабка'], 1, 40, 'rev', ([c], a) => doji(c, a) && c.R >= 0.6 * a && c.U >= 0.7 * c.R);
  add('rickshaw', 'Рикша', 1, 36, 'rev', ([c], a) => doji(c, a) && c.R >= 1.2 * a && abs(c.mid - (c.h + c.l) / 2) <= 0.06 * c.R);
  add('longLegged', 'Довгоногий доджі', 1, 35, 'rev', ([c], a) => doji(c, a) && c.R >= 1.2 * a && c.U >= 0.25 * c.R && c.L >= 0.25 * c.R);
  add('doji', 'Доджі', 1, 30, 'rev', ([c], a) => doji(c, a) && c.R >= 0.28 * a);
  add('highWave', 'Висока хвиля', 1, 28, 'rev', ([c], a) => !doji(c, a) && c.R >= 1.3 * a && c.U >= 2 * c.B && c.L >= 2 * c.B);
  add('spinningTop', 'Дзиґа', 1, 22, 'rev', ([c], a) => !doji(c, a) && c.R >= 0.5 * a && c.B <= 0.34 * c.R && c.U >= max(c.B, 0.25 * c.R) && c.L >= max(c.B, 0.25 * c.R));
  add('beltHold', 'Захоплення за пояс', 1, 44, 'rev', ([c], a) => c.up && c.B >= 0.9 * a && c.B >= 0.65 * c.R && c.L <= 0.03 * c.R, { strict: true });
  add('marubozu', 'Марубозу', 1, 34, 'any', ([c], a) => c.up && c.B >= a && c.B >= 0.94 * c.R);
  add('closingMarubozu', 'Марубозу закриття', 1, 27, 'any', ([c], a) => c.up && c.B >= 1.1 * a && c.B >= 0.7 * c.R && c.U <= 0.02 * c.R);
  add('openingMarubozu', 'Марубозу відкриття', 1, 26, 'any', ([c], a) => c.up && c.B >= 1.1 * a && c.B >= 0.7 * c.R && c.L <= 0.02 * c.R);
  add('longLine', 'Довга свічка', 1, 18, 'any', ([c], a) => c.up && c.B >= 1.5 * a && c.B >= 0.65 * c.R);

  /* ================= 2 свічки ================= */

  add('engulfing', ['Бичаче поглинання', 'Ведмеже поглинання'], 2, 64, 'rev', ([x, c], a) => x.down && c.up && x.B >= 0.1 * a && c.B >= 0.5 * a && engulfs(c, x, a) && c.c > x.o, { lead: 1 });
  add('lastEngulfing', 'Останнє поглинання', 2, 42, 'rev', ([x, c], a) => x.up && c.down && x.B >= 0.15 * a && c.B >= 0.6 * a && engulfs(c, x, a) && c.c < x.o, { strict: true });
  add('piercing', ['Просвіт у хмарах', 'Завіса з темних хмар'], 2, 60, 'rev', ([x, c], a) => x.down && long(x, a) && c.up && c.o <= x.c + 0.06 * a && c.c > x.mid && c.c < x.o, { lead: 1 });
  add('harami', 'Харамі', 2, 49, 'rev', ([x, c], a) => x.down && long(x, a) && x.B >= 0.7 * a && c.up && !doji(c, a) && c.B <= 0.5 * x.B && c.bot >= x.bot - 0.06 * a && c.top <= x.top && c.h <= x.h && c.l >= x.l - 0.1 * a, { lead: 1 });
  add('haramiCross', 'Хрест харамі', 2, 51, 'rev', ([x, c], a) => x.down && long(x, a) && x.B >= 0.7 * a && doji(c, a) && c.bot >= x.bot + 0.04 * a && c.top <= x.top && c.h <= x.h && c.l >= x.l - 0.1 * a, { lead: 1 });
  add('homingPigeon', ['Поштовий голуб', 'Яструб'], 2, 53, 'rev', ([x, c], a) => x.down && long(x, a) && c.down && !doji(c, a) && c.B <= 0.6 * x.B && c.top <= x.top && c.bot >= x.bot + 0.03 * a, { lead: 1, gap: true });
  add('dojiStar', 'Зірка-доджі', 2, 47, 'rev', ([x, c], a) => x.down && long(x, a) && x.B >= 0.7 * a && doji(c, a) && c.R <= 0.9 * a && c.bot < x.bot + 0.04 * a && c.top <= x.bot + 0.1 * a, { lead: 1 });
  add('tweezers', 'Пінцет', 2, 55, 'rev', ([x, c], a) => x.down && c.up && near(x.l, c.l, a, 0.04) && min(x.R, c.R) >= 0.5 * a && min(x.B, c.B) >= 0.2 * a, { lead: 1 });
  add('counterattack', 'Контратака', 2, 62, 'rev', ([x, c], a) => x.down && c.up && long(x, a) && long(c, a) && near(x.c, c.c, a), { lead: 1, gap: true });
  add('matchingLow', ['Однакові мінімуми', 'Однакові максимуми'], 2, 54, 'rev', ([x, c], a) => x.down && c.down && long(x, a) && c.B >= 0.15 * a && near(x.c, c.c, a, 0.05), { lead: 1, gap: true });
  add('stomach', ['Над животом', 'Під животом'], 2, 52, 'rev', ([x, c], a) => x.down && c.up && x.B >= 0.4 * a && c.B >= 0.3 * a && c.o >= x.mid && c.o <= x.o, { lead: 1, gap: true });
  add('oneSoldier', ['Один білий солдат', 'Одна чорна ворона'], 2, 58, 'rev', ([x, c], a) => x.down && c.up && long(x, a) && long(c, a) && c.o >= x.c + GAP * a && c.o < x.mid && c.c > x.h, { lead: 1, gap: true });
  add('kicking', 'Кікер', 2, 86, 'any', ([x, c], a) => x.down && c.up && min(x.B, c.B) >= 0.6 * a && x.B >= 0.9 * x.R && c.B >= 0.9 * c.R && c.o > x.o + GAP * a, { gap: true });
  add('separating', 'Розділення', 2, 63, 'cont', ([x, c], a) => x.down && c.up && x.B >= 0.4 * a && c.B >= 0.6 * a && near(x.o, c.o, a) && c.L <= 0.1 * c.R, { gap: true });
  add('thrusting', 'Поштовх', 2, 45, 'cont', ([x, c], a) => x.up && long(x, a) && c.down && c.B >= 0.3 * a && c.h > x.h + 0.1 * a && c.o >= x.c - 0.06 * a && c.c < x.c - 0.15 * x.B && c.c > x.mid, { lead: 1, strict: true });
  add('inNeck', 'У лінії шиї', 2, 48, 'cont', ([x, c], a) => x.up && long(x, a) && c.down && c.o > x.h + GAP * a && c.c <= x.c + 0.03 * a && c.c >= x.c - 0.15 * x.B, { lead: 1, gap: true });
  add('onNeck', 'На лінії шиї', 2, 48, 'cont', ([x, c], a) => x.up && long(x, a) && c.down && c.o > x.h + GAP * a && near(c.c, x.h, a) && c.c > x.c + 0.03 * a, { lead: 1, gap: true });
  add('window', 'Вікно', 2, 57, 'with', ([x, c], a) => c.l > x.h + GAP * a, { gap: true });

  /* ================= 3 свічки ================= */

  const star = (x, y, c, a) => x.down && long(x, a) && small(y, a) && y.B <= 0.4 * x.B && y.top <= x.c + 0.2 * a && c.up && c.B >= 0.5 * a && c.c > x.mid && c.top > y.top;
  add('star', ['Ранкова зірка', 'Вечірня зірка'], 3, 80, 'rev', ([x, y, c], a) => star(x, y, c, a), { lead: 1 });
  add('starDoji', ['Ранкова доджі-зірка', 'Вечірня доджі-зірка'], 3, 82, 'rev', ([x, y, c], a) => star(x, y, c, a) && doji(y, a), { lead: 1 });
  add('abandonedBaby', 'Покинуте немовля', 3, 92, 'rev', ([x, y, c], a) => star(x, y, c, a) && doji(y, a) && y.h < x.l && y.h < c.l, { lead: 1, gap: true });
  const soldiers = (k, a) => k.every((q) => q.up && q.B >= 0.5 * a && q.B >= 0.6 * q.R) && k.every((q, j) => !j || (q.c > k[j - 1].c + 0.25 * a && q.o >= k[j - 1].mid && q.o <= k[j - 1].c + 0.3 * a));
  add('soldiers', ['Три білі солдати', 'Три чорні ворони'], 3, 76, 'any', (k, a) => soldiers(k, a) && k.every((q) => q.U <= 0.3 * q.R));
  add('advanceBlock', 'Відбитий наступ', 3, 78, 'rev', ([x, y, c], a) => x.down && y.down && c.down && long(x, a) && y.c < x.c && c.c < y.c && y.B < 0.9 * x.B && c.B < 0.8 * y.B && c.L >= 0.3 * c.R && y.L + c.L > 2 * x.L && !doji(c, a), { lead: 1 });
  add('deliberation', 'Гальмування', 3, 66, 'rev', ([x, y, c], a) => x.down && y.down && c.down && long(x, a) && long(y, a) && y.c < x.c && c.B <= 0.3 * min(x.B, y.B) && !doji(c, a) && c.R <= a && near(c.o, y.c, a, 0.25), { lead: 1 });
  add('threeInside', 'Три всередині', 3, 74, 'rev', ([x, y, c], a) => x.down && long(x, a) && y.up && y.B <= 0.6 * x.B && y.bot >= x.bot - 0.06 * a && y.top <= x.top && c.up && c.B >= 0.3 * a && c.c > x.o, { lead: 1 });
  add('threeOutside', 'Три зовні', 3, 75, 'rev', ([x, y, c], a) => x.down && y.up && x.B >= 0.1 * a && y.B >= 0.5 * a && engulfs(y, x, a) && y.c > x.o && c.up && c.B >= 0.2 * a && c.c > y.c + 0.05 * a, { lead: 1 });
  add('triStar', 'Три зірки', 3, 72, 'rev', ([x, y, c], a) => doji(x, a) && doji(y, a) && doji(c, a) && y.mid <= min(x.mid, c.mid) + 0.02 * a, { strict: true });
  add('sandwich', 'Сендвіч', 3, 67, 'rev', ([x, y, c], a) => x.down && y.up && c.down && x.B >= 0.4 * a && y.B >= 0.4 * a && y.bot >= x.c - 0.06 * a && y.c > x.mid && c.B >= 0.4 * a && near(x.c, c.c, a, 0.05), { lead: 1 });
  add('starsInSouth', ['Три зірки на півдні', 'Три зірки на півночі'], 3, 79, 'rev', ([x, y, c], a) => x.down && y.down && c.down && long(x, a) && x.L >= 0.4 * x.B && x.U <= 0.15 * x.R && y.B < x.B && y.l > x.l && y.h < x.h && c.B < y.B && c.h <= y.h && c.l >= y.l && c.U <= 0.15 * c.R && c.L <= 0.15 * c.R, { lead: 1 });
  add('squeeze', 'Стискання', 3, 32, 'rev', ([x, y, c], a) => x.down && long(x, a) && inside(y, x) && inside(c, y) && c.R < 0.85 * y.R && y.R < 0.85 * x.R, { lead: 1, strict: true });
  add('restAfterBattle', 'Відпочинок після бою', 3, 24, 'cont', ([x, y, c], a) => x.up && x.B >= a && long(x, a) && [y, c].every((q) => small(q, a) && q.R <= 0.7 * a && q.bot >= x.c - 0.35 * x.B && q.top <= x.h + 0.15 * a), { lead: 1, strict: true });
  add('tasuki', 'Розрив Тасукі', 3, 77, 'cont', ([x, y, c], a) => x.up && y.up && c.down && min(x.B, y.B) >= 0.3 * a && y.bot > x.top + GAP * a && inBody(c.o, y, a) && c.c < y.o && c.c > x.c, { lead: 1, gap: true });
  add('gapThreeMethods', 'Розрив: три методи', 3, 77, 'cont', ([x, y, c], a) => x.up && y.up && c.down && long(x, a) && long(y, a) && y.bot > x.top + GAP * a && inBody(c.o, y, a) && c.c <= x.c && c.c > x.o, { lead: 1, gap: true });
  add('sideBySide', 'Пліч-о-пліч', 3, 77, 'cont', ([x, y, c], a) => x.up && y.up && c.up && min(y.B, c.B) >= 0.3 * a && y.bot > x.top + GAP * a && near(y.o, c.o, a, 0.1) && abs(y.B - c.B) <= 0.35 * y.B, { lead: 1, gap: true });
  add('twoCrows', ['Два кролики', 'Дві ворони'], 3, 79, 'rev', ([x, y, c], a) => x.down && long(x, a) && y.up && y.top < x.c - GAP * a && c.up && inBody(c.o, y, a) && c.c > x.c && c.c < x.o, { lead: 1, gap: true });
  add('gapTwoCrows', ['Розрив і два кролики', 'Розрив і дві ворони'], 3, 81, 'rev', ([x, y, c], a) => x.down && long(x, a) && y.up && y.top < x.c - GAP * a && c.up && c.o <= y.o && c.c >= y.c && c.c < x.c, { lead: 1, gap: true });
  add('threeRiver', ['Дно трьох річок', 'Вершина трьох гір'], 3, 81, 'rev', ([x, y, c], a) => x.down && long(x, a) && y.down && y.top <= x.top && y.bot >= x.bot && y.l < x.l && y.L >= 2 * y.B && c.up && small(c, a) && c.top <= y.bot + 0.03 * a && c.l > y.l, { lead: 1, gap: true });
  add('collapsingStar', 'Доджі між розривами', 3, 83, 'rev', ([x, y, c], a) => x.down && doji(y, a) && c.up && y.l > x.h && c.l > y.h, { lead: 1, gap: true });
  add('twoGapping', ['Дві білі після розриву', 'Дві чорні після розриву'], 3, 70, 'cont', ([x, y, c]) => y.l > x.h && y.up && c.up && c.l > y.l, { gap: true });

  /* ================= 4 свічки ================= */

  add('threeLineStrike', 'Потрійний удар', 4, 84, 'cont', ([x, y, z, c], a) => x.up && y.up && z.up && min(x.B, y.B, z.B) >= 0.25 * a && y.c > x.c && z.c > y.c && c.down && c.o >= z.c - 0.06 * a && c.c < x.o, { lead: 3, strict: true });
  add('babySwallow', 'Сховане ластів\'я', 4, 90, 'rev', ([x, y, z, c], a) => [x, y].every((q) => q.down && q.B >= 0.6 * a && q.B >= 0.9 * q.R) && z.down && z.o < y.c && z.h > y.c && c.down && c.o >= z.h && c.c <= z.l, { lead: 1, gap: true });
  add('threeGaps', 'Три розриви', 4, 88, 'rev', ([x, y, z, c]) => y.h < x.l && z.h < y.l && c.h < z.l, { lead: 3, gap: true });

  /* ================= 5 свічок ================= */

  add('threeMethods', 'Три методи', 5, 90, 'cont', ([x, p, q, r, c], a) => {
    const m = [p, q, r];
    return x.up && long(x, a) && m.every((s) => s.B <= 0.5 * x.B && s.top <= x.h && s.bot >= x.o && s.h <= x.h + 0.25 * a && s.l >= x.l - 0.1 * a) && m.filter((s) => s.down).length >= 2 && r.c < x.c - 0.1 * a && r.c < p.top
      && c.up && long(c, a) && c.c > x.c && c.c > max(p.top, q.top, r.top);
  }, { lead: 1 });
  add('matHold', 'Утримання на татамі', 5, 91, 'cont', ([x, p, q, r, c], a) => x.up && long(x, a) && p.down && p.bot > x.top + GAP * a && [p, q, r].every((s) => s.B <= 0.5 * x.B && s.l > x.mid) && r.c < p.o && c.up && c.B >= 0.5 * a && c.c > max(p.h, q.h, r.h), { lead: 1, gap: true });
  add('breakaway', 'Відрив', 5, 85, 'rev', ([x, p, q, r, c], a) => x.down && long(x, a) && p.down && [p, q, r].every((s) => s.B <= 0.5 * x.B) && r.c < p.c && q.h <= p.h && r.h <= p.h && c.up && long(c, a) && c.B >= 0.7 * a && c.c > p.o && c.c < x.o, { lead: 1 });
  add('ladder', ['Дно драбини', 'Вершина драбини'], 5, 87, 'rev', ([x, p, q, r, c], a) => [x, p, q].every((s) => s.down && s.B >= 0.4 * a) && p.c < x.c && q.c < p.c && r.down && r.U >= 0.3 * r.R && r.U >= 0.8 * r.B && r.R >= 0.5 * a && c.up && c.B >= 0.5 * a && c.c > r.h, { lead: 3 });

  /* ================= змінна довжина ================= */

  /* вежа: довга свічка, кілька малих на місці, довга у зворотний бік */
  for (const m of [2, 3, 4]) add('tower', 'Вежа', m + 2, 83, 'rev', (k, a) => {
    const x = k[0], c = k[m + 1], mid = k.slice(1, -1);
    return x.down && long(x, a) && x.B >= 0.8 * a && c.up && long(c, a) && c.B >= 0.8 * a && c.c > x.mid && mid.every((s) => small(s, a) && near(s.mid, x.c, a, 0.5));
  }, { lead: 1 });

  /* хіккаке: внутрішній бар, хибний пробій і закриття з іншого боку внутрішнього бару не пізніше 3-ї свічки */
  for (const d of [1, 2, 3]) {
    const hik = (k, a) => {
      const [x, y, b] = k, c = k[k.length - 1];
      return y.h < x.h && y.l > x.l && b.h < y.h && b.l < y.l && b.l < y.l - 0.05 * a && c.up && c.c > y.h && k.slice(2, -1).every((s) => s.c <= y.h);
    };
    add('hikkake', 'Хіккаке', d + 3, 68, 'any', hik);
    add('hikkakeMod', 'Хіккаке подвійне', d + 4, 71, 'any', (k, a) => k[1].h < k[0].h && k[1].l > k[0].l && hik(k.slice(1), a));
  }

  /* 8, 10, 12, 13 свічок поспіль із новим мінімумом: рух перегрітий */
  for (const m of [8, 10, 12, 13]) add('newLines', [`${m} нових мінімумів`, `${m} нових максимумів`], m, 38, 'any', (k) => k.every((q, j) => !j || q.l < k[j - 1].l), { before: (p, f) => !(f.l < p.l) });

  /* сковорідка й округла вершина: малі тіла по дузі, потім розрив */
  for (const m of [5, 6, 7]) add('fryPan', ['Сковорідка', 'Округла вершина'], m + 1, 82, 'rev', (k, a) => {
    const c = k[m], s = k.slice(0, m), h = m >> 1;
    return s.every((q) => q.B <= 0.4 * a) && s[h].mid < s[0].mid - 0.2 * a && s[h].mid < s[m - 1].mid - 0.1 * a && c.up && c.l > s[m - 1].h;
  }, { lead: 1, gap: true });

  /* гра з розривом: довга свічка, малі біля її закриття, розрив далі за рухом */
  for (const m of [2, 3, 4]) add('gappingPlay', 'Гра з розривом', m + 2, 84, 'cont', (k, a) => {
    const x = k[0], c = k[m + 1], s = k.slice(1, -1);
    return x.up && long(x, a) && s.every((q) => small(q, a) && near(q.mid, x.c, a, 0.5)) && c.up && c.o > max(...s.map((q) => q.h));
  }, { lead: 1, gap: true });

  /* ---------- розпізнавання ---------- */

  /* рух, що закінчився свічкою e: 1 вгору, -1 вниз, 0 немає */
  function moveAt(cs, e, a) {
    if (e < 2) return 0;
    const s = max(0, e - 5);
    let hi = -Infinity, lo = Infinity;
    for (let j = s; j <= e; j++) { hi = max(hi, cs[j].h); lo = min(lo, cs[j].l); }
    const net = cs[e].c - cs[s].o, pos = (cs[e].c - lo) / (hi - lo || 1);
    return net >= 1.2 * a && pos >= 0.6 ? 1 : net <= -1.2 * a && pos <= 0.4 ? -1 : 0;
  }

  /**
   * Усі патерни, що закінчуються свічкою i, від найважливішого.
   * ctx: true — рух перед патерном правильний; false — був лише короткий відкат, патерн дійсний тільки біля зони чи рівня.
   * atr — запасна міра, коли історії ще мало.
   */
  /*
   * Найкращі: 52% і більше на 10 роках реального форексу (8 пар, M5, 2015–2025), обидві половини років у плюсі.
   * Відомі поглинання, зірки й три солдати дали там 45–49%, тому їх тут немає. Рахує tools/patterns.js.
   */
  const TOP = new Set(['threeLineStrike', 'lastEngulfing', 'invertedHammer', 'deliberation', 'gravestoneLow', 'haramiCross', 'advanceBlock', 'sandwich', 'rickshaw', 'dojiStar', 'newLines', 'highWave', 'spinningTop', 'doji', 'harami']);

  function patternsAt(cs, i, atr) {
    const out = [], refs = {}, moves = {}, views = [{}, {}];
    const ref = (n) => { // середній розмах 14 свічок перед патерном
      if (refs[n] !== undefined) return refs[n];
      const e = i - n, s = max(0, e - 13);
      let sum = 0;
      for (let j = s; j <= e; j++) sum += cs[j].h - cs[j].l;
      return (refs[n] = e - s >= 4 ? sum / (e - s + 1) : atr);
    };
    const move = (e, n) => (moves[e] !== undefined ? moves[e] : (moves[e] = moveAt(cs, e, ref(n))));
    const at = (j, k) => { const m = views[k > 0 ? 0 : 1]; return m[j] || (m[j] = view(cs[j], k)); };
    for (const d of LIST) {
      const first = i - d.n + 1;
      if (first < 0) continue;
      const a = ref(d.n);
      if (!(a > 0)) continue;
      for (const k of [1, -1]) {
        const name = d.names[k > 0 ? 0 : 1];
        if (!name) continue;
        const w = [];
        for (let j = first; j <= i; j++) w.push(at(j, k));
        if (!d.test(w, a)) continue;
        if (d.before && first > 0 && !d.before(at(first - 1, k), w[0])) continue;
        let ctx = true;
        if (d.need !== 'any') {
          const m = move(first - 1 + d.lead, d.n) * k; // 1 — рух у бік патерна
          if (d.need === 'rev') {
            if (m > 0) continue;
            ctx = m < 0 && extreme(w, first, k, 5, 0.25);
            if (!ctx && !extreme(w, first, k, 3, 0.1)) continue; // ранкова зірка на вершині росту — не ранкова зірка
          } else if (d.need === 'cont') ctx = m > 0;
          else if (m < 0) continue;
          if (!ctx && (d.strict || d.need === 'cont')) continue;
        }
        out.push({ id: d.id, name, dir: k, n: d.n, w: d.w, i, ctx, top: TOP.has(d.id) });
      }
    }
    return out.sort((x, y) => y.w - x.w || y.n - x.n);

    /* розворот має стояти на краю руху: мінімум патерна не вищий за мінімуми кількох свічок перед ним */
    function extreme(w, first, k, back, share) {
      const lo = min(...w.map((q) => q.l)), tol = share * ref(w.length);
      for (let j = max(0, first - back); j < first; j++) if (at(j, k).l < lo - tol) return false;
      return true;
    }
  }

  return { LIST, TOP, patternsAt, moveAt };
});

/*
 * Ядро аналізу. Чиста логіка без браузера: отримує свічки, віддає розмітку.
 * Правило: кожен розрахунок бачить лише те, що було відомо на той момент
 * (свічки додаються по одній через push), тому розмітка не перемальовується заднім числом.
 *
 * Свічка: { t: час відкриття (с), o, h, l, c }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./patterns.js'));
  else root.PMEngine = factory(root.PMPatterns);
})(window, function (patterns) {
  'use strict';

  const { patternsAt } = patterns;

  const DEFAULTS = {
    pivot: 3, // свічок зліва і справа для свінгу
    fvgMin: 0.12, // мінімальний розмір FVG, частка ATR
    away: 0.5, // ціна має відійти від зони хоча б на стільки ATR, щоб повернення рахувалось
    impulse: 1.3, // імпульс, що ламає структуру, ATR
    touch: 0.12, // наскільки близько кінчик тіні має бути до лінії чи рівня, щоб це був дотик, ATR
    view: 60, // вікно для рівнів і каналу: стільки свічок видно на екрані телефона
    senior: 0, // секунд у свічці старшого таймфрейму; 0 — не рахувати
    top: false, // лише найкращі патерни
    lite: false, // рушій старшого таймфрейму: лише рівні, зони та структура
  };

  /* Старший таймфрейм для кожного графіка: рівні звідти сильніші, бо їх бачить більше учасників. */
  const SENIOR = [[10, 60, 'M1'], [30, 300, 'M5'], [60, 900, 'M15'], [120, 1800, 'M30'], [300, 3600, 'H1'], [900, 14400, 'H4'], [3600, 86400, 'D1']];
  const seniorOf = (P) => { const s = SENIOR.find((x) => P <= x[0]); return s ? { P: s[1], name: s[2] } : null; };

  const LINE = { n: 5, ema: 3 }; // динамічна лінія: крайня тінь за n свічок, згладжена за ema свічок

  const max = Math.max, min = Math.min, abs = Math.abs;
  const up = (c) => c.c > c.o, down = (c) => c.c < c.o;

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
      this.soft = { lo: 0, hi: 0 };
      this.line = []; // динамічна лінія: {lo по мінімумах, hi по максимумах, d: 1 ріст / -1 падіння}
      this.bounces = []; // {i, p, side: 1 від нижньої / -1 від верхньої, ok: 1 відбій / -1 пробій / 0 ще триває}
      this.pools = []; // ліквідність за екстремумами: BSL зверху, SSL знизу
      this.senior = this.o.senior ? new Engine({ view: 150, lite: true }) : null;
      this.big = null; // незакрита свічка старшого таймфрейму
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
      if (this.o.lite) return;
      this._pattern(i);
      this._line(i);
      this._pools(i);
      if (this.senior) this._senior(c);
    }

    /* Складаємо старшу свічку з молодших. Рівні рахуємо тільки за закритими, найперша може бути обрізана. */
    _senior(c) {
      const P = this.o.senior, t = Math.floor(c.t / P) * P, b = this.big;
      if (b && b.t === t) { b.h = max(b.h, c.h); b.l = min(b.l, c.l); b.c = c.c; return; }
      if (b && b.whole) this.senior.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c });
      this.big = { t, o: c.o, h: c.h, l: c.l, c: c.c, whole: !!b };
    }

    /*
     * Динамічна лінія по самих свічках: знизу йде по мінімумах (підтримка), зверху по максимумах.
     * Беремо крайню тінь за кілька останніх свічок і згладжуємо. Якщо свічка пішла далі, лінія лягає точно на кінчик її тіні.
     * Минулі точки не перемальовуються.
     */
    _line(i) {
      const cs = this.c, c = cs[i], a = this.atr[i], prev = this.line[i - 1], out = { lo: 0, hi: 0, d: prev ? prev.d : 1 };
      for (const side of [1, -1]) {
        const key = side > 0 ? 'lo' : 'hi';
        let m = side > 0 ? c.l : c.h;
        const tip = m;
        for (let j = max(0, i - LINE.n + 1); j < i; j++) m = side > 0 ? min(m, cs[j].l) : max(m, cs[j].h);
        const e = prev ? this.soft[key] + (m - this.soft[key]) * 2 / (LINE.ema + 1) : m;
        this.soft[key] = out[key] = side > 0 ? min(e, tip) : max(e, tip);
        if (!prev) continue;
        const was = prev[key];
        if ((c.c - was) * side < 0) out.d = -side; // свічка закрилась за лінією: рух змінився
        for (const b of this.bounces) {
          if (b.ok || b.side !== side) continue;
          if ((c.c - b.p) * side < -0.3 * b.a) b.ok = -1;
          else if (i > b.i && ((side > 0 ? c.h : c.l) - b.p) * side >= 1.2 * b.a) b.ok = 1;
        }
        // дотик: ціна прийшла до лінії здалеку, а не повзла по ній
        const last = this.bounces.filter((b) => b.side === side).pop();
        if (i >= 20 && (tip - was) * side <= 0.15 * a && (c.c - was) * side > -0.3 * a && (cs[i - 1].c - was) * side > 0.4 * a && (!last || i - last.i > 2)) this.bounces.push({ i, p: was, side, a, ok: 0 });
      }
      this.line.push(out);
      if (this.bounces.length > 300) this.bounces.splice(0, 100);
    }

    /*
     * Ліквідність: за помітним екстремумом стоять стопи. Над верхами BSL, під низами SSL.
     * Сильний пул: верх, вищий за 10 свічок зліва й 5 справа, або кілька верхів в одній ціні.
     * Зняття: тінь зайшла за екстремум. Після цього пул відпрацьований.
     */
    _pools(i) {
      const c = this.c, x = c[i], a = this.atr[i], k = i - 5;
      for (const q of this.pools) {
        if (q.swept !== null || i <= q.i || (x[q.k > 0 ? 'h' : 'l'] - q.p) * q.k <= 0) continue;
        q.swept = i;
        q.back = (x.c - q.p) * q.k <= 0; // закрились назад: стопи зібрали й розвернулись
      }
      if (k >= 10) for (const s of [1, -1]) {
        const v = (j) => (s > 0 ? c[j].h : -c[j].l);
        let ok = true;
        for (let j = k - 10; j <= i && ok; j++) if (j !== k && (v(j) > v(k) || (j < k && v(j) === v(k)))) ok = false;
        if (!ok) continue;
        const p = v(k) * s, same = this.pools.find((q) => q.k === s && q.swept === null && abs(q.p - p) <= 0.2 * a);
        if (same) { same.n++; same.p = s > 0 ? max(same.p, p) : min(same.p, p); } else this.pools.push({ k: s, p, i: k, t: c[k].t, n: 1, swept: null, back: false });
      }
      if (this.pools.length > 200) this.pools = this.pools.filter((q) => q.swept === null || i - q.swept < 60).slice(-150);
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
      if (this.levels.some((l) => over(l.p, l.p))) why.push('рівень');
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
      if ((isH || isL) && !this.o.lite) this._shapes(i);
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
      if (!this.o.lite) this._channel(i);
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
      if (t - b > (this.o.lite ? 0.8 : 1.3) * a) { if (dir > 0) t = c[k].o; else b = c[k].o; }
      if (t - b < 0.05 * a || this.zones.some((z) => z.kind === 'OB' && z.i0 === k && z.dir === dir)) return;
      const last = c[i];
      if (dir > 0 ? last.c <= t : last.c >= b) return;
      this.zones.push({ kind: 'OB', dir, top: t, bot: b, i0: k, t0: c[k].t, at: i, size: (t - b) / a, imp: move / a, touched: null, dead: null, ext: this._extSince(k + 1, i, dir, dir > 0 ? t : b) });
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
        kind: 'FVG', dir, top: t, bot: b, i0: i - 1, t0: y.t, at: i, size: (t - b) / a, imp: abs(y.c - y.o) / a, touched: null, dead: null,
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
        const p = (lo + hi) / 2, at = hit.reduce((s, t) => s + t.p, 0) / hit.length; // at: ціна самого рівня, середня всіх дотиків
        all.push({ p, at, lo, hi, n: hit.length, cross, first, t0: this.c[first].t, lastI, tips: hit });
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
        if (z && eq(x, y) && eq(y, z) && z.i - x.i >= 10 && depth(x, z, kind) >= 1.5 * a) put(kind > 0 ? 'Потрійна вершина' : 'Потрійне дно', -kind, x.i, z.i, zig([x, y, z], kind));
        else if (z && (y.p - x.p) * kind > 0.8 * a && (y.p - z.p) * kind > 0.8 * a && abs(x.p - z.p) <= 0.8 * a) put(kind > 0 ? 'Голова і плечі' : 'Перевернуті голова і плечі', -kind, x.i, z.i, zig([x, y, z], kind));
        else if (eq(A, B) && B.i - A.i >= 5 && depth(A, B, kind) >= 1.6 * a) put(kind > 0 ? 'Подвійна вершина' : 'Подвійне дно', -kind, A.i, B.i, zig([A, B], kind));
      }
      const h1 = hs[hs.length - 2], h2 = hs[hs.length - 1], l1 = ls[ls.length - 2], l2 = ls[ls.length - 1];
      if (h1 && l1 && max(h2.i, l2.i) - min(h1.i, l1.i) <= 45 && max(h1.i, l1.i) < min(h2.i, l2.i)) {
        const dh = (h2.p - h1.p) / a, dl = (l2.p - l1.p) / a, f = min(h1.i, l1.i), t = max(h2.i, l2.i), L = [[h1, h2], [l1, l2]];
        if (abs(dh) < 0.3 && dl > 0.7) put('Висхідний трикутник', 1, f, t, L);
        else if (abs(dl) < 0.3 && dh < -0.7) put('Спадний трикутник', -1, f, t, L);
        else if (dh < -0.6 && dl > 0.6) put('Трикутник', 0, f, t, L);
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
      if (this.levels.some((l) => edgeIn(l.lo, l.hi))) res.push('рівень');
      const ch = this.channel;
      if (ch) {
        const near = (l, x) => l && abs(x - lineAt(l, i)) <= ch.band + tol;
        if ((dir >= 0 && near(ch.low, lo)) || (dir <= 0 && near(ch.high, hi))) res.push('канал');
      }
      return res.slice(0, 2).join('+');
    }

    /* найважливіший патерн, що закінчується свічкою i. Розворот без попереднього руху дійсний лише біля зони, рівня чи каналу. */
    _best(cs, k, i, extra) {
      let best = null;
      const both = {};
      for (const p of patternsAt(cs, k, this.atrNow())) {
        if (this.o.top && !p.top) continue;
        p.i = i;
        p.place = this.placeOf(i, p.n, p.dir, extra);
        if (!p.ctx && !p.place) continue;
        if (!p.ctx) { // симетрична свічка між двома зонами напряму не має
          if (both[p.id] && both[p.id].dir !== p.dir) { if (best === both[p.id]) best = null; continue; }
          both[p.id] = p;
        }
        p.score = p.w + (p.place ? 12 : 0);
        if (!best || p.score > best.score) best = p;
      }
      if (best) { best.t = cs[k].t; best.t0 = cs[k - best.n + 1].t; }
      return best;
    }

    _pattern(i) {
      const p = this._best(this.c, i, i);
      if (!p) return;
      this.patterns.push(p);
      if (this.patterns.length > 300) this.patterns.splice(0, 100);
    }

    /** Патерн на свічці, яка ще формується. */
    forming(f) {
      const cs = this.c.slice(-30).concat(f);
      return this._best(cs, cs.length - 1, this.c.length, f);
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
    supportResistance(price, least) {
      const a = this.atrNow() || 1;
      const find = (k) => {
        const cost = (l) => abs(l.at - price) / a - 0.5 * (l.n - 2);
        return this.levels.filter((l) => (l.at - price) * k > 0 && l.n >= (least || 2)).sort((x, y) => cost(x) - cost(y))[0] || null;
      };
      return { support: find(-1), resistance: find(1) };
    }

    /** Міцна зона на свічці i: великий FVG після сильної свічки, не старший за 40 свічок і не чіпаний до неї; ордер-блок перед рухом від 2,2 ATR. */
    solid(z, i) {
      return z.kind === 'FVG' ? z.size >= 0.3 && z.imp >= 1.2 && (z.touched === null || z.touched === i) && i - z.at <= 40 : z.imp >= 2.2;
    }

    /** Зони для показу: живі, найближчі до ціни. */
    visibleZones(price, nFvg, nOb, strong) {
      const a = this.atrNow(), i = this.last;
      const good = (z) => !strong || (this.solid(z, i) && (z.kind === 'OB' || z.touched === null));
      const pick = (kind, dir, n) => {
        const out = [];
        const list = this.zones.filter((z) => z.kind === kind && z.dir === dir && z.dead === null && (z.touched === null || dist(z, price) < a) && good(z))
          .sort((x, y) => dist(x, price) - dist(y, price));
        // зони, що накладаються, показуємо один раз
        for (const z of list) if (out.length < n && !out.some((q) => z.bot < q.top && z.top > q.bot)) out.push(z);
        return out;
      };
      return [].concat(pick('OB', 1, nOb), pick('OB', -1, nOb), pick('FVG', 1, nFvg), pick('FVG', -1, nFvg));
    }

    /** Ліквідність для показу: до двох ще не знятих пулів з кожного боку (рівні екстремуми важливіші) і щойно зняті. */
    liquidity(price) {
      const a = this.atrNow() || 1, out = [];
      for (const k of [1, -1]) {
        const cost = (q) => abs(q.p - price) / a - 1.5 * (q.n - 1);
        out.push(...this.pools.filter((q) => q.k === k && q.swept === null && (q.p - price) * k > 0 && abs(q.p - price) < 10 * a).sort((x, y) => cost(x) - cost(y)).slice(0, 2));
      }
      return out.concat(this.pools.filter((q) => q.swept !== null && this.last - q.swept < 12).slice(-2));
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

  return { Engine, patternsAt, lineAt, seniorOf, DEFAULTS };
});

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
})(window, function () {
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
  const VERSION = '1.5.0';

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

})();
