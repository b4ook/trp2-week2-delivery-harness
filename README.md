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

## Rehearse and check

- `npm run checks` runs the examiner's checks (`checks/`) against `apps/refund-desk` with a v2 mold.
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

## Credits

Uses the MCP TypeScript SDK (MIT). Everything else in this repository was written for this week.
Week 1's routed harness (b4ook/trp2-week1-routed-harness) is not yet wired in: stage routing is planned for Friday.

## Known gaps (Wednesday)

- The world's tool argument names are guessed from the brief; `src/world.ts` maps common aliases
  using each tool's published schema. The contract check run will show the real shapes.
- For Halden Trail the app is a template filled from the mold, not code written by agents. Agent
  coding stages, an examiner on a separate model, and mutation testing come before Friday.
