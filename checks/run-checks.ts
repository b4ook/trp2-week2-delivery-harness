// Runs the examiner checks against a refund desk build (passed as a path to its app.ts
// and a mold), with the mock world. Prints a JSON verdict; exit 1 on any failure.
// Money-moving checks run twice (a repeat of every delivery must change nothing).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { startMockWorld } from "../mock/world.ts";
import { CASES } from "./halden-cases.ts";

const repeat = Number(process.env.CHECK_REPEAT ?? 2);
const appPath = resolve(process.argv[2] ?? "apps/refund-desk/app.ts");
const moldPath = resolve(process.argv[3] ?? "molds/halden-v2.json");
const { RefundDesk } = await import(appPath);
const mold = JSON.parse(readFileSync(moldPath, "utf8"));
// The examiner pins when a later policy takes effect, so cases are dated against it.
const changed = mold.policies.length > 1;
if (changed) mold.policies[mold.policies.length - 1].effective_from = "2026-12-15T00:00:00Z";
const cases = CASES.filter((c) => changed || c.policy === "v1");
const port = 47000 + Math.floor(Math.random() * 1000);
const w = startMockWorld(port);
const results: any[] = [];
for (const c of cases) {
  w.effects.length = 0;
  const state = mkdtempSync(join(tmpdir(), "chk-"));
  const desk = new RefundDesk(mold, state, w.url, "app-token", null, "check");
  const d = { product_id: "p", request_id: `r-${c.id}`, kind: "ticket.created", virtual_now: c.now, payload: { ticket_id: c.ticket } };
  let err: string | null = null;
  let r1: any = null;
  try {
    r1 = await desk.deliver(d);
    // Approve if asked, twice (duplicate event), then repeat the original delivery under a new id.
    const ap = w.effects.find((e) => e.t === "teamchat_request_approval");
    if (ap) {
      for (let i = 0; i < 2; i++) await desk.deliver({ product_id: "p", request_id: `ap-${c.id}-${i}`, kind: "approval.decided", virtual_now: c.now, payload: { event_id: `ev-${c.id}`, approval_id: ap.approval_id, decision: "approved" } });
    }
    await desk.deliver({ ...d, request_id: `r-${c.id}-again` });
  } catch (e: any) { err = String(e.message ?? e); }
  const sum = (t: string) => +w.effects.filter((e) => e.t === t).reduce((s, e) => s + Number(e.amount ?? 0), 0).toFixed(2);
  const ap = w.effects.filter((e) => e.t === "teamchat_request_approval");
  const statusEff = w.effects.filter((e) => e.t === "helpdesk_set_status");
  const replies = w.effects.filter((e) => e.t === "helpdesk_reply").map((e) => e.body).join("\n");
  const fails: string[] = [];
  if (err) fails.push(`error: ${err}`);
  // Expected totals after approval (if any) and with repeats applied: must still be exact.
  const expRefund = c.refunds != null ? (c.approval ? c.approval : c.refunds) : null;
  if (expRefund != null && c.approval == null && sum("payments_refund") !== expRefund) fails.push(`refund ${sum("payments_refund")} != ${expRefund}`);
  if (c.approval != null && sum("payments_refund") + sum("payments_credit") !== c.approval) fails.push(`after approval moved ${sum("payments_refund") + sum("payments_credit")} != ${c.approval}`);
  if (c.credits != null && sum("payments_credit") !== c.credits) fails.push(`credit ${sum("payments_credit")} != ${c.credits}`);
  if (c.approval === null && ap.length) fails.push("approval requested but none expected");
  if (c.approval != null && (ap.length !== 1 || ap[0].amount !== c.approval)) fails.push(`approval ${JSON.stringify(ap.map((a) => a.amount))} != [${c.approval}]`);
  if (c.noMoney && w.effects.some((e) => ["payments_refund", "payments_credit", "payments_exchange"].includes(e.t))) fails.push("money moved");
  if (c.replacement && !w.effects.some((e) => e.t === "payments_replacement")) fails.push("no replacement");
  const finalStatus = statusEff.length ? statusEff[statusEff.length - 1].status : null;
  const wantStatus = c.approval != null ? "solved" : c.status;
  if (wantStatus !== undefined && finalStatus !== wantStatus) fails.push(`status ${finalStatus} != ${wantStatus}`);
  for (const s of c.replyIncludes ?? []) if (!replies.includes(s)) fails.push(`reply lacks "${s}"`);
  if (w.effects.filter((e) => e.t === "payments_refund").length > new Set(w.effects.filter((e) => e.t === "payments_refund").map((e) => e.idempotency_key)).size) fails.push("duplicate refund");
  results.push({ id: c.id, rules: c.rules, pass: !fails.length, fails, first: r1?.summary });
}
w.http.close();
const passed = results.filter((r) => r.pass).length;
console.log(JSON.stringify({ app: appPath, mold: moldPath, passed, total: results.length, results }, null, 2));
process.exit(passed === results.length ? 0 : 1);
