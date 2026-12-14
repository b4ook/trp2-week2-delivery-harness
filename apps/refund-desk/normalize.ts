// Turns whatever shape the world returns into the types policy.ts uses.
import type { Order, Line } from "./policy.ts";

const pick = (o: any, ...ks: string[]) => { for (const k of ks) if (o?.[k] !== undefined && o?.[k] !== null) return o[k]; return undefined; };

// Money: a key with "cents" is cents; anything else is dollars.
export function cents(o: any, ...ks: string[]): number {
  for (const k of ks) {
    for (const key of [k, `${k}_cents`, `${k}_usd`]) {
      const v = o?.[key];
      if (v === undefined || v === null || v === "") continue;
      const n = typeof v === "string" ? Number(v.replace(/[$,]/g, "")) : Number(v);
      if (Number.isNaN(n)) continue;
      return key.endsWith("_cents") ? Math.round(n) : Math.round(n * 100);
    }
  }
  return 0;
}

const day = (v: any) => (typeof v === "string" ? v.slice(0, 10) : v ? new Date(v).toISOString().slice(0, 10) : "");

export function normOrder(raw: any): Order | null {
  const o = raw?.order ?? raw;
  if (!o || typeof o !== "object") return null;
  const id = pick(o, "order_id", "id", "order_number", "number");
  if (!id) return null;
  const lines: Line[] = (pick(o, "lines", "line_items", "items") ?? []).map((l: any, i: number) => ({
    line_id: String(pick(l, "line_id", "id", "line_item_id", "sku") ?? i + 1),
    sku: pick(l, "sku"),
    name: String(pick(l, "name", "title", "product_name", "description") ?? ""),
    price_paid_cents: cents(l, "price_paid", "paid", "amount_paid", "price", "total"),
    refunded_cents: cents(l, "amount_refunded", "refunded", "already_refunded", "refunded_amount"),
    final_sale: !!pick(l, "final_sale", "is_final_sale", "finalSale"),
    kit_parts: (pick(l, "kit_parts", "parts", "kit") ?? []).map((p: any) => ({
      name: String(pick(p, "name", "title") ?? ""), part_id: pick(p, "part_id", "id", "sku"),
      list_price_cents: cents(p, "list_price", "price", "list"),
    })),
  }));
  return {
    order_id: String(id),
    customer_email: String(pick(o, "customer_email", "email") ?? pick(o, "customer")?.email ?? ""),
    gift: !!pick(o, "gift", "is_gift", "gift_flag"),
    delivered_on: day(pick(o, "delivered_on", "delivery_date", "delivered_at", "delivered")),
    shipping_fee_cents: cents(o, "shipping_fee", "shipping", "shipping_paid"),
    shipping_refunded: !!pick(o, "shipping_refunded") || cents(o, "shipping_refunded_amount") > 0,
    open_dispute: !!pick(o, "open_dispute", "dispute_open", "has_open_dispute", "dispute"),
    lines,
  };
}

export type Ticket = { ticket_id: string; email: string | null; text: string; order_ref: string | null; created_at: string | null };

export function normTicket(raw: any, fallbackId?: string): Ticket {
  const t = raw?.ticket ?? raw ?? {};
  const msgs = pick(t, "messages", "thread", "comments");
  let text = "";
  if (Array.isArray(msgs)) text = msgs.filter((m: any) => !m.internal && (m.from ?? m.author ?? "customer") !== "agent").map((m: any) => pick(m, "body", "text", "content") ?? "").join("\n\n");
  const subj = pick(t, "subject", "title");
  const body = pick(t, "body", "text", "description", "message", "content");
  text = [subj, body, text].filter(Boolean).join("\n\n");
  const email = pick(t, "customer_email", "requester_email", "email", "from") ?? pick(t, "requester", "customer")?.email ?? null;
  return {
    ticket_id: String(pick(t, "ticket_id", "id") ?? fallbackId ?? ""),
    email: email ? String(email) : null,
    text,
    order_ref: pick(t, "order_id", "order_number") ? String(pick(t, "order_id", "order_number")) : null,
    created_at: pick(t, "created_at", "opened_at", "virtual_created_at") ?? null,
  };
}

export function countReturns(raw: any): number | null {
  if (raw == null) return null;
  if (typeof raw === "number") return raw;
  if (Array.isArray(raw)) return raw.length;
  const c = pick(raw, "count", "total", "returns_count", "n");
  if (typeof c === "number") return c;
  const arr = pick(raw, "returns", "items", "results");
  return Array.isArray(arr) ? arr.length : null;
}
