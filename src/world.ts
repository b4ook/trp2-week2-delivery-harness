// Client for the Sim Hours world (an MCP server). One instance per token.
// The token goes in the Authorization header; if the world's tool schema has a
// token argument instead, it is filled there too (WORLD_TOKEN_ARG=1 forces it).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { appendJSONL, sleep } from "./util.ts";

export type ToolInfo = { name: string; inputSchema?: any };

export class WorldError extends Error {
  transient: boolean;
  constructor(msg: string, transient: boolean) { super(msg); this.transient = transient; }
}

export class World {
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;
  tools: Map<string, ToolInfo> = new Map();
  url: string; token: string; logPath: string | null; label: string;
  constructor(url: string, token: string, logPath: string | null = null, label = "world") { this.url = url; this.token = token; this.logPath = logPath; this.label = label; }

  private async connect(): Promise<Client> {
    if (this.client) return this.client;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const c = new Client({ name: "trp2-harness", version: "0.1.0" });
      const t = new StreamableHTTPClientTransport(new URL(this.url), {
        requestInit: { headers: { Authorization: `Bearer ${this.token}`, "X-World-Token": this.token } },
      });
      await c.connect(t);
      const list = await c.listTools();
      for (const tl of list.tools) this.tools.set(tl.name, { name: tl.name, inputSchema: tl.inputSchema });
      this.client = c;
      return c;
    })();
    try { return await this.connecting; } finally { this.connecting = null; }
  }

  async listTools(): Promise<ToolInfo[]> { await this.connect(); return [...this.tools.values()]; }

  // Fill args into the names the tool's schema actually uses.
  private shape(name: string, args: Record<string, any>): Record<string, any> {
    const schema = this.tools.get(name)?.inputSchema;
    const props: Record<string, any> = schema?.properties ?? {};
    const keys = Object.keys(props);
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(args)) {
      if (v === undefined) continue;
      if (!keys.length || keys.includes(k)) { out[k] = v; continue; }
      const alt = ALIASES[k]?.find((a) => keys.includes(a));
      if (alt) {
        out[alt] = /cents/.test(alt) && !/cents/.test(k) ? Math.round(Number(v) * 100) : (!/cents/.test(alt) && /cents/.test(k) ? Number(v) / 100 : v);
      } else out[k] = v;
    }
    for (const tk of ["token", "factory_token", "app_token", "auth_token"]) {
      if (keys.includes(tk) && out[tk] === undefined && (process.env.WORLD_TOKEN_ARG === "1" || (schema?.required ?? []).includes(tk))) out[tk] = this.token;
    }
    return out;
  }

  async call(name: string, args: Record<string, any> = {}, opts: { retries?: number; deadlineMs?: number } = {}): Promise<any> {
    const retries = opts.retries ?? 6;
    const deadline = Date.now() + (opts.deadlineMs ?? 45000);
    let attempt = 0;
    for (;;) {
      attempt++;
      const t0 = Date.now();
      try {
        const c = await this.connect();
        const a = this.shape(name, args);
        const res: any = await c.callTool({ name, arguments: a }, undefined, { timeout: 30000 });
        const data = parseResult(res);
        if (res.isError) {
          const msg = typeof data === "string" ? data : JSON.stringify(data);
          throw new WorldError(`${name}: ${msg}`, isTransient(msg));
        }
        this.log({ tool: name, args: a, ok: true, ms: Date.now() - t0, attempt });
        return data;
      } catch (e: any) {
        const transient = e instanceof WorldError ? e.transient : isTransient(String(e?.message ?? e));
        this.log({ tool: name, args, ok: false, ms: Date.now() - t0, attempt, error: String(e?.message ?? e).slice(0, 300), transient });
        if (!(e instanceof WorldError)) { this.client = null; } // reconnect on transport errors
        if (!transient || attempt > retries || Date.now() > deadline) throw e;
        await sleep(Math.min(4000, 300 * 2 ** (attempt - 1)) + Math.random() * 200);
      }
    }
  }

  private log(o: any) { if (this.logPath) appendJSONL(this.logPath, { at: new Date().toISOString(), world: this.label, ...o }); }
}

const ALIASES: Record<string, string[]> = {
  amount: ["amount_usd", "amount_dollars", "amount_cents", "value"],
  order_id: ["order_number", "order", "order_ref", "id"],
  ticket_id: ["ticket", "id"],
  line_id: ["line", "line_item_id", "item_id", "sku"],
  idempotency_key: ["idempotencyKey", "idem_key", "key"],
  persona_id: ["person_id", "persona", "person"],
  body: ["text", "message", "reply", "content"],
  channel: ["channel_name", "room"],
  days: ["window_days", "last_days", "n_days"],
  email: ["customer_email"],
  status: ["state"],
};

function parseResult(res: any): any {
  if (res?.structuredContent) return res.structuredContent;
  const txt = (res?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
  try { return JSON.parse(txt); } catch { return txt; }
}

export function isTransient(msg: string): boolean {
  return /\b(503|502|504|429|unavailable|timed? ?out|temporar|ECONNRESET|ECONNREFUSED|EPIPE|fetch failed|socket hang up|try again|overloaded|outage)\b/i.test(msg);
}
