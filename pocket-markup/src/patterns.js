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
})(typeof self !== 'undefined' ? self : this, function () {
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
