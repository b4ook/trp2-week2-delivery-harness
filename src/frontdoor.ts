// The front door: an MCP server (Streamable HTTP, JSON responses) implementing Factory contract v1.
// POST /mcp. Every call except describe must carry the Sim Hours bearer secret and a fresh
// X-SimHours-Signature (HMAC-SHA256 of "<t>.<raw body>"), once SIMHOURS_SECRET is set.
import { createServer } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { appendJSONL, readJSON } from "./util.ts";
import { ROOT, HARNESS_DIR, submitOrder, getOrder, productRecord, recover } from "./pipeline.ts";
import { forward, liveVersion } from "./deploy.ts";

const PORT = Number(process.env.PORT ?? 8080);
const SECRET = process.env.SIMHOURS_SECRET ?? "";
const DELIVER_TIMEOUT_MS = Number(process.env.DELIVER_TIMEOUT_MS ?? 55000);
const VERSION = JSON.parse(readFileSync(join(HARNESS_DIR, "package.json"), "utf8")).version;

export function verify(headers: Record<string, any>, raw: string, secret: string, now = Date.now()): string | null {
  if (!secret) return null;
  const auth = String(headers["authorization"] ?? "");
  const tok = auth.replace(/^Bearer\s+/i, "");
  if (tok.length !== secret.length || !timingSafeEqual(Buffer.from(tok), Buffer.from(secret))) return "bad bearer secret";
  const sig = String(headers["x-simhours-signature"] ?? "");
  const t = sig.match(/t=(\d+)/)?.[1]; const v1 = sig.match(/v1=([0-9a-f]+)/i)?.[1];
  if (!t || !v1) return "missing signature";
  if (Math.abs(now / 1000 - Number(t)) > 300) return "stale signature";
  const want = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  if (want.length !== v1.length || !timingSafeEqual(Buffer.from(want), Buffer.from(v1.toLowerCase()))) return "bad signature";
  return null;
}

// Delivery results: first answer per request_id, kept on disk so a restart keeps it.
const results = new Map<string, any>();
const inflight = new Map<string, Promise<any>>();
const RESULTS = join(ROOT, "delivery-results.jsonl");
if (existsSync(RESULTS)) for (const l of readFileSync(RESULTS, "utf8").split("\n")) { if (!l) continue; try { const r = JSON.parse(l); results.set(r.key, r.result); } catch { /* skip */ } }

async function deliver(a: any) {
  const key = `${a.product_id}:${a.request_id}`;
  if (results.has(key)) { log({ ...a, repeat: true }, results.get(key), 0); return results.get(key); }
  if (inflight.has(key)) return inflight.get(key);
  const t0 = Date.now();
  const p = (async () => {
    let r: any, lastErr: any;
    for (let i = 0; i < 2; i++) {
      try { r = await forward(ROOT, a.product_id, a, DELIVER_TIMEOUT_MS - (Date.now() - t0) - 2000); break; }
      catch (e) { lastErr = e; }
    }
    if (!r) throw lastErr;
    const result = { request_id: a.request_id, status: r.status, served_by_version: r.served_by_version, summary: r.summary };
    results.set(key, result);
    appendJSONL(RESULTS, { key, result });
    log(a, result, Date.now() - t0);
    return result;
  })();
  inflight.set(key, p);
  try { return await p; } catch (e: any) { log(a, { error: String(e?.message ?? e) }, Date.now() - t0); throw e; } finally { inflight.delete(key); }
}

function log(a: any, result: any, ms: number) {
  const run = productRecord(a.product_id)?.run_id ?? "unknown";
  appendJSONL(join(ROOT, "deliveries", `${run}.jsonl`), { at: new Date().toISOString(), request_id: a.request_id, product_id: a.product_id, kind: a.kind, virtual_now: a.virtual_now, status: result.status ?? "error", served_by_version: result.served_by_version ?? null, summary: result.summary ?? result.error, ms, repeat: !!a.repeat });
}

const S = (t: string) => ({ type: t });
const TOOLS = [
  { name: "describe", description: "Describe this harness (Factory contract v1).", inputSchema: { type: "object", properties: {} } },
  { name: "submit_order", description: "Accept a new_product or change order; works in the background.", inputSchema: { type: "object", properties: {
    order_id: S("string"), run_id: S("string"), kind: { type: "string", enum: ["new_product", "change"] }, product_id: S("string"), client_name: S("string"), request_text: S("string"),
    world: { type: "object", properties: { mcp_url: S("string"), factory_token: S("string"), app_token: S("string"), expires_at: S("string") } }, virtual_now: S("string"), model_gateway: S("object") }, required: ["order_id", "kind", "request_text", "world"] } },
  { name: "order_status", description: "State of an order.", inputSchema: { type: "object", properties: { order_id: S("string") }, required: ["order_id"] } },
  { name: "deliver", description: "Pass one live request to the product's live version.", inputSchema: { type: "object", properties: { product_id: S("string"), request_id: S("string"), kind: S("string"), virtual_now: S("string"), payload: S("object") }, required: ["product_id", "request_id", "kind"] } },
];

async function callTool(name: string, a: any) {
  switch (name) {
    case "describe": return { contract_version: "1", name: "trp2-delivery-harness", version: VERSION, repo_url: process.env.HARNESS_REPO_URL ?? "https://github.com/b4ook/trp2-week2-delivery-harness", harnesses: ["template-builder (refund-desk)", "examiner-checks", "blue-green deploy"], models: [process.env.HARNESS_MODEL ?? "gateway default"] };
    case "submit_order": return submitOrder(a);
    case "order_status": {
      const o = getOrder(a.order_id);
      if (!o) return { state: "failed", stage: "unknown", note: `No order ${a.order_id}.`, release: null };
      return { state: o.state, stage: o.stage, note: o.note, release: o.release };
    }
    case "deliver": return deliver(a);
    default: throw new Error(`unknown tool ${name}`);
  }
}

function mcpServer() {
  const s = new Server({ name: "trp2-delivery-harness", version: VERSION }, { capabilities: { tools: {} } });
  s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
  s.setRequestHandler(CallToolRequestSchema, async (req) => {
    try { const r = await callTool(req.params.name, req.params.arguments ?? {}); return { content: [{ type: "text", text: JSON.stringify(r) }], structuredContent: r }; }
    catch (e: any) { return { isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] }; }
  });
  return s;
}

const http = createServer(async (req, res) => {
  if (req.url === "/healthz") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: true, version: VERSION, secret_set: !!SECRET })); return; }
  if (!req.url?.startsWith("/mcp")) { res.writeHead(404); res.end(); return; }
  let raw = ""; for await (const c of req) raw += c;
  let body: any; try { body = raw ? JSON.parse(raw) : undefined; } catch { res.writeHead(400); res.end("bad json"); return; }
  // describe and the MCP handshake are open; tool calls that act need a verified signature.
  const msgs = Array.isArray(body) ? body : [body];
  const needsAuth = msgs.some((m) => m?.method === "tools/call" && m?.params?.name !== "describe");
  const bad = needsAuth ? verify(req.headers as any, raw, SECRET) : null;
  appendJSONL(join(ROOT, "frontdoor.jsonl"), { at: new Date().toISOString(), method: msgs.map((m) => m?.method === "tools/call" ? `call:${m.params?.name}` : m?.method).join(","), auth: needsAuth ? (bad ?? (SECRET ? "verified" : "no secret set")) : "open" });
  if (bad) { res.writeHead(401, { "content-type": "application/json" }); res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message: `unauthorized: ${bad}` }, id: msgs[0]?.id ?? null })); return; }
  const s = mcpServer();
  const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { t.close(); s.close(); });
  await s.connect(t);
  await t.handleRequest(req, res, body);
});

if (process.argv[1]?.endsWith("frontdoor.ts")) {
  await recover();
  http.listen(PORT, "0.0.0.0", () => console.log(`front door on :${PORT}/mcp, root ${ROOT}, signature check ${SECRET ? "on" : "OFF (set SIMHOURS_SECRET)"}`));
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, async () => { const { stopAll } = await import("./deploy.ts"); stopAll(); process.exit(0); });
}
export { http, callTool };
void liveVersion; void readJSON;
