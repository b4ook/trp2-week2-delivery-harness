// Product repositories on GitHub under the harness's own identity.
// The harness holds its own token (HARNESS_GITHUB_TOKEN): a GitHub App installation token or a
// machine user's token, never the trainee's. With it, each new product gets its own repository
// under HARNESS_GITHUB_OWNER, each stage's work gets an issue there, each commit names its issue,
// and the product's main branch is pushed with the same token. Without it, the harness keeps the
// product repository and its issues locally (products/<id>/repo, issues/*.md) and says so in the ledger.
import { execFileSync } from "node:child_process";

const API = (process.env.HARNESS_GITHUB_API ?? "https://api.github.com").replace(/\/$/, "");

export type Identity = { login: string; kind: "app" | "user"; id: number | null };
export type HostedRepo = { full_name: string; html_url: string; clone_url: string; created: boolean };

export function githubEnabled(): boolean { return !!process.env.HARNESS_GITHUB_TOKEN && !!process.env.HARNESS_GITHUB_OWNER; }

async function gh(method: string, path: string, body?: any): Promise<any> {
  const r = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${process.env.HARNESS_GITHUB_TOKEN}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "content-type": "application/json", "user-agent": "trp2-delivery-harness" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  const j = text ? JSON.parse(text) : null;
  if (!r.ok) { const e: any = new Error(`GitHub ${method} ${path}: ${r.status} ${j?.message ?? text.slice(0, 200)}`); e.status = r.status; throw e; }
  return j;
}

let who: Identity | null = null;
// Who the harness is on GitHub. An App installation token cannot call /user, so fall back to the app.
export async function identity(): Promise<Identity> {
  if (who) return who;
  try { const u = await gh("GET", "/user"); who = { login: u.login, kind: u.type === "Bot" ? "app" : "user", id: u.id ?? null }; }
  catch (e: any) {
    if (e.status !== 403 && e.status !== 401) throw e;
    who = { login: process.env.HARNESS_GITHUB_APP_SLUG ? `${process.env.HARNESS_GITHUB_APP_SLUG}[bot]` : "github-app[bot]", kind: "app", id: null };
  }
  return who;
}

// Create the product's repository (private) under the harness owner, or reuse it if it exists.
export async function ensureRepo(name: string, description: string): Promise<HostedRepo> {
  const owner = process.env.HARNESS_GITHUB_OWNER!;
  try { const r = await gh("GET", `/repos/${owner}/${name}`); return { full_name: r.full_name, html_url: r.html_url, clone_url: r.clone_url, created: false }; }
  catch (e: any) { if (e.status !== 404) throw e; }
  const me = await identity();
  const body = { name, description, private: true, auto_init: false, has_issues: true, has_wiki: false };
  const r = me.kind === "user" && me.login.toLowerCase() === owner.toLowerCase() ? await gh("POST", "/user/repos", body) : await gh("POST", `/orgs/${owner}/repos`, body);
  return { full_name: r.full_name, html_url: r.html_url, clone_url: r.clone_url, created: true };
}

export async function openIssue(fullName: string, title: string, body: string, labels: string[] = []): Promise<{ number: number; html_url: string }> {
  const r = await gh("POST", `/repos/${fullName}/issues`, { title, body, labels });
  return { number: r.number, html_url: r.html_url };
}

export async function closeIssue(fullName: string, n: number, comment: string) {
  await gh("POST", `/repos/${fullName}/issues/${n}/comments`, { body: comment });
  await gh("PATCH", `/repos/${fullName}/issues/${n}`, { state: "closed", state_reason: "completed" });
}

// Push the local product repo's main branch with the harness token (never written to disk).
export function pushMain(localRepo: string, cloneUrl: string) {
  const url = new URL(cloneUrl);
  const auth = Buffer.from(`x-access-token:${process.env.HARNESS_GITHUB_TOKEN}`).toString("base64");
  execFileSync("git", ["-c", `http.${url.origin}/.extraheader=AUTHORIZATION: basic ${auth}`, "push", "-q", cloneUrl, "HEAD:refs/heads/main"], { cwd: localRepo, stdio: ["ignore", "ignore", "pipe"] });
}
