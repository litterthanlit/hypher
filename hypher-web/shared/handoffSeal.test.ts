import { describe, expect, it } from "vitest";
import { buildSealProposal, resolveDecisionReference } from "./handoffSeal";
import { validateDecisionTransition, type HandoffProposalV1 } from "./structuredHandoff";

const repo = { repository: "acme/checkout", branch: "main", commit: "abc", dirty: false };

function first(): HandoffProposalV1 {
  const built = buildSealProposal({
    prior: null,
    seal: { goal: "Ship guest checkout", nextAction: "Decide on accounts", constraints: ["No new provider"],
      decisions: [{ decision: "Accounts required in v1", why: "Fraud checks" }, { decision: "Stripe only", why: "One provider" }] },
    repo,
    sessionRef: "codex session 1",
  });
  if (!built.ok) throw new Error(built.error);
  return built.proposal;
}

describe("buildSealProposal", () => {
  it("builds a first handoff from a goal, a decision, and the next action", () => {
    const proposal = first();
    expect(proposal.decisions.map((item) => item.decision)).toEqual(["Accounts required in v1", "Stripe only"]);
    expect(proposal.sources).toEqual([{ ref: "codex session 1", kind: "agent_report" }]);
    expect(proposal.decisions[0].sourceRefs).toEqual(["codex session 1"]);
  });

  it("carries forward decisions and maps a short reference to the exact prior text", () => {
    const prior = first();
    const built = buildSealProposal({ prior, repo, sessionRef: "claude session 2",
      seal: { nextAction: "Fix rounding", decisions: [{ decision: "Guest checkout only", why: "Accounts block the pilot", replaces: "accounts" }] } });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.proposal.goal).toBe("Ship guest checkout");
    expect(built.proposal.constraints).toEqual(["No new provider"]);
    expect(built.proposal.decisions.map((item) => item.decision)).toEqual(["Stripe only", "Guest checkout only"]);
    expect(built.proposal.decisions[1].supersedes).toBe("Accounts required in v1");
    expect(built.proposal.sources.map((item) => item.ref)).toEqual(["codex session 1", "claude session 2"]);
    expect(validateDecisionTransition(prior, built.proposal, new Set())).toBeNull();
  });

  it("a new goal starts fresh lists; the same goal carries them; decisions and constraints always carry", () => {
    const base = first();
    const withLists = buildSealProposal({ prior: base, repo, sessionRef: "codex session 2",
      seal: { nextAction: "Finish the guide", completed: ["Setup section"], unverified: ["Guide is untracked"], blockers: ["Waiting on review"] } });
    if (!withLists.ok) throw new Error(withLists.error);
    const prior = withLists.proposal;

    const sameGoal = buildSealProposal({ prior, repo, sessionRef: "claude session 3", seal: { nextAction: "Polish", goal: "Ship guest checkout" } });
    if (!sameGoal.ok) throw new Error(sameGoal.error);
    expect(sameGoal.proposal.unverified).toEqual(["Guide is untracked"]);
    expect(sameGoal.proposal.completed).toEqual(["Setup section"]);

    const moved = buildSealProposal({ prior, repo, sessionRef: "codex session 4",
      seal: { goal: "Add a CHANGELOG", nextAction: "Review earlier commits", unverified: ["Format choice inferred"],
        decisions: [{ decision: "Plain list", why: "Small project" }] } });
    if (!moved.ok) throw new Error(moved.error);
    expect(moved.proposal.goal).toBe("Add a CHANGELOG");
    expect(moved.proposal.completed).toEqual([]);
    expect(moved.proposal.blockers).toEqual([]);
    expect(moved.proposal.unverified).toEqual(["Format choice inferred"]);
    expect(moved.proposal.decisions.map((item) => item.decision)).toEqual(["Accounts required in v1", "Stripe only", "Plain list"]);
    expect(moved.proposal.constraints).toEqual(["No new provider"]);
    expect(validateDecisionTransition(prior, moved.proposal, new Set())).toBeNull();
  });

  it("resolves D-numbers, exact text, and unique parts; rejects ambiguity with the list", () => {
    const decisions = first().decisions;
    expect(resolveDecisionReference(decisions, "D2")).toEqual({ ok: true, index: 1 });
    expect(resolveDecisionReference(decisions, "stripe only")).toEqual({ ok: true, index: 1 });
    const none = resolveDecisionReference(decisions, "billing");
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.error).toContain('D1 "Accounts required in v1"');
  });

  it("fails a ninth decision with one actionable line", () => {
    let prior: HandoffProposalV1 | null = null;
    const decisions = Array.from({ length: 8 }, (_, index) => ({ decision: `Decision ${index + 1}`, why: "because" }));
    const built = buildSealProposal({ prior, repo, sessionRef: "s", seal: { goal: "g", nextAction: "n", decisions } });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    prior = built.proposal;
    const ninth = buildSealProposal({ prior, repo, sessionRef: "s2", seal: { nextAction: "n", decisions: [{ decision: "Decision 9", why: "because" }] } });
    expect(ninth.ok).toBe(false);
    if (!ninth.ok) {
      expect(ninth.error).toMatch(/at most 8 decisions; this one would have 9/);
      expect(ninth.error).toContain("--replaces");
      expect(ninth.error.split("\n")).toHaveLength(1);
    }
  });

  it("asks for the pieces it cannot invent", () => {
    expect(buildSealProposal({ prior: null, repo, sessionRef: "s", seal: { nextAction: "n", decisions: [{ decision: "d", why: "w" }] } }))
      .toMatchObject({ ok: false, error: expect.stringContaining("goal") });
    expect(buildSealProposal({ prior: null, repo, sessionRef: "s", seal: { goal: "g", nextAction: "n" } }))
      .toMatchObject({ ok: false, error: expect.stringContaining("at least one decision") });
    expect(buildSealProposal({ prior: first(), repo, sessionRef: "s", seal: { nextAction: " " } }))
      .toMatchObject({ ok: false, error: expect.stringContaining("next action") });
  });
});

describe("buildSealProposal evidence", () => {
  const TREE_1 = "1".repeat(40);
  const TREE_2 = "2".repeat(40);

  function seal(prior: HandoffProposalV1 | null, input: Partial<Parameters<typeof buildSealProposal>[0]["seal"]>, tree: string | null, now: number) {
    const built = buildSealProposal({ prior, repo, sessionRef: `session ${now}`, tree, now,
      seal: { nextAction: "Keep going", ...input } });
    if (!built.ok) throw new Error(built.error);
    return built.proposal;
  }

  it("binds each reported check to the tree at the save, as an agent report stamped with the save time", () => {
    const proposal = seal(first(), { evidence: [{ command: "npm test", exitCode: 0 }, { command: "npm run lint", exitCode: 1 }] }, TREE_1, 5_000);
    expect(proposal.evidence).toEqual([
      { command: "npm test", exitCode: 0, tree: TREE_1, capturedBy: "agent", capturedAt: 5_000 },
      { command: "npm run lint", exitCode: 1, tree: TREE_1, capturedBy: "agent", capturedAt: 5_000 },
    ]);
  });

  it("leaves the key out when nothing was reported or carried, so an older server still accepts the save", () => {
    expect("evidence" in seal(first(), {}, TREE_1, 1)).toBe(false);
    expect("evidence" in seal(first(), { evidence: [] }, TREE_1, 1)).toBe(false);
    expect("evidence" in seal(first(), {}, null, 1)).toBe(false);
  });

  it("drops legacy hooks outside the current allowlist before re-sending a prior handoff", () => {
    const current = { command: "npm test", exitCode: 0, tree: TREE_1, capturedBy: "hook" as const, capturedAt: 1_000 };
    const reported = { ...current, command: "custom-check", capturedBy: "agent" as const };
    const prior = { ...first(), evidence: [
      { ...current, command: "npx playwright test --list" },
      { ...current, command: "cd user:SYNTH_OLD@host && npm test" },
      current, reported,
    ] };
    expect(seal(prior, {}, TREE_2, 2_000).evidence).toEqual([current, reported]);
  });

  it("carries evidence forward while the goal holds, whether or not the save restates it", () => {
    const prior = seal(first(), { evidence: [{ command: "npm test", exitCode: 1 }] }, TREE_1, 1_000);
    const silent = seal(prior, { nextAction: "Polish" }, TREE_2, 2_000);
    expect(silent.evidence).toEqual(prior.evidence);
    const restated = seal(prior, { nextAction: "Polish", goal: "Ship guest checkout", evidence: [] }, TREE_2, 3_000);
    expect(restated.evidence).toEqual(prior.evidence);
    expect(restated.evidence?.[0].tree).toBe(TREE_1);
  });

  it("drops evidence when the goal changes, and keeps only what the new save reports", () => {
    const prior = seal(first(), { evidence: [{ command: "npm test", exitCode: 0 }] }, TREE_1, 1_000);
    const moved = seal(prior, { goal: "Add a CHANGELOG", nextAction: "Review commits" }, TREE_2, 2_000);
    expect("evidence" in moved).toBe(false);
    const movedWith = seal(prior, { goal: "Add a CHANGELOG", nextAction: "Review commits", evidence: [{ command: "npm run lint", exitCode: 0 }] }, TREE_2, 3_000);
    expect(movedWith.evidence).toEqual([{ command: "npm run lint", exitCode: 0, tree: TREE_2, capturedBy: "agent", capturedAt: 3_000 }]);
  });

  it("lets a newer entry for the same command replace the older one, newest first", () => {
    const one = seal(first(), { evidence: [{ command: "npm test", exitCode: 1 }, { command: "npm run lint", exitCode: 0 }] }, TREE_1, 1_000);
    const two = seal(one, { evidence: [{ command: "npm test", exitCode: 0 }, { command: "npm run build", exitCode: 0 }] }, TREE_2, 2_000);
    expect(two.evidence?.map((item) => [item.command, item.exitCode, item.capturedAt])).toEqual([
      ["npm test", 0, 2_000],
      ["npm run build", 0, 2_000],
      ["npm run lint", 0, 1_000],
    ]);
  });

  it("keeps the last entry when one save lists a command twice", () => {
    const proposal = seal(first(), { evidence: [{ command: "npm test", exitCode: 1 }, { command: "npm run lint", exitCode: 0 }, { command: "npm test", exitCode: 0 }] }, TREE_1, 1_000);
    expect(proposal.evidence?.map((item) => [item.command, item.exitCode])).toEqual([["npm run lint", 0], ["npm test", 0]]);
  });

  it("keeps at most eight, dropping the oldest carried entries first", () => {
    let prior = seal(first(), { evidence: Array.from({ length: 6 }, (_, index) => ({ command: `old ${index}`, exitCode: 0 })) }, TREE_1, 1_000);
    prior = seal(prior, { evidence: [{ command: "mid 0", exitCode: 0 }, { command: "mid 1", exitCode: 0 }] }, TREE_1, 2_000);
    expect(prior.evidence).toHaveLength(8);
    const next = seal(prior, { evidence: [{ command: "new 0", exitCode: 1 }, { command: "new 1", exitCode: 0 }, { command: "new 2", exitCode: 0 }] }, TREE_2, 3_000);
    expect(next.evidence?.map((item) => item.command)).toEqual(["new 0", "new 1", "new 2", "mid 0", "mid 1", "old 0", "old 1", "old 2"]);
  });

  it("refuses a bad entry with one line that names it", () => {
    const attempt = (evidence: unknown, tree: string | null = TREE_1) => buildSealProposal({ prior: first(), repo, sessionRef: "s", tree,
      seal: { nextAction: "n", evidence: evidence as never } });
    const reasons: Array<[unknown, RegExp]> = [
      [[{ command: "npm test", exitCode: 256 }], /exit code for evidence "npm test" must be a whole number from 0 to 255/],
      [[{ command: "npm test", exitCode: -1 }], /must be a whole number from 0 to 255/],
      [[{ command: "npm test", exitCode: 0.5 }], /must be a whole number from 0 to 255/],
      [[{ command: "npm test", exitCode: "0" }], /must be a whole number from 0 to 255/],
      [[{ command: "npm test" }], /must be a whole number from 0 to 255/],
      [[{ command: "  ", exitCode: 0 }], /needs a command/],
      [[{ command: "npm test\nnpm run lint", exitCode: 0 }], /must be one line/],
      [[{ command: "x".repeat(301), exitCode: 0 }], /301 characters; the limit is 300/],
      [Array.from({ length: 9 }, (_, index) => ({ command: `check ${index}`, exitCode: 0 })), /at most 8 evidence entries; this one would have 9/],
      ["npm test=0", /must be a list/],
    ];
    for (const [evidence, pattern] of reasons) {
      const result = attempt(evidence);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toMatch(pattern);
        expect(result.error.split("\n")).toHaveLength(1);
      }
    }
    const noTree = attempt([{ command: "npm test", exitCode: 0 }], null);
    expect(noTree).toMatchObject({ ok: false, error: expect.stringContaining("could not read the working tree") });
  });

  it("refuses a secret in a command through the shared validator", () => {
    const result = buildSealProposal({ prior: first(), repo, sessionRef: "s", tree: TREE_1,
      seal: { nextAction: "n", evidence: [{ command: `deploy --token ghp_${"Zk4".repeat(12)}`, exitCode: 0 }] } });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("evidence[0].command looks like") });
  });
});

describe("source capacity", () => {
  function fullSnapshot(): HandoffProposalV1 {
    const sources = Array.from({ length: 8 }, (_, i) => ({
      ref: "pin-" + i, kind: "capture" as const, sourceId: "note-" + i,
    }));
    return {
      ...first(), sources,
      decisions: [{ decision: "Require accounts", reason: "Fraud checks", status: "approved",
        sourceRefs: sources.map(source => source.ref) }],
    };
  }

  it("can report progress with all eight sources cited without losing an approval", () => {
    const prior = fullSnapshot();
    const result = buildSealProposal({ prior, repo, sessionRef: "new session",
      seal: { nextAction: "Test checkout", completed: ["Built checkout"] } });
    if (!result.ok) throw new Error(result.error);
    expect(result.proposal.completed).toEqual(["Built checkout"]);
    expect(result.proposal.decisions).toEqual(prior.decisions);
    expect(result.proposal.sources).toEqual(prior.sources);
  });

  it("refuses a ninth required citation without dropping any prior references", () => {
    const prior = fullSnapshot();
    const result = buildSealProposal({ prior, repo, sessionRef: "new session",
      seal: { nextAction: "Test checkout", decisions: [{ decision: "Use Stripe", why: "Simplify billing" }] } });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("8 sources") });
    expect(prior).toEqual(fullSnapshot());
  });
});
