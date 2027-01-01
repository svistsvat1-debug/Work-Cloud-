const test = require('node:test');
const assert = require('node:assert/strict');
const { LIST, patternsAt } = require('../src/patterns.js');
const { Engine } = require('../src/engine.js');
const { ex, candles } = require('./pattern-examples.js');

const ids = [...new Set(LIST.map((d) => d.id))];
const info = (id) => LIST.find((d) => d.id === id);
const find = (cs) => patternsAt(cs, cs.length - 1, 1);

test('для кожного патерна каталогу є книжковий приклад', () => {
  assert.deepEqual(ids.filter((id) => !ex[id]), []);
  assert.deepEqual(Object.keys(ex).filter((id) => !ids.includes(id)), []);
});

for (const id of ids) {
  test(`${info(id).names.filter(Boolean).join(' / ')}`, () => {
    for (const dir of [1, -1]) {
      const cs = candles(id, dir), got = find(cs), me = got.find((p) => p.id === id && p.dir === dir);
      if (!info(id).names[dir > 0 ? 0 : 1]) { assert.ok(!me); continue; }
      assert.ok(me, `${id} ${dir}: знайдено ${got.map((p) => p.id + p.dir)}`);
      assert.equal(me.n, ex[id].length - 1, 'скільки свічок обводити');
      assert.ok(me.ctx, 'рух перед патерном розпізнано');
      // без розриву довга свічка за поясом завжди ще й поглинає попередню, а поглинання відоміше
      assert.equal(got[0].id, id === 'beltHold' ? 'engulfing' : id, 'саме він найважливіший на цій свічці');
      // той самий малюнок на парі з іншою ціною
      const fx = find(candles(id, dir, 1.0845, 0.00037));
      assert.equal(fx[0].id, got[0].id, 'не залежить від масштабу ціни');
    }
  });
}

test('розворот після руху в той самий бік не розворот', () => {
  for (const id of ids.filter((x) => info(x).need === 'rev')) {
    const cs = candles(id, 1, 100, 1, 1), n = ex[id].length - 1, low = (q) => Math.min(...q.map((c) => c.l));
    const got = find(cs).find((p) => p.id === id && p.dir === 1);
    // виняток: сам патерн опустився нижче трьох свічок перед ним, тобто це відкат; тоді він дійсний лише біля зони
    if (low(cs.slice(-n)) <= low(cs.slice(-n - 3, -n)) + 0.1) assert.ok(!got || !got.ctx, id);
    else assert.ok(!got, id);
  }
});

test('без руху розворот дійсний лише біля зони чи рівня', () => {
  for (const id of ids.filter((x) => info(x).need === 'rev')) {
    const got = find(candles(id, 1, 100, 1, 0)).find((p) => p.id === id && p.dir === 1);
    if (got) assert.equal(got.ctx, false, id);
  }
});

test('рушій показує один патерн на свічку, і він не змінюється від нових свічок', () => {
  const cs = candles('star').concat(candles('engulfing', -1, 100.5).map((c, i) => Object.assign({}, c, { t: 1e6 + i * 300 })));
  const e = new Engine(), seen = [];
  for (const c of cs) { e.push(c); const p = e.patterns[e.patterns.length - 1]; if (p && p.i === e.c.length - 1) seen.push(`${p.i}${p.id}${p.dir}`); }
  assert.ok(seen.length > 1);
  assert.deepEqual(e.patterns.map((p) => `${p.i}${p.id}${p.dir}`), seen);
});

test('порожні й однакові свічки не ламають розпізнавання', () => {
  const same = Array.from({ length: 20 }, (_, i) => ({ t: i, o: 1, h: 1, l: 1, c: 1 }));
  assert.deepEqual(find(same), []);
  assert.deepEqual(patternsAt(same.slice(0, 1), 0, 0), []);
});
