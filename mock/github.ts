// A local stand-in for the GitHub REST API, for testing src/github.ts only. Repos are bare git
// repositories in a temp folder, so pushes really land. It records every call it gets.
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

export function startMockGitHub(port: number, login = "trp2-harness-bot") {
  const dir = mkdtempSync(join(tmpdir(), "gh-"));
  const repos: Record<string, any> = {};
  const issues: Record<string, any[]> = {};
  const calls: any[] = [];
  const http = createServer(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    const j = body ? JSON.parse(body) : null;
    const url = new URL(req.url!, "http://x");
    calls.push({ method: req.method, path: url.pathname, auth: req.headers.authorization ?? null, body: j });
    const send = (code: number, o: any) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (req.headers.authorization !== "Bearer test-harness-token") return send(401, { message: "Bad credentials" });
    let m: RegExpMatchArray | null;
    if (req.method === "GET" && url.pathname === "/user") return send(200, { login, type: "User", id: 1 });
    if (req.method === "GET" && (m = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)$/))) { const r = repos[`${m[1]}/${m[2]}`]; return r ? send(200, r) : send(404, { message: "Not Found" }); }
    if (req.method === "POST" && (url.pathname === "/user/repos" || /^\/orgs\/[^/]+\/repos$/.test(url.pathname))) {
      const owner = url.pathname === "/user/repos" ? login : url.pathname.split("/")[2];
      const full = `${owner}/${j.name}`; const bare = join(dir, `${j.name}.git`);
      execFileSync("git", ["init", "-q", "--bare", bare]);
      repos[full] = { full_name: full, html_url: `https://github.test/${full}`, clone_url: `file://${bare}`, private: j.private, bare }; issues[full] = [];
      return send(201, repos[full]);
    }
    if ((m = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues$/)) && req.method === "POST") { const list = issues[m[1]]; const n = list.length + 1; list.push({ number: n, title: j.title, body: j.body, labels: j.labels, state: "open", comments: [] }); return send(201, { number: n, html_url: `https://github.test/${m[1]}/issues/${n}` }); }
    if ((m = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/)) && req.method === "POST") { issues[m[1]][Number(m[2]) - 1].comments.push(j.body); return send(201, {}); }
    if ((m = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/)) && req.method === "PATCH") { Object.assign(issues[m[1]][Number(m[2]) - 1], j); return send(200, {}); }
    send(404, { message: "Not Found" });
  }).listen(port, "127.0.0.1");
  return { http, repos, issues, calls, url: `http://127.0.0.1:${port}` };
}
