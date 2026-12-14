// Orders: discovery → build → test (gate) → deploy → live, and change orders with a
// blue-green switch. Each stage is written to the ledger.
import { execFileSync, execFile } from "node:child_process";
import { mkdirSync, cpSync, writeFileSync, symlinkSync, existsSync, rmSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { World } from "./world.ts";
import { appendJSONL, readJSON, writeJSON } from "./util.ts";
import { discover, buildRefundMold, parseChange } from "./discovery.ts";
import { modelFromGateway, modelFromEnv, setModelLog, type ModelConfig } from "./llm.ts";
import { startVersion, makeLive, liveVersion } from "./deploy.ts";
import type { Mold } from "../apps/refund-desk/app.ts";

const pexec = promisify(execFile);
export const HARNESS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
export const ROOT = process.env.SIMHOURS_WORKDIR ?? process.env.HARNESS_ROOT ?? join(HARNESS_DIR, "var");
const GIT_NAME = process.env.HARNESS_GIT_NAME ?? "trp2-delivery-harness";
const GIT_EMAIL = process.env.HARNESS_GIT_EMAIL ?? "harness@trp2.invalid";

export type OrderState = "queued" | "discovering" | "building" | "testing" | "deploying" | "live" | "failed";
export type OrderRec = {
  order_id: string; run_id: string; kind: "new_product" | "change"; product_id: string; client_name: string;
  request_text: string; virtual_now: string; state: OrderState; stage: string; note: string; release: any | null;
  created_at: string; updated_at: string;
};

const orderPath = (id: string) => join(ROOT, "orders", `${encodeURIComponent(id)}.json`);
const secretPath = (id: string) => join(ROOT, "secrets", `${encodeURIComponent(id)}.json`);
export const getOrder = (id: string): OrderRec | null => readJSON(orderPath(id), null);
function saveOrder(o: OrderRec) { o.updated_at = new Date().toISOString(); writeJSON(orderPath(o.order_id), o); }
function setState(o: OrderRec, state: OrderState, stage: string, note: string) { o.state = state; o.stage = stage; o.note = note; saveOrder(o); }

export function productRecord(pid: string): any { return readJSON(join(ROOT, "products", pid, "product.json"), null); }

function ledger(e: Record<string, any>) {
  appendJSONL(join(ROOT, "ledger", `${e.product}.jsonl`), { at: new Date().toISOString(), tokens_in: 0, tokens_out: 0, cost_usd: 0, model: null, ...e });
}
async function stage<T>(o: OrderRec, name: string, harness: string, model: string | null, fn: () => Promise<T>): Promise<T> {
  const t0 = Date.now();
  try {
    const r = await fn();
    ledger({ product: o.product_id, order_id: o.order_id, run_id: o.run_id, stage: name, harness, model, ms: Date.now() - t0, outcome: "ok", commit: (r as any)?.commit ?? null });
    return r;
  } catch (e: any) {
    ledger({ product: o.product_id, order_id: o.order_id, run_id: o.run_id, stage: name, harness, model, ms: Date.now() - t0, outcome: `failed: ${String(e?.message ?? e).slice(0, 300)}` });
    throw e;
  }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "client";

export function submitOrder(input: any): { accepted: boolean; product_id: string; message: string } {
  const existing = getOrder(input.order_id);
  if (existing) return { accepted: true, product_id: existing.product_id, message: `Order ${input.order_id} already received; state ${existing.state}.` };
  const kind = input.kind === "change" ? "change" : "new_product";
  const product_id = kind === "change" ? String(input.product_id) : `${slug(input.client_name ?? "client")}-${String(input.order_id).replace(/[^a-zA-Z0-9]/g, "").slice(-6).toLowerCase()}`;
  if (kind === "change" && !productRecord(product_id)) return { accepted: false, product_id, message: `Unknown product ${product_id}.` };
  const now = new Date().toISOString();
  const o: OrderRec = { order_id: String(input.order_id), run_id: String(input.run_id ?? ""), kind, product_id, client_name: String(input.client_name ?? ""), request_text: String(input.request_text ?? ""), virtual_now: String(input.virtual_now ?? ""), state: "queued", stage: "queued", note: "", release: null, created_at: now, updated_at: now };
  writeJSON(secretPath(o.order_id), { world: input.world ?? {}, model_gateway: input.model_gateway ?? null });
  saveOrder(o);
  appendJSONL(join(ROOT, "orders.jsonl"), { at: now, order_id: o.order_id, run_id: o.run_id, kind, product_id, client_name: o.client_name, virtual_now: o.virtual_now });
  (kind === "change" ? runChange(o) : runNew(o)).catch((e) => setState(o, "failed", o.stage, String(e?.message ?? e).slice(0, 500)));
  return { accepted: true, product_id, message: kind === "change" ? "Change order accepted; building it in the background." : "Order accepted; discovery has started." };
}

function modelFor(o: OrderRec): ModelConfig | null {
  const s = readJSON<any>(secretPath(o.order_id), {});
  return modelFromGateway(s.model_gateway) ?? modelFromEnv();
}

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", `user.name=${GIT_NAME}`, "-c", `user.email=${GIT_EMAIL}`, ...args], { cwd, encoding: "utf8" }).trim();
}

// The product's home: a git repo with the mold, the app code and issues.
function writeProduct(o: OrderRec, mold: Mold, prov: any, issueTitle: string, issueBody: string): { commit: string; repo: string; issue: number } {
  const repo = join(ROOT, "products", o.product_id, "repo");
  const fresh = !existsSync(join(repo, ".git"));
  mkdirSync(repo, { recursive: true });
  if (fresh) git(repo, "init", "-q", "-b", "main");
  // App code comes from the template in this harness; the mold is the source of behaviour.
  for (const f of readdirSync(join(HARNESS_DIR, "apps/refund-desk"))) cpSync(join(HARNESS_DIR, "apps/refund-desk", f), join(repo, "apps/refund-desk", f));
  for (const f of ["world.ts", "util.ts", "llm.ts"]) cpSync(join(HARNESS_DIR, "src", f), join(repo, "src", f));
  writeFileSync(join(repo, "package.json"), JSON.stringify({ name: o.product_id, private: true, type: "module", version: mold.version }, null, 2));
  writeFileSync(join(repo, "mold.json"), JSON.stringify(mold, null, 2));
  writeFileSync(join(repo, "PROVENANCE.json"), JSON.stringify(prov, null, 2));
  mkdirSync(join(repo, "issues"), { recursive: true });
  const n = readdirSync(join(repo, "issues")).length + 1;
  writeFileSync(join(repo, "issues", `${String(n).padStart(4, "0")}.md`), `# #${n} ${issueTitle}\n\nOrder: ${o.order_id}\nRun: ${o.run_id}\n\n${issueBody}\n`);
  writeFileSync(join(repo, "README.md"), `# ${o.client_name}: ${o.product_id}\n\nBuilt by the TRP2 delivery harness from mold.json. Do not edit by hand.\n`);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", `${mold.version}: ${issueTitle}\n\nIssue: #${n}\nOrder: ${o.order_id}\nRun: ${o.run_id}`);
  const commit = git(repo, "rev-parse", "HEAD");
  const remoteBase = process.env.SIMHOURS_GIT_REMOTE ?? process.env.PRODUCT_GIT_REMOTE_BASE;
  if (remoteBase) {
    const url = process.env.SIMHOURS_GIT_REMOTE ? remoteBase : `${remoteBase.replace(/\/$/, "")}/${o.product_id}.git`;
    try { git(repo, "push", "-q", url, `HEAD:refs/heads/${process.env.SIMHOURS_GIT_REMOTE ? o.product_id : "main"}`); } catch (e: any) { appendJSONL(join(ROOT, "errors.jsonl"), { at: new Date().toISOString(), where: "git push", error: String(e.message).slice(0, 300) }); }
  }
  return { commit, repo, issue: n };
}

function releaseDir(o: OrderRec, version: string, commit: string): string {
  const dir = join(ROOT, "releases", o.product_id, version);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync("sh", ["-c", `git -C '${join(ROOT, "products", o.product_id, "repo")}' archive ${commit} | tar -x -C '${dir}'`]);
  symlinkSync(join(HARNESS_DIR, "node_modules"), join(dir, "node_modules"));
  return dir;
}

// The gate: examiner checks run in a separate process against the release. Builders never read checks/.
async function gate(o: OrderRec, version: string, dir: string): Promise<{ passed: number; total: number; ok: boolean; file: string }> {
  const file = join(ROOT, "gate", `${o.product_id}-${version}.json`);
  let out = "";
  try { out = (await pexec(process.execPath, ["--experimental-strip-types", "--no-warnings", join(HARNESS_DIR, "checks/run-checks.ts"), join(dir, "apps/refund-desk/app.ts"), join(dir, "mold.json")], { cwd: HARNESS_DIR, timeout: 180000, maxBuffer: 10e6 })).stdout; }
  catch (e: any) { out = e.stdout ?? ""; }
  let r: any = {};
  try { r = JSON.parse(out); } catch { r = { passed: 0, total: 1, raw: out.slice(0, 2000) }; }
  const ok = r.total > 0 && r.passed === r.total;
  writeJSON(file, { at: new Date().toISOString(), product: o.product_id, version, order_id: o.order_id, ok, ...r });
  return { passed: r.passed, total: r.total, ok, file };
}

async function deploy(o: OrderRec, version: string, dir: string, commit: string) {
  const s = readJSON<any>(secretPath(o.order_id), {});
  const prod = productRecord(o.product_id);
  const world = s.world?.mcp_url ? s.world : prod.world;
  const gateway = s.model_gateway ?? prod.model_gateway ?? null;
  const r = await startVersion({ root: ROOT, product_id: o.product_id, version, releaseDir: dir, commit, env: {
    MOLD: join(dir, "mold.json"), STATE_DIR: join(ROOT, "products", o.product_id, "state"),
    WORLD_URL: world.mcp_url, APP_TOKEN: world.app_token, ...(gateway ? { MODEL_GATEWAY: JSON.stringify(gateway) } : {}),
  } });
  await makeLive(ROOT, r);
  return r;
}

async function runNew(o: OrderRec) {
  const s = readJSON<any>(secretPath(o.order_id), {});
  const model = modelFor(o);
  setModelLog(join(ROOT, "model-calls.jsonl"));
  const factory = new World(s.world.mcp_url, s.world.factory_token, join(ROOT, "world-calls.jsonl"), `factory ${o.order_id}`);
  writeJSON(join(ROOT, "products", o.product_id, "product.json"), { product_id: o.product_id, client_name: o.client_name, first_order: o.order_id, run_id: o.run_id, world: { mcp_url: s.world.mcp_url, app_token: s.world.app_token }, model_gateway: s.model_gateway ?? null, versions: [] });

  setState(o, "discovering", "analyse", "Asking the client's people questions.");
  const tools = await factory.listTools().catch(() => []);
  writeJSON(join(ROOT, "products", o.product_id, "world-tools.json"), tools);
  const { qa } = await stage(o, "analyse", "harness:discovery", model?.model ?? null, () => discover(factory, o.order_id, o.request_text, join(ROOT, "conversations", `${o.order_id}.jsonl`), model));

  setState(o, "building", "plan", `Writing the mold from ${qa.length} answers.`);
  const version = "1.0.0";
  const { mold, provenance } = await stage(o, "plan", "harness:mold-writer", null, async () => buildRefundMold(o.product_id, version, qa));
  const built = await stage(o, "implement", "harness:template-builder (refund-desk)", null, async () => writeProduct(o, mold, provenance, "Build the refund desk from the mold", `Request:\n\n> ${o.request_text.replace(/\n/g, "\n> ")}\n\nDefaults the harness chose (not confirmed by anyone):\n${Object.entries(mold.defaults).map(([k, v]) => `- ${k}: ${v}`).join("\n")}`));

  setState(o, "testing", "evaluate", "Running the examiner's checks.");
  const dir = releaseDir(o, version, built.commit);
  const g = await stage(o, "evaluate", "harness:examiner-checks", null, () => gate(o, version, dir));
  if (!g.ok) throw new Error(`gate failed: ${g.passed}/${g.total} checks passed (${g.file})`);

  setState(o, "deploying", "deploy", "Starting the released version.");
  await stage(o, "deploy", "harness:deploy", null, () => deploy(o, version, dir, built.commit));

  const release = { product_id: o.product_id, version, repo_url: process.env.PRODUCT_REPO_URL_BASE ? `${process.env.PRODUCT_REPO_URL_BASE.replace(/\/$/, "")}/${o.product_id}` : `local:products/${o.product_id}/repo`, commit_sha: built.commit, notes: `Refund desk from mold ${version}; gate ${g.passed}/${g.total} checks; ${Object.keys(mold.defaults).length} harness defaults marked in the mold.` };
  recordRelease(o, release);
  await stage(o, "release", "harness:world", null, () => factory.call("mark_build_complete", { order_id: o.order_id, release }));
  o.release = release; setState(o, "live", "live", `Version ${version} is live.`);
}

async function runChange(o: OrderRec) {
  const prod = productRecord(o.product_id);
  const s = readJSON<any>(secretPath(o.order_id), {});
  const model = modelFor(o);
  const wr = s.world?.mcp_url ? s.world : null;
  const factoryToken = wr?.factory_token ?? readJSON<any>(secretPath(prod.first_order), {}).world?.factory_token;
  const factory = new World(wr?.mcp_url ?? prod.world.mcp_url, factoryToken, join(ROOT, "world-calls.jsonl"), `factory ${o.order_id}`);
  const live = liveVersion(ROOT, o.product_id);
  if (!live) throw new Error("no live version to change");
  const repo = join(ROOT, "products", o.product_id, "repo");
  const current: Mold = readJSON(join(repo, "mold.json"), null as any);

  setState(o, "discovering", "analyse", "Reading the change order.");
  const last = current.policies[current.policies.length - 1].policy;
  const year = (o.virtual_now || new Date().toISOString()).slice(0, 4);
  const { policy, changes } = await stage(o, "analyse", "harness:change-reader", model?.model ?? null, () => parseChange(o.request_text, last, model, year));
  appendJSONL(join(ROOT, "conversations", `${o.order_id}.jsonl`), { order_id: o.order_id, kind: "change_request", text: o.request_text, read_as: changes });
  if (!changes.length) throw new Error("could not read any change from the order");

  setState(o, "building", "implement", `Changes: ${changes.join("; ")}`);
  const [maj, min] = current.version.split(".").map(Number);
  const version = `${maj}.${min + 1}.0`;
  policy.version = `policy-${current.policies.length + 1}`;
  policy.effective_from = o.virtual_now || null;
  const mold: Mold = { ...current, version, policies: [...current.policies, { effective_from: o.virtual_now || null, policy }] };
  const prov = { ...readJSON(join(repo, "PROVENANCE.json"), {}), [`change ${o.order_id}`]: { value: changes, source: `change order from the client at virtual ${o.virtual_now}` } };
  const built = await stage(o, "implement", "harness:template-builder (refund-desk)", null, async () => writeProduct(o, mold, prov, `Change order: ${changes.join("; ")}`, `Request:\n\n> ${o.request_text.replace(/\n/g, "\n> ")}\n\nRead as:\n${changes.map((c) => `- ${c}`).join("\n")}\n\nTickets opened from virtual ${o.virtual_now} follow ${policy.version}; earlier tickets keep their policy.`));

  setState(o, "testing", "evaluate", "Running the examiner's checks on the change.");
  const dir = releaseDir(o, version, built.commit);
  const g = await stage(o, "evaluate", "harness:examiner-checks", null, () => gate(o, version, dir));
  if (!g.ok) throw new Error(`gate failed on change: ${g.passed}/${g.total} (${g.file}); ${live.version} stays live`);

  setState(o, "deploying", "deploy", `Starting ${version} beside ${live.version}.`);
  await stage(o, "deploy", "harness:blue-green", null, () => deploy(o, version, dir, built.commit));
  const release = { product_id: o.product_id, version, repo_url: `local:products/${o.product_id}/repo`, commit_sha: built.commit, notes: `Change: ${changes.join("; ")}. Gate ${g.passed}/${g.total}.` };
  recordRelease(o, release);
  await stage(o, "release", "harness:world", null, () => factory.call("report_change_live", { order_id: o.order_id, version, commit_sha: built.commit }));
  o.release = release; setState(o, "live", "live", `Version ${version} is live; ${live.version} drained.`);
}

function recordRelease(o: OrderRec, release: any) {
  appendJSONL(join(ROOT, "releases.jsonl"), { at: new Date().toISOString(), run_id: o.run_id, order_id: o.order_id, ...release });
  const p = productRecord(o.product_id); p.versions.push({ version: release.version, commit: release.commit_sha, at: new Date().toISOString(), order_id: o.order_id });
  writeJSON(join(ROOT, "products", o.product_id, "product.json"), p);
}

// After a restart, bring each product's live version back up.
export async function recover() {
  const dir = join(ROOT, "products");
  if (!existsSync(dir)) return;
  for (const pid of readdirSync(dir)) {
    const live = liveVersion(ROOT, pid); const p = productRecord(pid);
    if (!live || !p) continue;
    const rel = join(ROOT, "releases", pid, live.version);
    const gateway = p.model_gateway;
    try {
      const r = await startVersion({ root: ROOT, product_id: pid, version: live.version, releaseDir: rel, commit: live.commit, env: { MOLD: join(rel, "mold.json"), STATE_DIR: join(ROOT, "products", pid, "state"), WORLD_URL: p.world.mcp_url, APP_TOKEN: p.world.app_token, ...(gateway ? { MODEL_GATEWAY: JSON.stringify(gateway) } : {}) } });
      await makeLive(ROOT, r);
    } catch (e: any) { appendJSONL(join(ROOT, "errors.jsonl"), { at: new Date().toISOString(), where: "recover", product: pid, error: String(e.message) }); }
  }
}
