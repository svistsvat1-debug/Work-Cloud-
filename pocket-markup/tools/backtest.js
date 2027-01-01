// Перевірка сигналів на історії: node tools/backtest.js дані.json [...]
// Формат: { "АКТИВ|ТФ": { P: секунд у свічці, c: [[t,o,h,l,c,v], ...] } }
// Вхід: межа зони у свічці дотику. Вихід: закриття через k свічок. Нічия не рахується (повернення ставки).
const fs = require('fs');
const { Engine } = require('../src/engine.js');
const PAYOUT = 0.92;
const pct = (x) => (x * 100).toFixed(1) + '%';
const row = (w, l) => {
  const n = w + l, p = w / n, se = 1.96 * Math.sqrt((p * (1 - p)) / n);
  return `${String(n).padStart(5)} угод  ${pct(p).padStart(6)}  (межі ${pct(p - se)}…${pct(p + se)})  на угоду ${pct(p * PAYOUT - (1 - p))}`;
};
for (const file of process.argv.slice(2)) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const sets = Object.entries(data).map(([key, d]) => {
    const e = new Engine();
    for (const [t, o, h, l, c, v] of d.c) e.push({ t, o, h, l, c, v });
    return { key, e };
  });
  const candles = sets.reduce((s, x) => s + x.e.c.length, 0);
  console.log(`\n${file.split('/').pop()}: активів ${sets.length}, свічок ${candles}`);
  for (const minPower of [1, 2, 3]) for (const k of [1, 2, 3, 5]) {
    let w = 0, l = 0;
    for (const { e } of sets) for (const s of e.signals) {
      const x = e.c[s.i + k];
      if (s.power < minPower || !x) continue;
      const r = (x.c - s.price) * s.dir;
      if (r > 0) w++; else if (r < 0) l++;
    }
    console.log(`  сила ≥${minPower}, експірація ${k} св.: ${row(w, l)}`);
  }
}
console.log(`\nВихід у нуль при виплаті ${pct(PAYOUT)}: ${pct(1 / (1 + PAYOUT))}`);
