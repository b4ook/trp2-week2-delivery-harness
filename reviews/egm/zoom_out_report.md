# Goldfish review: DESIGN.md (Zoom Out + Inventive Catalyst, REVIEW mode)

Target: `/home/claude/trp2-week2-delivery-harness/DESIGN.md` (116 lines, untracked in git: `git status` shows `?? DESIGN.md`).
Baseline read: `src/`, `checks/`, `mock/`, `scripts/`, `apps/refund-desk/`, `README.md`, `RELEASES.md`, `RESULTS.md`, `Dockerfile`, `package.json`, the exported `ledger/`, `deliveries/`, `molds/`, `gate/` records, and the assignment brief.

## 0. Context sufficiency

Passes. The opening paragraph states the objective (order → discovery → mold → build → gate → deploy → live traffic → change orders without stopping traffic). Every heading the brief asks for is present: front door, discovery and the mold, stages and routing, where the checks live, deployment and the traffic channel, how a change goes live. Product repositories and issues have their own section.

One prerequisite fails: the document hands every limit to `CLAIMS.md` ("Known gaps are numbered in CLAIMS.md"; G1–G7), and **there is no CLAIMS.md in the repository**. See B1.

---

## Part 1: Zoom Out (Skeptical Architect)

### Blockers

**B1. CLAIMS.md is missing, and DESIGN.md depends on it**
- Severity: Blocker
- Affected scope: opening paragraph ("Known gaps are numbered in CLAIMS.md") and every `(G1)`–`(G7)` reference in "Front door", "Discovery and the mold", "Stages and routing", "Product repositories and issues", "Checks and the gate", "Restarts".
- Rationale: The brief requires `CLAIMS.md`. DESIGN.md uses it to explain every limit, so seven claims point at nothing. RESULTS.md also cites "see CLAIMS.md" twice. DESIGN.md itself is not committed.

**B2. "How a change goes live" describes an order of events that the code and the ledger contradict**
- Severity: Blocker
- Affected scope: "How a change goes live": "The old process stops only when its in-flight count is zero (or after 150 s) plus 5 s, then the harness calls `report_change_live`."
- Rationale: `makeLive()` in `src/deploy.ts` calls `drainAndStop()` without `await`, so `runChange()` goes straight on to `report_change_live`. The exported ledger (`ledger/rehearsal-mock-2026-12-21/halden-trail-ord1.jsonl`) shows the ord-2 `deploy` at 12:59:53.305Z and `release` at 12:59:53.318Z, 13 ms apart, not ≥5 s. The issue-close text ``"Live as ${version} …; ${live.version} drained."`` is therefore written before the drain happens. Either the document or the code is wrong, and the brief grades this section directly. Pick one behaviour and state it. The simple fix is to report the change live at the switch (the new version is live then) and drop "drained" from the comment.

**B3. The brief's identity requirement is unmet and unevidenced**
- Severity: Blocker (against the brief)
- Affected scope: "Product repositories and issues": "No product repository has been created on real GitHub yet (G5)."
- Rationale: The brief says "The harness creates each product repository and its issues under its own identity." Every recorded ledger `implement` entry has `built_by: "trp2-delivery-harness (local)"`. The only evidence is a mock (`test/github.test.ts` against `mock/github.ts`). The section is well written, but the design describes a capability that has never run. One real run with `HARNESS_GITHUB_TOKEN`/`HARNESS_GITHUB_OWNER` set closes this. Until then, the section should lead with that fact, not end with it.

### Major

**M1. "The builders never get them" is true only because no builder exists**
- Severity: Major
- Affected scope: "Checks and the gate", first paragraph; "Stages and routing" ("no coding agent writes product code (G3)").
- Rationale: The implement stage is harness code in the same process that has `checks/` on disk. The isolation is a copy list (`apps/refund-desk/` plus three `src/` files), not an access boundary. Today the claim is trivially true. It says nothing about the case the brief cares about, where a coding agent builds. Worse, the gate runs the build under test inside the examiner process: `checks/run-checks.ts` does `await import(appPath)` and then prints the verdict JSON to stdout, which `gate()` parses. An agent-written `app.ts` can write a passing verdict to stdout and `process.exit(0)` at import time. The section should either state the enforcement boundary that would hold for an agent builder (a separate workdir or container without `checks/`, and the examiner driving the build from outside), or say plainly that today the property is not tested.

**M2. The gate tests a different artifact from the one deployed**
- Severity: Major
- Affected scope: "Checks and the gate" ("runs `checks/run-checks.ts` … against the release's `app.ts` and `mold.json`"); "Stages and routing" ("No stage calls a model in the recorded runs").
- Rationale: The examiner calls `new RefundDesk(mold, state, w.url, "app-token", null, "check")`, which uses the class directly with `model = null`. It never starts the HTTP process, never exercises `/deliver`, the per-ticket `chains` serialisation or env wiring, and never runs the model path. `deploy()` passes `MODEL_GATEWAY`, and the child inherits `OPENROUTER_API_KEY`. So with a gateway, the live product reads customer text through `extractFacts(..., model)` ("model+heuristic"), a path the gate never ran. "No stage calls a model" is framed at stage level. The product's runtime model calls go to `products/<id>/state/model-calls.jsonl`, not to the ledger, so RESULTS.md's "$0.0000 per delivery" covers only runs with no gateway.

**M3. The gate never checks the change order's effective date**
- Severity: Major
- Affected scope: "How a change goes live": "with the new policy appended to the mold and dated from the order's `virtual_now`, so earlier tickets keep their policy. The gate runs on it."
- Rationale: `pinMold()` in `checks/lib.ts` overwrites the last policy's `effective_from` with `"2026-12-15T00:00:00Z"` before any case runs. A wrong or `null` `effective_from` (the code sets `o.virtual_now || null`) passes the gate. The sim's change order uses `virtual_now: "2026-12-15T00:00:00Z"`, the same value as the pin, which hides the gap in both rehearsals. "The gate runs on it" implies the dating is gated, and it is not.

**M4. Provenance is keyword matching against the template's expected values, not extraction**
- Severity: Major
- Affected scope: "Discovery and the mold": "`buildRefundMold` turns the answers into a mold … Each field records its source …: the person and answer it came from, or `DEFAULT:`".
- Rationale: In `src/discovery.ts`, only `window_days`, `approval_limit_cents` and `label_fee_cents` are parsed from answers. `late_window_days` (60), `defect_days` (365), `incomplete_deduction` (0.15), `handoff_returns_90d` (3), `signature` and `approval_channel` are constants whatever anyone says. `conf()` marks a field "stated by X" when any answer matches the template's literal (`/\$250|250/`, `/\b60\b/`, `/label fee/`), not the value used. Two consequences follow. A person who says "within 45 days" gets `window_days: 45` marked `DEFAULT`. Any answer containing "250" marks the approval limit as stated. The rehearsal provenance has 10 of 10 fields "stated by" and zero defaults, which is what keyword matching against a mock that recites the brief produces. The design should describe this as "template defaults, confirmed by keyword match where an answer mentions them", or the mold-writer should record the matched value and answer text.

**M5. Mutation testing measures bugs that no stage can introduce**
- Severity: Major
- Affected scope: "Checks and the gate", third paragraph (6/10 → 10/10).
- Rationale: The implement stage copies the same `apps/refund-desk/` template every time. The only input that varies per build is `mold.json` (from discovery or the change reader). All ten mutants in `scripts/mutate.ts` edit `policy.ts` or `app.ts`, and none perturbs the mold. So 10/10 says the checks would catch template regressions, which a coding agent does not produce today. It says nothing about the failure the pipeline can actually have: a misread answer or change order. The checks hard-code Halden's expected figures (`checks/halden-cases.ts`), so they would catch a wrong mold. Adding mold mutants (window ±1, limit changed, bonus dropped, `effective_from` shifted) costs a few lines in `mutate.ts` and measures the real risk. Until a coding agent builds, the design should say the gate is an answer key for the mold.

**M6. The promptfoo examiner duplicates the gate and breaks in the shipped container**
- Severity: Major (YAGNI and a deployment defect)
- Affected scope: "Checks and the gate", second paragraph: "promptfoo runs the same 17 cases … With `GATE_PROMPTFOO=1` the gate requires it too".
- Rationale: The setup is the same 17 cases, the same `runCase()` (through `case-cli.ts`) and the same mock world, with "No model … involved". It adds no independent evidence, and it runs only after the first runner has passed. In the rehearsal, it moved `evaluate` from 3.57 s to 54.16 s (RESULTS.md). `promptfoo` is a `devDependency`, and the `Dockerfile` runs `npm ci --omit=dev`, so in the container `GATE_PROMPTFOO=1` finds no binary. `stats` is then `null`, `ok` becomes `false`, and every release fails the gate. Use one runner. If promptfoo's report format is the reason for keeping it, make it the only runner and drop `run-checks.ts`. If not, drop promptfoo.

**M7. Blue and green share one state directory, and the switch-over claim is not evidenced**
- Severity: Major
- Affected scope: "Deployment and the traffic channel" ("Inside the app, side effects carry idempotency keys"); "How a change goes live" ("A delivery that read `live.json` before the switch finishes on the old version").
- Rationale: Both versions get `STATE_DIR: ROOT/products/<id>/state`. `approvals.json` and `events.json` are load-modify-save with no lock, and the per-ticket `chains` map lives inside each process. During the overlap, a ticket on the old version and its `approval.decided` on the new version can each write `approvals.json` and lose the other's write. The approved event then answers "No pending approval …; nothing to do", and no refund is made. Idempotency keys protect the world's side effects, not this local state. On evidence: in the rehearsal, the last 1.0.0 delivery is at 12:59:52.238Z and the switch is at 12:59:53.305Z, so no delivery was in flight across the switch. "Both rehearsals show deliveries served by 1.0.0 before the switch and by 1.1.0 after" shows sequencing, not a live hand-over.

**M8. The front door's retry contradicts "reading `live.json` once"**
- Severity: Major
- Affected scope: "Deployment and the traffic channel": "forwards the delivery to the live version's process, reading `live.json` once at the start".
- Rationale: `deliver()` in `src/frontdoor.ts` calls `forward()` up to twice. Each call re-reads `live.json`. A retry after a timeout can go to the other version while the first attempt is still running there. That is a second, concurrent execution of the same delivery, guarded only by the app's idempotency keys and the shared state in M7. The document does not mention the retry. Either remove it (the world re-sends anyway, and the dedup map answers repeats) or document it with the version pinned for the retry.

**M9. The product process inherits all of the harness's secrets**
- Severity: Major (credential scope anti-pattern)
- Affected scope: "Product repositories and issues" (the harness's "own GitHub identity"); "Deployment and the traffic channel".
- Rationale: `startVersion()` spawns the product with `env: { ...process.env, ...opts.env }`. So the refund desk, which processes untrusted customer text (the `INJ` case exists for this reason) and may call a model with it, can read `HARNESS_GITHUB_TOKEN`, `SIMHOURS_SECRET` and `OPENROUTER_API_KEY`. The harness also writes each order's `factory_token`/`app_token` in plaintext under `ROOT/secrets/`, which the product can reach from its `STATE_DIR` under the same root. The identity section's separation holds at the API level but not at the process level. Pass an allowlisted env (`MOLD`, `STATE_DIR`, `WORLD_URL`, `APP_TOKEN`, `MODEL_GATEWAY`, `PORT`, `VERSION`).

**M10. The product repository cannot run on its own**
- Severity: Major
- Affected scope: "Checks and the gate" ("the release directory is a `git archive` of that repository"); "Product repositories and issues".
- Rationale: The product's `package.json` is `{ name, private, type, version }` with no dependencies. `app.ts` imports `../../src/world.ts`, which needs `@modelcontextprotocol/sdk`. `releaseDir()` makes the release runnable by symlinking the harness's `node_modules`. A product repository pushed to GitHub (B3) cannot be cloned and started by anyone else, and deployment is coupled to the harness's install. A `dependencies` entry and a `start` script in the generated `package.json` fix this.

**M11. Front door reachability is left open**
- Severity: Major
- Affected scope: "Front door": "Transport limit: the front door needs an https address … this harness has no relay client yet."
- Rationale: Every later section assumes Sim Hours can reach `POST /mcp`. DESIGN says there is no route. README offers two (Caddy on a VPS, or `cloudflared tunnel`). The design should commit to one route and say which one the final run used. Otherwise it describes a harness that has not taken an order from Sim Hours. This finding does not ask for a relay client: a tunnel needs no new code (YAGNI).

**M12. Routing: the "why" column gives no reasons, and the registered model is a placeholder**
- Severity: Major (against the brief: "how each is routed and why")
- Affected scope: "Stages and routing" table and the paragraph after it.
- Rationale: Three of the six rows explain where something happens, not why it is routed that way: evaluate gives "Kept out of the builders' reach", deploy gives "Process per version", release gives "world call". `describe` registers `harnesses: ["template-builder (refund-desk)", "examiner-checks", "blue-green deploy"]` and `models: [process.env.HARNESS_MODEL ?? "gateway default"]`. That model entry is a string, not a model, and README does not list the registered harnesses or models, which the brief requires. With "Routing is fixed per stage" and no router (G4), the honest answer is one line per stage: "code, because the output is deterministic data", or "model X, because …". Say that, and list the registry as `describe` returns it.

**M13. An order interrupted by a restart never reaches a final state**
- Severity: Major
- Affected scope: "Restarts": "An order in progress when the harness stops is not resumed (G7)."
- Rationale: `recover()` restarts the live versions only. An order record left in `discovering`, `building`, `testing` or `deploying` keeps that state, and `order_status` reports it forever. Sim Hours polls for a state that will never come. Marking such orders `failed` at start-up, with a note, takes a few lines and gives an answer the caller can act on. Full resumption is not needed (YAGNI).

### Over-engineering and reuse (YAGNI, Leverage Existing)

**Y1. Three push paths, none run against a real remote**
- Severity: Major
- Affected scope: "Product repositories and issues".
- Rationale: `writeProduct()` has (a) GitHub App or user token with `/orgs/{owner}/repos` versus `/user/repos`, and `/user` falling back to `HARNESS_GITHUB_APP_SLUG[bot]`; (b) `SIMHOURS_GIT_REMOTE` with a branch named after the product; (c) `PRODUCT_GIT_REMOTE_BASE` with `main`. `PRODUCT_REPO_URL_BASE` overrides `repo_url` in `runNew()` but not in `runChange()`, so the two releases of one product can report different repository addresses. The brief needs one path: the harness identity on GitHub. Keep (a), choose App or machine user, and delete (b), (c) and the URL override. README also omits `HARNESS_GITHUB_TOKEN`/`HARNESS_GITHUB_OWNER` from its variable table.

**Y2. Small duplication**
- Severity: Nit
- Rationale: `freePort` is written three times (`src/deploy.ts`, `checks/run-checks.ts`, `checks/case-cli.ts`). The checks should not import from `src/` (keeping the examiner independent is a reasonable boundary), so one copy in `checks/lib.ts` is enough on that side.

### Nits

- **N1. The record paths in the document do not match the repository.** DESIGN names `gate/<product>-<version>.json`, `conversations/<order>.jsonl`, `ledger/<product>.jsonl` and `deliveries/<run>.jsonl`, all under the harness root. The committed records are under per-run folders (`gate/rehearsal-mock-2026-12-21/…`, `conversations/rehearsal-mock-2026-12-21/ord-1.jsonl`) exported by `scripts/records.ts`. One sentence saying "the root layout; committed copies are exported per run by `npm run records:export`" fixes this.
- **N2. Inconsistent timing numbers.** The code comment says the drain covers "the delivery deadline is 120 s", but the front door's `DELIVER_TIMEOUT_MS` defaults to 55 000. The 20 s health-check limit is not stated anywhere. Give one deadline and derive the drain from it.
- **N3. Detail at the wrong altitude.** The HMAC header format (`t=<unix>,v1=…`) and internal function names (`buildRefundMold`, `parseChange`, `gate()`, `recover()`) are implementation detail. The header format belongs in README, which already explains registration. Naming files is fine; naming functions is not needed.
- **N4. README is stale against DESIGN.** "Known gaps (Wednesday)" says mutation testing and an examiner "come before Friday", but both exist. "Credits" names only the MCP SDK, while `promptfoo` (MIT) and `zod` are also dependencies. "Stage routing is planned for Friday" contradicts DESIGN's "no routing change has been made". The README variable table lacks `GATE_PROMPTFOO`, `CHECK_REPEAT` and the GitHub variables. The brief grades README on credits and on the registered harnesses and models.
- **N5. Undocumented discovery cap and follow-up.** `discover()` caps at 24 questions and asks one model follow-up per person when a model is present. DESIGN says "The questions are fixed per role; they do not change with earlier answers (G2)", which is only true without a model.

### Root-problem and alignment verdict

The architecture is appropriately small: a fixed pipeline, a template with data, one process per version, and a file pointer for the live version. It fits a one-client, one-week harness. The design's real weakness is not complexity. It is that several sentences describe guarantees the code does not provide: drain before report (B2), gated dating (M3), provenance (M4), isolation (M1), "read once" (M8). The gate also exercises a different artifact from the one deployed (M2). Fix the sentences or the code, cut promptfoo or the duplicate runner (M6) and the extra push paths (Y1), and supply CLAIMS.md (B1).

---

## Part 2: Inventive Catalyst (REVIEW mode)

A genuine false compromise exists in three places. Other items are defects, not trade-offs (B2 is a missing `await`, not a design tension).

**IC1. Keeping the checks from the build versus testing the deployed artifact**
- Severity: Major
- Affected scope: "Checks and the gate".
- False compromise: To run the build "in a separate process", the examiner imports the build's class into its own process (`await import(appPath)`). That process holds `checks/` and owns the verdict on stdout. The design trades examiner integrity for a simple harness: the build can see and forge the examiner's output, and the deployed HTTP process goes untested (M1, M2).
- Proposed resolution (Extraction, plus Cheap Dispensables): the examiner starts the release exactly as `deploy()` does, as an HTTP process with the deploy env pointed at a fresh mock world, and drives it only through `POST /deliver`. It then judges the mock world's side effects, as it already does. The build never shares a process with the checks, and the gate tests the deployed artifact, including `/health`, the per-ticket serialisation and env wiring. One spawn per case (or per case batch with a world reset) is enough.
- Secondary liabilities: a process start and health wait per case (about 0.5 s each in the ledger's deploy times), so the gate slows from about 4 s to roughly 10–30 s with repeats; port management; a crash in the build now appears as a connection error that the examiner must classify.

**IC2. Zero-downtime switch versus a single writer of product state**
- Severity: Major
- Affected scope: "Deployment and the traffic channel", "How a change goes live".
- False compromise: Overlap between versions is accepted, and both share one state directory with unlocked load-modify-save (M7). Correctness rests on the drain timing and on idempotency keys that do not cover local approval state.
- Proposed resolution (Intermediary): the front door already holds an `inflight` map keyed by `product_id:request_id`. Key a second map by ticket or approval id, the same key `app.ts` uses for `chains`. Serialise per key across versions, and pin a key to the version that holds its pending work until that work completes. An alternative (Segmentation) gives each version its own state file and has the new version import pending approvals at start, read-only from the old one's snapshot.
- Secondary liabilities: the front door has to know the payload shape (ticket or approval id), which couples it to the refund desk. A slow ticket blocks the next one with the same key. Sticky pinning lengthens the time until the old version can stop.

**IC3. Simple restarts versus a final answer for every order**
- Severity: Nit
- Affected scope: "Restarts" (G7).
- False compromise: "not resumed" is presented as the price of simplicity, but it also means no final state (M13).
- Proposed resolution (Self-Service reconciliation): at start-up, `recover()` walks the non-terminal orders. If the ledger shows `deploy ok` but no `release`, it re-issues the world call. Otherwise it marks the order `failed` with the last stage. That is a few lines and no resumption engine.
- Secondary liabilities: `mark_build_complete` or `report_change_live` may be sent twice, so this relies on the world being idempotent on `order_id` (not verified here). A reconciliation bug could mark a recoverable order failed.

No false compromise detected in: the mold-as-data approach, the per-version process with a file pointer, or the signature check. These are balanced for the scope.

---

## Five most important findings

1. **B1**: CLAIMS.md does not exist, yet DESIGN.md delegates G1–G7 to it and the brief requires it. DESIGN.md is also uncommitted.
2. **B2**: "How a change goes live" says `report_change_live` follows the drain. The code does not await the drain, and the ledger shows the report 13 ms after the switch.
3. **B3, M10**: The product repository has never been created under the harness identity (G5; every ledger entry reads "(local)"). The generated product repository also cannot run on its own (no dependencies; it uses the harness's `node_modules` through a symlink).
4. **M1, M2, M3, IC1**: The gate imports the build into the examiner process, so a build can forge the verdict. It runs with `model = null` instead of the deployed HTTP process. `pinMold()` overwrites the change's effective date, so dating is never gated.
5. **M4, M5, M6, M7, M9**: Provenance is keyword matching against template literals. The mutants never touch the mold, the only thing that varies per build. promptfoo duplicates the gate and fails in the `--omit=dev` container. Blue and green share an unlocked state directory. The product process inherits the harness's GitHub token and secrets.
