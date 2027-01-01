const DEMO_URLS = [
  "https://demo-api-eu.po.market/socket.io/?EIO=4&transport=websocket",
  "https://try-demo-eu.po.market/socket.io/?EIO=4&transport=websocket",
];

export function normalizeAuth(raw) {
  const value = (raw || "").trim();
  if (!value) return "";
  if (value.startsWith("42")) return value;
  if (value.startsWith("[")) return "42" + value;
  return "42" + JSON.stringify(["auth", { session: value, isDemo: 1, uid: 136777537, platform: 1, isFastHistory: true }]);
}

export async function loadPocketSnapshot(authFrame, pairLimit = 6) {
  let lastError = null;
  for (const url of DEMO_URLS) {
    try {
      return await loadFrom(url, authFrame, pairLimit);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Pocket Option недоступний");
}

async function loadFrom(url, authFrame, pairLimit) {
  const socket = await openSocket(url);
  try {
    await handshake(socket, authFrame);
    const assets = await waitForAssets(socket);
    const ranked = assets
      .filter((item) => item.tradable && item.payout >= 70)
      .sort((a, b) => Number(b.isOtc) - Number(a.isOtc) || b.payout - a.payout)
      .slice(0, pairLimit);
    const series = [];
    for (const asset of ranked) {
      const candles = await loadCandles(socket, asset.symbol);
      if (candles.length >= 80) {
        series.push({ symbol: asset.symbol, payout: asset.payout, isOtc: asset.isOtc, candles });
      }
    }
    if (!series.length) throw new Error("Pocket Option не віддав свічки для пар з виплатою від 70%");
    return series;
  } finally {
    try { socket.close(); } catch {}
  }
}

async function openSocket(url) {
  const response = await fetch(url, {
    headers: {
      Upgrade: "websocket",
      Origin: "https://pocketoption.com",
      "User-Agent": "Mozilla/5.0",
    },
  });
  const socket = response.webSocket;
  if (!socket) throw new Error("Pocket Option не відкрив з'єднання");
  const inbox = [];
  const waiters = [];
  let chain = Promise.resolve();
  let closed = false;
  socket.binaryType = "arraybuffer";
  socket.heldAssets = [];
  socket.addEventListener("message", (event) => {
    chain = chain.then(async () => {
      const text = await asText(event.data);
      if (text === "2") {
        socket.send("3");
        return;
      }
      const waiter = waiters.shift();
      if (waiter) waiter(text);
      else inbox.push(text);
    }).catch(() => {});
  });
  socket.addEventListener("close", () => {
    closed = true;
    const waiter = waiters.shift();
    if (waiter) waiter("");
  });
  socket.accept();
  socket.nextMessage = (timeoutMs) => new Promise((resolve, reject) => {
    if (inbox.length) {
      resolve(inbox.shift());
      return;
    }
    if (closed) {
      reject(new Error("Pocket Option закрив з'єднання"));
      return;
    }
    const timer = setTimeout(() => reject(new Error("Pocket Option не відповів вчасно")), timeoutMs);
    waiters.push((text) => {
      clearTimeout(timer);
      if (!text && closed) reject(new Error("Pocket Option закрив з'єднання"));
      else resolve(text);
    });
  });
  return socket;
}

async function handshake(socket, authFrame) {
  const hello = await socket.nextMessage(8000);
  if (!hello.startsWith("0")) throw new Error("Pocket Option відповів неочікувано");
  socket.send("40");
  const opened = await socket.nextMessage(8000);
  if (!opened.startsWith("40")) throw new Error("Pocket Option не підтвердив з'єднання");
  socket.send(authFrame);
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const text = await socket.nextMessage(5000);
    if (extractRows(text)) socket.heldAssets.push(text);
    if (text.includes("NotAuthorized")) throw new Error("Pocket Option відхилив ключ сесії");
    if (text.includes("successauth")) return;
  }
  throw new Error("Pocket Option не підтвердив ключ");
}

async function waitForAssets(socket) {
  for (const text of socket.heldAssets || []) {
    const rows = extractRows(text);
    if (rows) return rows.map(parseAsset).filter(Boolean);
  }
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const text = await readPayload(socket, 4000);
    const rows = extractRows(text);
    if (rows) return rows.map(parseAsset).filter(Boolean);
  }
  throw new Error("Pocket Option не надіслав список пар");
}

async function loadCandles(socket, symbol) {
  socket.send("42" + JSON.stringify(["changeSymbol", { asset: symbol, period: 60 }]));
  let candles = [];
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const text = await readPayload(socket, 3000);
    const found = extractCandles(text, symbol);
    if (found.length) {
      candles = found;
      break;
    }
  }
  if (candles.length >= 80 || !candles.length) return candles;
  const oldest = candles[0].ts;
  socket.send("42" + JSON.stringify(["loadHistoryPeriod", {
    asset: symbol,
    index: oldest,
    time: oldest,
    offset: 9000,
    period: 60,
  }]));
  const historyDeadline = Date.now() + 6000;
  while (Date.now() < historyDeadline) {
    const text = await readPayload(socket, 3000);
    const extra = extractCandles(text, symbol);
    if (extra.length) {
      const merged = new Map(candles.map((candle) => [candle.ts, candle]));
      for (const candle of extra) merged.set(candle.ts, candle);
      return [...merged.values()].sort((a, b) => a.ts - b.ts);
    }
  }
  return candles;
}

async function readPayload(socket, timeoutMs) {
  const text = await socket.nextMessage(timeoutMs);
  if (text.startsWith("451-")) return socket.nextMessage(timeoutMs);
  return text;
}

function extractRows(text) {
  const jsonText = unwrap(text);
  if (!jsonText) return null;
  try {
    const data = JSON.parse(jsonText);
    if (Array.isArray(data) && data.length && Array.isArray(data[0]) && data[0].length >= 15) return data;
    if (Array.isArray(data) && data[0] === "updateAssets" && Array.isArray(data[1])) return data[1];
  } catch {}
  return null;
}

function extractCandles(text, symbol) {
  const jsonText = unwrap(text);
  if (!jsonText) return [];
  try {
    const data = JSON.parse(jsonText);
    const body = Array.isArray(data) ? data[1] || data[0] : data;
    if (!body || typeof body !== "object" || Array.isArray(body)) return [];
    if (body.asset && body.asset !== symbol) return [];
    const raw = Array.isArray(body.candles) ? body.candles : [];
    return raw.map(parseCandle).filter(Boolean).sort((a, b) => a.ts - b.ts);
  } catch {
    return [];
  }
}

async function asText(data) {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
  if (data && typeof data.arrayBuffer === "function") return new TextDecoder().decode(await data.arrayBuffer());
  if (data && typeof data.text === "function") return data.text();
  return String(data ?? "");
}

function unwrap(text) {
  if (!text) return "";
  if (text.startsWith("42")) return text.slice(2);
  if (text.startsWith("[") || text.startsWith("{")) return text;
  return "";
}

function parseAsset(row) {
  if (!Array.isArray(row) || row.length < 15) return null;
  return {
    symbol: String(row[1]),
    payout: Number(row[5] || 0),
    isOtc: Boolean(row[9]) || String(row[1]).endsWith("_otc"),
    tradable: Boolean(row[14]),
  };
}

function parseCandle(item) {
  try {
    if (Array.isArray(item) && item.length >= 5) {
      return { ts: Number(item[0]), open: Number(item[1]), close: Number(item[2]), high: Number(item[3]), low: Number(item[4]) };
    }
    if (item && typeof item === "object") {
      return {
        ts: Number(item.time || item.timestamp || 0),
        open: Number(item.open),
        high: Number(item.high),
        low: Number(item.low),
        close: Number(item.close),
      };
    }
  } catch {}
  return null;
}
