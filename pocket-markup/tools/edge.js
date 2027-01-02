// Зводить результати tools/strategies.js у таблицю EDGE для src/signals.js.
// node tools/edge.js папка   (файли називаються «період-пара-таймфрейм.json», наприклад new-eurusd-5.json)
// Правило потрапляє в таблицю таймфрейму, лише якщо разом дає від 52,5% і в кожному періоді окремо не менше 51% (у нуль при виплаті 92% — 52,1%).
// Час угоди: найкоротший із тих, що програють найкращому не більше 0,3 пункта. Так випадковий максимум не стає правилом.
const fs = require('fs');
const { GOOD, SETUPS, EXTRA } = require('../src/signals.js');
const dir = process.argv[2], sum = {};
for (const f of fs.readdirSync(dir)) {
  const [period, , tf] = f.replace('.json', '').split('-'), { R } = JSON.parse(fs.readFileSync(`${dir}/${f}`));
  for (const [key, [w, l]] of Object.entries(R)) for (const p of [period, 'all']) {
    const [id, k] = key.split('|'), x = ((((sum[tf] = sum[tf] || {})[id] = sum[tf][id] || {})[k] = sum[tf][id][k] || {})[p] = sum[tf][id][k][p] || [0, 0]);
    x[0] += w; x[1] += l;
  }
}
const pct = ([w, l]) => (w / (w + l)) * 100, size = ([w, l]) => w + l;
const EDGE = {};
for (const q of GOOD.concat(SETUPS)) for (const tf of Object.keys(sum).map(Number).sort((a, b) => a - b)) {
  const r = sum[tf][q.id];
  if (!r) continue;
  const ks = Object.keys(r).map(Number).filter((k) => k <= 5), best = Math.max(...ks.map((k) => pct(r[k].all))), k = Math.min(...ks.filter((j) => pct(r[j].all) >= best - 0.3));
  const all = pct(r[k].all), parts = Object.entries(r[k]).filter(([p, x]) => p !== 'all' && size(x) >= 150).map(([p, x]) => [p, pct(x)]);
  const ok = size(r[k].all) >= 400 && all >= 52.5 && parts.every(([, v]) => v >= 51);
  console.log(`${ok ? '+' : ' '} ${q.id.padEnd(15)} M${String(tf).padEnd(3)} ${k} св. ${all.toFixed(1)}%  n ${String(size(r[k].all)).padEnd(6)} ${parts.map(([p, v]) => `${p} ${v.toFixed(1)}`).join('  ')}`);
  if (ok) (EDGE[q.id] = EDGE[q.id] || {})[tf] = [+all.toFixed(1), k];
}
console.log('\n' + Object.entries(EDGE).map(([id, r]) => `    ${id}: { ${Object.entries(r).map(([tf, v]) => `${tf}: [${v.join(', ')}]`).join(', ')} },`).join('\n'));
console.log('\nбез переваги: ' + EXTRA.map((q) => { const r = sum[5] && sum[5][q.id]; return r ? `${q.id} ${pct(r[1].all).toFixed(1)}` : q.id; }).join(', '));
const tfs = [1, 2, 3, 5, 10, 15], cell = (v) => (v ? `${String(v[0]).replace('.', ',')}% · ${v[1]}` : '—');
const row = (q) => `| ${q.name} | ${q.rule} | ${tfs.map((t) => cell((EDGE[q.id] || {})[t])).join(' | ')} |`;
console.log(`\n| Правило | Умова | ${tfs.map((t) => `M${t}`).join(' | ')} |\n|---|---|${tfs.map(() => '---').join('|')}|\n${SETUPS.concat(GOOD).map(row).join('\n')}`);
