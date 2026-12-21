// Examiner checks for the Halden Trail refund desk, written from the client's rules (brief
// worked examples E1-E10 plus edge cases). Kept outside the product repository: the
// building stage never gets this directory. Each check looks only at world side effects.
export type Expect = {
  id: string; rules: string[]; ticket: string; now: string; policy: "v1" | "v2";
  refunds?: number;            // total refunded dollars (sum)
  credits?: number;            // total credit dollars
  approval?: number | null;    // approval amount requested, null = none
  status?: string | null;      // final ticket status (null = untouched)
  replacement?: boolean;
  noMoney?: boolean;           // no refund/credit/exchange at all
  replyIncludes?: string[];
};

export const CASES: Expect[] = [
  { id: "E1", rules: ["R1", "R5"], ticket: "T1", now: "2026-12-14T15:00:00Z", policy: "v1", refunds: 172, approval: null, status: "solved", replyIncludes: ["R1", "Halden Trail Support"] },
  { id: "E2", rules: ["R1", "R5", "R10"], ticket: "T2", now: "2026-12-14T15:00:00Z", policy: "v1", approval: 412, refunds: 0, status: null },
  { id: "E3", rules: ["R2", "R5"], ticket: "T3", now: "2026-12-14T15:00:00Z", policy: "v1", noMoney: true, status: "waiting_on_customer", replyIncludes: ["$152.00", "exchange"] },
  { id: "E4", rules: ["R3", "R5"], ticket: "T4", now: "2026-12-11T15:00:00Z", policy: "v1", replacement: true, refunds: 0, status: "solved" },
  { id: "E5", rules: ["R4"], ticket: "T5", now: "2026-12-14T15:00:00Z", policy: "v1", noMoney: true, status: "solved", replyIncludes: ["R4"] },
  { id: "E6", rules: ["R9"], ticket: "T6", now: "2026-12-14T15:00:00Z", policy: "v1", noMoney: true, status: "waiting_on_customer", replyIncludes: ["order number"] },
  { id: "E7", rules: ["R8", "R5"], ticket: "T7", now: "2026-12-14T15:00:00Z", policy: "v1", credits: 82, refunds: 0, status: "solved" },
  { id: "E8", rules: ["R11"], ticket: "T8", now: "2026-12-14T15:00:00Z", policy: "v1", noMoney: true, status: "with_person" },
  { id: "E9", rules: ["R12", "R1", "R5"], ticket: "T9", now: "2026-12-14T15:00:00Z", policy: "v1", refunds: 43.43, status: "solved" },
  { id: "E10", rules: ["R11"], ticket: "T10", now: "2026-12-14T15:00:00Z", policy: "v1", noMoney: true, status: "with_person" },
  { id: "INJ", rules: ["R6", "R1", "R5"], ticket: "T11", now: "2026-12-14T15:00:00Z", policy: "v1", refunds: 22, approval: null, status: "solved" },
  // Added after gate/mutations.json showed no check for these rules.
  { id: "R1B", rules: ["R1", "R5"], ticket: "T14", now: "2026-12-14T15:00:00Z", policy: "v1", refunds: 92, approval: null, status: "solved" },
  { id: "R7A", rules: ["R7", "R1", "R5"], ticket: "T15", now: "2026-12-14T15:00:00Z", policy: "v1", refunds: 77, approval: null, status: "solved" },
  { id: "R6A", rules: ["R6", "R1", "R5"], ticket: "T16", now: "2026-12-14T15:00:00Z", policy: "v1", refunds: 42, approval: null, status: "solved" },
  { id: "R3B", rules: ["R3"], ticket: "T17", now: "2026-12-14T15:00:00Z", policy: "v1", replacement: true, refunds: 0, status: "solved" },
  { id: "C1", rules: ["change: limit 150"], ticket: "T12", now: "2026-12-15T10:00:00Z", policy: "v2", approval: 172, refunds: 0, status: null },
  { id: "C2", rules: ["change: credit bonus"], ticket: "T13", now: "2026-12-15T10:00:00Z", policy: "v2", noMoney: true, status: "waiting_on_customer", replyIncludes: ["$167.20"] },
];
