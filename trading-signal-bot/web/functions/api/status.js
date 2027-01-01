export async function onRequestGet({ env }) {
  const pocket = await env.STORE.get("pocket_key");
  const gemini = await env.STORE.get("gemini_key");
  const notes = await env.STORE.get("knowledge_extra");
  return Response.json({
    pocketKeySet: Boolean(pocket),
    geminiKeySet: Boolean(gemini),
    telegramTokenSet: Boolean(env.TELEGRAM_BOT_TOKEN),
    extraNotes: notes ? JSON.parse(notes).length : 0,
  });
}
