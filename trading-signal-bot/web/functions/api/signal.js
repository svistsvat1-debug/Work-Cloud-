import { loadPocketSnapshot, normalizeAuth } from "../lib/pocket.js";
import { pickKnowledge, pickSignal } from "../lib/analyze.js";
import bundled from "../knowledge.json";

export async function onRequestPost({ env }) {
  const pocketKey = await env.STORE.get("pocket_key");
  if (!pocketKey) {
    return Response.json({ error: "Спочатку вставте ключ Pocket Option на сторінці ключів." }, { status: 400 });
  }
  try {
    const series = await loadPocketSnapshot(normalizeAuth(pocketKey), 6);
    const extra = JSON.parse((await env.STORE.get("knowledge_extra")) || "[]");
    const notes = bundled.concat(extra);
    const draft = pickSignal(series, []);
    const query = draft.skip ? "немає сетапу" : `${draft.symbol} ${draft.direction} тренд`;
    const knowledge = pickKnowledge(notes, query);
    const signal = pickSignal(series, knowledge);
    const geminiKey = await env.STORE.get("gemini_key");
    if (!signal.skip && geminiKey) {
      signal.engine = "gemini";
      signal.geminiNote = await askGemini(geminiKey, signal, knowledge);
    } else {
      signal.engine = "rules";
    }
    signal.createdAt = new Date().toISOString();
    return Response.json(signal);
  } catch (error) {
    return Response.json({ error: error.message || "Не вдалося зібрати сигнал." }, { status: 502 });
  }
}

async function askGemini(apiKey, signal, knowledge) {
  const prompt = [
    "Коротко українською поясни цей сигнал одним реченням. Не змінюй пару і напрямок.",
    JSON.stringify({ symbol: signal.symbol, direction: signal.direction, reasons: signal.reasons }),
    knowledge.join("\n"),
  ].join("\n");
  const url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";
  const response = await fetch(url + "?key=" + encodeURIComponent(apiKey), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }] }),
  });
  if (!response.ok) return "";
  const data = await response.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
}
