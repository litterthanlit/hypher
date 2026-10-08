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
