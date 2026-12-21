# Design

Sim Hours is 10 Academy's simulator: it plays a client, sends the harness an order through the
Factory contract v1, gives it a "world" (the client's help desk, payments and team chat, reached as
MCP tools with tokens), then sends live traffic ("deliveries": tickets and events such as an
approval decision) with a virtual clock (`virtual_now`). Halden Trail is the Week 2 practice
client: an outdoor-gear shop with a refund desk and rules R1 to R12.

The harness takes an order from Sim Hours, finds out what the client's people know, writes a
mold, builds a product from it, gates the build on checks the builders never see, deploys it and
serves live traffic, and ships change orders without stopping that traffic. This page says how
each part works and where it stops holding. Known gaps are numbered in CLAIMS.md.

## Front door

`src/frontdoor.ts` is an MCP server (Streamable HTTP, `POST /mcp`) with the four Factory
contract v1 tools: `describe`, `submit_order`, `order_status` and `deliver`. `describe` is open
because Sim Hours calls it before a secret exists. Every other call needs the bearer secret and a
fresh `X-SimHours-Signature` (`t=<unix>,v1=HMAC-SHA256(secret, "<t>.<raw body>")`, within 300 s of
now either way). These checks apply to `tools/call` and only when `SIMHOURS_SECRET` is set; with no
secret the front door is open (G8). `submit_order` answers at once and runs the order in the
background; an order id seen before is not run again and gets "already received" with its state.
`order_status` reads the order record on disk (`orders/<id>.json`).

Transport limit: the front door needs an https address. The Week 2 interim runs (16 Dec) were
served by a different program over Sim Hours' relay (CLAIMS.md, G1); this harness has no relay
client yet.

## Discovery and the mold

`src/discovery.ts` reads the world's `view`, finds the client's people, and asks each one the
questions for their role (ops, finance, support, it; an owner counts as ops, anyone else gets the
support questions; at most 24 questions) with `ask_person`. Every question
and answer is written to `conversations/<order>.jsonl` as it happens. `buildRefundMold` turns the
answers into a mold: a JSON file of policy numbers (windows, fees, approval limit, hand-off rules,
reply signature, approval channel). Only three numbers are read from answers (refund window,
approval limit, label fee); the other fields are the refund-desk template's values. Each field's
source is in the product's `PROVENANCE.json`: the person whose answer matched, or `DEFAULT:` with
the reason. Defaults are listed in the mold's `defaults` and in the build issue. A person's answer
is matched by keyword, and the answer text itself is in `conversations/`, not in the provenance
(G2). The questions are fixed per role; with a model, each person also gets one follow-up written
from their answers.

A change order is read by `parseChange`: patterns for windows, percentages and dollar limits, and a
model only if no pattern matched and a model is configured. The text and what was read from it are appended to the order's
conversation log. If nothing can be read, the order fails and the live version stays.

## Stages and routing

`src/pipeline.ts` runs each order through fixed stages and writes one ledger line per stage run
(`ledger/<product>.jsonl`: order, run, stage, harness, model, time, tokens, cost, outcome,
commit, and for implement the issue, product repo and identity):

| Stage | Done by | Why this route |
|---|---|---|
| analyse | discovery (questions) or change-reader | Questions need the world; reading numbers is arithmetic. Change orders skip plan. |
| plan | mold-writer (code) | The mold is data with provenance; no model needed. |
| implement | template-builder (refund-desk) | Copies the refund-desk template and the mold into the product repo. |
| evaluate | examiner checks, separate process | Kept out of the builders' reach (below). |
| deploy | deploy / blue-green | Process per version (below). |
| release | world call | `mark_build_complete` or `report_change_live`. |

No stage calls a model in the recorded runs. The ledger's tokens and cost fields are written as 0
by `ledger()` and are not yet measured from model calls (G4), so "zero" only holds because no
model ran. The implement stage
copies a template; no coding agent writes product code (G3). Routing is fixed per stage; Week 1's
router is not wired in, and no routing change has been made (G4).

## Product repositories and issues

`src/github.ts` gives the harness its own GitHub identity: `HARNESS_GITHUB_TOKEN` (a GitHub App
installation token or a machine user's token) and `HARNESS_GITHUB_OWNER`. For each new product the
harness creates a private repository named after the product, opens an issue for the stage's work
(build, or change order), commits with `Issue: <repo>#<n>` and `Built-by: <login>` in the message,
pushes `main` with its token, and closes the issue on release with the version, commit and gate
result. The ledger's implement entry names the commit, issue, repository and identity, so a
release in RELEASES.md can be traced to its ledger entry and issue. Without the two variables the
issues stay local (`issues/*.md`, numbered `#n`), the identity reads `trp2-delivery-harness (local)`,
and the repository is pushed only if `PRODUCT_GIT_REMOTE_BASE` or `SIMHOURS_GIT_REMOTE` is set.
Nothing checks that the token belongs to a bot or App rather than a person (G5). A build that
fails the gate is still committed to the product repository's `main` (G9). `test/github.test.ts` runs a whole rehearsal against a mock GitHub (`mock/github.ts`)
and checks the repository, both issues, the token on every call and the commit trailers. No
product repository has been created on real GitHub yet (G5).

## Checks and the gate

The checks live in this repository under `checks/`. The builders never get them: the implement
stage copies only `apps/refund-desk/` and three `src/` helpers into the product repository, and
the release directory is a `git archive` of that repository plus a link to the harness's
`node_modules`, so the product does not run on its own (G10). The gate (`gate()` in
`src/pipeline.ts`) runs `checks/run-checks.ts` in a separate process against the release's
`app.ts` and `mold.json`, with a fresh mock world per case, and judges only the world's side
effects. Each case also re-sends its delivery and its approval event, so a repeat must change
nothing. Cases that move money run 3 times from scratch (`CHECK_REPEAT`, default 3). Limits of this
gate (G6): it imports the build into the examiner's process and reads the verdict from stdout; it
runs the app with no model, so the model path that reads customer text live is not tested; and it
pins the change policy's start date to 15 Dec, so the order's own `virtual_now` dating is not tested. A release goes ahead
only if every check passes; the verdict is written to `gate/<product>-<version>.json`.

`checks/promptfoo/` is a second examiner configuration: promptfoo runs the same cases (17 on a
changed build; on 1.0.0 the two change cases report as skipped passes) through
a custom provider (`provider.mjs` → `checks/case-cli.ts`), each 3 times. With `GATE_PROMPTFOO=1`
the gate requires it too and stores its output beside the verdict. No model is involved; promptfoo
is the test runner and report.

Which rule each check covers is in `checks/halden-cases.ts` (`rules` per case). `npm run mutate`
plants ten bugs in copies of the refund desk and records which checks catch each one
(`gate/mutations.json`, with an unmutated control that must pass). The first run caught 6 of 10;
the four misses (R1 boundary, R3, R6, R7) led to four new cases, and the second run caught 10 of 10
(`gate/mutations-2026-12-21-before-edge-cases.json`, `gate/mutations.json`). The same mutants were
used before and after, so 10 of 10 overstates how well new bugs would be caught, and no mutant
touches dating, state, dedup, the switch or reading customer text. The checks are written for
Halden Trail only, and some rule branches still have no case (G6).

## Deployment and the traffic channel

`src/deploy.ts` runs each released version as its own process on its own port and waits for its
`/health`. `products/<id>/live.json` names the live version. `deliver` in the front door keeps
the first answer per `product_id:request_id` on disk (`delivery-results.jsonl`) and returns it for
any repeat, and joins a repeat that arrives while the first is still running (that joined repeat
is not logged). It forwards the delivery to the live version's process, reading `live.json` at the
start of each try (one retry), and logs each delivery to `deliveries/<run>.jsonl` with its request
id, the version that served it, its status and time. A delivery that errors is not kept as a first
answer. Inside the app, money moves carry idempotency keys built from order and line (approvals add
the amount; replies and notes hash their text), never the delivery id. The old and new versions
share one state folder; within one process approval records are re-read before each write, but
two processes writing at the same moment are not locked (G7).

## How a change goes live

The change order builds a new version (minor version up) with the new policy appended to the
mold and dated from the order's `virtual_now`, so earlier tickets keep their policy. The gate
runs on it. The new version starts beside the old one and must pass `/health`; then `live.json`
is rewritten in one write, and the harness then calls `report_change_live` at once. The old process
keeps running in the background: it stops 5 s after its in-flight count reaches zero, or after
150 s at most (the delivery deadline is 120 s). A delivery that read `live.json` before the switch
finishes on the old version; deliveries after it go to the new one. If the gate or the health check
fails, the old version stays live and the order fails. If `report_change_live` fails, the new
version is already live while the order reads failed. Both rehearsals show deliveries served by
1.0.0 before the switch and by 1.1.0 after (`deliveries/`), but in neither did a delivery overlap
the switch, so serving during the switch is shown by the code, not by a record (G7).

## Restarts

Orders, products, the live pointer and delivery answers are on disk under the harness root, and
`recover()` restarts each product's live version on start-up. An order in progress when the
harness stops is not resumed and never reaches a final state (G7).

## Review

This page was reviewed with the Elephant-Goldfish Model (google/elephant-goldfish-model): four
fresh reviewers with no earlier context (zoom-out, comprehension, design critic, drift against the
code). Their reports and what was done with each finding are in `reviews/egm/`.
