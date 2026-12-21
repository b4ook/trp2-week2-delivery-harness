// Planted bugs: each mutant is the refund desk with one bug written in. The gate's checks
// run against each mutant; a mutant is caught when at least one check fails. The record
// (gate/mutations.json) shows which planted bugs the checks caught and which they missed.
// Usage: npm run mutate [-- out.json]
import { mkdtempSync, cpSync, readFileSync, writeFileSync, mkdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), "..");
type Mutant = { id: string; rule: string; file: string; from: string; to: string; what: string };
const M: Mutant[] = [
  { id: "M0", rule: "control", file: "policy.ts", from: "", to: "", what: "no bug planted (control: every check must pass)" },
  { id: "M1", rule: "R10", file: "policy.ts", from: "if (amount > policy.approval_limit_cents) {", to: "if (amount > policy.approval_limit_cents * 2) {", what: "approval limit doubled" },
  { id: "M2", rule: "R10", file: "policy.ts", from: "if (amount > policy.approval_limit_cents) {", to: "if (amount >= policy.approval_limit_cents + 1e9) {", what: "approval never asked" },
  { id: "M3", rule: "R5", file: "policy.ts", from: "const net = Math.max(0, gross - policy.label_fee_cents);", to: "const net = Math.max(0, gross);", what: "label fee not taken" },
  { id: "M4", rule: "R1", file: "policy.ts", from: "if (day <= window) {", to: "if (day < window - 5) {", what: "refund window five days short" },
  { id: "M5", rule: "R11", file: "policy.ts", from: "ctx.returns_90d > policy.handoff_returns_90d", to: "ctx.returns_90d > policy.handoff_returns_90d + 10", what: "frequent returner not handed over" },
  { id: "M6", rule: "R7", file: "policy.ts", from: "v = Math.round(v * (1 - policy.incomplete_deduction));", to: "v = Math.round(v);", what: "missing-parts deduction skipped" },
  { id: "M7", rule: "change: credit bonus", file: "policy.ts", from: "const credit = Math.round(net * (1 + bonus));", to: "const credit = Math.round(net);", what: "holiday credit bonus dropped" },
  { id: "M8", rule: "R6", file: "policy.ts", from: "gross += Math.min(v, remaining(s));", to: "gross += v;", what: "refund not capped at what is left on the line" },
  { id: "M9", rule: "exactly once", file: "app.ts", from: "idempotency_key: `refund:${orderId}:${lineId}` };", to: "idempotency_key: `refund:${orderId}:${lineId}:${Date.now()}:${Math.random()}` };", what: "refund idempotency key not stable" },
  { id: "M10", rule: "R3", file: "policy.ts", from: "if (day > policy.defect_days) {", to: "if (day > 10) {", what: "defect window cut to 10 days" },
];

const out = process.argv[2] ?? join(HARNESS, "gate", "mutations.json");
const results: any[] = [];
for (const m of M) {
  const dir = mkdtempSync(join(tmpdir(), `mut-${m.id}-`));
  cpSync(join(HARNESS, "apps"), join(dir, "apps"), { recursive: true });
  cpSync(join(HARNESS, "src"), join(dir, "src"), { recursive: true });
  symlinkSync(join(HARNESS, "node_modules"), join(dir, "node_modules"));
  const f = join(dir, "apps/refund-desk", m.file);
  const src = readFileSync(f, "utf8");
  if (m.from && !src.includes(m.from)) { results.push({ ...m, applied: false, caught: null, failed_checks: [] }); continue; }
  if (m.from) writeFileSync(f, src.replace(m.from, m.to));
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(HARNESS, "checks/run-checks.ts"), join(dir, "apps/refund-desk/app.ts"), join(HARNESS, "molds/halden-v2.json")], { cwd: HARNESS, encoding: "utf8", env: { ...process.env, CHECK_REPEAT: process.env.CHECK_REPEAT ?? "3" }, maxBuffer: 20e6 });
  let v: any = {};
  try { v = JSON.parse(r.stdout); } catch { v = { results: [], raw: (r.stdout + r.stderr).slice(0, 500) }; }
  const failed = (v.results ?? []).filter((x: any) => !x.pass).map((x: any) => x.id);
  const broke = r.status !== 0 && !failed.length;
  results.push({ id: m.id, rule: m.rule, file: `apps/refund-desk/${m.file}`, what: m.what, applied: true, caught: r.status !== 0, failed_checks: failed, ...(broke ? { exit: r.status, signal: r.signal, stderr: String(r.stderr).slice(-600), error: r.error ? String(r.error) : undefined } : {}) });
  console.error(`${m.id} ${m.what}: ${r.status !== 0 ? "caught by " + failed.join(",") : "MISSED"}`);
}
const control = results.find((r) => r.id === "M0");
const planted = results.filter((r) => r.id !== "M0");
const caught = planted.filter((r) => r.caught).length;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), checks: "checks/run-checks.ts + checks/halden-cases.ts", mold: "molds/halden-v2.json", repeat: Number(process.env.CHECK_REPEAT ?? 3), control_passed: control ? !control.caught : null, caught, total: planted.length, mutants: results }, null, 2) + "\n");
console.error(`control ${control && !control.caught ? "passed" : "FAILED"}; ${caught}/${planted.length} planted bugs caught -> ${out}`);
