/**
 * Keeping a note true: a save can retire a rule, a rule can belong to one branch, an old note says it is
 * old, and an approved decision that does not fit the saved list is still shown. Each with the decision
 * ledger off (the handoff note) and on (the ledger note).
 */
import { describe, expect, it } from "vitest";
import { composeLedgerNote } from "./ledgerNoteLocal";
import { renderHandoffNote, type HandoffNoteInput } from "./handoffNote";
import { buildSealProposal, type SealInput } from "./handoffSeal";
import { renderLedgerNote } from "./ledgerNote";
import { planLedgerSeal } from "./ledgerSeal";
import { constraintAdd, decisionAdd, LedgerSim, seal } from "./ledgerTestKit";
import type { HandoffProposalV1 } from "./structuredHandoff";

const DAY = 24 * 60 * 60_000;
const NOW = 1_800_000_000_000;
const repoOn = (branch: string) => ({ repository: "acme/checkout", branch, commit: "abc", dirty: false });

function saved(input: Partial<SealInput> = {}, prior: HandoffProposalV1 | null = null, branch = "main"): HandoffProposalV1 {
  const built = buildSealProposal({
    prior,
    repo: repoOn(branch),
    sessionRef: `codex session ${prior ? 2 : 1}`,
    seal: { nextAction: "Fix rounding", ...(prior ? {} : { goal: "Ship guest checkout", decisions: [{ decision: "Stripe only", why: "One provider" }] }), ...input },
  });
  if (!built.ok) throw new Error(built.error);
  return built.proposal;
}

const refusal = (seal: Partial<SealInput>, prior: HandoffProposalV1) => {
  const built = buildSealProposal({ prior, repo: repoOn("main"), sessionRef: "s", seal: { nextAction: "Next", ...seal } });
  return built.ok ? null : built.error;
};

const note = (proposal: HandoffProposalV1, extra: Partial<HandoffNoteInput> = {}) =>
  renderHandoffNote({ proposal, revision: 3, now: NOW, savedAt: NOW - 60_000, ...extra });
const line = (text: string, prefix: string) => text.split("\n").find((item) => item.startsWith(prefix)) ?? "";

describe("retiring a rule, ledger off", () => {
  const eight = saved({ constraints: ["One small cleanup PR", ...Array.from({ length: 7 }, (_, i) => `Rule ${i}`)] });

  it("removes only the rule it names, by its number or its words, and makes room for a new one", () => {
    for (const constraint of ["C1", "one small cleanup pr", "cleanup"]) {
      const next = saved({ retireConstraints: [{ constraint, why: "The work moved on" }], constraints: ["Ask before spending"] }, eight);
      expect(next.constraints).toEqual([...eight.constraints.slice(1), "Ask before spending"]);
    }
  });

  it("removes nothing when the rule is unclear, has no reason, or is named twice", () => {
    expect(refusal({ retireConstraints: [{ constraint: "Rule", why: "Old" }] }, eight)).toMatch(/matches 7 .*C2 "Rule 0"/);
    expect(refusal({ retireConstraints: [{ constraint: "No such rule", why: "Old" }] }, eight)).toMatch(/No constraint matches "No such rule".*C1 "One small cleanup PR"/);
    expect(refusal({ retireConstraints: [{ constraint: "C1", why: " " }] }, eight)).toMatch(/Say why/);
    expect(refusal({ retireConstraints: [{ constraint: "C1", why: "a" }, { constraint: "cleanup", why: "b" }] }, eight)).toMatch(/twice/);
  });

  it("does not claim a rule was retired when the same save puts it back", () => {
    expect(refusal({ retireConstraints: [{ constraint: "C1", why: "Done" }], constraints: ["one small cleanup pr"] }, eight))
      .toMatch(/retire and keep/);
  });

  it("a ninth rule is refused with the way to make room", () => {
    expect(refusal({ constraints: ["A ninth"] }, eight)).toMatch(/at most 8 constraints.*retire.*C1 "One small cleanup PR"/i);
  });
});

describe("retiring a rule, ledger on", () => {
  const plan = (retireConstraints: SealInput["retireConstraints"], constraintItems?: { id: string; text: string }[]) =>
    planLedgerSeal({ seal: { nextAction: "Next", retireConstraints }, prior: null, labeled: false, sessionRef: "s", now: NOW, constraintItems });

  it("names the rule by its ID with no lookup, and by its words with one", () => {
    const byId = plan([{ constraint: "C-2", why: "Done" }]);
    expect(byId.ok && byId.ops[0]).toEqual({ type: "constraint.retire", id: "c-2", reason: "Done" });
    expect(plan([{ constraint: "cleanup", why: "Done" }])).toEqual({ ok: false, needsConstraints: true });
    const byWords = plan([{ constraint: "cleanup", why: "Done" }], [{ id: "c-4", text: "Small cleanup only" }]);
    expect(byWords.ok && byWords.ops[0]).toEqual({ type: "constraint.retire", id: "c-4", reason: "Done" });
  });

  it("does not retire a rule the same save keeps, by its words or its ID", () => {
    const both = (constraint: string, rule: string, constraintItems?: { id: string; text: string }[]) => planLedgerSeal({
      seal: { nextAction: "Next", retireConstraints: [{ constraint, why: "Done" }], constraints: [rule] },
      prior: { goal: "Goal", decisions: [], constraints: ["Small cleanup only"] }, labeled: false, sessionRef: "s", now: NOW, constraintItems,
    });
    const items = [{ id: "c-4", text: "Small cleanup only" }];
    expect(both("cleanup", "small cleanup only", items)).toMatchObject({ ok: false, error: expect.stringMatching(/retire and keep/) });
    expect(both("c-4", "small cleanup only")).toEqual({ ok: false, needsConstraints: true });
    expect(both("C-4", "small cleanup only", items)).toMatchObject({ ok: false, error: expect.stringMatching(/retire and keep/) });
    expect(both("c-4", "Ask before spending", items)).toMatchObject({ ok: true, ops: [{ type: "constraint.retire" }, { type: "constraint.add" }, { type: "seal" }] });
  });

  it("refuses the old note's numbering and a rule with no reason", () => {
    expect(plan([{ constraint: "C2", why: "Done" }])).toMatchObject({ ok: false, error: expect.stringContaining("c-3") });
    expect(plan([{ constraint: "c-2", why: "" }])).toMatchObject({ ok: false, error: expect.stringMatching(/Say why/) });
  });

  it("requires the full wording or ID if a partial match could also name a rule on another page", () => {
    const resolve = (constraint: string) => planLedgerSeal({
      seal: { nextAction: "Next", retireConstraints: [{ constraint, why: "Done" }] },
      prior: null, labeled: false, sessionRef: "s", now: NOW,
      constraintItems: [{ id: "c-104", text: "Cleanup before release" }], constraintsComplete: false,
    });
    expect(resolve("cleanup")).toMatchObject({ ok: false, error: expect.stringContaining("Only the newest constraints were checked") });
    expect(resolve("cleanup before release")).toMatchObject({ ok: true, ops: [{ type: "constraint.retire", id: "c-104" }, { type: "seal" }] });
    expect(resolve("c-104")).toMatchObject({ ok: true });
  });

  it("checks explicitly kept rules before deduplication, including branch labels and IDs", () => {
    const text = "Only on branch main: No production access";
    const input = {
      seal: { nextAction: "Next", retireConstraints: [{ constraint: "C-4", why: "Done" }], branchRules: ["No production access"] },
      branch: "main", prior: saved({ constraints: [text] }), labeled: false, sessionRef: "s", now: NOW,
    };
    expect(planLedgerSeal(input)).toEqual({ ok: false, needsConstraints: true });
    const known = { ...input, constraintItems: [{ id: "c-4", text }] };
    expect(planLedgerSeal(known)).toMatchObject({ ok: false, error: expect.stringMatching(/retire and keep/) });
    const byText = { nextAction: "Next", retireConstraints: [{ constraint: "production", why: "Done" }], constraints: [text.toUpperCase()] };
    expect(planLedgerSeal({ ...known, seal: byText, prior: null })).toMatchObject({ ok: false, error: expect.stringMatching(/retire and keep/) });
    expect(planLedgerSeal({ ...input, constraintItems: [], constraintsComplete: false })).toMatchObject({ ok: false, error: expect.stringContaining("c-4") });
    expect(planLedgerSeal({ ...known, branch: "feature" })).toMatchObject({ ok: true });
  });

  it("an agent's rule goes, and a person's rule stays and becomes a question", () => {
    const sim = new LedgerSim();
    sim.accept([constraintAdd("Small cleanup only"), seal("Next", "Goal")]);
    sim.accept([constraintAdd("Never widen OAuth")], { origin: "human" });
    const planned = plan([{ constraint: "c-1", why: "Done" }, { constraint: "c-2", why: "Done" }]);
    if (!planned.ok) throw new Error("not planned");
    sim.accept(planned.ops as never);
    const status = (id: string) => sim.state().items.find((item) => item.id === id)?.status;
    expect(status("c-1")).toBe("retired");
    expect(status("c-2")).not.toBe("retired");
    expect(sim.state().disputes.map((item) => item.subject)).toEqual(["c-2"]);
  });
});

describe("a rule for one branch", () => {
  const RULE = "No production access for this check";
  const LABELED = `Only on branch codex/invites: ${RULE}`;

  it("ledger off: is labeled with its branch, shown there, and counted but not shown on another", () => {
    const branch = saved({ constraints: ["Ask before spending"], branchRules: [RULE] }, null, "codex/invites");
    expect(branch.constraints).toEqual(["Ask before spending", LABELED]);
    // The note still holds that branch's job, so its rule goes with it, labeled.
    expect(line(note(branch, { branch: "main" }), "Constraints:")).toContain(LABELED);
    // Main saves its own job. The rule is kept for its branch and no longer shown to main.
    const main = saved({ goal: "Compare tools" }, branch, "main");
    expect(main.constraints).toContain(LABELED);
    const onMain = line(note(main, { branch: "main" }), "Constraints:");
    expect(onMain).toBe("Constraints: Ask before spending. (1 rule for another branch is not shown.)");
    expect(line(note(main, { branch: "codex/invites" }), "Constraints:")).toContain(LABELED);
    expect(line(note(main), "Constraints:")).toContain(LABELED);
    expect(line(note(main, { branch: "HEAD" }), "Constraints:")).toContain(LABELED);
    expect(line(note(main, { branch: "main", full: true }), "Constraints:")).toContain(LABELED);
  });

  it("ledger on: is saved with the label and shown only to its branch, or to a branch that is shown its job", () => {
    const planned = planLedgerSeal({ seal: { nextAction: "Test", goal: "Fix invites", branchRules: [RULE] }, branch: "codex/invites", prior: null, labeled: false, sessionRef: "s", now: NOW });
    if (!planned.ok) throw new Error("not planned");
    expect(planned.ops).toContainEqual({ type: "constraint.add", text: LABELED });
    const sim = new LedgerSim();
    sim.accept([constraintAdd("Ask before spending"), seal("Compare", "Compare tools")], { branch: "main" });
    sim.accept(planned.ops as never, { branch: "codex/invites" });
    const rules = (branch: string) => line(renderLedgerNote({ state: sim.state(), branch, revision: 2, now: NOW }), "Constraints:");
    expect(rules("main")).not.toContain(RULE);
    expect(rules("main")).toContain("Ask before spending");
    expect(rules("main")).toContain("(1 rule for another branch is not shown.)");
    expect(rules("codex/invites")).toContain(LABELED);
    expect(rules("brand-new")).toContain(LABELED);
  });
});

describe("an old note", () => {
  it("ledger off: says so from a week on, and never sooner", () => {
    const proposal = saved();
    expect(line(note(proposal, { savedAt: NOW - 94 * DAY }), "Old note:")).toMatch(/saved 94 days ago/);
    expect(line(note(proposal, { savedAt: NOW - 7 * DAY }), "Old note:")).toMatch(/saved 7 days ago/);
    expect(note(proposal, { savedAt: NOW - 7 * DAY + 60_000 })).not.toContain("Old note:");
    expect(note(proposal, { savedAt: undefined })).not.toContain("Old note:");
  });

  it("ledger on: goes by the last save of the job shown, not by a newer save on another branch", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Stripe only"), seal("Review PR 92", "Clean up")], { branch: "main", at: NOW - 94 * DAY, actor: { agent: "cursor", client: "test" } });
    sim.accept([seal("Test", "Fix invites")], { branch: "codex/invites", at: NOW - 60_000 });
    const server = (branch: string) => renderLedgerNote({
      state: sim.state(), branch, revision: 2, now: NOW,
      branchSave: branch === "main" ? { agent: "cursor", at: NOW - 94 * DAY } : { agent: "codex", at: NOW - 60_000 },
    });
    expect(line(server("main"), "Hypher handoff")).toBe("Hypher handoff · from cursor · main · revision 2 · saved 94 days ago");
    expect(line(server("codex/invites"), "Hypher handoff")).toBe("Hypher handoff · from codex · codex/invites · revision 2 · saved 60 s ago");
    expect(line(server("new/branch"), "Hypher handoff")).toBe("Hypher handoff · from codex · new/branch · revision 2 · saved 60 s ago");
    expect(line(server("main"), "Old note:")).toMatch(/saved 94 days ago/);
    expect(server("codex/invites")).not.toContain("Old note:");
    const local = composeLedgerNote({ serverNote: server("main"), verdict: { kind: "identical", stop: false }, now: NOW });
    expect(local).toContain("Old note:");
  });

  it("ledger on: never infers a missing save from an old goal change", () => {
    const sim = new LedgerSim();
    sim.accept([seal("Review", "Tests")], { branch: "main", at: NOW - 10 * DAY, actor: { agent: "cursor" } });
    sim.accept([seal("Ship", "Release")], { branch: "side", at: NOW - 60_000 });
    const text = renderLedgerNote({ state: sim.state(), branch: "main", revision: 2, now: NOW });
    expect(line(text, "Hypher handoff")).toBe("Hypher handoff · main · revision 2");
    expect(text).not.toContain("Old note:");
  });

  it("ledger on: a save that only adds finished work counts as the branch's last save", () => {
    const sim = new LedgerSim();
    sim.accept([seal("Fix rounding", "Ship guest checkout")], { branch: "main", at: NOW - 3 * DAY, actor: { agent: "codex", client: "test" } });
    sim.accept([{ type: "task.upsert", text: "Rounding fixed", status: "done" }], { branch: "main", at: NOW - 60_000, actor: { agent: "claude-code", client: "test" } });
    const text = renderLedgerNote({ state: sim.state(), branch: "main", revision: 2, now: NOW, branchSave: { agent: "claude-code", at: NOW - 60_000 } });
    expect(line(text, "Completed")).toContain("Rounding fixed");
    expect(line(text, "Hypher handoff")).toBe("Hypher handoff · from claude-code · main · revision 2 · saved 60 s ago");
  });

  it("names the pull requests that merged since it was saved, ledger off and on", () => {
    expect(line(note(saved(), { mergedPulls: [92, 254] }), "Merged since")).toMatch(/PR 92, PR 254/);
    expect(note(saved(), { mergedPulls: [] })).not.toContain("Merged since");
    const sim = new LedgerSim();
    sim.accept([seal("Nick reviews PR 254", "Pick a direction")]);
    const serverNote = renderLedgerNote({ state: sim.state(), branch: "main", revision: 1, now: NOW });
    expect(line(composeLedgerNote({ serverNote, now: NOW, mergedPulls: [254] }), "Merged since")).toMatch(/PR 254/);
  });
});

describe("approved decisions that do not fit the saved list", () => {
  it("are shown in full after it, and counted past eight", () => {
    const text = note(saved(), { unshownDecisions: ["Proof comes first"] });
    expect(line(text, "Also approved")).toContain("Proof comes first");
    expect(note(saved(), { unshownDecisions: [] })).not.toContain("Also approved");
    const many = note(saved(), { unshownDecisions: Array.from({ length: 11 }, (_, i) => `Choice ${i}.`) });
    expect(line(many, "Also approved")).toMatch(/11 decisions.*Choice 7\..*3 more/);
  });
});
