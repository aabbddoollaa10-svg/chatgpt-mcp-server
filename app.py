import os, json, time, sqlite3
from datetime import datetime, timezone
from typing import Any, Dict, Optional
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

DB_PATH = os.environ.get("DB_PATH", "server.db")
MCP_API_KEY = os.environ.get("MCP_API_KEY", "").strip()
START_TIME = time.time()
REQUEST_COUNT = 0

def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, content TEXT DEFAULT '', created_at TEXT NOT NULL)")
        conn.commit()

init_db()
app = FastAPI(title="ChatGPT MCP Server", version="1.1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])

class ItemCreate(BaseModel):
    title: str
    content: Optional[str] = ""

@app.middleware("http")
async def count_req(request: Request, call_next):
    global REQUEST_COUNT
    REQUEST_COUNT += 1
    return await call_next(request)

@app.get("/")
def root():
    return {"status": "online", "mcp_endpoint": "/mcp", "uptime_seconds": round(time.time() - START_TIME, 2)}

@app.get("/health")
def health():
    return {"status": "ok", "mcp": "enabled"}

@app.get("/api/status")
def status():
    with sqlite3.connect(DB_PATH) as conn:
        count = conn.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    return {"status": "running", "uptime_seconds": round(time.time() - START_TIME, 2), "total_requests": REQUEST_COUNT, "items_in_db": count}

@app.get("/api/items")
def list_items():
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT * FROM items ORDER BY id DESC").fetchall()
    return {"items": [dict(r) for r in rows]}

@app.post("/api/items", status_code=201)
def create_item(item: ItemCreate):
    now = datetime.now(timezone.utc).isoformat()
    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.execute("INSERT INTO items (title, content, created_at) VALUES (?, ?, ?)", (item.title, item.content, now))
        conn.commit()
        return {"id": cur.lastrowid, "title": item.title, "content": item.content, "created_at": now}

@app.delete("/api/items/{item_id}")
def delete_item(item_id: int):
    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.execute("DELETE FROM items WHERE id = ?", (item_id,))
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Item not found")
    return {"deleted": True, "id": item_id}

MCP_TOOLS = [
    {"name": "get_server_status", "description": "Get server status and uptime.", "inputSchema": {"type": "object", "properties": {}}},
    {"name": "list_items", "description": "List all saved items.", "inputSchema": {"type": "object", "properties": {}}},
    {"name": "add_item", "description": "Add a new item.", "inputSchema": {"type": "object", "properties": {"title": {"type": "string"}, "content": {"type": "string"}}, "required": ["title"]}},
    {"name": "delete_item", "description": "Delete an item by ID.", "inputSchema": {"type": "object", "properties": {"item_id": {"type": "integer"}}, "required": ["item_id"]}},
    {"name": "search", "description": "Search items by keyword.", "inputSchema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}},
    {"name": "fetch", "description": "Fetch an item by ID.", "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}},
]

def run_tool(name: str, args: Dict[str, Any]):
    if name == "get_server_status":
        return {"content": [{"type": "text", "text": json.dumps(status(), ensure_ascii=False)}], "isError": False}
    if name == "list_items":
        return {"content": [{"type": "text", "text": json.dumps(list_items(), ensure_ascii=False)}], "isError": False}
    if name == "add_item":
        res = create_item(ItemCreate(title=str(args.get("title", "")), content=str(args.get("content", ""))))
        return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False)}], "isError": False}
    if name == "delete_item":
        res = delete_item(int(args["item_id"]))
        return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False)}], "isError": False}
    if name == "search":
        q = f"%{args.get('query', '')}%"
        with sqlite3.connect(DB_PATH) as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute("SELECT id, title, content FROM items WHERE title LIKE ? OR content LIKE ? ORDER BY id DESC LIMIT 20", (q, q)).fetchall()
        return {"content": [{"type": "text", "text": json.dumps({"results": [{"id": str(r["id"]), "title": r["title"], "text": r["content"], "url": f"/api/items/{r['id']}"} for r in rows]}, ensure_ascii=False)}], "isError": False}
    if name == "fetch":
        with sqlite3.connect(DB_PATH) as conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute("SELECT * FROM items WHERE id = ?", (int(args["id"]),)).fetchone()
        if not row:
            return {"content": [{"type": "text", "text": "Not found"}], "isError": True}
        return {"content": [{"type": "text", "text": json.dumps({"id": str(row["id"]), "title": row["title"], "text": row["content"]}, ensure_ascii=False)}], "isError": False}
    return {"content": [{"type": "text", "text": f"Unknown tool: {name}"}], "isError": True}

@app.get("/mcp")
def mcp_info():
    return {"protocol": "MCP Streamable HTTP (JSON-RPC 2.0)", "endpoint": "/mcp", "tools_count": len(MCP_TOOLS)}

@app.post("/mcp")
async def mcp_endpoint(request: Request):
    if MCP_API_KEY and request.headers.get("Authorization", "") != f"Bearer {MCP_API_KEY}":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    body = await request.json()
    req_id, method, params = body.get("id"), body.get("method", ""), body.get("params") or {}
    if method == "notifications/initialized":
        return Response(status_code=202)
    if method == "initialize":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"protocolVersion": "2025-03-26", "capabilities": {"tools": {"listChanged": False}}, "serverInfo": {"name": "chatgpt-mcp-server", "version": "1.1.0"}}}
    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": MCP_TOOLS}}
    if method == "tools/call":
        return {"jsonrpc": "2.0", "id": req_id, "result": run_tool(params.get("name", ""), params.get("arguments") or {})}
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}
