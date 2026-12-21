# Design Critic Goldfish report: trp2-week2-delivery-harness/DESIGN.md

Mode: REVIEW. Target: `/home/claude/trp2-week2-delivery-harness/DESIGN.md` (116 lines, untracked in git). Standard: `feature-spec-standard.md`. Code read at commit `74b9491` plus the untracked DESIGN.md. `npm run checks` run once: 17/17 passed, `repeat: 3`. One repro script was written outside the repository (`/home/claude/work/egm/repro/race.ts`); no repository file was changed.

Summary: 4 Blockers, 14 Majors, 9 Nits.

---

## Blockers

### B1. The gate cannot judge a change order: it rewrites the change's effective date, and its change cases are hardcoded to one rehearsal change
- **Scope:** "How a change goes live" ("dated from the order's `virtual_now`, so earlier tickets keep their policy"); "Checks and the gate"; `checks/lib.ts:49-53`, `checks/halden-cases.ts:127-128`, `checks/run-checks.ts:19-20`, `src/pipeline.ts:233`, `apps/refund-desk/app.ts:31-36`.
- **Finding:** `pinMold` overwrites the last policy's `effective_from` with the constant `2026-12-15T00:00:00Z` before any case runs. So the gate never tests the date the change order actually wrote. If `virtual_now` is missing, `pipeline.ts:233` writes `effective_from: null`, and `policyFor` (`app.ts:34`, `!x.effective_from || ...`) then applies the new policy to every ticket, including old ones. The gate would still pass, because it tests the pinned copy. The design's main change-over promise ("earlier tickets keep their policy") therefore has no check.
- Separately, a mold with more than one policy turns on C1 and C2. Their expected values are fixed: approval 172 at a $150 limit, and a $167.20 credit offer. Those values only hold for the one rehearsal change order in `mock/sim.ts:61`. Any other change order (a different limit, or only a window change) fails C1/C2 and can never go live. A change that happens to match passes without its own parts being checked.
- The rehearsal change has three parts: a 45-day holiday window, a 10% bonus and a $150 limit. The holiday window has no case (C1 = limit, C2 = bonus) and no mutant (`scripts/mutate.ts:13-25`).
- **Recommendation:** Derive change-case expectations from the mold diff, not from constants. Test the real `effective_from`, and reject a null or empty one at the plan stage. Add before/after-boundary cases for each changed field, including the holiday window. Say in DESIGN.md that the current change cases cover only the rehearsal change.

### B2. Concurrent approvals overwrite each other in `approvals.json`: an approved refund is never paid and the delivery reports "handled" (reproduced)
- **Scope:** "Deployment and the traffic channel" ("side effects carry idempotency keys built from ticket, order and line"); "How a change goes live" (old and new version run side by side); `apps/refund-desk/app.ts:99-105` (read, `await` world call, write), `app.ts:164-189`, `app.ts:203-215` (lock keyed per ticket or approval id, not per state file), `src/pipeline.ts:171` (one `STATE_DIR` shared by all versions).
- **Finding:** `execute()` reads `approvals.json`, waits on `teamchat_request_approval`, then writes the whole file back. Two tickets that both need approval and arrive together each read `{}`, and the second write erases the first. Repro (`/home/claude/work/egm/repro/race.ts`, T2 and T12 delivered together to one desk):
  ```
  approvals requested: [ 'ap_1', 'ap_2' ] approvals.json keys: [ 'ap_2' ]
  ap_1 -> No pending approval ap_1; nothing to do.
  refunds: [ 172 ]
  ```
  The $412 refund that was approved is dropped, and the approval delivery still returns `handled`. The same lost update happens across processes during a change-over, when 1.0.0 and 1.1.0 both write the shared `STATE_DIR`, and again for `events.json`. The gate runs one ticket at a time on a fresh state directory (`checks/lib.ts:59-72`), so it cannot catch this. Running money cases 3 times sequentially does not help.
- **Recommendation:** Store one file per approval (`approvals/<id>.json`, written with temp-file + rename), or take one lock per product state directory around every read-modify-write. When an `approval.decided` names no known approval, hand the ticket to a person instead of returning "handled". Add a gate case that delivers two approval tickets at once, and one that has two processes share a state directory.

### B3. The gate tests a different code path and configuration from the one that serves traffic, so the 3× money repeats prove nothing
- **Scope:** "Checks and the gate" ("Cases that move money run 3 times from scratch"); "Discovery and the mold" ("and a model when one is available"); `checks/lib.ts:60` (`new RefundDesk(mold, state, url, "app-token", null, "check")`, model always `null`); `apps/refund-desk/app.ts:200` (the deployed app takes the model from `MODEL_GATEWAY`); `src/pipeline.ts:169-172` (passes the order's `model_gateway` to the app); `apps/refund-desk/extract.ts:63-85`.
- **Finding:** In production, when an order carries `model_gateway` (the contract's `submit_order` schema has it), the app reads `used`, `wants`, `reason`, `accepts`, `declines_replacement` and the items from a model. Those facts choose the refund amount and the outcome. The gate always runs the heuristic-only path. Everything it checks is deterministic, so running a money case 3 times can only repeat the same answer; the one source of non-determinism, the model, is never run. The gate also calls the `RefundDesk` class directly. It never exercises the HTTP entry point (`app.ts:204-216`: per-key chains, JSON parsing, the 500 path), which is the code that serves deliveries.
- **Recommendation:** Run the gate with the same model configuration the release will use (gateway or recorded fixtures), and keep the 3× repeat only where a model is in the loop. Drive the cases through the spawned process's `/deliver` endpoint, as deployed. Until then, say in DESIGN.md that the repeats are deterministic and that the model path is not gated.

### B4. The design's risk register points to a file that does not exist, and the mandatory sections are missing
- **Scope:** line 6 ("Known gaps are numbered in CLAIMS.md"), and the G1-G7 references on lines 18, 30, 52-53, 67, 89, 116; `RESULTS.md` also cites CLAIMS.md.
- **Finding:** `CLAIMS.md` is not in the working tree and not in `git ls-files`. Every gap reference is a dead pointer. The feature-spec standard requires "Risks & Limits" and an "Alternatives Considered" evaluation, and the document has neither: no Problem Statement, no Goals / Non-Goals, no Risks & Mitigations, and no rejected alternatives for any decision (process-per-version vs in-process reload, file state vs a database, template vs coding agent, pinned vs derived checks). Under the standard's Alternatives Rule this alone fails the document.
- **Recommendation:** Commit CLAIMS.md, or move G1-G7 into a "Risks and known gaps" section in DESIGN.md with a mitigation for each. Add "Alternatives considered", with a concrete trade-off for each rejection.

---

## Majors

### M1. A failed change order still commits to the product's `main` and pushes it, and the next change order builds on top of it
- **Scope:** "How a change goes live" ("If the gate or the health check fails, the old version stays live"); `src/pipeline.ts:219-236` (base mold read from `repo/mold.json`, not from the live version), `pipeline.ts:110-115` (commit and push happen before the gate), `pipeline.ts:241`.
- **Finding:** `writeProduct` commits and pushes 1.1.0 before the gate runs. If the gate then fails, live stays on 1.0.0 but `main` (and GitHub) holds the rejected 1.1.0 mold. The next change order reads that mold, numbers itself 1.2.0, and carries the rejected policy-2 inside `policies`. The gate's `pinMold` re-dates only the last policy, so the rejected middle policy is never checked at its real date. The build issue is left open with no failure comment.
- **Recommendation:** Build each change from the live version's commit. Commit on a branch and fast-forward `main` only after release, or revert on gate failure. Comment on and close the issue with the gate result.

### M2. "Keeps serving during the change-over" has no evidence: no delivery overlapped the switch, and repeats that join an in-flight call are not logged
- **Scope:** "How a change goes live" ("Both rehearsals show deliveries served by 1.0.0 before the switch and by 1.1.0 after"); "Deployment and the traffic channel" ("joins a repeat that arrives while the first is still running"); `src/frontdoor.ts:43`; `mock/sim.ts:64`; `deliveries/rehearsal-mock-2026-12-21.jsonl`.
- **Finding:** The "during the switch" deliveries (`d-rep-0..5`, 250 ms apart) end at 12:59:52.238. The gate finishes at 52.790 and the switch is at 53.305 (ledger). No delivery was in flight at the switch, and none arrived between "new version healthy" and the `live.json` flip. So the drain and the read-once logic were never exercised. The "before and after" record is two quiet periods with nothing in between. A repeat that joins an in-flight delivery (`frontdoor.ts:43`) returns without calling `log()`, so that delivery has no line in `deliveries/` and no version attribution. In the recorded run, every repeat arrived after the first had finished, so the join path was never run either.
- **Recommendation:** Keep a stream of deliveries running across the gate, deploy and drain, including at least one slow delivery that spans the flip. Log joined repeats. Add an assertion that every `request_id` sent appears in `deliveries/` with a `served_by_version`.

### M3. The front door retries a forwarded delivery, and the refund fallback can pay shipping twice
- **Scope:** "Deployment and the traffic channel"; `src/frontdoor.ts:47-50` (two attempts, the second re-reading `live.json` and possibly reaching another version); `apps/refund-desk/app.ts:148-153`.
- **Finding:** `refund()` catches any error from `payments_refund`, including a timeout after the world has already applied the refund. It then sends the item refund with the same idempotency key but a different amount, plus a separate `refund-ship:<order>` refund. A world that deduplicates by key returns the first (item + shipping) refund and then also pays shipping on its own. `refund-ship` is keyed per order, not per line, so two lines on one order that each owe shipping collapse into one. The design's "a repeat must change nothing" covers neither case, and the mock world always has a shipping field, so the fallback path is never run by any check.
- **Recommendation:** Fall back only on a schema or validation error, never on a transport error. Before retrying a refund, read back what has already been paid (`payments_get_order`). Add a world-timeout case.

### M4. "Every other call needs the bearer secret" is fail-open
- **Scope:** "Front door"; `src/frontdoor.ts:21` (`if (!secret) return null;`), `frontdoor.ts:16`.
- **Finding:** If `SIMHOURS_SECRET` is unset, every call is accepted: `submit_order`, `deliver`, `order_status`. The only sign is a console line and `secret_set` on `/healthz`.
- **Recommendation:** Refuse to start, or refuse every non-`describe` call, when no secret is set. Allow open mode only behind an explicit `INSECURE_DEV=1`.

### M5. Repeated `order_id` does not "return its first answer", and nothing stops two change orders racing on one product
- **Scope:** "Front door" ("an order id seen before returns its first answer"); `src/pipeline.ts:56-61` and `pipeline.ts:133-137`, `230-231`.
- **Finding:** A repeated order gets a new message ("already received; state X"), not the stored first answer, and a different payload under the same id is silently accepted. Two change orders for one product both read the same base mold, both compute the same next version, and `releaseDir` `rmSync`s `releases/<pid>/<version>`. That directory may be the release the other order just started, or is live from. There is no per-product lock or queue.
- **Recommendation:** Store and return the first response, and reject a repeated id whose payload differs. Serialize orders per product. Never delete an existing release directory; fail on a version collision.

### M6. A failed release call leaves a version live while the order says "failed"
- **Scope:** the "release" row of "Stages and routing"; "How a change goes live"; `src/pipeline.ts:201-207`, `244-249`, `67`.
- **Finding:** `makeLive` runs before `mark_build_complete` / `report_change_live`. If the world call fails, the background catch sets the order to `failed`, but the new version is serving and the old one is draining. Sim Hours sees "failed" while every delivery is attributed to the new version. Nothing retries the call or rolls back.
- **Recommendation:** Retry the release call with backoff, using the order id as its idempotency key. If it still fails, either roll `live.json` back or record a distinct state ("live, not reported") that `order_status` returns.

### M7. A ticket can be decided under two policies across the switch, and policy dates are compared as strings
- **Scope:** "How a change goes live" ("so earlier tickets keep their policy"); `apps/refund-desk/app.ts:31-36`, `78`.
- **Finding:** The new policy takes effect from the order's `virtual_now`, but the old version keeps serving until the switch. A ticket created after `virtual_now` and handled before the switch is decided by the old version's mold, which has only policy-1. A later `ticket.updated` or `ticket.replied` on the new version applies policy-2 to the same ticket. `policyFor` also compares ISO strings lexicographically, so `2026-12-15T00:00:00Z`, `...00.000Z`, `+03:00` offsets or epoch numbers order incorrectly.
- **Recommendation:** Record the policy version on the ticket's first decision and reuse it, or date the new policy at the moment of the switch rather than at `virtual_now`. Parse timestamps to epoch values before comparing.

### M8. "Every rule with a check" is not shown and does not hold
- **Scope:** "Checks and the gate" ("Which rule each check covers is in `checks/halden-cases.ts`"); `checks/halden-cases.ts:110-129`, `checks/lib.ts:68-71`.
- **Finding:** DESIGN.md has no rule-to-check table and points to a file. The cases leave these untested:
  - The R10 rejection branch, and both modes of `on_approval_rejected`: `runCase` only ever sends `decision: "approved"`.
  - The R11 dispute and frequent-returner branches beyond E8 and E10.
  - The R2 paths where the customer accepts credit or an exchange.
  - The R1 exchange and the R1 store-credit choice.
  - The R1/R2 "used item" decline.
  - The holiday window (see B1).
  - The `approval_channel` and the signature, apart from one string in E1.

  "Must not move money" cases (E3, E5, E6, E8, E10, C2) run once, though C2 checks a computed credit amount.
- **Recommendation:** Add a rule-to-case matrix to DESIGN.md, generated from `halden-cases.ts` together with the policy's rule list, and fail the gate when a rule or mold field has no case. Treat "no money may move" and "credit offered" cases as money cases.

### M9. The planted-bug record is overfitted and counts crashes as catches
- **Scope:** "Checks and the gate" ("the second run caught 10 of 10"); `scripts/mutate.ts:13-25`, `42-43`.
- **Finding:** The same ten mutants were re-run after four cases were written to kill exactly the four that were missed. The 10/10 therefore measures fit to those mutants, not detection. Nine of the ten mutate thresholds in `policy.ts`, and one changes the refund key. None touches `policyFor` or effective dating, the approval state, front-door dedup, the switch and drain, `extract.ts`, the refund fallback, or the change parser. `caught` is `r.status !== 0`, so a mutant that crashes the examiner counts as caught even when no check failed.
- **Recommendation:** Keep a held-out set of mutants written before the new cases. Add mutants for the components listed above. Count a mutant as caught only when a named check fails.

### M10. The checks are kept apart from the builders as files, not as running code
- **Scope:** "Checks and the gate" ("The builders never get them"); `checks/run-checks.ts:17`, `37`; `src/pipeline.ts:146-149`.
- **Finding:** The examiner `import()`s the built `app.ts` into its own process and takes the verdict from stdout as JSON. Any code in the build runs inside the examiner, with the mock world in the same process. It can write a passing verdict to stdout and exit, or patch `fetch`. This is harmless today only because the builder is `cpSync` of a template (G3). Once a coding agent writes product code, the boundary does not hold.
- **Recommendation:** Run the build as its own process, as it is deployed, and judge it from a separate examiner process that reads only the world's side effects. Never parse a verdict from a process that loaded build code.

### M11. Provenance does not record "the person and answer it came from"
- **Scope:** "Discovery and the mold" ("Each field records its source... the person and answer it came from"); `src/discovery.ts:82-103`.
- **Finding:** `source` is `stated by <persona>`, chosen by the first answer matching a regex written for Halden's numbers (`/\$250|250/`, `/\b60\b/`, `/\$8|label fee/`). That answer need not be the one the value was parsed from. `late_window_days`, `defect_days`, `incomplete_deduction`, `handoff_returns_90d`, `signature` and `approval_channel` are never parsed: they are always Halden's values. They are labelled "stated by" whenever the regex happens to match, for example "$60" for the late window or any "label fee" mention for the fee. No answer text is stored.
- **Recommendation:** Parse each field's value from a specific answer and store the persona, question and answer excerpt. Mark the field DEFAULT unless the parsed value equals the value used.

### M12. Ledger cost and tokens are constants, not measurements, and routing has no reasons
- **Scope:** "Stages and routing" ("so every ledger cost is zero"; the "Why this route" column); `src/pipeline.ts:37-39`, `src/llm.ts:56`.
- **Finding:** `ledger()` hardcodes `tokens_in: 0, tokens_out: 0, cost_usd: 0`. No stage passes usage, and `llm.ts` writes usage only to `model-calls.jsonl`. So the cost reads zero even when the model is called (discovery follow-ups, `parseChange`, and every delivery's fact extraction in the app, which no ledger sees). The analyse stage records `model?.model` even when `parseChange` used only patterns. The "Why this route" column describes what each stage does; it gives no reason against an alternative, no measured effect, and no criterion for when the route would change. Routing is fixed (G4).
- **Recommendation:** Return usage from each stage and record it in the ledger, including per-delivery model cost from the app. For each route, state the alternative considered, why it was rejected, and the metric that would trigger a change.

### M13. "Product repos and issues under the harness's own identity" is asserted, not enforced
- **Scope:** "Product repositories and issues"; `src/github.ts:223`, `235-243`, `267-270`; `test/github.test.ts:33`.
- **Finding:** Any token in `HARNESS_GITHUB_TOKEN` is accepted, the trainee's own token included. There is no check that the login differs from the repository owner's human account, or that it is an App or bot. When `/user` returns 401/403, the identity falls back to the literal `github-app[bot]`, which cannot be verified. The test covers only a mock user account (`trp2-harness-bot (github user)`), never the App path. No real repository exists (G5), so there is no evidence on GitHub at all.
- **Recommendation:** Require an App installation token, or a login on an allow-list of machine users, and refuse to proceed otherwise. Record the App id or installation id in the ledger. Run one real creation and link it from RELEASES.md.

### M14. An order interrupted by a restart never reaches a terminal state
- **Scope:** "Restarts" ("An order in progress when the harness stops is not resumed (G7)"); `src/pipeline.ts:259-272`.
- **Finding:** `recover()` restarts the live versions but leaves interrupted orders in `discovering`, `building`, `testing` or `deploying` forever. `order_status` reports that state indefinitely, so Sim Hours waits. The in-memory `inflight` counts and `running` map are lost too, so an old version that was draining is never stopped and never restarted.
- **Recommendation:** On start-up, mark any order that is not terminal as `failed` with a "restarted" note, or resume it from its last ledger stage.

---

## Nits

- **N1.** "Deployment": "reading `live.json` once at the start" is contradicted by the retry loop in `frontdoor.ts:47-48`, which reads it again inside `forward`.
- **N2.** "How a change goes live": the 150 s drain cap is justified in `deploy.ts:58` by "the delivery deadline is 120 s", but `DELIVER_TIMEOUT_MS` defaults to 55 s (`frontdoor.ts:17`). State one deadline.
- **N3.** "Stages and routing" says every order runs the fixed stages, but change orders have no `plan` ledger line (`RESULTS.md`, ord-2: "analyse, implement, evaluate, deploy, release").
- **N4.** `parseChange` gives both ends of the holiday window the order's year (`discovery.ts:134-135`), so a Dec–Jan window ends before it starts. The model patch is applied with `Object.assign` and no validation (`discovery.ts:146`).
- **N5.** `pushMain` puts the base64 token in the git argv (`github.ts:270`), where other local users can see it with `ps`. Use `GIT_ASKPASS` or a credential helper.
- **N6.** `PRODUCT_REPO_URL_BASE` overrides `repo_url` for new products (`pipeline.ts:203`) but not for change orders (`pipeline.ts:245`).
- **N7.** Reply text hardcodes "one year" and "Halden Trail Support" (`policy.ts:190`, `app.ts:177`) instead of reading the mold. A changed `defect_days` would then produce false replies.
- **N8.** The 20 s health-check budget (`deploy.ts:33`) and the per-ticket serialization in the app are not mentioned in the design.
- **N9.** The promptfoo pass repeats every case 3 times while the main gate repeats only money cases, and promptfoo runs only after the main gate passes (`pipeline.ts:153`). It is a second runner over the same 17 cases with the same `lib.ts` judge, not an independent examiner. Say so.

---

## Structural section (Structural Goldfish)

Heading map: `# Design` (H1) → seven H2s: Front door; Discovery and the mold; Stages and routing; Product repositories and issues; Checks and the gate; Deployment and the traffic channel; How a change goes live; Restarts. There are no H3s and no levels are skipped.

- **S1 (Blocker, same root as B4):** The standard's required headers are missing: Problem Statement, Goals & Non-Goals, Proposed Architecture (present only in spirit, spread over the seven H2s), Alternatives Considered, Risks & Mitigations. The only risk content is inline "(Gn)" tags that point to the missing CLAIMS.md.
- **S2 (Major):** The H1 "Design" names no feature, version or scope. The opening paragraph serves as both problem statement and summary.
- **S3 (Major):** No rule-to-check table and no routing-reason table that meets the grading criteria. The one table, "Stages and routing", has a "Why this route" column that states function, not rationale.
- **S4 (Nit):** Section order follows the data flow, but "Restarts" (an operational limit) sits at the same level as the architecture sections. It belongs under Risks.
- **S5 (Nit):** Paths are backticked plainly, with no links. `gate/mutations-2026-12-21-before-edge-cases.json` makes line 88 overflow; split it.
- **S6 (Nit):** DESIGN.md is untracked (`git status`: `?? DESIGN.md`), so the reviewed text is not tied to a commit.
