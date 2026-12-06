const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" }
  });

async function callGroq(apiKey, systemPrompt, messages) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
      messages: [{ role: "system", content: systemPrompt }, ...messages],
      temperature: 0.7
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Groq HTTP ${res.status}`);
  return data?.choices?.[0]?.message?.content?.trim() || "";
}

async function callGemini(apiKey, systemPrompt, messages) {
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const contents = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: String(m.content || "") }]
  }));
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents
      })
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || "").join("").trim();
}

export default async (req) => {
  if (req.method === "OPTIONS") return new Response("", { status: 204, headers: CORS });

  const groqKey = (process.env.GROQ_API_KEY || "").trim();
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();

  if (req.method === "GET") {
    return json({
      ok: true,
      endpoint: "/ai",
      provider: groqKey ? "groq" : geminiKey ? "gemini" : "fallback_pollinations",
      groq_configured: Boolean(groqKey),
      gemini_configured: Boolean(geminiKey)
    });
  }

  if (req.method !== "POST") return json({ ok: false, error: "Method Not Allowed" }, 405);

  if (!groqKey && !geminiKey) {
    return json({ ok: false, no_key: true, provider: "fallback_pollinations" }, 200);
  }

  try {
    const body = await req.json();
    const systemPrompt = String(
      body.system ||
        "أنت مساعد ذكاء اصطناعي متكامل وذكي تتحدث العربية بطلاقة ووضوح واختصار مفيد."
    );
    const messages = Array.isArray(body.messages) ? body.messages.slice(-16) : [];
    if (!messages.length) return json({ ok: false, error: "No messages provided" }, 400);

    if (groqKey) {
      const reply = await callGroq(groqKey, systemPrompt, messages);
      return json({ ok: true, provider: "Groq", reply });
    }
    const reply = await callGemini(geminiKey, systemPrompt, messages);
    return json({ ok: true, provider: "Gemini", reply });
  } catch (e) {
    return json({ ok: false, error: String(e.message || e) }, 502);
  }
};
