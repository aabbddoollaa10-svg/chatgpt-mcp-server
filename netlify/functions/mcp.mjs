const START = Date.now();
let items = [{ id: 1, title: "مرحباً بك", content: "سيرفر MCP جاهز للربط مع ChatGPT", created_at: new Date().toISOString() }];
let nextId = 2;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, Mcp-Session-Id" };
const TOOLS = [
  { name: "get_server_status", description: "Get live status and uptime.", inputSchema: { type: "object", properties: {} } },
  { name: "list_items", description: "List all saved items.", inputSchema: { type: "object", properties: {} } },
  { name: "add_item", description: "Add a new item.", inputSchema: { type: "object", properties: { title: { type: "string" }, content: { type: "string" } }, required: ["title"] } },
  { name: "delete_item", description: "Delete an item by ID.", inputSchema: { type: "object", properties: { item_id: { type: "integer" } }, required: ["item_id"] } },
  { name: "search", description: "Search items by keyword.", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { name: "fetch", description: "Fetch an item by ID.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } }
];
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
function runTool(name, args = {}) {
  if (name === "get_server_status") return { content: [{ type: "text", text: JSON.stringify({ status: "online_24x7", uptime_seconds: Math.round((Date.now() - START) / 1000), items_count: items.length }) }], isError: false };
  if (name === "list_items") return { content: [{ type: "text", text: JSON.stringify({ items }) }], isError: false };
  if (name === "add_item") { const item = { id: nextId++, title: String(args.title || ""), content: String(args.content || ""), created_at: new Date().toISOString() }; items.unshift(item); return { content: [{ type: "text", text: JSON.stringify(item) }], isError: false }; }
  if (name === "delete_item") { const id = Number(args.item_id); const b = items.length; items = items.filter(i => i.id !== id); return { content: [{ type: "text", text: JSON.stringify({ deleted: items.length < b, id }) }], isError: false }; }
  if (name === "search") { const q = String(args.query || "").toLowerCase(); const results = items.filter(i => i.title.toLowerCase().includes(q) || i.content.toLowerCase().includes(q)).map(i => ({ id: String(i.id), title: i.title, text: i.content, url: `/api/items/${i.id}` })); return { content: [{ type: "text", text: JSON.stringify({ results }) }], isError: false }; }
  if (name === "fetch") { const item = items.find(i => String(i.id) === String(args.id)); if (!item) return { content: [{ type: "text", text: "Not found" }], isError: true }; return { content: [{ type: "text", text: JSON.stringify({ id: String(item.id), title: item.title, text: item.content }) }], isError: false }; }
  return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
}
export default async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  if (req.method === "GET") return url.pathname.endsWith("/health") ? json({ status: "ok", mcp: "enabled" }) : json({ protocol: "MCP Streamable HTTP (JSON-RPC 2.0)", endpoint: "/mcp", tools_count: TOOLS.length });
  if (req.method === "POST") {
    const body = await req.json().catch(() => null);
    if (!body) return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
    const { id = null, method = "", params = {} } = body;
    if (method === "notifications/initialized") return new Response(null, { status: 202, headers: CORS });
    if (method === "initialize") return json({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "chatgpt-mcp-server", version: "1.2.0" } } });
    if (method === "ping") return json({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return json({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    if (method === "tools/call") return json({ jsonrpc: "2.0", id, result: runTool(params.name, params.arguments) });
    return json({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
  return json({ error: "Method not allowed" }, 405);
};
