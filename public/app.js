// Shows what the bot sees: the chosen pair live on any timeframe, and all open pairs with their payouts.

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** Timeframes in seconds, named as in the terminal. */
const PERIODS = { S5: 5, S10: 10, S15: 15, S30: 30, M1: 60, M2: 120, M3: 180, M5: 300, M10: 600, M15: 900, M30: 1800, H1: 3600, H4: 14_400, D1: 86_400 };
const SERVER_SHIFT = 2 * HOUR; // 4-hour and daily candles open by the clock of the broker, UTC+2
const SLOT = 7; // width of a candle with its gap, in pixels

const $ = id => document.getElementById(id);
const clock = (t, options) => new Date(t).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit', ...options });
const date = (t, options) => new Date(t).toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit', ...options });
const withSeconds = { second: '2-digit' };
const withMs = { second: '2-digit', fractionalSecondDigits: 3 };

const [pairInLink, periodInLink] = location.hash.slice(1).split('/');
let socket;
let pairs = [];
let chosen = decodeURIComponent(pairInLink) || null;
let period = PERIODS[periodInLink] ? periodInLink : 'M1';
let candles = []; // [time, open, high, low, close]; the last one may still be forming
let recent = []; // live ticks that the candles from the bot may not include yet
let decimals = 0; // as many as the broker really sends
let halfTrip = 0; // ms from the bot to this screen
let lastTickAt = Infinity; // when the last tick arrived here
let focused = null; // opening time of the candle under the pointer
let chosenPrice = null; // the cell with the price of the chosen pair, when it is in the list

showPeriods();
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

function watch(symbol, newPeriod = period) {
  if (symbol !== chosen) {
    decimals = 0;
    recent = [];
    lastTickAt = Infinity;
    $('price').textContent = '…';
    $('tick').textContent = 'Чекаю на перший тік';
  }
  if (symbol !== chosen || newPeriod !== period) {
    $('depth').textContent = 'Завантажую свічки… ';
    $('candles').tBodies[0].replaceChildren();
    setCandles([]);
  }
  chosen = symbol;
  period = newPeriod;
  history.replaceState(null, '', `#${encodeURIComponent(symbol)}/${period}`);
  $('download').href = `candles?symbol=${encodeURIComponent(symbol)}&period=${period.toLowerCase()}&count=3000`;
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ watch: symbol, periodS: PERIODS[period] }));
  showPeriods();
  showPairs();
}

function showPeriods() {
  $('periods').replaceChildren(...Object.keys(PERIODS).map(name => {
    const button = document.createElement('button');
    button.textContent = name;
    button.setAttribute('aria-pressed', name === period);
    button.onclick = () => chosen && watch(chosen, name);
    return button;
  }));
}

function showMarket(market) {
  pairs = market.pairs;
  if (market.problem) setStatus('bad', `Є проблема: ${market.problem}`);
  else if (!market.updatedAt) setStatus('', 'Бот щойно запустився, збираю котировки…');
  else setStatus('ok', `Відкрито ${pairs.length} пар · усі дані оновлено о ${clock(market.updatedAt, withSeconds)}`);
  for (const [name, title] of Object.entries({ telegram: 'Telegram', ai: 'AI' })) {
    const problem = market.problems[name];
    $(name).className = problem ? 'bad' : 'ok';
    const minds = name === 'ai' ? market.problems.minds : [];
    $(name).textContent = `${title}: ${minds.length ? minds.map(mind => `${mind.name} – ${mind.problem ?? 'працює'}`).join(' · ') : problem ?? 'працює'}`;
    $(name).hidden = false;
  }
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

/** All the last candles from the bot, complete up to the moment `until`. */
function showChart({ symbol, periodS, until, closed, forming }) {
  if (symbol !== chosen || periodS !== PERIODS[period]) return;
  for (const candle of closed.slice(-300)) candle.slice(1).forEach(notePrecision);
  const fresh = forming ? [...closed, forming] : closed;
  recent = recent.filter(([t]) => t >= until);
  for (const [t, price] of recent) addTick(fresh, t, price);
  setCandles(fresh);
  $('depth').textContent = `${closed.length} останніх свічок ${period}, давніші – ліворуч. `;
  $('candles').tBodies[0].replaceChildren(...closed.slice(-50).reverse().map(([t, ...prices]) => {
    const row = document.createElement('tr');
    row.append(cell(moment(t)), ...prices.map(p => cell(format(p))));
    return row;
  }));
}

function showTicks({ symbol, ticks, sentAt }) {
  if (symbol !== chosen) return;
  lastTickAt = performance.now();
  recent.push(...ticks);
  for (const [t, price] of ticks) {
    notePrecision(price);
    if (candles.length) addTick(candles, t, price);
  }
  const [t, price] = ticks.at(-1);
  $('price').textContent = format(price);
  $('tick').textContent = `Тік ${clock(t, withMs)} · затримка ${((sentAt - t + halfTrip) / 1000).toFixed(2).replace('.', ',')} с`;
  if (chosenPrice) {
    chosenPrice.textContent = format(price);
    chosenPrice.className = '';
  }
  setCandles(candles);
}

function addTick(rows, t, price) {
  const step = PERIODS[period] * 1000;
  const start = Math.floor((t + SERVER_SHIFT) / step) * step - SERVER_SHIFT;
  const last = rows.at(-1);
  if (last?.[0] === start) {
    last[2] = Math.max(last[2], price);
    last[3] = Math.min(last[3], price);
    last[4] = price;
  } else if (!last || start > last[0]) {
    rows.push([start, price, price, price, price]);
  }
}

const notePrecision = price => { decimals = Math.max(decimals, decimalsOf(price)); };
const format = price => price.toFixed(decimals);

function decimalsOf(price) {
  const [mantissa, exponent = '0'] = String(price).split('e');
  return Math.max(0, (mantissa.split('.')[1]?.length ?? 0) - Number(exponent));
}

/** Opening time of a candle in words. */
function moment(t) {
  if (period === 'D1') return date(t, { year: 'numeric' });
  return `${date(t)} ${clock(t, PERIODS[period] < 60 ? withSeconds : {})}`;
}

// The chart: a long track that scrolls, and a picture as wide as the screen that draws only what is in sight.

/** Shows these candles and keeps the place: at the newest one, or wherever the reader has scrolled to. */
function setCandles(next) {
  const scroller = $('scroller');
  const atEnd = !candles.length || scroller.scrollLeft + scroller.clientWidth > scroller.scrollWidth - SLOT;
  const firstSeen = candles[Math.floor(scroller.scrollLeft / SLOT)]?.[0];
  const offset = scroller.scrollLeft % SLOT;
  candles = next;
  $('track').style.width = `${candles.length * SLOT + axisWidth()}px`;
  scroller.scrollLeft = atEnd ? scroller.scrollWidth : candles.findIndex(([t]) => t >= firstSeen) * SLOT + offset;
  draw();
}

const axisWidth = () => (candles.length ? 16 + format(candles.at(-1)[4]).length * 7.2 : 0);

/** The candles in sight: where the first one is in the list, how many there are, and where they stand in the picture. */
function view() {
  const scroller = $('scroller');
  const width = scroller.clientWidth, height = $('chart').clientHeight;
  const plot = { left: 0, right: width - axisWidth(), top: 10, bottom: height - 24 };
  const first = Math.max(0, Math.floor(scroller.scrollLeft / SLOT));
  const count = Math.min(candles.length - first, Math.ceil((plot.right + scroller.scrollLeft % SLOT) / SLOT));
  // A chart shorter than the screen stands at the right, next to the prices.
  const indent = Math.max(0, plot.right - candles.length * SLOT);
  return { width, height, plot, first, count, x: i => indent + (i + 0.5) * SLOT - scroller.scrollLeft };
}

function draw() {
  const svg = $('chart');
  svg.replaceChildren();
  $('tooltip').hidden = true;
  const { width, height, plot, first, count, x } = view();
  svg.setAttribute('width', width);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  if (!candles.length) return;
  const shown = candles.slice(first, first + count);
  const price = candles.at(-1)[4];

  const high = Math.max(...shown.map(c => c[2])), low = Math.min(...shown.map(c => c[3]));
  const pad = (high - low || high * 1e-4) * 0.06;
  const y = value => plot.bottom - (value - low + pad) / (high - low + 2 * pad) * (plot.bottom - plot.top);

  const step = niceStep((high - low + 2 * pad) / 5);
  const levels = [];
  for (let value = Math.ceil((low - pad) / step) * step; value < high + pad; value += step) levels.push(value);
  for (const value of levels) add(svg, 'line', { class: 'grid', x1: plot.left, x2: plot.right, y1: y(value), y2: y(value) });

  shown.forEach(([, o, h, l, c], i) => {
    const middle = x(first + i);
    const group = add(svg, 'g', { class: c >= o ? 'up' : 'down' });
    add(group, 'line', { x1: middle, x2: middle, y1: y(h), y2: y(l) });
    add(group, 'rect', { x: middle - 2, width: 4, y: y(Math.max(o, c)), height: Math.max(1, Math.abs(y(o) - y(c))), rx: 1 });
  });
  const priceInSight = price < high + pad && price > low - pad;
  if (priceInSight) add(svg, 'line', { class: 'now', x1: plot.left, x2: plot.right, y1: y(price), y2: y(price) });

  add(svg, 'rect', { class: 'axis', x: plot.right, y: 0, width: width - plot.right, height });
  for (const value of levels) {
    if (!priceInSight || Math.abs(y(value) - y(price)) > 14) add(svg, 'text', { x: plot.right + 8, y: y(value) + 4 }, format(value));
  }
  if (priceInSight) add(svg, 'text', { class: 'now-label', x: plot.right + 8, y: y(price) + 4 }, format(price));
  const label = timeLabels();
  for (let i = Math.max(1, first); i < first + count; i++) {
    const text = label(candles[i - 1][0], candles[i][0]);
    if (text && x(i) > 24 && x(i) < plot.right - 20) add(svg, 'text', { x: x(i), y: height - 6, 'text-anchor': 'middle' }, text);
  }

  const at = focused === null ? -1 : candles.findIndex(([t]) => t === focused);
  if (at < first || at >= first + count) return;
  add(svg, 'line', { class: 'cross', x1: x(at), x2: x(at), y1: plot.top, y2: plot.bottom });
  showTooltip(candles[at], x(at), plot.right);
}

/** Says what to write under a candle: times at round moments, far enough from each other, and dates where a new day begins. */
function timeLabels() {
  const enough = 64 / SLOT * PERIODS[period] * 1000;
  const every = [1, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10_080, 20_160, 43_200].map(n => n * MINUTE).find(ms => ms >= enough);
  const local = t => t - new Date(t).getTimezoneOffset() * MINUTE;
  const crosses = (before, t, ms) => Math.floor(local(before) / ms) !== Math.floor(local(t) / ms);
  return (before, t) => {
    if (!crosses(before, t, every)) return '';
    return every >= DAY ? date(t, period === 'D1' ? { year: '2-digit' } : {}) : crosses(before, t, DAY) ? date(t) : clock(t);
  };
}

function showTooltip([t, ...prices], x, limit) {
  const tooltip = $('tooltip');
  const rows = [['Час', moment(t)], ...['Відкриття', 'Найвища', 'Найнижча', 'Закриття'].map((name, i) => [name, format(prices[i])])];
  tooltip.replaceChildren(...rows.flatMap(([name, value]) => {
    const label = document.createElement('span'), strong = document.createElement('b');
    label.textContent = name;
    strong.textContent = value;
    return [label, strong];
  }));
  tooltip.hidden = false;
  tooltip.style.left = `${x + 14 + tooltip.offsetWidth < limit ? x + 14 : Math.max(0, x - 14 - tooltip.offsetWidth)}px`;
}

function focusOn(index) {
  const next = candles[index]?.[0] ?? null;
  if (next === focused) return;
  focused = next;
  draw();
}

function focusAt(event) {
  const { first, count, x } = view();
  const index = first + Math.round((event.offsetX - x(first)) / SLOT);
  focusOn(index < first + count ? index : -1);
}

$('chart').onpointermove = event => event.pointerType === 'mouse' && focusAt(event);
$('chart').onpointerleave = event => event.pointerType === 'mouse' && focusOn(-1);
$('chart').onclick = focusAt; // a finger scrolls the chart and taps a candle
$('chart').onblur = () => focusOn(-1);
$('chart').onkeydown = event => {
  const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!move) return;
  event.preventDefault();
  const at = focused === null ? candles.length : candles.findIndex(([t]) => t === focused);
  const index = Math.min(candles.length - 1, Math.max(0, at + move));
  const { first, count } = view();
  if (index < first) $('scroller').scrollLeft = index * SLOT;
  if (index >= first + count - 1) $('scroller').scrollLeft += (index - first - count + 2) * SLOT;
  focusOn(index);
};
$('scroller').onscroll = draw;
$('search').oninput = showPairs;
new ResizeObserver(() => setCandles(candles)).observe($('scroller'));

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
