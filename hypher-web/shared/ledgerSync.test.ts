/**
 * Folding saved v1 revisions into the ledger, as a pure step: the chain the backfill and the shadow
 * follow-up both walk. The Convex side of this is in convex/ledger.test.ts.
 */
import { describe, expect, it } from "vitest";
import { foldLedger, type LedgerState } from "./ledgerFold";
import type { LedgerLogEntry } from "./ledgerOps";
import { approvalCaptureIds, prepareV1Snapshot, stepV1Row, stepV1Save, v1CallKey, type V1StepResult } from "./ledgerSync";
import { buildV1Window } from "./ledgerV1";
import { parseHandoffProposal, type HandoffProposalV1 } from "./structuredHandoff";

const repo = { repository: "acme/app", branch: "main", commit: "abc123", dirty: false };
const TREE = "a".repeat(40);

function proposal(overrides: Partial<HandoffProposalV1> = {}): HandoffProposalV1 {
  return {
    schemaVersion: 1,
    goal: "Ship guest checkout",
    constraints: [],
    decisions: [{ decision: "Keep guest checkout", reason: "User said so" }],
    completed: [],
    unverified: ["Tests not run"],
    blockers: [],
    nextAction: "Finish checkout",
    sources: [{ ref: "codex-session", kind: "agent_report" }],
    repo,
    ...overrides,
  };
}

/** Walk a chain of snapshots the way the sync does: each is diffed against the one before and folded. */
function walk(chain: HandoffProposalV1[], verified: ReadonlySet<string> = new Set()) {
  let log: LedgerLogEntry[] = [];
  let state: LedgerState = foldLedger(log);
  let prev: HandoffProposalV1 | null = null;
  const steps: Extract<V1StepResult, { ok: true }>[] = [];
  chain.forEach((next, at) => {
    const step = stepV1Row({ log, state, prev, row: { revision: at + 1, source: "codex", savedAt: 100 + at, proposal: next }, verifiedCaptures: verified });
    if (!step.ok) throw new Error(`revision ${at + 1}: ${step.kind}: ${step.error}`);
    log = [...log, ...step.entries];
    state = step.state;
    prev = next;
    steps.push(step);
  });
  return { log, state, steps };
}

describe("stepV1Row", () => {
  it("folds a chain with a decision replaced twice to a window that equals the last snapshot, with no difference at any step", () => {
    const chain = [
      proposal({ constraints: ["No new payment provider"] }),
      proposal({
        constraints: ["No new payment provider", "Keep the CLI offline"],
        decisions: [{ decision: "Require accounts", reason: "Plan changed", sourceRefs: ["claude"], supersedes: "Keep guest checkout" }],
        sources: [{ ref: "claude", kind: "agent_report" }],
        unverified: ["Account flow remains unimplemented"],
        completed: ["Cart totals"],
      }),
      proposal({
        constraints: ["No new payment provider", "Keep the CLI offline"],
        decisions: [{ decision: "Accounts, guest behind a flag", reason: "Both groups", sourceRefs: ["codex-session"], supersedes: "Require accounts" }],
        evidence: [{ command: "npm test", exitCode: 1, tree: TREE, capturedBy: "agent", capturedAt: 90 }],
        blockers: ["CI is red"],
        nextAction: "Fix the test",
      }),
    ];
    const { state, steps } = walk(chain);
    expect(steps.map((step) => step.comparison)).toEqual(steps.map(() => ({ diffs: [], diffCount: 0, expected: [], expectedCount: 0 })));
    const window = buildV1Window({ state, repo }).proposal;
    expect(window.decisions).toEqual([{ decision: "Accounts, guest behind a flag", reason: "Both groups", sourceRefs: ["codex-session"], supersedes: "Require accounts" }]);
    expect(window.constraints.sort()).toEqual(["Keep the CLI offline", "No new payment provider"]);
    expect(window.evidence).toEqual([{ command: "npm test", exitCode: 1, tree: TREE, capturedBy: "agent", capturedAt: 90 }]);
    expect(window.blockers).toEqual(["CI is red"]);
    expect(window.nextAction).toBe("Fix the test");
    expect(state.items.filter((item) => item.kind === "decision").map((item) => [item.id, item.status])).toEqual([["d-1", "retired"], ["d-2", "retired"], ["d-3", "reported"]]);
  });

  it("makes one ledger call per revision, keyed by it, and adds no entries for a save that changed nothing", () => {
    const { steps, log } = walk([proposal(), proposal(), proposal({ nextAction: "Ship it" })]);
    expect(steps.map((step) => step.entries.length)).toEqual([3, 0, 1]);
    expect(steps[0].call?.idempotencyKey).toBe(v1CallKey(1));
    expect(steps[1].call).toBeNull();
    expect(steps[2].call?.idempotencyKey).toBe("v1-3");
    expect(log.map((entry) => [entry.revision, entry.baseRevision, entry.index, entry.origin])).toEqual([[1, 0, 0, "agent"], [1, 0, 1, "agent"], [1, 0, 2, "agent"], [3, 2, 0, "agent"]]);
    expect(log.every((entry) => entry.actor?.agent === "codex")).toBe(true);
    expect(log.map((entry) => entry.at)).toEqual([100, 100, 100, 102]);
  });

  it("takes a first save with every list full, which is more ops than a call may carry", () => {
    const full = proposal({
      constraints: Array.from({ length: 8 }, (_, at) => `Constraint ${at}`),
      decisions: Array.from({ length: 8 }, (_, at) => ({ decision: `Decision ${at}`, reason: "Because", status: "approved" as const, sourceRefs: [`pin-${at}`] })),
      sources: Array.from({ length: 8 }, (_, at) => ({ ref: `pin-${at}`, kind: "capture" as const, sourceId: `cap_${at}` })),
      completed: Array.from({ length: 8 }, (_, at) => `Done ${at}`),
      unverified: Array.from({ length: 8 }, (_, at) => `Open ${at}`),
      blockers: Array.from({ length: 8 }, (_, at) => `Blocker ${at}`),
      evidence: Array.from({ length: 8 }, (_, at) => ({ command: `check ${at}`, exitCode: 0, tree: TREE, capturedBy: "agent" as const, capturedAt: 10 + at })),
    });
    expect(parseHandoffProposal(full).ok).toBe(true);
    const verified = new Set(Array.from({ length: 8 }, (_, at) => `cap_${at}`));
    const { steps, state } = walk([full], verified);
    expect(steps[0].entries).toHaveLength(8 + 8 + 8 + 16 + 8 + 8 + 1);
    expect(steps[0].entries.length).toBeGreaterThan(50);
    expect(steps[0].comparison).toEqual({ diffs: [], diffCount: 0, expected: [], expectedCount: 0 });
    expect(state.items.filter((item) => item.status === "approved")).toHaveLength(8);
  });

  it("retires a constraint a later snapshot left out, because agents stopped seeing it with that save", () => {
    const { steps, state } = walk([proposal({ constraints: ["Keep it small", "Stay offline"] }), proposal({ constraints: ["Stay offline"] }), proposal({ constraints: ["Stay offline", "Keep it small"] })]);
    expect(steps.map((step) => step.comparison)).toEqual(steps.map(() => ({ diffs: [], diffCount: 0, expected: [], expectedCount: 0 })));
    expect(steps[1].entries.map((entry) => entry.op)).toMatchObject([{ type: "constraint.retire", id: "c-1" }]);
    // Said again later, it is a new constraint.
    expect(state.items.filter((item) => item.kind === "constraint").map((item) => [item.id, item.text, item.status])).toEqual([
      ["c-1", "Keep it small", "retired"], ["c-2", "Stay offline", "reported"], ["c-3", "Keep it small", "reported"],
    ]);
  });

  it("keeps a source a later snapshot adds to a carried decision, and one it stops citing", () => {
    const pinned = (refs: string[]) => proposal({
      decisions: [{ decision: "Use Postgres", reason: "Team knows it", status: "approved", sourceRefs: refs }],
      sources: [{ ref: "pin", kind: "capture", sourceId: "cap_1" }, ...refs.filter((ref) => ref !== "pin").map((ref) => ({ ref, kind: "agent_report" as const }))],
    });
    const { steps, state } = walk([pinned(["pin"]), pinned(["pin", "chat"]), pinned(["pin"])], new Set(["cap_1"]));
    expect(steps[1].comparison).toEqual({ diffs: [], diffCount: 0, expected: [], expectedCount: 0 });
    expect(steps[2].comparison).toMatchObject({ diffCount: 0, expectedCount: 1 });
    expect(steps[2].comparison.expected[0]).toContain("keeps a source the saved snapshot no longer cites");
    expect(state.items).toMatchObject([{ id: "d-1", status: "approved", approvedVia: "cap_1", sourceRefs: ["cap_1", "chat"] }]);
  });

  it("stays clean when a decision has cited more sources over its life than the window has room for", () => {
    const { steps, state } = walk(Array.from({ length: 12 }, (_, at) => proposal({
      decisions: [{ decision: "Keep guest checkout", reason: "User said so", sourceRefs: [`chat-${at}`] }],
      sources: [{ ref: `chat-${at}`, kind: "agent_report" }],
    })));
    expect(steps.flatMap((step) => step.comparison.diffs)).toEqual([]);
    expect(state.items[0].sourceRefs).toHaveLength(12);
  });

  it("makes a reason edited in place one decision.amend, and the comparison is clean", () => {
    const { steps, state } = walk([proposal(), proposal({ decisions: [{ decision: "Keep guest checkout", reason: "A better reason" }] })]);
    expect(steps[1].entries.map((entry) => entry.op)).toEqual([{ type: "decision.amend", id: "d-1", reason: "A better reason" }]);
    expect(steps[1].outcomes.map((record) => record.outcome)).toEqual([{ status: "applied", id: "d-1" }]);
    expect(steps[1].comparison).toEqual({ diffs: [], diffCount: 0, expected: [], expectedCount: 0 });
    expect(state.items[0]).toMatchObject({ id: "d-1", reason: "A better reason", status: "reported" });
    expect(state.disputes).toEqual([]);
  });

  it("holds a reason edit on an approved decision as a dispute, changes nothing, and names it as a difference", () => {
    const approved = (reason: string) => proposal({
      decisions: [{ decision: "Use Postgres", reason, status: "approved", sourceRefs: ["pin"] }],
      sources: [{ ref: "pin", kind: "capture", sourceId: "cap_1" }],
    });
    const { steps, state } = walk([approved("Team knows it"), approved("The pilot needs it")], new Set(["cap_1"]));
    expect(state.items[0]).toMatchObject({ status: "approved", reason: "Team knows it" });
    expect(steps[1].outcomes.map((record) => record.outcome)).toEqual([{ status: "disputed", subject: "d-1", id: "d-1" }]);
    expect(state.disputes).toMatchObject([{ subject: "d-1", cause: "precedence", claims: [{ kind: "amend", reason: "The pilot needs it", origin: "agent" }] }]);
    expect(steps[1].comparison.diffs).toEqual(['decision "Use Postgres": reason differs (ledger "Team knows it", saved "The pilot needs it")']);
  });

  it("does not make an op for a reason the ledger would refuse, and says so as a difference", () => {
    const { steps, state } = walk([proposal(), proposal({ decisions: [{ decision: "Keep guest checkout", reason: "r".repeat(300) }] })]);
    expect(steps[1].entries).toEqual([]);
    expect(state.items[0].reason).toBe("User said so");
    expect(steps[1].comparison.diffCount).toBe(1);
    expect(steps[1].comparison.diffs[0]).toContain("reason differs");
  });

  describe("a save on another branch than the one before it", () => {
    const onFeature = (over: Partial<HandoffProposalV1>) => proposal({ ...over, repo: { ...repo, branch: "feat/x" } });

    it("is not a conflict with a next action it never saw, and its carried lines reach its own workstream", () => {
      const first = proposal({ unverified: ["Fix rounding"], blockers: ["CI is red"], nextAction: "Fix it" });
      // The caller on the new branch re-saves what it was shown, with one new line and a new next action.
      const second = onFeature({ unverified: ["Fix rounding", "Port the API"], blockers: ["CI is red"], nextAction: "Port it" });
      const { steps, state } = walk([first, second]);
      expect(steps[1].comparison).toEqual({ diffs: [], diffCount: 0, expected: [], expectedCount: 0 });
      const feature = buildV1Window({ state, repo: { ...repo, branch: "feat/x" } }).proposal;
      expect(feature).toMatchObject({ goal: "Ship guest checkout", nextAction: "Port it", unverified: expect.arrayContaining(["Fix rounding", "Port the API"]), blockers: ["CI is red"] });
      // The first branch keeps what it had.
      expect(buildV1Window({ state, repo }).proposal).toMatchObject({ nextAction: "Fix it", unverified: ["Fix rounding"] });
    });

    it("goes back to the first branch against what that branch last held", () => {
      const first = proposal({ unverified: ["Fix rounding"], nextAction: "Fix it" });
      const second = onFeature({ unverified: ["Port the API"], nextAction: "Port it" });
      const third = proposal({ unverified: ["Fix rounding", "Add docs"], nextAction: "Fix it", goal: "Ship guest checkout" });
      const { steps } = walk([first, second, third]);
      expect(steps.map((step) => step.comparison.diffCount)).toEqual([0, 0, 0]);
    });
  });

  describe("refuses a revision it cannot fold, and says which part", () => {
    const stepOf = (prev: HandoffProposalV1, next: HandoffProposalV1) => {
      const walked = walk([prev]);
      return stepV1Row({ log: walked.log, state: walked.state, prev, row: { revision: 2, source: "codex", savedAt: 5, proposal: next }, verifiedCaptures: new Set() });
    };

    it("a decision that vanished with no supersession: the diff refuses it", () => {
      const result = stepOf(proposal(), proposal({ decisions: [{ decision: "Something else", reason: "r" }] }));
      expect(result).toEqual({ ok: false, kind: "plan", error: "Decision cannot disappear without sourced supersession: Keep guest checkout" });
    });

    it("a line the ledger's checks refuse: the op check names it", () => {
      const result = stepOf(proposal(), proposal({ constraints: ["c".repeat(300)] }));
      expect(result).toEqual({ ok: false, kind: "ops", error: "ops[0].text is too long" });
    });

    it("a line that still holds a placeholder", () => {
      const result = stepOf(proposal(), proposal({ constraints: ["FILL: constraint"] }));
      expect(result).toMatchObject({ ok: false, kind: "ops" });
    });
  });
});

describe("approvals", () => {
  const approved = (refs: string[], ids: string[]) =>
    proposal({
      decisions: [{ decision: "Use Postgres", reason: "Team knows it", status: "approved", sourceRefs: refs }],
      sources: refs.map((ref, at) => ({ ref, kind: "capture" as const, sourceId: ids[at] })),
    });

  it("lists the captures an approved decision cites, and no others", () => {
    const snapshot = proposal({
      decisions: [
        { decision: "A", reason: "r", status: "approved", sourceRefs: ["p1", "report"] },
        { decision: "B", reason: "r", sourceRefs: ["p2"] },
      ],
      sources: [{ ref: "p1", kind: "capture", sourceId: "cap_1" }, { ref: "p2", kind: "capture", sourceId: "cap_2" }, { ref: "report", kind: "agent_report" }],
    });
    expect(approvalCaptureIds(snapshot)).toEqual(["cap_1"]);
    expect(approvalCaptureIds(proposal())).toEqual([]);
  });

  it("keeps an approved decision whose capture is verified, with that capture first", () => {
    const snapshot = approved(["loose", "pin"], ["cap_1", "cap_2"]);
    const prepared = prepareV1Snapshot(snapshot, new Set(["cap_2"]));
    expect(prepared.snapshot.decisions[0]).toMatchObject({ status: "approved", sourceRefs: ["pin", "loose"] });
    expect([...prepared.downgraded]).toEqual([]);
  });

  it("records one with no verified capture as a reported decision, and names it", () => {
    const prepared = prepareV1Snapshot(approved(["pin"], ["cap_1"]), new Set());
    expect(prepared.snapshot.decisions[0].status).toBeUndefined();
    expect(prepared.snapshot.decisions[0].sourceRefs).toEqual(["pin"]);
    expect([...prepared.downgraded]).toEqual(["use postgres"]);
  });

  it("approves in the ledger only through a capture the server verified, as an agent's op", () => {
    const snapshot = approved(["pin"], ["cap_1"]);
    const yes = walk([snapshot], new Set(["cap_1"]));
    expect(yes.state.items[0]).toMatchObject({ status: "approved", approvedVia: "cap_1", origin: "agent" });
    expect(yes.log.find((entry) => entry.op.type === "decision.approve")).toMatchObject({ verifiedCaptureRef: "cap_1", origin: "agent" });
    expect(yes.steps[0].comparison).toEqual({ diffs: [], diffCount: 0, expected: [], expectedCount: 0 });

    const no = walk([snapshot], new Set());
    expect(no.state.items[0]).toMatchObject({ status: "reported", approvedVia: null, origin: "agent", sourceRefs: ["cap_1"] });
    expect(no.log.some((entry) => entry.op.type === "decision.approve")).toBe(false);
    expect(no.steps[0].comparison).toMatchObject({ diffCount: 0, expectedCount: 1 });
  });

  it("carries an approved decision forward without another approval", () => {
    const snapshot = approved(["pin"], ["cap_1"]);
    const { steps, state } = walk([snapshot, { ...snapshot, nextAction: "Later" }], new Set(["cap_1"]));
    expect(steps[1].entries.map((entry) => entry.op.type)).toEqual(["seal"]);
    expect(state.items[0].status).toBe("approved");
    expect(steps[1].comparison.diffCount).toBe(0);
  });
});

describe("stepV1Save: a v1 save in mode on, based on an older revision than the one before it", () => {
  /** Revision 1 on main, revision 2 on feat/x, both folded. The caller was shown revision 1 (main's row). */
  function twoBranches() {
    const first = proposal({ constraints: ["No new payment provider"], unverified: ["Fix rounding"], nextAction: "Fix it" });
    const second = proposal({ ...first, repo: { ...repo, branch: "feat/x" }, goal: "Build X", unverified: ["X task"], nextAction: "X: one", decisions: [...first.decisions, { decision: "Parse by hand", reason: "No dependency", sourceRefs: ["x"] }], sources: [...first.sources, { ref: "x", kind: "agent_report" }] });
    return { first, second, ...walk([first, second]) };
  }

  it("merges a save on a branch nobody has written since, against the view of that branch it was shown", () => {
    const { first, state, log } = twoBranches();
    // A caller on feat/y (no workstream), shown main's row 1 in a ledger that is now at revision 2.
    const snapshot = proposal({ ...first, repo: { ...repo, branch: "feat/y" }, nextAction: "Y: one", unverified: ["Y task"] });
    const step = stepV1Save({ log, state, prev: first, baseRevision: 1, row: { revision: 3, source: "codex", savedAt: 9, proposal: snapshot }, verifiedCaptures: new Set() });
    expect(step.ok).toBe(true);
    if (!step.ok) return;
    // Decisions merged: the decision feat/x added is in the window feat/y gets; its own lines are its own.
    expect(step.window.proposal.decisions.map((item) => item.decision).sort()).toEqual(["Keep guest checkout", "Parse by hand"]);
    expect(step.window.proposal).toMatchObject({ nextAction: "Y: one", unverified: ["Y task"], repo: { branch: "feat/y" } });
    expect(step.entries.every((entry) => entry.baseRevision === 1 && entry.revision === 3 && entry.branch === "feat/y")).toBe(true);
  });

  it("answers the stale 409 when the caller's branch was written after its base and the base is another branch's row", () => {
    const { first, state, log } = twoBranches();
    const snapshot = proposal({ ...first, repo: { ...repo, branch: "feat/x" }, nextAction: "X: mine" });
    const step = stepV1Save({ log, state, prev: first, baseRevision: 1, row: { revision: 3, source: "codex", savedAt: 9, proposal: snapshot }, verifiedCaptures: new Set() });
    expect(step).toMatchObject({ ok: false, kind: "plan", status: 409, code: "stale-revision", headRevision: 2 });
    if (step.ok) return;
    expect(step.error).toBe("Stale handoff revision. Expected base 1, current revision is 2. This save changes what newer revisions changed: feat/x was written after revision 1, and the revision you were shown is another branch's.");
    // The same save against the head is a plain save: only a stale base needs the view rebuilt.
    const fresh = stepV1Save({ log, state, prev: first, baseRevision: 2, row: { revision: 3, source: "codex", savedAt: 9, proposal: snapshot }, verifiedCaptures: new Set() });
    expect(fresh.ok).toBe(true);
  });

  it("keeps the shape stepV1Row always had for a refusal, so the shadow follow-up and the backfill do not change", () => {
    const { first, state, log } = twoBranches();
    const snapshot = proposal({ ...first, decisions: [{ decision: "Something else", reason: "r" }] });
    const rich = stepV1Save({ log, state, prev: first, baseRevision: 1, row: { revision: 3, source: "codex", savedAt: 9, proposal: snapshot }, verifiedCaptures: new Set() });
    const plain = stepV1Row({ log, state, prev: first, row: { revision: 3, source: "codex", savedAt: 9, proposal: snapshot }, verifiedCaptures: new Set() });
    expect(rich).toMatchObject({ ok: false, kind: "plan", status: 400, code: "invalid" });
    expect(Object.keys(plain).sort()).toEqual(["error", "kind", "ok"]);
  });
});
