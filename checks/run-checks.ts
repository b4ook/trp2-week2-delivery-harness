// The gate's examiner: runs every check against a refund desk build (passed as a path to its
// app.ts and a mold), each on a fresh mock world. Prints a JSON verdict; exit 1 on any failure.
// Every case also repeats its delivery and any approval event inside the case, so a repeat
// must change nothing. Money-moving cases are run CHECK_REPEAT times (default 3) from scratch,
// and pass only if every attempt passes.
import { resolve } from "node:path";
import { createServer } from "node:net";
import { readFileSync } from "node:fs";
import { startMockWorld } from "../mock/world.ts";
import { CASES } from "./halden-cases.ts";
import { runCase, pinMold, movesMoney } from "./lib.ts";

const repeat = Math.max(1, Number(process.env.CHECK_REPEAT ?? 3));
const appPath = resolve(process.argv[2] ?? "apps/refund-desk/app.ts");
const moldPath = resolve(process.argv[3] ?? "molds/halden-v2.json");
const only = process.env.CHECK_ONLY ? new Set(process.env.CHECK_ONLY.split(",")) : null;
const { RefundDesk } = await import(appPath);
const mold = pinMold(JSON.parse(readFileSync(moldPath, "utf8")));
const changed = mold.policies.length > 1;
const cases = CASES.filter((c) => (changed || c.policy === "v1") && (!only || only.has(c.id)));
const results: any[] = [];
// A port the OS says is free right now (fixed ports collided when several gates ran at once).
const freePort = () => new Promise<number>((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => ok(p)); }); });
for (const c of cases) {
  const attempts = movesMoney(c) ? repeat : 1;
  const runs = [];
  for (let i = 0; i < attempts; i++) {
    const w = startMockWorld(await freePort());
    await new Promise((ok) => (w.http.listening ? ok(null) : w.http.once("listening", ok)));
    try { runs.push(await runCase(RefundDesk, mold, w, c, i)); } finally { w.http.close(); }
  }
  const fails = runs.flatMap((r, i) => r.fails.map((f) => (attempts > 1 ? `attempt ${i + 1}: ${f}` : f)));
  results.push({ id: c.id, rules: c.rules, moves_money: movesMoney(c), attempts, pass: runs.every((r) => r.pass), fails, first: runs[0]?.first ?? null });
}
const passed = results.filter((r) => r.pass).length;
// Write, wait for the pipe to drain, then exit (open sockets would otherwise keep us alive).
process.stdout.write(JSON.stringify({ app: appPath, mold: moldPath, repeat, passed, total: results.length, results }, null, 2) + "\n", () => process.exit(passed === results.length ? 0 : 1));
