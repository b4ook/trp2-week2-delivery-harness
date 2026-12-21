# TRP2 Week 2: delivery harness

A Factory contract v1 harness for Sim Hours. It takes an order through discovery, a mold, a
product repository, examiner checks (the gate), deployment and live traffic, and ships change
orders with a blue-green switch.

## Start it

```sh
npm ci
SIMHOURS_SECRET=<registration secret> PORT=8080 npm start
```

The front door is `POST /mcp` (MCP Streamable HTTP). `GET /healthz` says whether the secret is set.
Sim Hours needs an **https** address: put the server behind Caddy on a VPS, or run
`cloudflared tunnel --url http://localhost:8080` and register the `https://…trycloudflare.com/mcp` address.

Registration: Sim Hours calls `describe` before you have the secret, so `describe` is open.
Every other tool call needs the bearer secret and a fresh `X-SimHours-Signature`. Set
`SIMHOURS_SECRET` and restart after registering; state on disk survives the restart.

| Variable | Meaning |
|---|---|
| `SIMHOURS_SECRET` | Registration secret (enables signature checks) |
| `PORT` | Front door port (default 8080) |
| `HARNESS_ROOT` / `SIMHOURS_WORKDIR` | Where orders, products, ledger, deliveries live (default `./var`) |
| `PRODUCT_GIT_REMOTE_BASE` / `SIMHOURS_GIT_REMOTE` | Optional: push product repos there |
| `HARNESS_REPO_URL` | Shown by `describe` |
| `HARNESS_MODEL`, `OPENROUTER_API_KEY` | Optional model for reading tickets when the order brings no gateway |
| `HARNESS_GITHUB_TOKEN`, `HARNESS_GITHUB_OWNER` | The harness's own GitHub identity (GitHub App installation token or machine user). With both set, each product repository and its issues are created on GitHub by the harness |
| `HARNESS_GITHUB_APP_SLUG`, `HARNESS_GITHUB_API` | App name shown in commits when the token is an App token; API base (tests point it at `mock/github.ts`) |
| `CHECK_REPEAT` | How many times the gate runs each money-moving check (default 3) |
| `GATE_PROMPTFOO=1` | The gate also runs the promptfoo examiner and requires it to pass |

## Registered coding harnesses and models

`describe` lists the harness's stages. There is no external coding harness: the implement stage is
the harness's own template builder (refund desk). Models: none by default. A model is used only to
read customer text and change orders, from the order's `model_gateway`, the sandbox's `SIMHOURS_MODEL_*`
variables, or `OPENROUTER_API_KEY` + `HARNESS_MODEL`. No model ran in the recorded rehearsals.

## Rehearse and check

- `npm test` runs the tests: a whole rehearsal against a mock GitHub, and concurrent approvals.
- `npm run checks` runs the examiner's checks (`checks/`) against `apps/refund-desk` with a v2 mold. Money-moving cases run 3 times.
- `npm run checks:promptfoo` runs the same cases through promptfoo (`checks/promptfoo/`), 3 times each.
- `npm run mutate` plants ten bugs in copies of the refund desk and writes which checks caught each to `gate/mutations.json`.
- `npm run sim` plays a whole run locally against `mock/world.ts` (a stand-in for the Halden Trail
  world, not Sim Hours): build, bursts with a help-desk outage, duplicate approvals, an injected
  instruction, the change order mid-shift and re-sends. It prints PASS/FAIL per expected outcome.

## Layout

- `src/frontdoor.ts`: MCP front door, signature check, delivery dedup by `request_id`, delivery log.
- `src/pipeline.ts`: order stages (analyse, plan, implement, evaluate, deploy, release), ledger, product repos.
- `src/discovery.ts`: questions to the client's people, mold writer with provenance, change-order reader.
- `src/deploy.ts`: one process per version, health check, live pointer, drain and stop.
- `apps/refund-desk/`: the refund desk template. `policy.ts` is the policy as a pure function in cents;
  `extract.ts` reads a message into fields (customer text never sets an amount); `app.ts` runs side effects
  with idempotency keys derived from order and line.
- `checks/`: examiner checks, run by the gate in a separate process. Not copied into product repos.
- `mock/`: local world and run simulator for testing.

Records written under the root: `ledger/`, `conversations/`, `deliveries/<run_id>.jsonl`, `releases.jsonl`,
`gate/`, `world-calls.jsonl`, `products/<id>/repo` (git), `products/<id>/state/decisions.jsonl`.

## Records

After a Sim Hours run, copy its records in and rebuild the reports:

```sh
npm run records:export -- <harness root, e.g. ./var> <run label> "<what produced it>"
npm run records:docs
```

This fills `ledger/<label>/`, `conversations/<label>/`, `molds/<label>/`, `gate/<label>/`,
`releases/<label>.jsonl`, `deliveries/<label>.jsonl` and `records/<label>.md`, and regenerates
RELEASES.md and RESULTS.md from every record. The records here now are local rehearsals only
(see CLAIMS.md).

## Credits

Reused, not written here: the MCP TypeScript SDK (MIT), zod (MIT) and promptfoo (MIT) as npm
dependencies. DESIGN.md was reviewed with the method and reviewer personas of the Elephant-Goldfish
Model (google/elephant-goldfish-model, Apache-2.0); its files are not copied into this repository.

Written for this week (our own parts): everything under `src/`, `apps/`, `checks/`, `mock/`,
`scripts/` and `test/`, and the documents. Week 1's routed harness (b4ook/trp2-week1-routed-harness)
is not wired in.

## Documents

DESIGN.md (how it works), CLAIMS.md (claims, known gaps, note to a client), RELEASES.md and
RESULTS.md (generated from records), `reviews/egm/` (design review and what was done with it).
