import { getStore } from "@netlify/blobs";

const START = Date.now();
const GH_OWNER = "aabbddoollaa10-svg";
const GH_REPO = "chatgpt-mcp-server";
const STORE_NAME = "mcp-memory";
const ITEMS_KEY = "items";
const NEXT_ID_KEY = "nextId";
const MAX_RETRIES = 5;

const createDefaultItems = () => [
  {
    id: 1,
    title: "سيرفر MCP المتكامل",
    content: "جاهز بـ 10 أدوات وربط GitHub وTelegram وWebhook ولوحة تحكم تفاعلية",
    created_at: new Date().toISOString()
  }
];

// Fallback in-memory storage (used ONLY when Netlify Blobs environment is unavailable)
let fallbackItems = createDefaultItems();
let fallbackNextId = 2;

function getBlobStore() {
  try {
    return getStore({ name: STORE_NAME, consistency: "strong" });
  } catch {
    return null;
  }
}

function computeNextId(list, storedNextId) {
  const maxId = Array.isArray(list)
    ? list.reduce((max, item) => Math.max(max, Number(item?.id) || 0), 0)
    : 0;
  const parsed = Number(storedNextId);
  return Math.max(Number.isFinite(parsed) && parsed > 0 ? parsed : 1, maxId + 1);
}

async function readPersistentState(store) {
  let [itemsEntry, nextIdEntry] = await Promise.all([
    store.getWithMetadata(ITEMS_KEY, { type: "json" }),
    store.getWithMetadata(NEXT_ID_KEY, { type: "json" })
  ]);

  if (!itemsEntry || !Array.isArray(itemsEntry.data)) {
    const initialItems = createDefaultItems();
    await store.setJSON(ITEMS_KEY, initialItems, { onlyIfNew: true });
    await store.setJSON(NEXT_ID_KEY, 2, { onlyIfNew: true });
    [itemsEntry, nextIdEntry] = await Promise.all([
      store.getWithMetadata(ITEMS_KEY, { type: "json" }),
      store.getWithMetadata(NEXT_ID_KEY, { type: "json" })
    ]);
  }

  const currentItems = Array.isArray(itemsEntry?.data) ? itemsEntry.data : createDefaultItems();
  const currentNextId = computeNextId(currentItems, nextIdEntry?.data);

  return {
    items: currentItems,
    nextId: currentNextId,
    itemsEtag: itemsEntry?.etag || null,
    nextIdEtag: nextIdEntry?.etag || null,
    storage: "netlify-blobs",
    persistent: true
  };
}

async function readStorage() {
  const store = getBlobStore();
  if (!store) {
    return {
      items: fallbackItems,
      nextId: fallbackNextId,
      storage: "in-memory-fallback",
      persistent: false
    };
  }
  try {
    return await readPersistentState(store);
  } catch {
    return {
      items: fallbackItems,
      nextId: fallbackNextId,
      storage: "in-memory-fallback",
      persistent: false
    };
  }
}

async function addStoredItem(title, content) {
  const store = getBlobStore();
  if (store) {
    try {
      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        const state = await readPersistentState(store);
        const assignedId = state.nextId;
        const nextCounter = assignedId + 1;

        const idWrite = await store.setJSON(
          NEXT_ID_KEY,
          nextCounter,
          state.nextIdEtag ? { onlyIfMatch: state.nextIdEtag } : { onlyIfNew: true }
        );
        if (!idWrite?.modified) continue;

        const item = {
          id: assignedId,
          title: String(title || ""),
          content: String(content || ""),
          created_at: new Date().toISOString()
        };

        const updatedItems = [item, ...state.items];
        const itemsWrite = await store.setJSON(
          ITEMS_KEY,
          updatedItems,
          state.itemsEtag ? { onlyIfMatch: state.itemsEtag } : { onlyIfNew: true }
        );
        if (itemsWrite?.modified) {
          return item;
        }
      }
      throw new Error("Concurrent write conflict while saving item to Netlify Blobs.");
    } catch (e) {
      if (e.message && e.message.includes("Concurrent write conflict")) throw e;
      // Fall through to in-memory fallback only if Blobs runtime is unavailable
    }
  }

  const item = {
    id: fallbackNextId++,
    title: String(title || ""),
    content: String(content || ""),
    created_at: new Date().toISOString()
  };
  fallbackItems.unshift(item);
  return item;
}

async function deleteStoredItem(id) {
  const store = getBlobStore();
  if (store) {
    try {
      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        const state = await readPersistentState(store);
        const before = state.items.length;
        const filtered = state.items.filter((i) => i.id !== id);
        if (filtered.length === before) {
          return { deleted: false, id };
        }
        const itemsWrite = await store.setJSON(
          ITEMS_KEY,
          filtered,
          state.itemsEtag ? { onlyIfMatch: state.itemsEtag } : undefined
        );
        if (itemsWrite?.modified) {
          return { deleted: true, id };
        }
      }
      throw new Error("Concurrent write conflict while deleting item from Netlify Blobs.");
    } catch (e) {
      if (e.message && e.message.includes("Concurrent write conflict")) throw e;
      // Fall through to in-memory fallback only if Blobs runtime is unavailable
    }
  }

  const before = fallbackItems.length;
  fallbackItems = fallbackItems.filter((i) => i.id !== id);
  return { deleted: fallbackItems.length < before, id };
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, Mcp-Session-Id"
};

const TOOLS = [
  { name: "get_server_status", description: "Get live status, uptime, and connected integrations.", inputSchema: { type: "object", properties: {} } },
  { name: "list_items", description: "List all saved items/notes on the server.", inputSchema: { type: "object", properties: {} } },
  { name: "add_item", description: "Add a new item/note to the server.", inputSchema: { type: "object", properties: { title: { type: "string" }, content: { type: "string" } }, required: ["title"] } },
  { name: "delete_item", description: "Delete an item by numeric ID.", inputSchema: { type: "object", properties: { item_id: { type: "integer" } }, required: ["item_id"] } },
  { name: "search", description: "Search items by keyword (ChatGPT connector compatible).", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { name: "fetch", description: "Fetch an item by ID (ChatGPT connector compatible).", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "http_get", description: "Fetch live content from a public HTTPS URL or JSON API.", inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } },
  { name: "github_repo_info", description: "Inspect a public GitHub repository (metadata or file list) for aabbddoollaa10-svg or any owner/repo.", inputSchema: { type: "object", properties: { owner: { type: "string" }, repo: { type: "string" }, path: { type: "string" } } } },
  { name: "telegram_send_message", description: "Send a Telegram message via Bot API using TELEGRAM_BOT_TOKEN env var or provided bot_token.", inputSchema: { type: "object", properties: { chat_id: { type: "string" }, text: { type: "string" }, bot_token: { type: "string" } }, required: ["chat_id", "text"] } },
  { name: "text_utility", description: "Perform Base64 encode/decode, word count, JSON pretty-print, or UUID/timestamp generation.", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["base64_encode", "base64_decode", "word_count", "json_format", "uuid", "timestamp"] }, text: { type: "string" } }, required: ["action"] } },
  { name: "youtube_list_videos", description: "List uploaded videos from the authenticated YouTube channel.", inputSchema: { type: "object", properties: { max_results: { type: "integer", minimum: 1, maximum: 25, default: 10 } } } },
  { name: "youtube_update_video", description: "Update metadata or privacy status of an existing YouTube video.", inputSchema: { type: "object", properties: { video_id: { type: "string" }, title: { type: "string" }, description: { type: "string" }, tags: { type: "array", items: { type: "string" } }, category_id: { type: "string" }, privacy_status: { type: "string", enum: ["private", "unlisted", "public"] } }, required: ["video_id"] } },
  { name: "youtube_upload_from_url", description: "Download a video from a URL and upload it to YouTube via resumable upload.", inputSchema: { type: "object", properties: { video_url: { type: "string" }, title: { type: "string" }, description: { type: "string" }, tags: { type: "array", items: { type: "string" } }, category_id: { type: "string", default: "22" }, privacy_status: { type: "string", enum: ["private", "unlisted", "public"], default: "private" } }, required: ["video_url", "title"] } }
];

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const ok = (obj) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj) }], isError: false });
const err = (msg) => ({ content: [{ type: "text", text: String(msg) }], isError: true });

async function getYouTubeAccessToken() {
  const clientId = process.env.YT_CLIENT_ID;
  const clientSecret = process.env.YT_CLIENT_SECRET;
  const refreshToken = process.env.YT_REFRESH_TOKEN;
  const missing = [];
  if (!clientId) missing.push("YT_CLIENT_ID");
  if (!clientSecret) missing.push("YT_CLIENT_SECRET");
  if (!refreshToken) missing.push("YT_REFRESH_TOKEN");
  if (missing.length) {
    throw new Error(`Missing YouTube environment variable(s): ${missing.join(", ")}`);
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`YouTube OAuth token request failed (${res.status}): ${data.error_description || data.error || res.statusText}`);
  }
  return data.access_token;
}

async function runTool(name, args = {}) {
  try {
    if (name === "get_server_status") {
      const state = await readStorage();
      return ok({
        status: "online_24x7",
        version: "2.1.0",
        uptime_seconds: Math.round((Date.now() - START) / 1000),
        tools_count: TOOLS.length,
        items_count: state.items.length,
        storage: state.storage,
        storage_persistent: state.persistent,
        endpoints: { mcp: "/mcp", bot_webhook: "/bot", health: "/health" },
        github_repo: `${GH_OWNER}/${GH_REPO}`,
        telegram_token_set: Boolean(process.env.TELEGRAM_BOT_TOKEN),
        youtube_configured: Boolean(process.env.YT_REFRESH_TOKEN)
      });
    }
    if (name === "list_items") {
      const state = await readStorage();
      return ok({ items: state.items });
    }
    if (name === "add_item") {
      const item = await addStoredItem(args.title, args.content);
      return ok(item);
    }
    if (name === "delete_item") {
      const id = Number(args.item_id);
      const result = await deleteStoredItem(id);
      return ok(result);
    }
    if (name === "search") {
      const state = await readStorage();
      const q = String(args.query || "").toLowerCase();
      const results = state.items.filter((i) => i.title.toLowerCase().includes(q) || i.content.toLowerCase().includes(q)).map((i) => ({ id: String(i.id), title: i.title, text: i.content, url: `/api/items/${i.id}` }));
      return ok({ results });
    }
    if (name === "fetch") {
      const state = await readStorage();
      const item = state.items.find((i) => String(i.id) === String(args.id));
      return item ? ok({ id: String(item.id), title: item.title, text: item.content }) : err("Item not found");
    }
    if (name === "http_get") {
      const r = await fetch(args.url, { headers: { "User-Agent": "ChatGPT-MCP-Server/2.0" } });
      return ok({ status: r.status, url: args.url, body: (await r.text()).slice(0, 4000) });
    }
    if (name === "github_repo_info") {
      const owner = args.owner || GH_OWNER;
      const repo = args.repo || GH_REPO;
      const path = args.path ? `/contents/${args.path}` : "";
      const r = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, { headers: { "User-Agent": "ChatGPT-MCP-Server/2.0", "Accept": "application/vnd.github+json" } });
      return ok({ status: r.status, owner, repo, data: await r.json() });
    }
    if (name === "telegram_send_message") {
      const token = args.bot_token || process.env.TELEGRAM_BOT_TOKEN || "";
      if (!token) return err("Set TELEGRAM_BOT_TOKEN in Netlify Environment Variables or pass bot_token.");
      const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: args.chat_id, text: args.text })
      });
      return ok(await r.json());
    }
    if (name === "text_utility") {
      const t = String(args.text || "");
      if (args.action === "base64_encode") return ok({ result: Buffer.from(t, "utf8").toString("base64") });
      if (args.action === "base64_decode") return ok({ result: Buffer.from(t, "base64").toString("utf8") });
      if (args.action === "word_count") return ok({ chars: t.length, words: t.trim() ? t.trim().split(/\s+/).length : 0 });
      if (args.action === "json_format") return ok({ result: JSON.stringify(JSON.parse(t), null, 2) });
      if (args.action === "uuid") return ok({ uuid: crypto.randomUUID() });
      if (args.action === "timestamp") return ok({ iso: new Date().toISOString(), unix: Math.floor(Date.now() / 1000) });
      return err("Unknown utility action");
    }
    if (name === "youtube_list_videos") {
      const maxResults = Math.min(25, Math.max(1, Number(args.max_results) || 10));
      const token = await getYouTubeAccessToken();
      const chRes = await fetch("https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true", {
        headers: { "Authorization": `Bearer ${token}` }
      });
      const chData = await chRes.json().catch(() => ({}));
      if (!chRes.ok) {
        return err(`YouTube channels request failed (${chRes.status}): ${chData?.error?.message || chRes.statusText}`);
      }
      const uploadsPlaylistId = chData?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
      if (!uploadsPlaylistId) {
        return err("YouTube channel uploads playlist not found.");
      }
      const plParams = new URLSearchParams({
        part: "snippet,status",
        playlistId: uploadsPlaylistId,
        maxResults: String(maxResults)
      });
      const plRes = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?${plParams}`, {
        headers: { "Authorization": `Bearer ${token}` }
      });
      const plData = await plRes.json().catch(() => ({}));
      if (!plRes.ok) {
        return err(`YouTube playlistItems request failed (${plRes.status}): ${plData?.error?.message || plRes.statusText}`);
      }
      const videos = (plData.items || []).map((item) => {
        const videoId = item.snippet?.resourceId?.videoId || "";
        return {
          video_id: videoId,
          title: item.snippet?.title || "",
          privacy: item.status?.privacyStatus || "",
          published_at: item.snippet?.publishedAt || "",
          url: videoId ? `https://www.youtube.com/watch?v=${videoId}` : ""
        };
      });
      return ok(videos);
    }
    if (name === "youtube_update_video") {
      if (!args.video_id) return err("Missing required parameter: video_id");
      const videoId = String(args.video_id);
      const token = await getYouTubeAccessToken();
      const getParams = new URLSearchParams({ part: "snippet,status", id: videoId });
      const getRes = await fetch(`https://www.googleapis.com/youtube/v3/videos?${getParams}`, {
        headers: { "Authorization": `Bearer ${token}` }
      });
      const getData = await getRes.json().catch(() => ({}));
      if (!getRes.ok) {
        return err(`YouTube video fetch failed (${getRes.status}): ${getData?.error?.message || getRes.statusText}`);
      }
      const existing = getData?.items?.[0];
      if (!existing) return err(`YouTube video not found: ${videoId}`);
      const snippet = {
        title: args.title !== undefined ? String(args.title) : existing.snippet?.title,
        description: args.description !== undefined ? String(args.description) : existing.snippet?.description,
        categoryId: args.category_id !== undefined ? String(args.category_id) : existing.snippet?.categoryId
      };
      const mergedTags = args.tags !== undefined ? args.tags.map(String) : existing.snippet?.tags;
      if (mergedTags !== undefined) snippet.tags = mergedTags;
      const status = {
        privacyStatus: args.privacy_status !== undefined ? String(args.privacy_status) : existing.status?.privacyStatus
      };
      const putRes = await fetch("https://www.googleapis.com/youtube/v3/videos?part=snippet,status", {
        method: "PUT",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ id: videoId, snippet, status })
      });
      const updated = await putRes.json().catch(() => ({}));
      if (!putRes.ok) {
        return err(`YouTube video update failed (${putRes.status}): ${updated?.error?.message || putRes.statusText}`);
      }
      const updatedId = updated.id || videoId;
      return ok({
        updated: true,
        video_id: updatedId,
        title: updated.snippet?.title || snippet.title,
        privacy: updated.status?.privacyStatus || status.privacyStatus,
        url: `https://www.youtube.com/watch?v=${updatedId}`
      });
    }
    if (name === "youtube_upload_from_url") {
      if (!args.video_url) return err("Missing required parameter: video_url");
      if (!args.title) return err("Missing required parameter: title");
      const token = await getYouTubeAccessToken();
      const dlRes = await fetch(args.video_url);
      if (!dlRes.ok) {
        return err(`Failed to download video from URL (${dlRes.status}): ${dlRes.statusText}`);
      }
      const contentType = (dlRes.headers.get("content-type") || "video/mp4").split(";")[0].trim() || "video/mp4";
      const videoBuffer = await dlRes.arrayBuffer();
      if (!videoBuffer.byteLength) return err("Downloaded video is empty.");
      const metadata = {
        snippet: {
          title: String(args.title),
          description: args.description !== undefined ? String(args.description) : "",
          categoryId: String(args.category_id || "22"),
          ...(Array.isArray(args.tags) ? { tags: args.tags.map(String) } : {})
        },
        status: {
          privacyStatus: String(args.privacy_status || "private")
        }
      };
      const initRes = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(videoBuffer.byteLength),
          "X-Upload-Content-Type": contentType
        },
        body: JSON.stringify(metadata)
      });
      if (!initRes.ok) {
        const errText = await initRes.text().catch(() => initRes.statusText);
        return err(`YouTube upload session init failed (${initRes.status}): ${errText}`);
      }
      const uploadUrl = initRes.headers.get("location");
      if (!uploadUrl) return err("YouTube upload session did not return a Location header.");
      const upRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(videoBuffer.byteLength)
        },
        body: videoBuffer
      });
      const uploaded = await upRes.json().catch(() => ({}));
      if (!upRes.ok || !uploaded.id) {
        return err(`YouTube video upload failed (${upRes.status}): ${uploaded?.error?.message || upRes.statusText}`);
      }
      return ok({
        uploaded: true,
        video_id: uploaded.id,
        title: uploaded.snippet?.title || metadata.snippet.title,
        privacy: uploaded.status?.privacyStatus || metadata.status.privacyStatus,
        url: `https://www.youtube.com/watch?v=${uploaded.id}`
      });
    }
    return err(`Unknown tool: ${name}`);
  } catch (e) {
    return err(`Tool error: ${e.message}`);
  }
}

export default async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  if (req.method === "GET") {
    if (url.pathname.endsWith("/health")) return json({ status: "ok", mcp: "enabled", version: "2.1.0", tools_count: TOOLS.length });
    return json({ protocol: "MCP Streamable HTTP (JSON-RPC 2.0)", version: "2.1.0", endpoint: "/mcp", bot_webhook: "/bot", tools_count: TOOLS.length, tools: TOOLS.map(t => t.name) });
  }
  if (req.method === "POST") {
    const body = await req.json().catch(() => null);
    if (!body) return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
    const { id = null, method = "", params = {} } = body;
    if (method === "notifications/initialized") return new Response(null, { status: 202, headers: CORS });
    if (method === "initialize") return json({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "chatgpt-mcp-server", version: "2.1.0" } } });
    if (method === "ping") return json({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return json({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    if (method === "tools/call") return json({ jsonrpc: "2.0", id, result: await runTool(params.name, params.arguments) });
    return json({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
  return json({ error: "Method not allowed" }, 405);
};
