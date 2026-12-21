// Runs one examiner case (by id) against a refund desk build on a fresh mock world and prints
// the verdict as JSON. Used by the promptfoo provider (checks/promptfoo/provider.mjs).
// Usage: node --experimental-strip-types checks/case-cli.ts <app.ts> <mold.json> <case-id> [attempt]
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { startMockWorld } from "../mock/world.ts";
import { CASES } from "./halden-cases.ts";
import { runCase, pinMold } from "./lib.ts";

const [appArg, moldArg, id, attempt = "0"] = process.argv.slice(2);
const c = CASES.find((x) => x.id === id);
if (!c) { process.stdout.write(JSON.stringify({ id, pass: false, fails: [`unknown case ${id}`] }) + "\n", () => process.exit(2)); }
else if (c.policy === "v2" && JSON.parse(readFileSync(resolve(moldArg), "utf8")).policies.length < 2) {
  // A change-order case does not apply to a build that has no change yet (the gate's runner skips it too).
  process.stdout.write(JSON.stringify({ id: c.id, rules: c.rules, pass: true, skipped: "no change order in this build", fails: [] }) + "\n", () => process.exit(0));
} else {
  const { RefundDesk } = await import(resolve(appArg));
  const mold = pinMold(JSON.parse(readFileSync(resolve(moldArg), "utf8")));
  const port = await new Promise<number>((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => ok(p)); }); });
  const w = startMockWorld(port);
  await new Promise((ok) => (w.http.listening ? ok(null) : w.http.once("listening", ok)));
  const r = await runCase(RefundDesk, mold, w, c, Number(attempt));
  w.http.close();
  const sum = (t: string) => +r.effects.filter((e) => e.t === t).reduce((s, e) => s + Number(e.amount ?? 0), 0).toFixed(2);
  const out = { id: r.id, rules: r.rules, pass: r.pass, fails: r.fails, first: r.first, refunded: sum("payments_refund"), credited: sum("payments_credit"), approvals: r.effects.filter((e) => e.t === "teamchat_request_approval").map((e) => e.amount) };
  process.stdout.write(JSON.stringify(out) + "\n", () => process.exit(r.pass ? 0 : 1));
}
