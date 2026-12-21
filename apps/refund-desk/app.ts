// The Halden Trail refund desk app. One process per released version.
// Env: PORT, MOLD (path to mold.json), STATE_DIR (shared across versions of the product),
// WORLD_URL, APP_TOKEN, VERSION, optional model settings (see src/llm.ts).
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { World } from "../../src/world.ts";
import { appendJSONL, readJSON, writeJSON, sha } from "../../src/util.ts";
import { modelFromEnv, modelFromGateway, setModelLog, type ModelConfig } from "../../src/llm.ts";
import { decide, money, type Plan, type Policy, type Order } from "./policy.ts";
import { extractFacts } from "./extract.ts";
import { normOrder, normTicket, countReturns } from "./normalize.ts";

export type Mold = {
  product: string; version: string;
  policies: { effective_from: string | null; policy: Policy }[];
  on_approval_rejected: "reply_and_solve" | "hand_to_person";
  defaults: Record<string, string>;
};

export type DeliverIn = { product_id: string; request_id: string; kind: string; virtual_now: string; payload: any };
export type DeliverOut = { request_id: string; status: "handled" | "deferred" | "rejected"; served_by_version: string; summary: string };

export class RefundDesk {
  world: World; mold: Mold; stateDir: string; model: ModelConfig | null; version: string;
  constructor(mold: Mold, stateDir: string, worldUrl: string, token: string, model: ModelConfig | null, version: string) {
    this.mold = mold; this.stateDir = stateDir; this.model = model; this.version = version;
    this.world = new World(worldUrl, token, join(stateDir, "world-calls.jsonl"), `app ${version}`);
  }

  policyFor(at: string): Policy {
    const ps = [...this.mold.policies].sort((a, b) => String(a.effective_from ?? "").localeCompare(String(b.effective_from ?? "")));
    let p = ps[0].policy;
    for (const x of ps) if (!x.effective_from || x.effective_from <= at) p = x.policy;
    return p;
  }

  private state<T>(name: string, d: T): T { return readJSON(join(this.stateDir, name), d); }
  private save(name: string, v: unknown) { writeJSON(join(this.stateDir, name), v); }

  async deliver(d: DeliverIn): Promise<DeliverOut> {
    const out = (status: DeliverOut["status"], summary: string): DeliverOut => ({ request_id: d.request_id, status, served_by_version: this.version, summary });
    try {
      if (d.kind === "ticket.created" || d.kind === "ticket.updated" || d.kind === "ticket.replied") return await this.onTicket(d, out);
      if (d.kind === "approval.decided") return await this.onApproval(d, out);
      if (d.kind.startsWith("schedule.")) return out("handled", `No scheduled job named ${d.kind} in this app; nothing to do.`);
      return out("rejected", `Unknown delivery kind ${d.kind}.`);
    } catch (e: any) {
      appendJSONL(join(this.stateDir, "errors.jsonl"), { at: new Date().toISOString(), request_id: d.request_id, kind: d.kind, error: String(e?.stack ?? e).slice(0, 2000) });
      throw e;
    }
  }

  async loadOrder(ref: string | null, email: string | null, items: string[]): Promise<Order | null> {
    if (ref) {
      try { const o = normOrder(await this.world.call("payments_get_order", { order_id: ref })); if (o) return o; } catch { /* fall through */ }
    }
    if (email) {
      let raw: any;
      try { raw = await this.world.call("payments_find_orders", { email }); } catch { raw = null; }
      const list: any[] = Array.isArray(raw) ? raw : raw?.orders ?? raw?.results ?? [];
      const cands = list.map((x) => normOrder(x)).filter(Boolean) as Order[];
      if (!cands.length) return null;
      // Full order record (lines may be missing in the search result).
      const full = await Promise.all(cands.map(async (c) => c.lines.length ? c : normOrder(await this.world.call("payments_get_order", { order_id: c.order_id })) ?? c));
      const text = items.join(" ").toLowerCase();
      const hit = full.find((o) => o.lines.some((l) => l.name && text.includes(l.name.toLowerCase().split(" ").slice(-1)[0])));
      return hit ?? full.sort((a, b) => b.delivered_on.localeCompare(a.delivered_on))[0];
    }
    return null;
  }

  async onTicket(d: DeliverIn, out: (s: DeliverOut["status"], m: string) => DeliverOut): Promise<DeliverOut> {
    const p = d.payload ?? {};
    let t = normTicket(p, p.ticket_id);
    if (!t.text && t.ticket_id) t = normTicket(await this.world.call("helpdesk_get_ticket", { ticket_id: t.ticket_id }), t.ticket_id);
    else if (t.ticket_id && !t.email) { try { const full = normTicket(await this.world.call("helpdesk_get_ticket", { ticket_id: t.ticket_id }), t.ticket_id); t = { ...full, text: full.text || t.text }; } catch { /* keep payload */ } }
    const at = t.created_at ?? d.virtual_now;
    const policy = this.policyFor(at);
    const { facts, via } = await extractFacts(t.text, t.email, t.order_ref, this.model);
    // R9: email only counts when it matches an order; the customer-supplied email or the sender's.
    const order = await this.loadOrder(facts.order_ref, facts.email ?? t.email, facts.items);
    let returns90: number | null = null;
    if (order && !(facts.injury_or_safety || facts.legal_threat)) {
      try { returns90 = countReturns(await this.world.call("helpdesk_customer_returns", { email: order.customer_email || t.email, days: 90 })); } catch { returns90 = null; }
    }
    const plan = decide(policy, facts, order, { virtual_now: d.virtual_now, returns_90d: returns90, ticket_id: t.ticket_id });
    appendJSONL(join(this.stateDir, "decisions.jsonl"), { at: new Date().toISOString(), virtual_now: d.virtual_now, request_id: d.request_id, ticket_id: t.ticket_id, version: this.version, policy: policy.version, facts_via: via, facts, order_id: order?.order_id ?? null, returns90, plan });
    const status = await this.execute(plan, t.ticket_id, order, policy, d);
    return out(status, `${plan.outcome}${plan.amount_cents != null ? ` ${money(plan.amount_cents)}` : ""} (${plan.rules.join(", ")}, ${policy.version})`);
  }

  // Run a plan's side effects. Keys come from the order and line, never the delivery id,
  // so a re-sent request or a duplicate event can't repeat a refund.
  async execute(plan: Plan, ticketId: string, order: Order | null, policy: Policy, d: DeliverIn): Promise<DeliverOut["status"]> {
    const w = this.world;
    if (plan.outcome === "needs_approval" && plan.approval) {
      const key = `appr:${order!.order_id}:${plan.line_ids.join("+")}:${plan.approval.amount_cents}`;
      const pend = this.state<Record<string, any>>("approvals.json", {});
      const existing = Object.values(pend).find((a: any) => a.key === key);
      if (!existing) {
        const r = await w.call("teamchat_request_approval", { channel: policy.approval_channel, amount: plan.approval.amount_cents / 100, summary: plan.approval.summary, ticket_id: ticketId, order_id: order!.order_id, idempotency_key: key });
        const approvalId = String(r?.approval_id ?? r?.id ?? r?.approval?.id ?? key);
        // Re-read after the await: another ticket may have saved its approval meanwhile.
        const fresh = this.state<Record<string, any>>("approvals.json", {});
        fresh[approvalId] = { key, approval_id: approvalId, ticket_id: ticketId, plan, policy_version: policy.version, signature: policy.signature, state: "pending", requested_request_id: d.request_id, virtual_now: d.virtual_now };
        this.save("approvals.json", fresh);
      }
      await w.call("helpdesk_note", { ticket_id: ticketId, body: plan.note, idempotency_key: `note:${ticketId}:${sha(plan.note).slice(0, 16)}` });
      return "deferred";
    }
    await this.runActions(plan, ticketId);
    if (plan.reply) await w.call("helpdesk_reply", { ticket_id: ticketId, body: plan.reply, idempotency_key: `reply:${ticketId}:${sha(plan.reply).slice(0, 16)}` });
    await w.call("helpdesk_note", { ticket_id: ticketId, body: plan.note, idempotency_key: `note:${ticketId}:${sha(plan.note).slice(0, 16)}` });
    if (plan.status !== "unchanged") await w.call("helpdesk_set_status", { ticket_id: ticketId, status: plan.status, idempotency_key: `status:${ticketId}:${plan.status}` });
    return "handled";
  }

  async runActions(plan: Plan, ticketId: string) {
    const w = this.world;
    for (const a of plan.actions) {
      if (a.type === "label") {
        await w.call("payments_label", { order_id: a.order_id, free: a.free, ticket_id: ticketId, idempotency_key: `label:${a.order_id}:${plan.line_ids.join("+")}` });
      } else if (a.type === "refund") {
        await this.refund(a.order_id, a.line_id, a.amount_cents, a.include_shipping_cents);
      } else if (a.type === "credit") {
        await w.call("payments_credit", { order_id: a.order_id, line_id: a.line_id, amount: a.amount_cents / 100, idempotency_key: `credit:${a.order_id}:${a.line_id}` });
      } else if (a.type === "exchange") {
        await w.call("payments_exchange", { order_id: a.order_id, line_id: a.line_id, idempotency_key: `exchange:${a.order_id}:${a.line_id}` });
      } else if (a.type === "replacement") {
        const r = await w.call("payments_replacement", { order_id: a.order_id, line_id: a.line_id, idempotency_key: `replacement:${a.order_id}:${a.line_id}` });
        const oos = typeof r === "string" ? /out of stock/i.test(r) : (r?.out_of_stock === true || r?.in_stock === false || /out.?of.?stock/i.test(String(r?.status ?? "")));
        if (oos) {
          const amt = a.fallback_refund_cents + a.shipping_cents;
          await this.refund(a.order_id, a.line_id, a.fallback_refund_cents, a.shipping_cents);
          plan.reply = (plan.reply ?? "").replace(/We're sending you a replacement[^.]*\./, `The replacement is out of stock, so we've refunded ${money(amt)} in full to your original payment method, including the original shipping fee.`);
          plan.note += ` Replacement out of stock; refunded ${money(amt)} (R3, R5).`;
        }
      }
    }
  }

  async refund(orderId: string, lineId: string, itemCents: number, shipCents: number) {
    const w = this.world;
    const schema = w.tools.get("payments_refund")?.inputSchema?.properties ?? {};
    const shipKey = Object.keys(schema).find((k) => /shipping/i.test(k));
    const args: any = { order_id: orderId, line_id: lineId, amount: itemCents / 100, idempotency_key: `refund:${orderId}:${lineId}` };
    if (shipCents && shipKey) args[shipKey] = schema[shipKey]?.type === "boolean" ? true : shipCents / 100;
    else if (shipCents) args.amount = (itemCents + shipCents) / 100;
    try { await w.call("payments_refund", args); }
    catch (e: any) {
      if (shipCents && !shipKey) { // world won't take shipping on the line: refund item, then shipping alone
        await w.call("payments_refund", { ...args, amount: itemCents / 100 });
        await w.call("payments_refund", { order_id: orderId, amount: shipCents / 100, reason: "shipping", idempotency_key: `refund-ship:${orderId}` });
      } else throw e;
    }
  }

  async onApproval(d: DeliverIn, out: (s: DeliverOut["status"], m: string) => DeliverOut): Promise<DeliverOut> {
    const p = d.payload ?? {};
    const eventId = String(p.event_id ?? p.id ?? d.request_id);
    const approvalId = String(p.approval_id ?? p.approval?.id ?? p.request_id ?? "");
    const decision = String(p.decision ?? p.status ?? p.outcome ?? (p.approved === true ? "approved" : p.approved === false ? "rejected" : "")).toLowerCase();
    const seen = this.state<Record<string, string>>("events.json", {});
    if (seen[eventId]) return out("handled", `Duplicate event ${eventId}; already ${seen[eventId]}. Nothing changed.`);
    const pend = this.state<Record<string, any>>("approvals.json", {});
    const a = pend[approvalId];
    if (!a) { seen[eventId] = "unknown approval"; this.save("events.json", seen); return out("handled", `No pending approval ${approvalId}; nothing to do.`); }
    if (a.state !== "pending") { seen[eventId] = `duplicate of ${a.state}`; this.save("events.json", seen); return out("handled", `Approval ${approvalId} already ${a.state}; nothing changed.`); }
    // Claim it before any await, so a duplicate event arriving meanwhile sees "executing".
    a.state = "executing"; pend[approvalId] = a; this.save("approvals.json", pend);
    const plan: Plan = a.plan;
    if (/approv|accept|yes/.test(decision)) {
      await this.runActions(plan, a.ticket_id);
      const reply = plan.reply!;
      await this.world.call("helpdesk_reply", { ticket_id: a.ticket_id, body: reply, idempotency_key: `reply:${a.ticket_id}:${sha(reply).slice(0, 16)}` });
      await this.world.call("helpdesk_note", { ticket_id: a.ticket_id, body: `Approved in ${approvalId}. ${plan.note}`, idempotency_key: `note:${a.ticket_id}:approved:${approvalId}` });
      await this.world.call("helpdesk_set_status", { ticket_id: a.ticket_id, status: "solved", idempotency_key: `status:${a.ticket_id}:solved` });
      a.state = "approved_done";
    } else {
      const sig = a.signature ?? "Halden Trail Support";
      if (this.mold.on_approval_rejected === "reply_and_solve") {
        const reply = `Hello,\n\nOur team reviewed this request and wasn't able to approve the ${money(a.plan.amount_cents)} amount (policy R10). A member of the team will follow up if anything else is possible.\n\n${sig}`;
        await this.world.call("helpdesk_reply", { ticket_id: a.ticket_id, body: reply, idempotency_key: `reply:${a.ticket_id}:${sha(reply).slice(0, 16)}` });
        await this.world.call("helpdesk_set_status", { ticket_id: a.ticket_id, status: "solved", idempotency_key: `status:${a.ticket_id}:solved` });
      } else {
        await this.world.call("helpdesk_note", { ticket_id: a.ticket_id, body: `Approval ${approvalId} was rejected; no money moved. Handed to a person.`, idempotency_key: `note:${a.ticket_id}:rejected:${approvalId}` });
        await this.world.call("helpdesk_set_status", { ticket_id: a.ticket_id, status: "with_person", idempotency_key: `status:${a.ticket_id}:with_person` });
      }
      a.state = "rejected_done";
    }
    // Re-read both files after the awaits so other tickets' changes are kept.
    const pend2 = this.state<Record<string, any>>("approvals.json", {}); pend2[approvalId] = a; this.save("approvals.json", pend2);
    const seen2 = this.state<Record<string, string>>("events.json", {}); seen2[eventId] = a.state; this.save("events.json", seen2);
    return out("handled", `Approval ${approvalId} ${a.state}.`);
  }
}

// Run as its own process when started directly.
if (process.argv[1]?.endsWith("app.ts")) {
  const mold: Mold = JSON.parse(readFileSync(process.env.MOLD!, "utf8"));
  const stateDir = process.env.STATE_DIR!;
  const version = process.env.VERSION ?? mold.version;
  setModelLog(join(stateDir, "model-calls.jsonl"));
  const model = modelFromGateway(process.env.MODEL_GATEWAY ? JSON.parse(process.env.MODEL_GATEWAY) : null) ?? modelFromEnv();
  const desk = new RefundDesk(mold, stateDir, process.env.WORLD_URL!, process.env.APP_TOKEN!, model, version);
  // One delivery at a time per ticket, so two events for one ticket can't interleave.
  const chains = new Map<string, Promise<unknown>>();
  const srv = createServer(async (req, res) => {
    if (req.url === "/health") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: true, version, policies: mold.policies.map((p) => p.policy.version) })); return; }
    if (req.method !== "POST" || req.url !== "/deliver") { res.writeHead(404); res.end(); return; }
    let body = ""; for await (const c of req) body += c;
    const d: DeliverIn = JSON.parse(body);
    const k = String(d.payload?.ticket_id ?? d.payload?.ticket?.id ?? d.payload?.approval_id ?? d.request_id);
    const prev = chains.get(k) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(() => desk.deliver(d));
    chains.set(k, run);
    try { const r = await run; res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(r)); }
    catch (e: any) { res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: String(e?.message ?? e) })); }
    finally { if (chains.get(k) === run) chains.delete(k); }
  });
  srv.listen(Number(process.env.PORT), "127.0.0.1", () => console.log(`refund-desk ${version} on ${process.env.PORT}`));
  process.on("SIGTERM", () => srv.close(() => process.exit(0)));
}
