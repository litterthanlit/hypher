/**
 * The shadow comparison: a saved v1 snapshot against the ledger's v1 window. It has to say nothing
 * about a clean save, name every real difference, and keep the differences the design chose apart
 * from the ones nobody did.
 */
import { describe, expect, it } from "vitest";
import { compareShadow, SHADOW_MAX_LINES } from "./ledgerShadow";
import type { HandoffProposalV1 } from "./structuredHandoff";

const repo = { repository: "acme/app", branch: "main", commit: "abc123", dirty: false };
const TREE = "a".repeat(40);

function snapshot(overrides: Partial<HandoffProposalV1> = {}): HandoffProposalV1 {
  return {
    schemaVersion: 1,
    goal: "Ship guest checkout",
    constraints: ["No new payment provider"],
    decisions: [{ decision: "Use Postgres", reason: "Team knows it", sourceRefs: ["chat"] }],
    completed: ["Cart totals"],
    unverified: ["Fix rounding"],
    blockers: ["CI is red"],
    nextAction: "Fix rounding in totals.ts",
    sources: [{ ref: "chat", kind: "agent_report" }],
    repo,
    evidence: [{ command: "npm test", exitCode: 1, tree: TREE, capturedBy: "agent", capturedAt: 1_000 }],
    ...overrides,
  };
}

const clean = { diffs: [], diffCount: 0, expected: [], expectedCount: 0 };

describe("compareShadow", () => {
  it("finds nothing between a snapshot and itself", () => {
    expect(compareShadow({ snapshot: snapshot(), window: snapshot() })).toEqual(clean);
  });

  it("does not mind order, case, the sources it rebuilds, or repo", () => {
    const window = snapshot({
      constraints: ["NO NEW PAYMENT PROVIDER"],
      completed: ["cart totals"],
      sources: [{ ref: "hypher-ledger", kind: "agent_report" }, { ref: "chat", kind: "agent_report" }],
      repo: { ...repo, commit: "different" },
    });
    expect(compareShadow({ snapshot: snapshot({ unverified: ["Fix rounding", "Add docs"] }), window: { ...window, unverified: ["Add docs", "Fix rounding"] } })).toEqual(clean);
  });

  it("reads a stored source by its ID and an agent report by its label, on both sides", () => {
    const saved = snapshot({
      decisions: [{ decision: "Use Postgres", reason: "Team knows it", sourceRefs: ["a", "b"] }],
      sources: [{ ref: "a", kind: "capture", sourceId: "obj_9" }, { ref: "b", kind: "agent_report" }],
    });
    // The window names a source by the ID, as the ledger keeps it.
    const shown = snapshot({
      decisions: [{ decision: "Use Postgres", reason: "Team knows it", sourceRefs: ["obj_9", "b"] }],
      sources: [{ ref: "obj_9", kind: "capture", sourceId: "obj_9" }, { ref: "b", kind: "agent_report" }],
    });
    expect(compareShadow({ snapshot: saved, window: shown })).toEqual(clean);
    const other = snapshot({ decisions: [{ decision: "Use Postgres", reason: "Team knows it", sourceRefs: ["obj_10", "b"] }], sources: [{ ref: "obj_10", kind: "capture", sourceId: "obj_10" }, { ref: "b", kind: "agent_report" }] });
    expect(compareShadow({ snapshot: saved, window: other }).diffs).toEqual(["decision \"Use Postgres\": sources differ (ledger 2, saved 2)"]);
  });

  describe("names a difference nobody chose", () => {
    const only = (window: Partial<HandoffProposalV1>, saved: Partial<HandoffProposalV1> = {}) =>
      compareShadow({ snapshot: snapshot(saved), window: snapshot(window) });

    it("goal and next action", () => {
      expect(only({ goal: "Something else" }).diffs).toEqual(['goal: ledger "Something else", saved "Ship guest checkout"']);
      expect(only({ nextAction: "Other" }).diffs).toEqual(['next action: ledger "Other", saved "Fix rounding in totals.ts"']);
    });

    it("a line one side lacks, in each list", () => {
      expect(only({ constraints: [] }).diffs).toEqual(['constraint saved but not in the ledger: "No new payment provider"']);
      expect(only({ completed: [] }).diffs).toEqual(['completed saved but not in the ledger: "Cart totals"']);
      expect(only({ unverified: ["Fix rounding", "Extra"] }).diffs).toEqual(['unverified in the ledger but not in the saved snapshot: "Extra"']);
      expect(only({ blockers: [] }).diffs).toEqual(['blocker saved but not in the ledger: "CI is red"']);
    });

    it("a decision one side lacks, or that differs in reason, approval, replacement, or sources", () => {
      expect(only({ decisions: [{ decision: "Use Redis", reason: "r" }] }).diffs).toEqual([
        'decision saved but not in the ledger window: "Use Postgres"',
        'decision in the ledger window but not saved: "Use Redis"',
      ]);
      const d = (extra: object) => [{ decision: "Use Postgres", reason: "Team knows it", sourceRefs: ["chat"], ...extra }];
      expect(only({ decisions: d({ reason: "Other" }) }).diffs[0]).toContain("reason differs");
      expect(only({ decisions: d({ status: "approved" }) }).diffs).toEqual(['decision "Use Postgres": the ledger shows it approved, the saved snapshot does not']);
      expect(only({}, { decisions: d({ status: "approved" }) }).diffs).toEqual(['decision "Use Postgres": saved as approved, the ledger does not show it approved']);
      expect(only({ decisions: d({ supersedes: "Use MySQL" }) }, { decisions: d({ supersedes: "Use Oracle" }) }).diffs[0]).toContain('saved as replacing "Use Oracle", the ledger shows "Use MySQL"');
      expect(only({}, { decisions: d({ supersedes: "Use MySQL" }) }).diffs[0]).toContain("the ledger shows no replacement");
      expect(only({ decisions: d({ sourceRefs: [] }) }).diffs[0]).toContain("sources differ");
    });

    it("a check the ledger lacks or holds differently", () => {
      expect(only({ evidence: [] }).diffs).toEqual(['check saved but not in the ledger: "npm test"']);
      expect(only({ evidence: [{ command: "npm test", exitCode: 0, tree: TREE, capturedBy: "agent", capturedAt: 1_000 }] }).diffs).toEqual(['check "npm test": ledger and saved snapshot hold different records']);
    });

    it("keeps the first lines and counts them all", () => {
      const many = Array.from({ length: 30 }, (_, at) => `Task ${at}`);
      const result = only({ unverified: many });
      expect(result.diffs).toHaveLength(SHADOW_MAX_LINES);
      expect(result.diffCount).toBe(31);
    });
  });

  describe("sets apart a difference the design chose", () => {
    it("a constraint the snapshot left out and the ledger keeps", () => {
      const result = compareShadow({ snapshot: snapshot({ constraints: [] }), window: snapshot() });
      expect(result).toMatchObject({ diffCount: 0, expectedCount: 1 });
      expect(result.expected[0]).toBe('constraint left out of the snapshot and kept by the ledger: "No new payment provider"');
    });

    it("a check the snapshot left out, because evidence only accumulates", () => {
      const result = compareShadow({ snapshot: snapshot({ evidence: undefined }), window: snapshot() });
      expect(result).toMatchObject({ diffCount: 0, expectedCount: 1 });
      expect(result.expected[0]).toContain("check left out of the snapshot and kept by the ledger");
    });

    it("a replacement the ledger remembers and the snapshot stopped saying", () => {
      const window = snapshot({ decisions: [{ decision: "Use Postgres", reason: "Team knows it", sourceRefs: ["chat"], supersedes: "Use MySQL" }] });
      const result = compareShadow({ snapshot: snapshot(), window });
      expect(result).toMatchObject({ diffCount: 0, expectedCount: 1 });
      expect(result.expected[0]).toContain('the ledger remembers it replaced "Use MySQL"');
    });

    it("an approval that could not be verified, and only for the decision named", () => {
      const approved = snapshot({ decisions: [{ decision: "Use Postgres", reason: "Team knows it", status: "approved", sourceRefs: ["chat"] }] });
      const result = compareShadow({ snapshot: approved, window: snapshot(), downgraded: new Set(["use postgres"]) });
      expect(result).toMatchObject({ diffCount: 0, expectedCount: 1 });
      expect(result.expected[0]).toContain("approval not verified");
      expect(compareShadow({ snapshot: approved, window: snapshot(), downgraded: new Set(["something else"]) }).diffCount).toBe(1);
    });

    it("treats a line saved as both done and open as done, the way the diff does", () => {
      const saved = snapshot({ completed: ["Cart totals"], unverified: ["Cart totals", "Fix rounding"] });
      expect(compareShadow({ snapshot: saved, window: snapshot() })).toEqual(clean);
    });
  });
});
