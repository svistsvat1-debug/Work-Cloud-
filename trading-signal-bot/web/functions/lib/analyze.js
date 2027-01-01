export function pickSignal(seriesList, knowledge) {
  const ranked = [];
  for (const series of seriesList) {
    const candidate = analyze(series);
    if (candidate) ranked.push(candidate);
  }
  ranked.sort((a, b) => Number(b.isOtc) - Number(a.isOtc) || b.payout - a.payout || b.score - a.score);
  const best = ranked[0];
  if (!best || best.score < 58) {
    return {
      skip: true,
      reason: "Зараз немає сильної ситуації на демо-котируваннях Pocket Option.",
      knowledge: knowledge.slice(0, 3),
    };
  }
  return { skip: false, ...best, knowledge: knowledge.slice(0, 3) };
}

function analyze(series) {
  const candles = series.candles;
  const c5 = resample(candles, 5);
  const c15 = resample(candles, 15);
  if (c5.length < 22 || c15.length < 22) return null;
  const t15 = trend(c15);
  const t5 = trend(c5);
  const t1 = trend(candles);
  if (t15 === "flat" || t5 !== t15) return null;
  const direction = t15 === "up" ? "CALL" : "PUT";
  const rsi = rsiValue(c5.map((c) => c.close));
  if (direction === "CALL" && (rsi < 45 || rsi > 72)) return null;
  if (direction === "PUT" && (rsi < 28 || rsi > 55)) return null;
  const price = candles[candles.length - 1].close;
  let score = 62;
  if (t1 === t15) score += 8;
  if (series.isOtc) score += 4;
  if (series.payout >= 85) score += 8;
  else if (series.payout >= 75) score += 4;
  const reasons = [
    `Тренд 15m у бік угоди (${t15}).`,
    `Тренд 5m підтверджує напрямок (${t5}).`,
    `RSI 5m=${rsi.toFixed(1)}.`,
    `Виплата Pocket Option: ${series.payout.toFixed(0)}%.`,
  ];
  if (series.isOtc) reasons.push("OTC-пара Pocket Option.");
  return {
    symbol: series.symbol,
    direction,
    expirationMin: t1 === t15 ? 3 : 5,
    price,
    payout: series.payout,
    isOtc: series.isOtc,
    score,
    reasons,
  };
}

function resample(candles, minutes) {
  const buckets = new Map();
  for (const candle of candles) {
    const key = Math.floor(candle.ts / (minutes * 60)) * minutes * 60;
    const current = buckets.get(key);
    if (!current) buckets.set(key, { ...candle, ts: key });
    else {
      current.high = Math.max(current.high, candle.high);
      current.low = Math.min(current.low, candle.low);
      current.close = candle.close;
    }
  }
  return [...buckets.values()].sort((a, b) => a.ts - b.ts);
}

function trend(candles) {
  const closes = candles.map((c) => c.close);
  const fast = ema(closes, 9);
  const slow = ema(closes, 21);
  if (fast > slow) return "up";
  if (fast < slow) return "down";
  return "flat";
}

function ema(values, period) {
  const k = 2 / (period + 1);
  let current = values[0];
  for (const value of values) current = value * k + current * (1 - k);
  return current;
}

function rsiValue(values, period = 14) {
  let gain = 0;
  let loss = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  if (loss === 0) return 100;
  const rs = gain / loss;
  return 100 - 100 / (1 + rs);
}

export function pickKnowledge(notes, query) {
  const words = query.toLowerCase().split(/\W+/).filter((word) => word.length > 3);
  const trading = notes.filter((text) => /тренд|сигнал|rsi|виплат|otc|свіч/i.test(text));
  const pool = trading.length ? trading : notes;
  return pool
    .map((text) => ({ text, score: words.reduce((sum, word) => sum + (text.toLowerCase().includes(word) ? 1 : 0), 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((item) => item.text.split("\n").filter(Boolean).slice(0, 2).join(" "));
}
