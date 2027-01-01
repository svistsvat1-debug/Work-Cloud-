export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  if (!body || body.password !== env.SETTINGS_PASSWORD) {
    return Response.json({ error: "Невірний пароль сторінки ключів." }, { status: 401 });
  }
  if (typeof body.pocketKey === "string" && body.pocketKey.trim()) {
    await env.STORE.put("pocket_key", body.pocketKey.trim());
  }
  if (typeof body.geminiKey === "string" && body.geminiKey.trim()) {
    await env.STORE.put("gemini_key", body.geminiKey.trim());
  }
  if (typeof body.note === "string" && body.note.trim()) {
    const current = JSON.parse((await env.STORE.get("knowledge_extra")) || "[]");
    current.push(body.note.trim().slice(0, 2000));
    await env.STORE.put("knowledge_extra", JSON.stringify(current.slice(-200)));
  }
  return Response.json({ ok: true });
}
