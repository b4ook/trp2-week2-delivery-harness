# Comprehension Goldfish report: DESIGN.md

Target: `/home/claude/trp2-week2-delivery-harness/DESIGN.md` (read alone, with no other repository file). Mode: REVIEW. No document standard used.

## What this proposes

This document describes a "harness" that acts as a delivery service for an outside party called Sim Hours. Sim Hours sends an order through an MCP server (four tools, authenticated with a bearer secret and an HMAC signature). The harness interviews the client's people by role and turns their answers into a "mold", a JSON file of refund-policy numbers that records where each number came from. It copies a fixed refund-desk app template and the mold into a new product repository (on GitHub when it has a token, otherwise locally). A separate gate process tests the release with hidden checks against a mock world. The harness then runs each version as its own process and sends live "deliveries" to whichever version `live.json` names. A change order builds a new minor version, gates it, starts it next to the old one, switches the pointer in one write, drains the old version and reports that the change is live. No stage uses a model yet, and the known gaps are numbered G1 to G7.

## How the existing system works, per this document

The document describes the harness as built. It does not set out an earlier system to compare it with. The surrounding system, as far as I can tell, is this. Sim Hours is an outside simulation (a "world") that issues orders, exposes people to question (`ask_person`), sends delivery traffic and approval events, and accepts release calls (`mark_build_complete`, `report_change_live`). Sim Hours can reach the harness over https or over its own "relay". A different program served the Week 2 interim runs of 16 Dec over that relay. A "Week 1 router" exists, but the harness does not use it. My understanding of what Sim Hours and the "world" are comes from inference, not from the text. See finding 1.

---

## Findings

### 1. 🔴 Blocker: "Sim Hours" and "the world" are never defined
- **Affected scope:** the opening paragraph ("takes an order from Sim Hours"), "Discovery and the mold" ("the world's `view`"), the stage table ("world call"), "Checks and the gate" ("fresh mock world", "the world's side effects").
- **Rationale:** The whole design reacts to these two things, yet the document never says what Sim Hours is (a client simulator, a grading platform, a marketplace?) or what "the world" is, or whether the two are the same. It never lists what a world exposes, apart from the tool names that appear in passing (`view`, `ask_person`, `mark_build_complete`, `report_change_live`). There is no link to their documentation. Without this, a reader cannot tell what a "side effect" is, which makes the gate's pass criterion opaque. They also cannot tell who sends deliveries, or what "release" means to the receiver.

### 2. 🔴 Blocker: the main nouns (order, change order, delivery, ticket, approval event) have no shape
- **Affected scope:** "Front door", "Deployment and the traffic channel", "How a change goes live".
- **Rationale:** The document never says what an order contains: which product, which client, which fields. It also never says whether every order is a refund desk. "Delivery" is the unit of live traffic, but its contents are never described. Later text speaks of "tickets", "order and line" and "an approval event" without saying how they relate to a delivery. `virtual_now` appears once ("dated from the order's `virtual_now`") with no explanation of virtual time. As a result, I could not paraphrase "How a change goes live" past the mechanics. The claim that "earlier tickets keep their policy" depends on how the app compares a ticket's date with a dated policy entry, and the document does not explain that.

### 3. 🟠 Major: "Factory contract v1" is unlinked
- **Affected scope:** "Front door" ("the four Factory contract v1 tools").
- **Rationale:** The document names the contract as the authority for the interface, but gives no link or summary. It lists no arguments, no return shapes and no error behaviour for `describe`, `submit_order`, `order_status` or `deliver`. A reader cannot check that the front door conforms, and cannot see what `order_status` returns for each state.

### 4. 🟠 Major: "Halden Trail" appears only at the end, with no introduction
- **Affected scope:** "Checks and the gate" (`checks/halden-cases.ts`; "The checks are written for Halden Trail only (G6)").
- **Rationale:** The text suggests Halden Trail is the current client, or the world scenario, but the document never says so. It also never says whether the harness serves other clients or whether discovery is client-specific. The related limit, that `buildRefundMold` and the refund-desk template are the only product type, is implied and never stated as a scope boundary.

### 5. 🟠 Major: "builders" don't match the implement stage
- **Affected scope:** the opening paragraph ("checks the builders never see"), "Checks and the gate" ("The builders never get them").
- **Rationale:** The stage table and G3 say no agent writes code: the implement stage only copies a template. So the reader can't tell who the "builders" are, or what threat the hidden-check isolation guards against. It may be future coding agents, or the template's authors. One sentence on the intended threat model would make the isolation argument readable.

### 6. 🟠 Major: course and timeline context is assumed
- **Affected scope:** "Front door" ("The Week 2 interim runs (16 Dec) … a different program"), "Stages and routing" ("Week 1's router is not wired in").
- **Rationale:** The document assumes the reader knows the Week 1 and Week 2 programme, what Week 1's router routed, and which "different program" served the interim runs. It also doesn't say why a routing change would be expected (G4). A reader who joins now can't judge whether these are important gaps or historical notes.

### 7. 🟠 Major: the transport limit is unexplained
- **Affected scope:** "Front door", the "Transport limit" paragraph.
- **Rationale:** The document doesn't say why the front door "needs an https address", what Sim Hours' relay is, how it differs from direct https, or what a "relay client" would do. The reader learns that a deployment constraint exists, but not what it blocks in practice: can the harness be graded or reached at all today?

### 8. 🟠 Major: failure paths are only partly specified
- **Affected scope:** "Stages and routing", "Deployment and the traffic channel", "Restarts".
- **Rationale:**
  - "How a change goes live" covers a change order whose gate or health check fails, but nothing covers a failed gate on a new product's first build. Does the order fail? Does the issue stay open?
  - `deliver` stores "the first answer" per request id. If the first attempt failed because the live process was down, does that failure get replayed forever?
  - "An order in progress when the harness stops is not resumed (G7)". The document doesn't say what state that order is left in, what `order_status` then reports, or whether a repeat `submit_order` with the same id returns the stale first answer.

### 9. 🟠 Major: rule ids R1–R7 and the case count have no key
- **Affected scope:** "Checks and the gate" ("the four misses (R1 boundary, R3, R6, R7)", "the same 17 cases").
- **Rationale:** The R-numbered rules are never listed or defined, so the mutation result (6/10 → 10/10) can't be read as coverage of anything specific. The document also never says that 17 is the count after the four new cases were added. "Ten bugs" are not described either.

### 10. 🟡 Nit: the drain timing is ambiguous
- **Affected scope:** "How a change goes live" ("The old process stops only when its in-flight count is zero (or after 150 s) plus 5 s").
- **Rationale:** The likely reading is "max(in-flight drains, 150 s timeout) + 5 s grace", but the parenthesis makes this unclear. The text also doesn't say whether a delivery still running at 150 s is cut off, or what its caller receives.

### 11. 🟡 Nit: "a model when one is available" is vague
- **Affected scope:** "Discovery and the mold" (`parseChange`).
- **Rationale:** The document doesn't say which model is used, or how "available" is decided (an env var? a key?). It also doesn't say how model output is reconciled with the pattern results. This sits uneasily with "No stage calls a model in the recorded runs."

### 12. 🟡 Nit: locations and names are left unstated
- **Affected scope:** several sections.
- **Rationale:**
  - The location of `PROVENANCE.json` (per product? inside the product repo?) is not given.
  - "the order record on disk" has no path, although "Restarts" says "under the harness root".
  - "three `src/` helpers" are not named.
  - `CHECK_REPEAT` and `GATE_PROMPTFOO` have no stated defaults; the text gives 3 runs, but not whether that is the default.
  - The ledger's `harness` field is not explained: does it differ from the "Done by" column?
  - "rehearsal" ("runs a whole rehearsal", "Both rehearsals") is used as a term of art but never defined.

### 13. 🟡 Nit: forward reference and file order in the mutation citation
- **Affected scope:** "Discovery and the mold" ("listed … in the build issue"), "Checks and the gate" (mutation file citation).
- **Rationale:** "the build issue" is used before the GitHub section explains that the harness opens issues. The parenthetical citation lists the before-edge-cases file and then `gate/mutations.json`. That order matches first run → second run, but the pairing is only implied.

### 14. 🟡 Nit: the gap list lives elsewhere
- **Affected scope:** the opening paragraph ("Known gaps are numbered in CLAIMS.md"), G1–G7 throughout.
- **Rationale:** Each G-number comes with a short inline statement of the gap, which mostly makes up for this. Still, the reader can't see the full wording or any planned fixes without leaving the document. An acceptable link, noted for completeness.
