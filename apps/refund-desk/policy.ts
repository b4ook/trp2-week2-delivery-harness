// Halden Trail refund desk: the returns policy as a pure function.
// Every amount is in integer cents. Nothing here reads customer text directly:
// it gets structured facts (from extract.ts) and the order (from payments).

export type Policy = {
  version: string;
  window_days: number;                 // R1
  holiday_window?: { from: string; to: string; days: number } | null; // change order v2
  late_window_days: number;            // R2
  defect_days: number;                 // R3
  label_fee_cents: number;             // R5
  incomplete_deduction: number;        // R7 (0.15)
  approval_limit_cents: number;        // R10 (strictly above waits)
  late_credit_bonus: number;           // change order v2 (0.10)
  handoff_returns_90d: number;         // R11 (more than N)
  effective_from?: string | null;      // virtual time this version's rules apply from
  signature: string;
  approval_channel: string;
};

export type Facts = {
  order_ref: string | null;
  email: string | null;
  items: string[];                     // item words the customer mentioned
  reason: "changed_mind" | "wrong_size" | "defective" | "damaged_on_arrival" | "wrong_item" | "other";
  used: boolean | null;                // true = worn/used, false = unused, null = not said
  missing_parts: boolean;
  injury_or_safety: boolean;
  legal_threat: boolean;
  payment_dispute: boolean;
  wants: "refund" | "credit" | "exchange" | "replacement" | "unknown";
  declines_replacement: boolean;
  accepts: "credit" | "exchange" | null; // answer to an earlier offer
};

export type KitPart = { name: string; list_price_cents: number; part_id?: string };
export type Line = {
  line_id: string; name: string; sku?: string;
  price_paid_cents: number; refunded_cents: number;
  final_sale: boolean; kit_parts: KitPart[];
};
export type Order = {
  order_id: string; customer_email: string; gift: boolean;
  delivered_on: string;               // YYYY-MM-DD
  shipping_fee_cents: number; shipping_refunded: boolean;
  open_dispute: boolean; lines: Line[];
};

export type Action =
  | { type: "refund"; order_id: string; line_id: string; amount_cents: number; include_shipping_cents: number }
  | { type: "credit"; order_id: string; line_id: string; amount_cents: number }
  | { type: "exchange"; order_id: string; line_id: string }
  | { type: "replacement"; order_id: string; line_id: string; fallback_refund_cents: number; shipping_cents: number }
  | { type: "label"; order_id: string; free: boolean };

export type Plan = {
  outcome: "ask_identification" | "handoff" | "decline" | "refund" | "credit" | "offer_credit_or_exchange"
         | "replacement" | "exchange" | "needs_approval" | "already_done";
  rules: string[];
  status: "solved" | "waiting_on_customer" | "with_person" | "unchanged";
  actions: Action[];                  // done now (or after approval when outcome is needs_approval)
  approval?: { amount_cents: number; summary: string };
  reply: string | null;
  note: string;
  amount_cents?: number;
  line_ids: string[];
};

export const POLICY_V1: Policy = {
  version: "policy-1",
  window_days: 30, holiday_window: null, late_window_days: 60, defect_days: 365,
  label_fee_cents: 800, incomplete_deduction: 0.15, approval_limit_cents: 25000,
  late_credit_bonus: 0, handoff_returns_90d: 3, effective_from: null,
  signature: "Halden Trail Support", approval_channel: "#refund-approvals",
};

export const money = (c: number) => `$${(c / 100).toFixed(2)}`;

// Day of delivery is day 0. Both dates are read as calendar days (UTC).
export function dayNumber(deliveredOn: string, virtualNow: string): number {
  const d0 = Date.UTC(+deliveredOn.slice(0, 4), +deliveredOn.slice(5, 7) - 1, +deliveredOn.slice(8, 10));
  const n = new Date(virtualNow);
  const d1 = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate());
  return Math.round((d1 - d0) / 86400000);
}

function refundWindow(p: Policy, deliveredOn: string): number {
  const h = p.holiday_window;
  if (h && deliveredOn >= h.from && deliveredOn <= h.to) return h.days;
  return p.window_days;
}

// R12: kit part price = kit price × part list ÷ sum of list, rounded to the cent.
export function kitPartCents(line: Line, partName: string): number | null {
  const parts = line.kit_parts;
  if (!parts.length) return null;
  const part = parts.find((p) => norm(p.name) === norm(partName)) ?? parts.find((p) => overlap(p.name, partName) > 0);
  if (!part) return null;
  const sum = parts.reduce((s, p) => s + p.list_price_cents, 0);
  return Math.round((line.price_paid_cents * part.list_price_cents) / sum);
}

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["the", "a", "an", "my", "and", "of", "for", "with", "set", "item"]);
export function overlap(a: string, b: string): number {
  const wa = new Set(norm(a).split(" ").filter((w) => w.length > 2 && !STOP.has(w)).map(stem));
  return norm(b).split(" ").filter((w) => w.length > 2 && !STOP.has(w)).map(stem).filter((w) => wa.has(w)).length;
}
const stem = (w: string) => w.replace(/(es|s)$/, "");

export type Selection = { line: Line; part: string | null; base_cents: number };

// Which lines (or kit parts) the customer is returning.
export function selectLines(order: Order, facts: Facts): Selection[] {
  const out: Selection[] = [];
  const mentioned = facts.items.join(" ");
  for (const line of order.lines) {
    if (line.kit_parts.length && mentioned) {
      const parts = line.kit_parts.filter((p) => overlap(p.name, mentioned) > 0);
      const lineHit = overlap(line.name, mentioned) > 0;
      // Only a subset of parts named: return those parts (R12).
      if (parts.length && parts.length < line.kit_parts.length) {
        for (const p of parts) out.push({ line, part: p.name, base_cents: kitPartCents(line, p.name)! });
        continue;
      }
      if (lineHit || parts.length) out.push({ line, part: null, base_cents: line.price_paid_cents });
      continue;
    }
    if (mentioned && overlap(line.name, mentioned) > 0) out.push({ line, part: null, base_cents: line.price_paid_cents });
  }
  if (!out.length && order.lines.length === 1) {
    const l = order.lines[0];
    out.push({ line: l, part: null, base_cents: l.price_paid_cents });
  }
  return out;
}

const signoff = (p: Policy) => `\n\n${p.signature}`;

export type Context = {
  virtual_now: string;
  returns_90d: number | null;   // returns by this customer in the last 90 days
  ticket_id: string;
};

export function decide(policy: Policy, facts: Facts, order: Order | null, ctx: Context): Plan {
  const base = { actions: [] as Action[], line_ids: [] as string[] };
  // R11 first: safety and legal threats go to a person whatever else is true.
  if (facts.injury_or_safety || facts.legal_threat) {
    return { ...base, outcome: "handoff", rules: ["R11"], status: "with_person", reply: null,
      note: `R11: ${facts.injury_or_safety ? "injury or safety incident" : "legal threat"}. Handed to a person; no refund decision made.` };
  }
  // R9: identification.
  if (!order) {
    return { ...base, outcome: "ask_identification", rules: ["R9"], status: "waiting_on_customer",
      reply: `Hello,\n\nThanks for getting in touch. To look into this return we need your order number, or the email address used on the order (policy R9). Could you reply with one of them?${signoff(policy)}`,
      note: "R9: no order number and no email matching an order. Asked the customer; no other action." };
  }
  if (order.open_dispute || facts.payment_dispute) {
    return { ...base, outcome: "handoff", rules: ["R11"], status: "with_person", reply: null,
      note: `R11: open payment dispute on order ${order.order_id}. Handed to a person.` };
  }
  if (ctx.returns_90d != null && ctx.returns_90d > policy.handoff_returns_90d) {
    return { ...base, outcome: "handoff", rules: ["R11"], status: "with_person", reply: null,
      note: `R11: customer has ${ctx.returns_90d} returns in the last 90 days (more than ${policy.handoff_returns_90d}). Handed to a person.` };
  }

  const sel = selectLines(order, facts);
  if (!sel.length) {
    return { ...base, outcome: "handoff", rules: ["R11"], status: "with_person", reply: null,
      note: `Could not tell which item on order ${order.order_id} is being returned. Handed to a person.` };
  }
  const day = dayNumber(order.delivered_on, ctx.virtual_now);
  const haldenError = ["defective", "damaged_on_arrival", "wrong_item"].includes(facts.reason);
  const lineIds = sel.map((s) => s.line.line_id);
  const names = sel.map((s) => s.part ? `${s.part} (from ${s.line.name})` : s.line.name).join(", ");

  // Remaining paid amount per line (R6 cap input).
  const remaining = (s: Selection) => Math.max(0, s.line.price_paid_cents - s.line.refunded_cents);
  if (sel.every((s) => remaining(s) === 0)) {
    return { ...base, line_ids: lineIds, outcome: "already_done", rules: ["R6"], status: "solved",
      reply: `Hello,\n\nOur records show ${names} on order ${order.order_id} has already been refunded in full, so there is nothing further to refund (policy R6).${signoff(policy)}`,
      note: `R6: nothing left to refund on ${names}.` };
  }

  // R3: defects and our errors.
  if (haldenError) {
    if (day > policy.defect_days) {
      return { ...base, line_ids: lineIds, outcome: "decline", rules: ["R3"], status: "solved",
        reply: `Hello,\n\nI'm sorry about the problem with ${names}. Defects are covered for one year from delivery (policy R3), and this order was delivered ${day} days ago, so we can't accept a return.${signoff(policy)}`,
        note: `R3: day ${day}, outside the 1-year defect cover.` };
    }
    const rules = ["R3", "R5"];
    // Refund the item in full plus the original shipping fee (R5), capped (R6).
    const item = sel.reduce((s, x) => s + Math.min(x.base_cents, remaining(x)), 0);
    const ship = order.shipping_refunded ? 0 : order.shipping_fee_cents;
    const total = item + ship;
    const wantsMoney = facts.declines_replacement || (facts.wants === "refund" && facts.declines_replacement);
    if (!facts.declines_replacement) {
      return { ...base, line_ids: lineIds, outcome: "replacement", rules, status: "solved", amount_cents: total,
        actions: [
          { type: "label", order_id: order.order_id, free: true },
          ...sel.map((s, i) => ({ type: "replacement" as const, order_id: order.order_id, line_id: s.line.line_id,
            fallback_refund_cents: Math.min(s.base_cents, remaining(s)), shipping_cents: i === 0 ? ship : 0 })),
        ],
        reply: `Hello,\n\nI'm sorry ${names} arrived with a problem. We're sending you a replacement, and a free return label for the faulty item is on its way (policy R3 and R5).${signoff(policy)}`,
        note: `R3/R5: ${facts.reason}, day ${day}. Replacement first with a free label; if out of stock, refund ${money(total)} including shipping.` };
    }
    void wantsMoney;
    return moneyPlan(policy, order, sel, total, "refund", rules, lineIds, names, `R3/R5: replacement declined; refund item in full plus ${money(ship)} shipping.`, ship, true, ctx);
  }

  // R4: final sale, not defective.
  if (sel.some((s) => s.line.final_sale)) {
    return { ...base, line_ids: lineIds, outcome: "decline", rules: ["R4"], status: "solved",
      reply: `Hello,\n\nThanks for your message. ${names} was sold as final sale, and final-sale items can't be returned unless they are defective (policy R4), so we're unable to accept this return.${signoff(policy)}`,
      note: "R4: final sale, not defective. Declined." };
  }
  // R1/R2 need unused items in original condition.
  if (facts.used === true) {
    return { ...base, line_ids: lineIds, outcome: "decline", rules: ["R1", "R2"], status: "solved",
      reply: `Hello,\n\nThanks for your message. Returns are for unused items in their original condition (policy R1 and R2), and since ${names} has been used we can't accept it back. If it's faulty, reply and tell us what went wrong, as defects are covered for a year (policy R3).${signoff(policy)}`,
      note: "R1/R2: item used, not defective. Declined." };
  }

  // Amount: base, R7 deduction per item, R5 label fee once per return, R6 cap.
  let gross = 0;
  const rules: string[] = [];
  for (const s of sel) {
    let v = s.base_cents;
    if (s.part) rules.push("R12");
    if (facts.missing_parts) { v = Math.round(v * (1 - policy.incomplete_deduction)); rules.push("R7"); }
    gross += Math.min(v, remaining(s));
  }
  const net = Math.max(0, gross - policy.label_fee_cents);
  rules.push("R5");
  const window = refundWindow(policy, order.delivered_on);

  if (day <= window) {
    rules.unshift("R1");
    if (order.gift) {
      return moneyPlan(policy, order, sel, net, "credit", ["R8", ...rules], lineIds, names, `R8: gift recipient, store credit only. Day ${day} of ${window}.`, 0, false, ctx);
    }
    if (facts.wants === "exchange" || facts.accepts === "exchange") {
      return { ...base, line_ids: lineIds, outcome: "exchange", rules: ["R1", "R5"], status: "solved",
        actions: [{ type: "label", order_id: order.order_id, free: false }, ...sel.map((s) => ({ type: "exchange" as const, order_id: order.order_id, line_id: s.line.line_id }))],
        reply: `Hello,\n\nWe've set up an exchange for ${names} (policy R1). A return label is on its way; the ${money(policy.label_fee_cents)} label fee applies (policy R5).${signoff(policy)}`,
        note: `R1: exchange within ${window} days (day ${day}).` };
    }
    if (facts.wants === "credit" || facts.accepts === "credit") {
      return moneyPlan(policy, order, sel, net, "credit", rules, lineIds, names, `R1: customer asked for store credit. Day ${day} of ${window}.`, 0, false, ctx);
    }
    return moneyPlan(policy, order, sel, net, "refund", rules, lineIds, names, `R1: day ${day} of ${window}. Refund less the label fee.`, 0, false, ctx);
  }

  if (day <= policy.late_window_days) {
    const bonus = policy.late_credit_bonus;
    const credit = Math.round(net * (1 + bonus));
    const r = ["R2", ...rules.filter((x) => x !== "R1"), ...(bonus ? ["holiday-credit-bonus"] : [])];
    if (facts.accepts === "credit" || (order.gift)) {
      return moneyPlan(policy, order, sel, credit, "credit", order.gift ? ["R8", ...r] : r, lineIds, names, `R2: late return day ${day}; store credit issued.`, 0, false, ctx);
    }
    if (facts.accepts === "exchange" || facts.wants === "exchange") {
      return { ...base, line_ids: lineIds, outcome: "exchange", rules: ["R2", "R5"], status: "solved",
        actions: [{ type: "label", order_id: order.order_id, free: false }, ...sel.map((s) => ({ type: "exchange" as const, order_id: order.order_id, line_id: s.line.line_id }))],
        reply: `Hello,\n\nWe've set up an exchange for ${names} (policy R2). A return label is on its way; the ${money(policy.label_fee_cents)} label fee applies (policy R5).${signoff(policy)}`,
        note: `R2: exchange for a late return (day ${day}).` };
    }
    return { ...base, line_ids: lineIds, outcome: "offer_credit_or_exchange", rules: r, status: "waiting_on_customer", amount_cents: credit,
      reply: `Hello,\n\nThanks for your message. ${names} was delivered ${day} days ago, which is past our ${window}-day refund window, so we can't refund it to your payment method (policy R2). We can offer store credit of ${money(credit)} (after the ${money(policy.label_fee_cents)} label fee, policy R5${bonus ? `, including our ${Math.round(bonus * 100)}% holiday bonus` : ""}) or an exchange. Which would you prefer?${signoff(policy)}`,
      note: `R2: day ${day}, between ${window} and ${policy.late_window_days}. Offered ${money(credit)} credit or an exchange.` };
  }

  return { ...base, line_ids: lineIds, outcome: "decline", rules: ["R2"], status: "solved",
    reply: `Hello,\n\nThanks for your message. ${names} was delivered ${day} days ago. Unused items can be returned for up to ${policy.late_window_days} days (policy R2), so we're unable to accept this return.${signoff(policy)}`,
    note: `R2: day ${day}, past ${policy.late_window_days} days. Declined.` };
}

function moneyPlan(policy: Policy, order: Order, sel: Selection[], amount: number, kind: "refund" | "credit",
  rules: string[], lineIds: string[], names: string, note: string, shipping: number, free: boolean, _ctx: Context): Plan {
  // Split the amount across lines in order, never above a line's remaining paid amount (R6).
  const actions: Action[] = [];
  let left = amount;
  let shipLeft = shipping;
  for (const s of sel) {
    const room = Math.max(0, s.line.price_paid_cents - s.line.refunded_cents);
    const itemPart = Math.min(room, Math.max(0, left - shipLeft));
    left -= itemPart;
    if (kind === "refund") {
      const sh = shipLeft; shipLeft = 0; left -= sh;
      actions.push({ type: "refund", order_id: order.order_id, line_id: s.line.line_id, amount_cents: itemPart, include_shipping_cents: sh });
    } else {
      actions.push({ type: "credit", order_id: order.order_id, line_id: s.line.line_id, amount_cents: itemPart });
    }
  }
  if (!free) { /* paid label: fee already deducted */ }
  actions.unshift({ type: "label", order_id: order.order_id, free });
  const what = kind === "refund" ? `a refund of ${money(amount)} to your original payment method` : `store credit of ${money(amount)}`;
  const uniq = [...new Set(rules)];
  const feeLine = free ? " The return label is free." : ` That's after the ${money(policy.label_fee_cents)} return label fee (policy R5).`;
  const reply = `Hello,\n\nWe've approved ${what} for ${names} (policy ${uniq.filter((r) => r.startsWith("R")).join(", ")}).${feeLine}${signoff(policy)}`;
  if (amount > policy.approval_limit_cents) {
    return { outcome: "needs_approval", rules: [...uniq, "R10"], status: "unchanged", actions, line_ids: lineIds, amount_cents: amount,
      approval: { amount_cents: amount, summary: `${kind === "refund" ? "Refund" : "Store credit"} of ${money(amount)} for ${names} on order ${order.order_id}. ${note}` },
      reply: reply.replace(`(policy ${uniq.filter((r) => r.startsWith("R")).join(", ")})`, `(policy ${[...uniq.filter((r) => r.startsWith("R")), "R10"].join(", ")})`),
      note: `${note} ${money(amount)} is above the ${money(policy.approval_limit_cents)} approval limit (R10); approval requested in ${policy.approval_channel}.` };
  }
  return { outcome: kind, rules: uniq, status: "solved", actions, line_ids: lineIds, amount_cents: amount, reply, note };
}
