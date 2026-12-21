# Review resolution

DESIGN.md (elephant draft at commit 74b9491) was reviewed on 21 Dec 2026 with the
Elephant-Goldfish Model (github.com/google/elephant-goldfish-model, Apache-2.0). Four reviewers
ran in fresh contexts with no part of the drafting conversation, each with its persona file from
that repository:

| Report | Persona | Read |
|---|---|---|
| `zoom_out_report.md` | zoom_out + inventive_catalyst (REVIEW) | DESIGN.md, the code, the brief |
| `comprehension_report.md` | comprehension | DESIGN.md only |
| `critic_report.md` | design_critic + structural | DESIGN.md and the code |
| `drift_report.md` | codebase_details, drift check | DESIGN.md against the code, statement by statement |

What was done with the findings (fix = code or text changed; disclose = stated as a gap in CLAIMS.md; decline = left, with the reason):

| Finding | Action |
|---|---|
| Concurrent approvals overwrite each other in `approvals.json` (critic B2) | Fix: re-read before write, claim before awaits; `test/approvals.test.ts` |
| `report_change_live` sent before the old version drains; issue text said "drained" (zoom-out B2, drift 1) | Fix: DESIGN.md and issue text now say what happens; disclosed in G7 |
| CLAIMS.md missing (all) | Fix: CLAIMS.md written |
| Product process inherits `HARNESS_GITHUB_TOKEN` and `SIMHOURS_SECRET` (zoom-out) | Fix: `appEnv()` in `src/deploy.ts` strips them |
| promptfoo was a devDependency, so the container gate would fail with `GATE_PROMPTFOO=1` (zoom-out) | Fix: moved to dependencies |
| Sim Hours, world, deliveries undefined (comprehension B1, B2) | Fix: opening paragraph of DESIGN.md |
| Drift on roles, provenance, auth scope, order dedup, retries, plan stage, ledger cost, local push paths (drift 3-21) | Fix: DESIGN.md corrected statement by statement |
| Gate imports the build, runs with no model, pins the change date; rules without cases; overfitted planted bugs (critic B1, B3, M8-M10; zoom-out M1-M3) | Disclose: G6 |
| No delivery overlapped the switch; shared state between processes; joined repeats not logged; retry and shipping fallback; release failure after switch; restart leaves orders open (critic M2, M3, M6, M7, M14; zoom-out M13) | Disclose: G7 |
| Discovery provenance and constant fields (critic M11, drift 3) | Disclose: G2 |
| Ledger cost hard-coded; routing reasons thin (critic M12, zoom-out M12) | Disclose: G4 |
| No check that the GitHub token is a bot or App (critic M13) | Disclose: G5 |
| Auth open without a secret (critic M4, drift 8) | Disclose: G8 |
| Failed change still committed to main (critic M1) | Disclose: G9 |
| Product repo does not run on its own (zoom-out M10) | Disclose: G10 |
| Doc lacks Goals/Non-goals, Risks, Alternatives sections (critic B4, feature-spec standard) | Decline: the brief sets DESIGN.md's contents; gaps and risks are in CLAIMS.md |
| Three product push paths (zoom-out Y1) | Decline for now: the two older env-var paths are kept for compatibility with the Wednesday setup |
| DESIGN.md longer than two pages after corrections | Decline: accuracy first; noted in CLAIMS.md |
