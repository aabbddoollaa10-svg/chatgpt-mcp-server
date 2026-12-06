export default async (req) => {
  if (req.method === "GET") {
    return new Response(JSON.stringify({ bot: "ready_24x7", webhook_endpoint: "/bot", token_configured: Boolean(process.env.TELEGRAM_BOT_TOKEN) }), {
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  const update = await req.json().catch(() => null);
  const msg = update?.message;
  if (msg?.chat?.id && token) {
    const text = (msg.text || "").trim();
    let reply = `تم استلام رسالتك على سيرفر MCP 24/7:\n${text}`;
    if (text === "/start") reply = "أهلاً بك! بوت السيرفر يعمل 24/7 عبر Netlify Webhook.";
    if (text === "/status") reply = "حالة السيرفر: ONLINE 24/7";
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: msg.chat.id, text: reply })
    }).catch(() => {});
  }
  return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
};
