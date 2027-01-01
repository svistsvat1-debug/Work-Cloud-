// Shows what the bot sees: the chosen pair live, all open pairs with their payouts.

const MINUTE = 60_000;
const $ = id => document.getElementById(id);
const clock = (t, options) => new Date(t).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit', ...options });
const withSeconds = { second: '2-digit' };
const withMs = { second: '2-digit', fractionalSecondDigits: 3 };

let socket;
let pairs = [];
let chosen = decodeURIComponent(location.hash.slice(1)) || null;
let candles = []; // [time, open, high, low, close]; the last one may still be forming
let decimals = 0; // as many as the broker really sends
let halfTrip = 0; // ms from the bot to this screen
let lastTickAt = Infinity; // when the last tick arrived here
let focused = null; // opening time of the candle under the pointer
let chosenPrice = null; // the cell with the price of the chosen pair, when it is in the list

connect();
setInterval(() => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ ping: performance.now() })), 10_000);
setInterval(() => {
  const silence = (performance.now() - lastTickAt) / 1000;
  if (silence > 5) $('tick').textContent = `Нових тіків немає вже ${Math.round(silence)} с`;
}, 1000);

function connect() {
  socket = new WebSocket(`${location.protocol.replace('http', 'ws')}//${location.host}/live`);
  socket.onopen = () => {
    socket.send(JSON.stringify({ ping: performance.now() }));
    if (chosen) watch(chosen);
  };
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    ({ market: showMarket, chart: showChart, ticks: showTicks, pong: m => { halfTrip = (performance.now() - m.ping) / 2; } })[message.type](message);
  };
  socket.onclose = () => {
    setStatus('bad', 'Немає зв\'язку з ботом, підключаюся знову…');
    setTimeout(connect, 3000);
  };
}

function watch(symbol) {
  if (symbol !== chosen) {
    candles = [];
    decimals = 0;
    lastTickAt = Infinity;
    $('price').textContent = '…';
    $('tick').textContent = 'Чекаю на перший тік';
    $('candles').tBodies[0].replaceChildren();
    draw();
  }
  chosen = symbol;
  location.hash = encodeURIComponent(symbol);
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ watch: symbol }));
  showPairs();
}

function showMarket(market) {
  pairs = market.pairs;
  if (market.problem) setStatus('bad', `Котировки не оновлюються: ${market.problem}`);
  else if (!market.updatedAt) setStatus('', 'Бот щойно запустився, збираю котировки…');
  else setStatus('ok', `Відкрито ${pairs.length} пар · усі дані оновлено о ${clock(market.updatedAt, withSeconds)}`);
  if (!chosen && pairs.length) watch((pairs.find(p => p.type === 'currency') ?? pairs[0]).symbol); else showPairs();
}

function setStatus(kind, text) {
  $('status').className = kind;
  $('status').textContent = text;
}

function showPairs() {
  const pair = pairs.find(p => p.symbol === chosen);
  $('name').textContent = pair?.name ?? chosen ?? '…';
  $('payout').textContent = pair ? `Виплата ${pair.payout}%` : 'Пара зараз закрита';

  chosenPrice = null;
  const query = $('search').value.trim().toLowerCase().replace('/', '');
  $('list').replaceChildren(...pairs
    .filter(p => `${p.symbol} ${p.name}`.toLowerCase().replace('/', '').includes(query))
    .map(p => {
      const row = document.createElement('tr');
      const button = document.createElement('button');
      button.textContent = p.name;
      const stale = !p.last || Date.now() - p.last[0] > 2.5 * MINUTE;
      const price = cell(stale ? '–' : String(p.last[1]), stale && 'stale');
      row.append(cell(button), cell(`${p.payout}%`), price);
      row.onclick = () => watch(p.symbol);
      if (p.symbol === chosen) {
        row.className = 'chosen';
        chosenPrice = price;
      }
      return row;
    }));
}

function cell(content, className) {
  const td = document.createElement('td');
  td.append(content);
  if (className) td.className = className;
  return td;
}

function showChart({ symbol, closed, forming }) {
  if (symbol !== chosen) return;
  candles = forming ? [...closed, forming] : closed;
  for (const candle of candles) candle.slice(1).forEach(notePrecision);
  draw();
  $('candles').tBodies[0].replaceChildren(...closed.slice(-15).reverse().map(([t, ...prices]) => {
    const row = document.createElement('tr');
    row.append(cell(clock(t)), ...prices.map(p => cell(format(p))));
    return row;
  }));
}

function showTicks({ symbol, ticks, sentAt }) {
  if (symbol !== chosen) return;
  lastTickAt = performance.now();
  for (const [t, price] of ticks) {
    notePrecision(price);
    if (candles.length) addToCandles(t, price);
  }
  const [t, price] = ticks.at(-1);
  $('price').textContent = format(price);
  $('tick').textContent = `Тік ${clock(t, withMs)} · затримка ${((sentAt - t + halfTrip) / 1000).toFixed(2).replace('.', ',')} с`;
  if (chosenPrice) {
    chosenPrice.textContent = format(price);
    chosenPrice.className = '';
  }
  draw();
}

function addToCandles(t, price) {
  const start = Math.floor(t / MINUTE) * MINUTE;
  const last = candles.at(-1);
  if (last[0] === start) {
    last[2] = Math.max(last[2], price);
    last[3] = Math.min(last[3], price);
    last[4] = price;
  } else if (start > last[0]) {
    candles.push([start, price, price, price, price]);
    candles.shift();
  }
}

const notePrecision = price => { decimals = Math.max(decimals, decimalsOf(price)); };
const format = price => price.toFixed(decimals);

function decimalsOf(price) {
  const [mantissa, exponent = '0'] = String(price).split('e');
  return Math.max(0, (mantissa.split('.')[1]?.length ?? 0) - Number(exponent));
}

// The chart

function draw() {
  const svg = $('chart');
  svg.replaceChildren();
  $('tooltip').hidden = true;
  if (!candles.length) return;
  const width = svg.clientWidth, height = svg.clientHeight;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const right = 16 + format(candles.at(-1)[4]).length * 7.2;
  const plot = { left: 4, right: width - right, top: 10, bottom: height - 24 };
  const shown = candles.slice(-Math.floor((plot.right - plot.left) / 6)); // thinner candles would be unreadable

  const high = Math.max(...shown.map(c => c[2])), low = Math.min(...shown.map(c => c[3]));
  const pad = (high - low || high * 1e-4) * 0.06;
  const y = price => plot.bottom - (price - low + pad) / (high - low + 2 * pad) * (plot.bottom - plot.top);
  const slot = (plot.right - plot.left) / shown.length;
  const x = i => plot.left + (i + 0.5) * slot;
  const price = shown.at(-1)[4];

  const step = niceStep((high - low + 2 * pad) / 5);
  for (let p = Math.ceil((low - pad) / step) * step; p < high + pad; p += step) {
    add(svg, 'line', { class: 'grid', x1: plot.left, x2: plot.right, y1: y(p), y2: y(p) });
    if (Math.abs(y(p) - y(price)) > 14) add(svg, 'text', { x: plot.right + 8, y: y(p) + 4 }, format(p));
  }
  const every = [5, 10, 15, 30, 60].find(minutes => minutes * slot > 56) ?? 60;
  shown.forEach(([t], i) => {
    if (t / MINUTE % every === 0 && x(i) > 20 && x(i) < plot.right - 16) add(svg, 'text', { x: x(i), y: height - 6, 'text-anchor': 'middle' }, clock(t));
  });

  const body = Math.max(1, Math.min(12, slot - 3));
  shown.forEach(([, o, h, l, c], i) => {
    const group = add(svg, 'g', { class: c >= o ? 'up' : 'down' });
    add(group, 'line', { x1: x(i), x2: x(i), y1: y(h), y2: y(l) });
    add(group, 'rect', { x: x(i) - body / 2, width: body, y: y(Math.max(o, c)), height: Math.max(1, Math.abs(y(o) - y(c))), rx: 1 });
  });
  add(svg, 'line', { class: 'now', x1: plot.left, x2: plot.right, y1: y(price), y2: y(price) });
  add(svg, 'text', { class: 'now-label', x: plot.right + 8, y: y(price) + 4 }, format(price));

  const at = shown.findIndex(([t]) => t === focused);
  const focusOn = index => {
    const next = shown[index]?.[0] ?? null;
    if (next === focused) return;
    focused = next;
    draw();
  };
  svg.onpointermove = event => focusOn(Math.floor((event.offsetX - plot.left) / slot));
  svg.onpointerleave = svg.onblur = () => focusOn(-1);
  svg.onkeydown = event => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (move) focusOn(Math.min(shown.length - 1, Math.max(0, (at < 0 ? shown.length : at) + move)));
  };
  if (at >= 0) {
    add(svg, 'line', { class: 'cross', x1: x(at), x2: x(at), y1: plot.top, y2: plot.bottom });
    showTooltip(shown[at], x(at), plot.right);
  }
}

function showTooltip([t, ...prices], x, limit) {
  const tooltip = $('tooltip');
  const rows = [['Час', clock(t)], ...['Відкриття', 'Найвища', 'Найнижча', 'Закриття'].map((name, i) => [name, format(prices[i])])];
  tooltip.replaceChildren(...rows.flatMap(([name, value]) => {
    const label = document.createElement('span'), strong = document.createElement('b');
    label.textContent = name;
    strong.textContent = value;
    return [label, strong];
  }));
  tooltip.hidden = false;
  tooltip.style.left = `${x + 14 + tooltip.offsetWidth < limit ? x + 14 : x - 14 - tooltip.offsetWidth}px`;
}

function niceStep(rough) {
  const power = 10 ** Math.floor(Math.log10(rough));
  return power * [1, 2, 5, 10].find(factor => factor * power >= rough);
}

function add(parent, name, attributes, text) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  parent.append(element);
  return element;
}

$('search').oninput = showPairs;
new ResizeObserver(draw).observe($('chart'));
