# Drift report: DESIGN.md vs code

- Goldfish: Codebase Details (`agents/codebase_details.md`), Mode: REVIEW (drift check)
- Standard: `resources/document_standards/implementation-readiness-standard.md`; method: `skills/egm-drift-report/SKILL.md`
- Target: `/home/claude/trp2-week2-delivery-harness/DESIGN.md` (untracked in git; HEAD `74b9491`)
- Code read: `src/frontdoor.ts`, `src/pipeline.ts`, `src/deploy.ts`, `src/discovery.ts`, `src/github.ts`, `src/llm.ts`, `src/util.ts`, `apps/refund-desk/app.ts`, `checks/*`, `checks/promptfoo/*`, `scripts/mutate.ts`, `scripts/promptfoo-tests.ts`, `scripts/records.ts`, `mock/github.ts`, `mock/sim.ts`, `test/github.test.ts`, plus the recorded `ledger/`, `deliveries/`, `gate/`, `molds/`, `conversations/`, `RELEASES.md`, `RESULTS.md`.
- Read only. No repository file was edited.
- Paths in DESIGN.md such as `gate/…`, `ledger/…`, `conversations/…` are relative to the harness root `ROOT` (`SIMHOURS_WORKDIR` ?? `HARNESS_ROOT` ?? `<repo>/var`, `src/pipeline.ts:18`). The copies committed in this repo sit one folder deeper, under a run id (e.g. `gate/rehearsal-mock-2026-12-21/…`). That is how the records were exported, not drift.

## Summary

21 DRIFT items: 3 High, 7 Medium, 11 Low. The rest of the statements match the code (see the full table at the end).

The three High items:
1. `report_change_live` goes out about 13 ms after the switch, **before** the old version is drained and stopped. DESIGN says the harness waits for the drain plus 5 s first.
2. `CLAIMS.md`, which DESIGN cites for every gap G1–G7, is not in the repository or its git history.
3. Most mold values are fixed template values, and "stated by" provenance is assigned by keyword match, not read from answers. DESIGN says the answers are turned into the mold, with the person and answer recorded per field.

## DESIGN.md

### High

*   **[High] Unexplained deviation**: `report_change_live` is called before the old version drains and stops.
    *   Design: DESIGN.md:107-108: "The old process stops only when its in-flight count is zero (or after 150 s) plus 5 s, then the harness calls `report_change_live`."
    *   Code: `src/deploy.ts:52` calls `drainAndStop(...)` without `await` (fire-and-forget), so `makeLive` returns at once. `src/pipeline.ts:174,244` then return from the deploy stage and `src/pipeline.ts:247` calls `report_change_live` straight away. The recorded ledger confirms it: deploy of 1.1.0 at `12:59:53.305Z`, release at `12:59:53.318Z` (`ledger/rehearsal-mock-2026-12-21/halden-trail-ord1.jsonl`, lines 10-11). The drain needs at least 5 s (`src/deploy.ts:60`). The issue comment and order note also say "drained" before it happens (`src/pipeline.ts:248-249`).
    *   Priority: a reader who trusts the doc would assume "change live" means the old version is gone and its in-flight deliveries are finished. Neither is true at that moment.
    *   Proposed action: Code change (await the drain before the release stage), or Design correction if reporting early is intended.

*   **[High] Missing implementation**: `CLAIMS.md` does not exist.
    *   Design: DESIGN.md:6 "Known gaps are numbered in CLAIMS.md", with G1–G7 cited at lines 18, 30, 52, 53, 67, 89, 116.
    *   Code: there is no `CLAIMS.md` in the working tree. `git log --all --stat` shows none in history. `RESULTS.md:34,70,79` and `scripts/records.ts:77,81` also point to it.
    *   Priority: every gap the doc admits to sends the reader to a file that is not there.
    *   Proposed action: Design correction (add CLAIMS.md, or move G1–G7 into DESIGN.md).

*   **[High] Unexplained deviation**: the mold is mostly template constants, and provenance is matched by keyword.
    *   Design: DESIGN.md:25-28: "`buildRefundMold` turns the answers into a mold … Each field records its source in `PROVENANCE.json`: the person and answer it came from, or `DEFAULT:` with the reason when nobody answered."
    *   Code: `src/discovery.ts:90-92` reads only three numbers from the answers (`window_days`, `approval_limit_cents`, `label_fee_cents`). `late_window_days` (60), `defect_days` (365), `incomplete_deduction` (0.15), `handoff_returns_90d` (3), `signature` and `approval_channel` are fixed values (`src/discovery.ts:95-102`). For every field, "stated by <persona>" is set when any answer matches a regex for the template's own value, e.g. `/\$250|250/` (`src/discovery.ts:84-87,94-102`). The value itself is not taken from that answer, so a field can be marked "stated by" with a value nobody gave. The provenance entry holds only `stated by <persona_id>`, not the answer (`src/discovery.ts:87`; e.g. `molds/rehearsal-mock-2026-12-21/halden-trail-ord1-1.0.0.provenance.json`). The default prefix is `DEFAULT (harness, from the template; not confirmed by anyone): …`, not `DEFAULT:`.
    *   Priority: provenance is the doc's main argument that defaults are visible before release, and the code can mark a template default as confirmed.
    *   Proposed action: Design correction (say which fields are read and how provenance is matched), or Code change (record the matching answer and derive values from it).

### Medium

*   **[Medium] Unexplained deviation**: discovery questions do change with earlier answers when a model is available.
    *   Design: DESIGN.md:30: "The questions are fixed per role; they do not change with earlier answers (G2)."
    *   Code: `src/discovery.ts:65-74` asks one model-written follow-up per person, built from that person's earlier Q&A. It is skipped only when no model is configured. There is also an undocumented cap of 24 questions (`src/discovery.ts:50,56`).
    *   Priority: the gap G2 is stated more strongly than the code, and a model-enabled run would contradict it.
    *   Proposed action: Design correction.

*   **[Medium] Unexplained deviation**: the role set differs.
    *   Design: DESIGN.md:24: roles "(owner, finance, support, operations)".
    *   Code: `src/discovery.ts:13-33,35-42` uses the roles `ops`, `finance`, `support` and `it`. Owner, head, director, manager and CEO all map to `ops`. There is an `it` role with its own questions that the doc does not list. Anyone who matches no role is treated as `support`.
    *   Priority: a reader would miss the IT questions and the fallback to support.
    *   Proposed action: Design correction.

*   **[Medium] Unexplained deviation**: change orders have no `plan` stage.
    *   Design: DESIGN.md:38 "runs each order through fixed stages", and the table at lines 42-49 lists analyse → plan → implement → evaluate → deploy → release.
    *   Code: `runChange` builds the new mold inline and goes analyse → implement → evaluate → deploy → release (`src/pipeline.ts:222-247`). The recorded ledgers have no plan line for `ord-2` (`ledger/*/halden-trail-ord1.jsonl`), and `RESULTS.md:30,66` shows the same.
    *   Priority: anyone tallying the ledger per the table would expect six lines per order.
    *   Proposed action: Design correction (or Code change to wrap the mold edit in a `plan` stage).

*   **[Medium] Unexplained deviation**: "every ledger cost is zero" because the ledger hardcodes zero, not because no model ran.
    *   Design: DESIGN.md:39-40 (ledger has "tokens, cost") and line 51: "No stage calls a model in the recorded runs, so every ledger cost is zero."
    *   Code: `ledger()` writes `tokens_in: 0, tokens_out: 0, cost_usd: 0` on every line (`src/pipeline.ts:38`), and `stage()` never overrides them (`src/pipeline.ts:45-49`). Model usage goes only to `model-calls.jsonl` (`src/llm.ts:56`). It is true that the recorded runs used no model (`model: null` in every ledger line), but cost would read zero even if discovery or the change-reader had called one.
    *   Priority: the ledger cannot show model cost at all, which matters as soon as a gateway is present.
    *   Proposed action: Code change (carry usage into the ledger) or Design correction.

*   **[Medium] Unexplained deviation**: auth is checked only when `SIMHOURS_SECRET` is set, and only on `tools/call`.
    *   Design: DESIGN.md:11-14: "`describe` is open … Every other call needs the bearer secret and a fresh `X-SimHours-Signature`."
    *   Code: `verify()` returns `null` (pass) when the secret is empty (`src/frontdoor.ts:21`). The header comment says "once SIMHOURS_SECRET is set" (`src/frontdoor.ts:2-3`) and start-up logs "OFF" (`src/frontdoor.ts:121`). Only `tools/call` messages for tools other than `describe` are checked. `initialize` and `tools/list` are open (`src/frontdoor.ts:106-109`).
    *   Priority: a deploy without the variable is open to anyone, and the doc does not say so.
    *   Proposed action: Design correction (state the condition), or Code change (refuse to start without a secret).

*   **[Medium] Unexplained deviation**: the gate rewrites the change date before testing.
    *   Design: DESIGN.md:103-105: new policy "dated from the order's `virtual_now`, so earlier tickets keep their policy. The gate runs on it."
    *   Code: `pinMold()` overwrites the last policy's `effective_from` with the fixed `2026-12-15T00:00:00Z` before any case runs (`checks/lib.ts:12-16`, used at `checks/run-checks.ts:18` and `checks/case-cli.ts:19`). The gate therefore never tests the date the order actually set. The rehearsal only passes because the sim's change order uses the same date (`mock/sim.ts:61`).
    *   Priority: a wrong `virtual_now` in a real change order would pass the gate unnoticed.
    *   Proposed action: Design correction (say the examiner pins the date), or Code change.

*   **[Medium] Unexplained deviation**: without GitHub variables the repository can still be pushed to a remote.
    *   Design: DESIGN.md:63-64: "Without the two variables the repository and issues stay local."
    *   Code: when `githubEnabled()` is false, `writeProduct` pushes to `SIMHOURS_GIT_REMOTE` or `PRODUCT_GIT_REMOTE_BASE/<product>.git` if either is set (`src/pipeline.ts:116-121`). `PRODUCT_REPO_URL_BASE` also rewrites the `repo_url` sent in `mark_build_complete` (`src/pipeline.ts:203`). None of these is documented.
    *   Priority: product code can leave the machine by a route the doc says does not exist.
    *   Proposed action: Design correction.

### Low

*   **[Low] Unexplained deviation**: a repeated `order_id` does not return its first answer.
    *   Design: DESIGN.md:14-15: "an order id seen before returns its first answer."
    *   Code: it returns a new message, `Order <id> already received; state <state>.`, with `accepted: true` (`src/pipeline.ts:57-58`). The first answer ("Order accepted; discovery has started.", line 68) is not stored or replayed. A refused change order (`accepted: false`, line 61) is not saved, so a retry is evaluated again.
    *   Priority: the response is idempotent in effect but not byte-identical, which matters only if Sim Hours compares answers.
    *   Proposed action: Design correction (or Code change to store the first answer).

*   **[Low] Unexplained deviation**: a delivery can read `live.json` twice.
    *   Design: DESIGN.md:96-97: forwards "reading `live.json` once at the start".
    *   Code: `deliver` retries `forward` up to 2 times (`src/frontdoor.ts:47-50`), and each `forward` reads `live.json` again (`src/deploy.ts:71`). A delivery whose first try fails across a switch can finish on the new version. A retry after an app error is also a second send to the app, which relies on the app's idempotency keys.
    *   Priority: this only matters for a failed first try during a switch.
    *   Proposed action: Design correction.

*   **[Low] Unexplained deviation**: not every delivery is logged, and failures are not kept as the "first answer".
    *   Design: DESIGN.md:94-99: keeps the first answer per `product_id:request_id` and "logs each delivery to `deliveries/<run>.jsonl`".
    *   Code: a repeat that joins an in-flight request returns without `log()` (`src/frontdoor.ts:43`). Only successful results are saved to `delivery-results.jsonl` (`src/frontdoor.ts:51-54`). After a failure (line 59) the same `request_id` is forwarded again instead of getting the first answer.
    *   Priority: the log undercounts joined repeats, and the error case is unstated.
    *   Proposed action: Design correction.

*   **[Low] Unexplained deviation**: the change-reader's model is a fallback only.
    *   Design: DESIGN.md:32-33: "`parseChange`: patterns for windows, percentages and dollar limits, and a model when one is available."
    *   Code: the model is called only when the patterns found nothing (`src/discovery.ts:144`). The patterns are a holiday window, a "% bonus", "approval limit … $" and "label fee … $" (`src/discovery.ts:132-143`).
    *   Priority: a reader might expect the model to fill partial readings, which it does not do.
    *   Proposed action: Design correction.

*   **[Low] Unexplained deviation**: "17 cases" holds only for a build with a change order.
    *   Design: DESIGN.md:80-81: "promptfoo runs the same 17 cases … each 3 times."
    *   Code: 17 cases exist (`checks/halden-cases.ts:15-34`) and `tests.yaml` has 17 entries with `repeat: 3` (`checks/promptfoo/promptfooconfig.yaml:14`), which matches. On a 1.0.0 build, though, the gate's runner runs 15 (`checks/run-checks.ts:20`; `gate/rehearsal-mock-2026-12-21/halden-trail-ord1-1.0.0.json`: 15/15). promptfoo counts the two change cases as passed with `skipped` (`checks/case-cli.ts:14-16`), which is why RELEASES.md reports "51 of 51" for 1.0.0.
    *   Priority: the reported pass count overstates what was exercised on first builds.
    *   Proposed action: Design correction.

*   **[Low] Unexplained deviation**: the `Built-by` trailer and local identity text differ.
    *   Design: DESIGN.md:60 "`Built-by: <login>`", line 64 "the identity reads `(local)`".
    *   Code: with GitHub the trailer is `Built-by: <login> (github <app|user>)` (`src/pipeline.ts:94,111`; asserted in `test/github.test.ts:33`). Locally it is `trp2-delivery-harness (local)` (`src/pipeline.ts:89`; ledger `built_by`). Local issue refs are `#<n>`, not `<repo>#<n>` (`src/pipeline.ts:107`).
    *   Priority: wording only, but anyone grepping trailers would need the exact form.
    *   Proposed action: Design correction.

*   **[Low] Unexplained deviation**: the signature freshness window applies both ways.
    *   Design: DESIGN.md:13-14 "at most 300 s old".
    *   Code: `Math.abs(now/1000 - t) > 300` (`src/frontdoor.ts:28`) also accepts timestamps up to 300 s in the future.
    *   Priority: wording only.
    *   Proposed action: Design correction.

*   **[Low] Unexplained deviation**: undocumented time limits in deploy and the gate.
    *   Design: DESIGN.md:93-94 "waits for its `/health`"; lines 73-78 (gate).
    *   Code: the health wait is at most 20 s (80 × 250 ms, `src/deploy.ts:32-37`). The gate's `run-checks` times out at 180 s and promptfoo at 300 s (`src/pipeline.ts:146,156`). Deliveries time out at `DELIVER_TIMEOUT_MS` (default 55 s, `src/frontdoor.ts:17,48`). The 150 s drain is said to cover a 120 s delivery deadline (`src/deploy.ts:58`).
    *   Priority: missing operational limits; not contradictions.
    *   Proposed action: Design correction.

*   **[Low] Unexplained deviation**: the release directory is not a bare `git archive`.
    *   Design: DESIGN.md:72-73: "the release directory is a `git archive` of that repository."
    *   Code: after extracting the archive, `releaseDir` symlinks the harness's own `node_modules` into it (`src/pipeline.ts:137-138`). `checks/` is still not reachable from it, so the isolation claim holds.
    *   Priority: precision only.
    *   Proposed action: Design correction.

*   **[Low] Unexplained deviation**: the mold's `defaults` holds more than unanswered fields.
    *   Design: DESIGN.md:28-29: defaults are fields "when nobody answered", listed in the mold's `defaults`.
    *   Code: two entries are always added, `unstated_condition` and `exchange_label`, whatever the answers (`src/discovery.ts:120-121`). In the recorded run they are the only defaults (`molds/rehearsal-mock-2026-12-21/halden-trail-ord1-1.0.0.json`). Change-order issues do not list defaults (`src/pipeline.ts:236`).
    *   Priority: wording only.
    *   Proposed action: Design correction.

*   **[Low] Unexplained deviation**: idempotency keys are not all built from ticket, order and line.
    *   Design: DESIGN.md:99: "side effects carry idempotency keys built from ticket, order and line."
    *   Code: refund, credit, exchange and replacement keys use order and line (`apps/refund-desk/app.ts:125-145`). The shipping refund uses order only (`:152`), the approval key adds the amount (`:101`), reply and note keys use a hash of the body (`:107,111,172`), and status keys use ticket and status (`:113`). No key uses the delivery id, which is the property that matters.
    *   Priority: wording only.
    *   Proposed action: Design correction.

## Statement-by-statement table

| # | DESIGN.md line | Statement | Verdict | Evidence |
|---|---|---|---|---|
| 1 | 6 | Known gaps numbered in CLAIMS.md | DRIFT (High) | no such file in tree or history |
| 2 | 10 | `src/frontdoor.ts` is an MCP server, Streamable HTTP, `POST /mcp` | MATCHES | `src/frontdoor.ts:9,103,113` (also serves `/healthz`, line 102) |
| 3 | 10-11 | Four tools: describe, submit_order, order_status, deliver | MATCHES | `src/frontdoor.ts:68-75,77-89` |
| 4 | 11-12 | `describe` is open | MATCHES | `src/frontdoor.ts:108` |
| 5 | 12-13 | Every other call needs bearer + signature | DRIFT (Medium) | only if `SIMHOURS_SECRET` is set, only `tools/call`: `src/frontdoor.ts:21,106-109` |
| 6 | 13 | Signature format `t=<unix>,v1=HMAC-SHA256(secret,"<t>.<raw body>")` | MATCHES | `src/frontdoor.ts:26,29` |
| 7 | 13-14 | At most 300 s old | MATCHES (Low note: also 300 s in the future) | `src/frontdoor.ts:28` |
| 8 | 14 | submit_order answers at once, runs in the background | MATCHES | `src/pipeline.ts:67-68` |
| 9 | 14-15 | Repeat order id returns its first answer | DRIFT (Low) | `src/pipeline.ts:58` |
| 10 | 15 | order_status reads the order record on disk | MATCHES | `src/frontdoor.ts:81-85`, `src/pipeline.ts:29,31` |
| 11 | 17-19 | Needs https; no relay client | MATCHES (as far as code shows) | plain `http.listen` with no TLS (`src/frontdoor.ts:121`); no relay code (grep). The 16 Dec interim runs cannot be checked from this repo |
| 12 | 23 | discovery reads the world's `view` | MATCHES | `src/discovery.ts:51` |
| 13 | 23-24 | Roles owner, finance, support, operations | DRIFT (Medium) | `src/discovery.ts:13-42` (ops/finance/support/it) |
| 14 | 24 | Asks with `ask_person` | MATCHES | `src/discovery.ts:58` |
| 15 | 24-25 | Every Q&A written to `conversations/<order>.jsonl` as it happens | MATCHES | `src/discovery.ts:61`; path `src/pipeline.ts:188` |
| 16 | 25-28 | buildRefundMold turns answers into mold; provenance per field with person and answer | DRIFT (High) | `src/discovery.ts:84-103` |
| 17 | 26-27 | Mold fields: windows, fees, approval limit, hand-off rules, signature, approval channel | MATCHES | `src/discovery.ts:93-103,110-117` |
| 18 | 28 | `DEFAULT:` with reason | MATCHES in substance (prefix differs; folded into #16) | `src/discovery.ts:87,109` |
| 19 | 28-29 | Defaults in the mold's `defaults` and in the build issue | MATCHES (Low note on extra entries) | `src/discovery.ts:118-122`, `src/pipeline.ts:193` |
| 20 | 30 | Questions fixed per role, no change with answers | DRIFT (Medium) | `src/discovery.ts:65-74` |
| 21 | 32-33 | parseChange: patterns + model when available | DRIFT (Low) | model only as a fallback, `src/discovery.ts:144` |
| 22 | 33-34 | Change text and reading appended to the order's conversation log | MATCHES | `src/pipeline.ts:226` |
| 23 | 34 | Nothing read → order fails, live version stays | MATCHES | `src/pipeline.ts:227`; live untouched until deploy |
| 24 | 38 | Fixed stages per order | DRIFT (Medium) | no `plan` for changes, `src/pipeline.ts:222-247` |
| 25 | 38-40 | Ledger `ledger/<product>.jsonl` with order, run, stage, harness, model, time, tokens, cost, outcome, commit; implement adds issue, repo, identity | MATCHES (fields) | `src/pipeline.ts:37-50`; recorded ledger lines; cost/tokens hardcoded, see #28 |
| 26 | 44-49 | Stage table: harness names and routes | MATCHES (except missing change `plan`) | `src/pipeline.ts:188,192,193,197,201,205,225,236,240,244,247` |
| 27 | 46 | implement copies refund-desk template and mold into product repo | MATCHES | `src/pipeline.ts:100-104` |
| 28 | 51 | No stage calls a model in recorded runs, so cost is zero | DRIFT (Medium) | first half true (`model: null` in ledgers); cost is hardcoded at `src/pipeline.ts:38` |
| 29 | 51-52 | Implement copies a template; no coding agent | MATCHES | `src/pipeline.ts:100-111` |
| 30 | 52-53 | Routing fixed; Week 1 router not wired | MATCHES | no router import or reference (grep) |
| 31 | 57-58 | `HARNESS_GITHUB_TOKEN` (App or machine user) + `HARNESS_GITHUB_OWNER` | MATCHES | `src/github.ts:1-6,14` |
| 32 | 58-59 | Private repo named after the product | MATCHES | `src/github.ts:37-44`; `src/pipeline.ts:95` |
| 33 | 59-60 | Opens an issue for the stage's work (build or change order) | MATCHES | `src/pipeline.ts:96,193,236` |
| 34 | 60 | Commit trailers `Issue: <repo>#<n>`, `Built-by: <login>` | MATCHES for Issue; DRIFT (Low) for Built-by form | `src/pipeline.ts:94,111` |
| 35 | 61 | Pushes `main` with its token | MATCHES | `src/github.ts:58-61`, `src/pipeline.ts:114` |
| 36 | 61-62 | Closes issue on release with version, commit, gate result | MATCHES | `src/pipeline.ts:127-131,206,248`; `src/github.ts:52-55` |
| 37 | 62-63 | Ledger implement entry names commit, issue, repo, identity; traceable from RELEASES.md | MATCHES | `src/pipeline.ts:45-46`; `RELEASES.md` Issue/Ledger columns |
| 38 | 63-64 | Without the variables: local repo and issues, identity `(local)` | DRIFT (Medium: remote push; Low: identity text) | `src/pipeline.ts:89,116-121` |
| 39 | 65-66 | test/github.test.ts: whole rehearsal vs mock GitHub; checks repo, both issues, token, trailers | MATCHES | `test/github.test.ts:16-33`; `mock/github.ts` |
| 40 | 66-67 | No product repo on real GitHub yet (G5) | Not checkable in code | recorded ledgers show `local:` repo URLs |
| 41 | 71 | Checks live in `checks/` | MATCHES | tree |
| 42 | 71-72 | Implement copies only `apps/refund-desk/` and three `src/` helpers | MATCHES | `src/pipeline.ts:100-101` (`world.ts`, `util.ts`, `llm.ts`) |
| 43 | 72-73 | Release dir is a `git archive` of the repo | MATCHES (Low note: `node_modules` symlink added) | `src/pipeline.ts:137-138` |
| 44 | 73-75 | `gate()` in pipeline runs `checks/run-checks.ts` in a separate process vs release `app.ts` and `mold.json` | MATCHES | `src/pipeline.ts:143-146` |
| 45 | 75 | Fresh mock world per case | MATCHES (per attempt) | `checks/run-checks.ts:27-31` |
| 46 | 75-76 | Judges only the world's side effects | MATCHES | `checks/lib.ts:37-56` (a thrown error also fails a case) |
| 47 | 76-77 | Each case re-sends its delivery and approval event | MATCHES | `checks/lib.ts:30-35` |
| 48 | 77 | Money-moving cases run 3 times from scratch (`CHECK_REPEAT`) | MATCHES | `checks/run-checks.ts:13,25`; `checks/lib.ts:18` |
| 49 | 77-78 | Goes ahead only if every check passes; verdict at `gate/<product>-<version>.json` | MATCHES | `src/pipeline.ts:144,150,161,198,241` |
| 50 | 80-81 | promptfoo: same 17 cases, custom provider `provider.mjs` → `case-cli.ts`, each 3 times | MATCHES in config; DRIFT (Low) for v1 builds | `checks/promptfoo/promptfooconfig.yaml:10-14`; `provider.mjs:16`; `tests.yaml` 17 entries; `case-cli.ts:14-16` |
| 51 | 81-82 | `GATE_PROMPTFOO=1` requires it too; output stored beside the verdict | MATCHES | `src/pipeline.ts:153-159` (`<product>-<version>.promptfoo.json`) |
| 52 | 82-83 | No model; promptfoo is runner and report | MATCHES | `checks/promptfoo/provider.mjs:1-3,16` |
| 53 | 85 | Rules per case in `checks/halden-cases.ts` | MATCHES | `checks/halden-cases.ts:15-34` |
| 54 | 85-87 | `npm run mutate` plants ten bugs in copies, records catches in `gate/mutations.json` | MATCHES | `package.json` `mutate`; `scripts/mutate.ts:13-27,50` (M1–M10 plus M0 control) |
| 55 | 87-88 | First run 6 of 10; misses R1 boundary, R3, R6, R7 | MATCHES | `gate/mutations-2026-12-21-before-edge-cases.json`: caught 6; M4 (R1), M6 (R7), M8 (R6), M10 (R3) missed |
| 56 | 88-89 | Four new cases; second run 10 of 10 | MATCHES | `checks/halden-cases.ts:27-31` (R1B, R7A, R6A, R3B); `gate/mutations.json`: caught 10 |
| 57 | 89 | Checks are Halden-only (G6) | MATCHES | `checks/halden-cases.ts` fixed tickets T1–T17 |
| 58 | 93-94 | Each version its own process and port; waits for `/health` | MATCHES | `src/deploy.ts:19-41` |
| 59 | 94 | `products/<id>/live.json` names the live version | MATCHES | `src/deploy.ts:43-46` |
| 60 | 94-96 | First answer per `product_id:request_id` in `delivery-results.jsonl`, returned for repeats; joins in-flight repeats | MATCHES (Low note on failures) | `src/frontdoor.ts:35-43,51-54` |
| 61 | 96-97 | Forwards to the live process, reading `live.json` once | DRIFT (Low) | retry re-reads it, `src/frontdoor.ts:47-50`, `src/deploy.ts:71` |
| 62 | 97-99 | Logs each delivery to `deliveries/<run>.jsonl` with request id, version, status, time | MATCHES (fields); DRIFT (Low): joined repeats not logged | `src/frontdoor.ts:43,62-65` |
| 63 | 99 | App idempotency keys from ticket, order, line | MATCHES in substance (Low note) | `apps/refund-desk/app.ts:101-152` |
| 64 | 103-104 | Minor version up; new policy appended, dated from `virtual_now` | MATCHES | `src/pipeline.ts:230-234` |
| 65 | 104 | Earlier tickets keep their policy | MATCHES | `apps/refund-desk/app.ts:31-36,78-79` (chosen by ticket `created_at`) |
| 66 | 104-105 | The gate runs on it | MATCHES, but DRIFT (Medium): the date is pinned | `checks/lib.ts:12-16` |
| 67 | 105-106 | New version starts beside the old one, must pass `/health`, then `live.json` rewritten in one write | MATCHES | `src/deploy.ts:19-41,48-50`; atomic rename `src/util.ts:12-17` |
| 68 | 106-107 | Delivery that read `live.json` before the switch finishes on old | MATCHES (except retry, #61) | `src/deploy.ts:70-81` |
| 69 | 107-108 | Old stops at in-flight 0 or after 150 s, plus 5 s | MATCHES | `src/deploy.ts:59-61` (300 × 500 ms; 5000 ms) |
| 70 | 108 | Then the harness calls `report_change_live` | DRIFT (High) | `src/deploy.ts:52` not awaited; `src/pipeline.ts:247`; ledger timings |
| 71 | 108-109 | Gate or health failure: old stays live, order fails | MATCHES | `src/pipeline.ts:241`; `src/deploy.ts:38-40` throws before `makeLive` |
| 72 | 109-110 | Both rehearsals show 1.0.0 before the switch, 1.1.0 after | MATCHES | `deliveries/*.jsonl`: `d-rep-*` on 1.0.0, `d-T12` onward on 1.1.0 |
| 73 | 114-115 | Orders, products, live pointer, delivery answers on disk under the harness root | MATCHES | `src/pipeline.ts:18,29,35`; `src/deploy.ts:43`; `src/frontdoor.ts:37` |
| 74 | 115 | `recover()` restarts live versions on start-up | MATCHES | `src/pipeline.ts:259-272`; `src/frontdoor.ts:120` |
| 75 | 115-116 | Order in progress not resumed (G7) | MATCHES | `recover()` reads only `live.json`, never `orders/` |

## Coverage gaps (code with no mention in DESIGN.md)

These are not contradictions, but by the implementation-readiness standard a new reader would need them:
- The `/healthz` endpoint and the `frontdoor.jsonl` auth log (`src/frontdoor.ts:102,110`).
- The `describe` payload, which advertises `models: [HARNESS_MODEL ?? "gateway default"]` even though no stage uses a model (`src/frontdoor.ts:79`).
- Where models come from: the order's `model_gateway`, then `SIMHOURS_MODEL_*`, then `OPENROUTER_API_KEY` (`src/llm.ts:1-28`). The deployed app gets `MODEL_GATEWAY` and may call a model to read tickets (`src/pipeline.ts:172`), so "no stage calls a model" does not mean the product calls none.
- Order secrets (world tokens, gateway) stored in plain JSON under `secrets/` (`src/pipeline.ts:30,64`).
- `scripts/records.ts`, which generates RELEASES.md and RESULTS.md, and `scripts/promptfoo-tests.ts`, which generates `tests.yaml`.
- `mock/world.ts` and `mock/sim.ts`, the test infrastructure that the rehearsals and `test/github.test.ts` depend on.
- `CHECK_ONLY` (`checks/run-checks.ts:16`), `DELIVER_TIMEOUT_MS`, `HARNESS_GIT_NAME/EMAIL`, `HARNESS_GITHUB_API`, `HARNESS_GITHUB_APP_SLUG`, `HARNESS_REPO_URL`.
