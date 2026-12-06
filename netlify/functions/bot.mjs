const PY_COMPILER = "cpython-3.13.18";

function escHtml(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function cleanCode(raw) {
  let code = String(raw || "").trim();
  const fence = code.match(/^```(?:python|py)?\s*\n([\s\S]*?)```$/i);
  if (fence) code = fence[1].trim();
  if (code.startsWith("/run ")) code = code.slice(5).trim();
  return code;
}

function wrapSmartPython(userCode) {
  const b64 = Buffer.from(userCode, "utf8").toString("base64");
  return `
import ast, base64, sys, traceback

code = base64.b64decode("${b64}").decode("utf-8")
ns = {"__name__": "__main__"}
try:
    tree = ast.parse(code, mode="exec")
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last_expr = ast.Expression(tree.body.pop().value)
        if tree.body:
            exec(compile(tree, "<bot>", "exec"), ns)
        val = eval(compile(last_expr, "<bot>", "eval"), ns)
        if val is not None:
            print(repr(val) if not isinstance(val, str) else val)
    else:
        exec(compile(tree, "<bot>", "exec"), ns)
except Exception:
    traceback.print_exc()
    sys.exit(1)
`;
}

function arabicErrorHint(errText) {
  if (/SyntaxError/i.test(errText)) return "💡 تلميح: يوجد خطأ في صياغة الكود (تأكد من الأقواس أو النقطتين `:` أو المسافات).";
  if (/NameError/i.test(errText)) return "💡 تلميح: استخدمت متغيراً أو دالة غير معرّفة (تحقق من الإملاء).";
  if (/ZeroDivisionError/i.test(errText)) return "💡 تلميح: لا يمكن القسمة على صفر.";
  if (/TypeError/i.test(errText)) return "💡 تلميح: نوع البيانات غير متوافق في العملية (مثلاً جمع نص مع رقم).";
  if (/IndexError|KeyError/i.test(errText)) return "💡 تلميح: العنصر أو المفتاح المطلوب غير موجود.";
  if (/IndentationError/i.test(errText)) return "💡 تلميح: تحقق من المسافات البادئة (Indentation).";
  return "";
}

async function runPython(userCode) {
  const t0 = Date.now();
  const res = await fetch("https://wandbox.org/api/compile.json", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "PythonTelegramBot/2.0" },
    body: JSON.stringify({ compiler: PY_COMPILER, code: wrapSmartPython(userCode) })
  });
  const ms = Date.now() - t0;
  const data = await res.json();
  const ok = String(data.status) === "0";
  const out = (data.program_output || "").trim();
  const err = (data.program_error || data.compiler_error || "").trim();
  return { ok, out, err, ms };
}

async function tg(token, method, payload) {
  return fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }).catch(() => {});
}

const EXAMPLES_KB = {
  inline_keyboard: [
    [{ text: "🧮 حساب سريع", callback_data: "ex_math" }, { text: "📊 جدول ضرب", callback_data: "ex_table" }],
    [{ text: "🎲 كلمة سر قوية", callback_data: "ex_pass" }, { text: "🐍 إصدار بايثون", callback_data: "ex_ver" }]
  ]
};

const EXAMPLES = {
  ex_math: "sum(x**2 for x in range(1, 11))",
  ex_table: "for i in range(1, 6):\n    print(f'7 × {i} = {7*i}')",
  ex_pass: "import secrets, string\nchars = string.ascii_letters + string.digits + '!@#$'\n''.join(secrets.choice(chars) for _ in range(14))",
  ex_ver: "import sys, platform\nprint('Python:', sys.version.split()[0])\nprint('System:', platform.system(), platform.machine())"
};

export default async (req) => {
  const token = process.env.TELEGRAM_BOT_TOKEN || new URL(req.url).searchParams.get("t") || "";
  if (req.method === "GET") {
    return new Response(JSON.stringify({ bot: "python_smart_runner_24x7", compiler: PY_COMPILER, webhook: "/bot", token_configured: Boolean(token) }), {
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
  if (!token) return new Response(JSON.stringify({ ok: false, error: "TELEGRAM_BOT_TOKEN missing" }), { status: 200 });

  const update = await req.json().catch(() => null);
  const cb = update?.callback_query;
  const msg = update?.message;

  let chatId = null;
  let text = "";

  if (cb?.message?.chat?.id) {
    chatId = cb.message.chat.id;
    await tg(token, "answerCallbackQuery", { callback_query_id: cb.id });
    text = EXAMPLES[cb.data] || "";
  } else if (msg?.chat?.id && msg.text) {
    chatId = msg.chat.id;
    text = msg.text.trim();
  } else {
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  }

  if (text === "/start" || text === "/help") {
    await tg(token, "sendMessage", {
      chat_id: chatId,
      parse_mode: "HTML",
      text: "🐍 <b>أهلاً بك في بوت تنفيذ بايثون الذكي (24/7)</b>\n\nأرسل أي كود أو معادلة بايثون مباشرة (حتى بدون <code>print</code>) وسأنفّذها وأعرض لك النتيجة فوراً مع تحليل أي خطأ.\n\n<b>أوامر سريعة:</b>\n• <code>2 ** 10</code>\n• <code>/status</code> لعرض حالة السيرفر\n• أو جرّب أحد الأمثلة بالأسفل 👇",
      reply_markup: EXAMPLES_KB
    });
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  }

  if (text === "/status") {
    await tg(token, "sendMessage", {
      chat_id: chatId,
      parse_mode: "HTML",
      text: `🟢 <b>حالة البوت والسيرفر: ONLINE 24/7</b>\n🐍 المحرك: <code>${PY_COMPILER}</code>\n⚡ الاستضافة: Netlify Serverless`
    });
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  }

  const code = cleanCode(text);
  if (!code) return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });

  await tg(token, "sendChatAction", { chat_id: chatId, action: "typing" });

  try {
    const { ok, out, err, ms } = await runPython(code);
    let reply = "";
    if (ok) {
      const display = out ? escHtml(out.slice(0, 3500)) : "(تم التنفيذ بدون مخرجات نصية)";
      reply = `✅ <b>تم التنفيذ بنجاح</b>  |  ⏱️ <code>${ms}ms</code>\n\n<b>النتيجة:</b>\n<pre><code>${display}</code></pre>`;
    } else {
      const hint = arabicErrorHint(err);
      const displayErr = escHtml((err || out || "خطأ غير معروف").slice(0, 3000));
      reply = `❌ <b>حدث خطأ أثناء التنفيذ</b>  |  ⏱️ <code>${ms}ms</code>\n\n<pre><code>${displayErr}</code></pre>${hint ? "\n\n" + hint : ""}`;
    }
    await tg(token, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: reply });
  } catch (e) {
    await tg(token, "sendMessage", { chat_id: chatId, text: `⚠️ تعذر الاتصال بمحرك التنفيذ مؤقتاً: ${e.message}` });
  }

  return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
};
