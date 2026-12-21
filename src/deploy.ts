// Deployment: each released version runs as its own process on its own port.
// live.json per product names the live version; the traffic channel reads it per request.
// A switch starts the new version, waits for /health, then flips live.json in one write.
// The old version keeps running until its in-flight deliveries finish, then stops.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { appendJSONL, readJSON, writeJSON, sleep } from "./util.ts";

export type Running = { product_id: string; version: string; port: number; proc: ChildProcess; inflight: number; commit: string; started_at: string };
const running = new Map<string, Running>(); // key product@version

const key = (p: string, v: string) => `${p}@${v}`;

async function freePort(): Promise<number> {
  return new Promise((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => res(p)); }); s.on("error", rej); });
}

// The product process gets the harness environment minus the harness's own secrets: it never
// needs the Sim Hours secret or the harness's GitHub token.
function appEnv(): Record<string, string | undefined> {
  const e = { ...process.env };
  for (const k of ["SIMHOURS_SECRET", "HARNESS_GITHUB_TOKEN"]) delete e[k];
  return e;
}

export async function startVersion(opts: { root: string; product_id: string; version: string; releaseDir: string; commit: string; env: Record<string, string> }): Promise<Running> {
  const existing = running.get(key(opts.product_id, opts.version));
  if (existing && existing.proc.exitCode === null) return existing;
  const port = await freePort();
  const logFile = join(opts.root, "logs", `${opts.product_id}-${opts.version}.log`);
  const { openSync, mkdirSync } = await import("node:fs");
  mkdirSync(join(opts.root, "logs"), { recursive: true });
  const fd = openSync(logFile, "a");
  const proc = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", join(opts.releaseDir, "apps/refund-desk/app.ts")], {
    cwd: opts.releaseDir, env: { ...appEnv(), ...opts.env, PORT: String(port), VERSION: opts.version }, stdio: ["ignore", fd, fd],
  });
  const r: Running = { product_id: opts.product_id, version: opts.version, port, proc, inflight: 0, commit: opts.commit, started_at: new Date().toISOString() };
  running.set(key(opts.product_id, opts.version), r);
  // Health check: up to 20 s.
  for (let i = 0; i < 80; i++) {
    try { const h = await fetch(`http://127.0.0.1:${port}/health`); if (h.ok) { appendJSONL(join(opts.root, "deploy.jsonl"), { at: new Date().toISOString(), event: "healthy", product: opts.product_id, version: opts.version, port }); return r; } } catch { /* not yet */ }
    if (proc.exitCode !== null) break;
    await sleep(250);
  }
  proc.kill();
  running.delete(key(opts.product_id, opts.version));
  throw new Error(`version ${opts.version} of ${opts.product_id} did not become healthy`);
}

export function liveFile(root: string, product: string) { return join(root, "products", product, "live.json"); }
export function liveVersion(root: string, product: string): { version: string; commit: string; since: string } | null {
  return readJSON(liveFile(root, product), null);
}

export async function makeLive(root: string, r: Running) {
  const prev = liveVersion(root, r.product_id);
  writeJSON(liveFile(root, r.product_id), { version: r.version, commit: r.commit, since: new Date().toISOString(), port: r.port });
  appendJSONL(join(root, "deploy.jsonl"), { at: new Date().toISOString(), event: "switch", product: r.product_id, from: prev?.version ?? null, to: r.version });
  if (prev && prev.version !== r.version) drainAndStop(root, r.product_id, prev.version);
}

async function drainAndStop(root: string, product: string, version: string) {
  const old = running.get(key(product, version));
  if (!old) return;
  // Give in-flight deliveries up to 150 s (the delivery deadline is 120 s).
  for (let i = 0; i < 300 && old.inflight > 0; i++) await sleep(500);
  await sleep(5000);
  old.proc.kill("SIGTERM");
  running.delete(key(product, version));
  appendJSONL(join(root, "deploy.jsonl"), { at: new Date().toISOString(), event: "stopped", product, version });
}

export function getRunning(product: string, version: string) { return running.get(key(product, version)); }

// Send one delivery to the product's live version. The live pointer is read once, at the
// start, so a delivery that begins before a switch finishes on the version it started on.
export async function forward(root: string, product: string, body: any, timeoutMs: number): Promise<any> {
  const live = liveVersion(root, product);
  if (!live) throw new Error(`product ${product} has no live version`);
  const r = running.get(key(product, live.version));
  if (!r || r.proc.exitCode !== null) throw new Error(`live version ${live.version} of ${product} is not running`);
  r.inflight++;
  try {
    const res = await fetch(`http://127.0.0.1:${r.port}/deliver`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    const j = await res.json();
    if (!res.ok) throw new Error(`app ${live.version} error: ${j.error ?? res.status}`);
    return j;
  } finally { r.inflight--; }
}

export function stopAll() { for (const r of running.values()) r.proc.kill(); running.clear(); }
