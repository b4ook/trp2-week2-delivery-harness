// Two tickets that both need approval, delivered at the same time to one desk: both approvals
// must be kept and both refunds paid once approved (found by the elephant-goldfish review).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { startMockWorld } from "../mock/world.ts";
import { RefundDesk } from "../apps/refund-desk/app.ts";
import { pinMold } from "../checks/lib.ts";

const H = join(dirname(fileURLToPath(import.meta.url)), "..");
test("concurrent approvals are both kept and paid once", async () => {
  const mold = pinMold(JSON.parse(readFileSync(join(H, "molds/halden-v2.json"), "utf8")));
  const port = await new Promise<number>((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => ok(p)); }); });
  const w = startMockWorld(port);
  await new Promise((ok) => (w.http.listening ? ok(null) : w.http.once("listening", ok)));
  const state = mkdtempSync(join(tmpdir(), "race-"));
  const desk = new (RefundDesk as any)(mold, state, w.url, "app-token", null, "test");
  const mk = (id: string, t: string) => ({ product_id: "p", request_id: id, kind: "ticket.created", virtual_now: "2026-12-15T12:00:00Z", payload: { ticket_id: t } });
  await Promise.all([desk.deliver(mk("a", "T2")), desk.deliver(mk("b", "T12"))]);
  const asked = w.effects.filter((e: any) => e.t === "teamchat_request_approval").map((e: any) => e.approval_id);
  assert.equal(asked.length, 2);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(state, "approvals.json"), "utf8"))).sort(), [...asked].sort());
  // Each approval event twice at once: money must still move once per ticket.
  await Promise.all(asked.flatMap((id: string) => [0, 1].map((i) => desk.deliver({ product_id: "p", request_id: `d-${id}-${i}`, kind: "approval.decided", virtual_now: "2026-12-15T12:00:00Z", payload: { event_id: `ev-${id}`, approval_id: id, decision: "approved" } }))));
  const refunds = w.effects.filter((e: any) => e.t === "payments_refund").map((e: any) => e.amount).sort((a: number, b: number) => a - b);
  w.http.close();
  assert.deepEqual(refunds, [172, 412]);
});
