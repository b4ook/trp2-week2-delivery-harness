// The harness, not the trainee, creates each product repository and its issues on GitHub, and
// every commit names its issue. Runs a whole local rehearsal (mock/sim.ts) against a mock GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn as require_spawn, execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startMockGitHub } from "../mock/github.ts";

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), "..");
test("rehearsal creates the product repo and issues under the harness identity", async () => {
  const port = 46000 + Math.floor(Math.random() * 900);
  const g = startMockGitHub(port);
  await new Promise((ok) => g.http.once("listening", ok));
  const r = await new Promise<{ status: number | null; out: string }>((ok) => {
    const p = require_spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", join(HARNESS, "mock/sim.ts")], { cwd: HARNESS, env: { ...process.env, HARNESS_GITHUB_API: g.url, HARNESS_GITHUB_TOKEN: "test-harness-token", HARNESS_GITHUB_OWNER: "trp2-harness-bot" } });
    let out = ""; p.stdout.on("data", (d: any) => (out += d)); p.stderr.on("data", (d: any) => (out += d)); p.on("close", (status: number) => ok({ status, out }));
  });
  g.http.close();
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.ok(!/FAIL/.test(r.out), r.out.slice(-2000));
  const names = Object.keys(g.repos);
  assert.equal(names.length, 1, `repos: ${names}`);
  const full = names[0];
  assert.ok(g.repos[full].private, "product repo is private");
  assert.ok(g.calls.every((c) => c.auth === "Bearer test-harness-token"), "every call used the harness token");
  const iss = g.issues[full];
  assert.equal(iss.length, 2, "one issue for the build, one for the change order");
  assert.ok(iss.every((i) => i.state === "closed"), "issues closed on release");
  const log = execFileSync("git", ["--git-dir", g.repos[full].bare, "log", "--format=%B%x00", "main"], { encoding: "utf8" }).split("\0").filter((x) => x.trim());
  assert.equal(log.length, 2);
  for (const [k, msg] of log.reverse().entries()) assert.match(msg, new RegExp(`Issue: ${full}#${k + 1}`));
  assert.ok(log.every((m) => /Built-by: trp2-harness-bot \(github user\)/.test(m)));
});
