/**
 * The v1 view of the ledger: the window an installed CLI is shown, and how a v1 snapshot it saves
 * becomes ops (section E, "How a v1 snapshot becomes ops"). Section F row 7 and the v1 sides of rows 8
 * and 9, on the pure code.
 */
import { describe, expect, it } from "vitest";
import { activeItems, findItem, workstreamOf } from "./ledgerFold";
import {
  buildV1Window,
  indexFromState,
  NO_DECISION_YET,
  NO_GOAL_YET,
  NO_NEXT_ACTION_YET,
  planV1Save,
  V1_WINDOW_MAX,
  windowNextAction,
  type LedgerWindow,
  type WindowIndex,
} from "./ledgerV1";
import { constraintAdd, decisionAdd, decisionApprove, decisionRetire, decisionSupersede, LedgerSim, repoOn, seal } from "./ledgerTestKit";
import { parseHandoffProposal, type HandoffProposalV1 } from "./structuredHandoff";

const TREE = "a".repeat(40);
const TREE_B = "b".repeat(40);
const task = (text: string, status: "open" | "unverified" | "done" = "unverified", id?: string) => ({ type: "task.upsert", text, status, ...(id ? { id } : {}) });
const blocker = (text: string) => ({ type: "blocker.add", text });
/** What the server will do for an approval: say the capture was verified. */
const serverVerified = {
  context: (op: { type: string; captureRef?: unknown }) => ({
    origin: "agent" as const,
    ...(op.type === "decision.approve" ? { verifiedCaptureRef: String(op.captureRef) } : {}),
  }),
};

function windowOf(sim: LedgerSim, branch = "main"): LedgerWindow {
  return buildV1Window({ state: sim.state(), repo: repoOn(branch) });
}

/** The window must always be something an installed CLI accepts. */
function expectStrictParse(window: LedgerWindow) {
  const parsed = parseHandoffProposal(window.proposal);
  expect(parsed.ok, parsed.ok ? "" : parsed.error).toBe(true);
  const { proposal, index } = window;
  expect(index.constraints).toHaveLength(proposal.constraints.length);
  expect(index.decisions).toHaveLength(proposal.decisions.length);
  expect(index.completed).toHaveLength(proposal.completed.length);
  expect(index.unverified).toHaveLength(proposal.unverified.length);
  expect(index.blockers).toHaveLength(proposal.blockers.length);
}

function savePlan(sim: LedgerSim, window: { proposal: HandoffProposalV1; index?: WindowIndex }, snapshot: HandoffProposalV1, base = sim.head) {
  return planV1Save({ base: window, baseRevision: base, headRevision: sim.head, snapshot, state: sim.state() });
}

/** A project with a goal, a next action, two decisions, a constraint, a task, a done task, and a blocker. */
function project() {
  const sim = new LedgerSim();
  sim.accept([
    decisionAdd("Use Postgres", "Team knows it"),
    decisionAdd("Use Redis", "Fast cache"),
    constraintAdd("No new payment provider"),
    task("Fix rounding", "unverified"),
    task("Cart totals", "done"),
    blocker("CI is red"),
    seal("Fix rounding in totals.ts", "Ship guest checkout"),
  ]);
  return sim;
}

describe("the v1 window", () => {
  it("is a valid v1 handoff for a project with nothing in it", () => {
    const window = windowOf(new LedgerSim());
    expect(window.proposal).toMatchObject({
      goal: NO_GOAL_YET,
      nextAction: NO_NEXT_ACTION_YET,
      decisions: [{ decision: NO_DECISION_YET }],
      constraints: [],
      sources: [{ ref: "hypher-ledger", kind: "agent_report" }],
    });
    expectStrictParse(window);
    expect(window.index.decisions).toEqual([""]);
  });

  it("shows the workstream of the writer's branch and the whole ledger", () => {
    const sim = project();
    sim.accept([task("Port the API", "open"), seal("Port it", "Port the API")], { branch: "feat/x" });
    const main = windowOf(sim, "main");
    expect(main.proposal).toMatchObject({
      goal: "Ship guest checkout",
      nextAction: "Fix rounding in totals.ts",
      constraints: ["No new payment provider"],
      completed: ["Cart totals"],
      unverified: ["Fix rounding"],
      blockers: ["CI is red"],
    });
    expect(main.proposal.decisions.map((item) => item.decision)).toEqual(["Use Redis", "Use Postgres"]);
    const feature = windowOf(sim, "feat/x");
    // Open work is shown as unverified: a v1 reader has nowhere else to put it.
    expect(feature.proposal).toMatchObject({ goal: "Port the API", completed: [], unverified: ["Port the API"], blockers: [], nextAction: "Port it" });
    expect(feature.proposal.decisions).toHaveLength(2);
    expectStrictParse(main);
    expectStrictParse(feature);
  });

  it("orders human-sourced constraints, then newest; approved and disputed decisions, then newest", () => {
    const sim = new LedgerSim();
    sim.accept([constraintAdd("Keep it small"), decisionAdd("Alpha"), decisionAdd("Beta"), decisionAdd("Gamma")]);
    sim.accept([constraintAdd("No new payment provider")], { origin: "human" });
    sim.accept([constraintAdd("Keep it fast")]);
    sim.accept([decisionApprove("d-2", "cap_1")], serverVerified);
    sim.accept([decisionSupersede("d-1", "Delta")], { base: 0 });
    sim.accept([decisionSupersede("d-1", "Epsilon")], { base: 0 });
    const window = windowOf(sim);
    expect(window.proposal.constraints).toEqual(["No new payment provider", "Keep it fast", "Keep it small"]);
    expect(window.index.constraints).toEqual(["c-2", "c-3", "c-1"]);
    // Disputed replacements and the approved decision first (newest first among them), then the rest.
    expect(window.proposal.decisions.map((item) => item.decision)).toEqual(["Epsilon", "Delta", "Beta", "Gamma"]);
    expect(window.index.decisions).toEqual(["d-5", "d-4", "d-2", "d-3"]);
    expectStrictParse(window);
  });

  it("carries approval as a stored capture source, and the decision a replacement replaced", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it", ["note-1"]), decisionApprove("$0", "cap_1")], serverVerified);
    sim.accept([decisionSupersede("d-1", "Use SQLite", "Single file")]);
    const window = windowOf(sim);
    // The approved decision outranks the agent's proposal, which is held as a candidate and not shown.
    expect(window.proposal.decisions).toEqual([{ decision: "Use Postgres", reason: "Team knows it", status: "approved", sourceRefs: ["cap_1", "note-1"] }]);
    expect(window.proposal.sources).toEqual([{ ref: "cap_1", kind: "capture", sourceId: "cap_1" }, { ref: "note-1", kind: "agent_report" }]);
    expectStrictParse(window);

    const replaced = new LedgerSim();
    replaced.accept([decisionAdd("Use Postgres"), decisionSupersede("d-1", "Use SQLite", "Single file")]);
    expect(windowOf(replaced).proposal.decisions).toEqual([{ decision: "Use SQLite", reason: "Single file", supersedes: "Use Postgres" }]);
    expectStrictParse(windowOf(replaced));
  });

  it("lets a previous v1 reader settle the same list but rejects a newer action", () => {
    const sim = new LedgerSim();
    sim.accept([seal("Fix rounding", "Ship it")], { base: 0 });
    sim.accept([seal("Add the e2e test")], { base: 0 });
    const window = windowOf(sim);
    const previous = { ...window.proposal, nextAction: "2 next actions were recorded and not settled; ask the user which comes first: 1) Add the e2e test 2) Fix rounding" };
    const resolution = { ...previous, nextAction: "Add the test, then fix rounding" };
    expect(savePlan(sim, { proposal: previous }, resolution)).toMatchObject({ ok: true, ops: [{ type: "seal", nextAction: resolution.nextAction }] });
    const revision = sim.head;
    sim.accept([seal("Review a third proposal")], { base: 0 });
    expect(savePlan(sim, { proposal: previous }, resolution, revision)).toMatchObject({ ok: false, code: "stale-revision" });
  });

  it("shows several unsettled next actions as one line a v1 reader can take", () => {
    const sim = new LedgerSim();
    sim.accept([seal("Fix rounding", "Ship it")], { base: 0 });
    sim.accept([seal("Add the e2e test")], { base: 0 });
    expect(windowOf(sim).proposal.nextAction).toBe("2 next actions. Ask only about conflicts or priorities the user must decide. 1) Add the e2e test 2) Fix rounding");

    const long = new LedgerSim();
    for (let index = 0; index < 4; index += 1) long.accept([seal(`${"n".repeat(100)}${index}`)], { base: 0 });
    const combined = windowNextAction(workstreamOf(long.state(), "main"));
    expect(combined.length).toBeLessThanOrEqual(280);
    expect(combined.endsWith("…")).toBe(true);
    expectStrictParse(windowOf(long));
  });

  it("holds at most eight of each list and parses with the strict parser, however much the ledger holds", () => {
    const sim = new LedgerSim();
    sim.accept(Array.from({ length: 20 }, (_, index) => constraintAdd(`Constraint number ${index + 1}`)));
    sim.accept(Array.from({ length: 20 }, (_, index) => task(`Task ${index + 1}`, index % 2 ? "done" : "unverified")));
    sim.accept(Array.from({ length: 12 }, (_, index) => blocker(`Blocker ${index + 1}`)));
    sim.accept(Array.from({ length: 12 }, (_, index) => ({ type: "evidence.record", command: `cmd ${index}`, exitCode: 0, tree: TREE, capturedAt: 1_000 + index })));
    sim.accept(Array.from({ length: 30 }, (_, index) => decisionAdd(`Decision ${index + 1}`, "Because.", [`s${index + 1}`])));
    const window = windowOf(sim);
    for (const list of [window.proposal.constraints, window.proposal.decisions, window.proposal.completed, window.proposal.unverified, window.proposal.blockers, window.proposal.evidence ?? []]) {
      expect(list).toHaveLength(V1_WINDOW_MAX);
    }
    // Newest first; sources are limited to eight and each decision cites only those.
    expect(window.proposal.decisions[0].decision).toBe("Decision 30");
    expect(window.proposal.sources).toHaveLength(V1_WINDOW_MAX);
    expect(window.proposal.evidence?.[0].command).toBe("cmd 11");
    expectStrictParse(window);
  });
});

describe("row 7: a ninth and a thirtieth decision, and an old caller", () => {
  const texts = (count: number) => Array.from({ length: count }, (_, index) => `Decision ${index + 1}: ${"d".repeat(120)}`);

  it("accepts the ninth and the thirtieth decision, and the v1 window keeps eight that parse", () => {
    const sim = new LedgerSim();
    sim.accept(texts(8).map((text) => decisionAdd(text)));
    expect(sim.accept([decisionAdd(texts(9)[8])])).toEqual([{ status: "applied", id: "d-9" }]);
    expect(windowOf(sim).proposal.decisions).toHaveLength(8);
    sim.accept(texts(29).slice(9).map((text) => decisionAdd(text)));
    expect(sim.accept([decisionAdd(texts(30)[29])])).toEqual([{ status: "applied", id: "d-30" }]);
    expect(activeItems(sim.state(), "decision")).toHaveLength(30);
    const window = windowOf(sim);
    expect(window.proposal.decisions).toHaveLength(8);
    expectStrictParse(window);
  });

  it("re-saving the window unchanged sends no ops, so nothing it was not shown is touched", () => {
    const sim = new LedgerSim();
    sim.accept(texts(30).map((text) => decisionAdd(text)));
    sim.accept([constraintAdd("Keep it small")]);
    const window = windowOf(sim);
    expect(savePlan(sim, window, window.proposal)).toEqual({ ok: true, ops: [], rebased: false });
  });

  it("an old caller that supersedes one shown decision retires only that one", () => {
    const sim = new LedgerSim();
    sim.accept(texts(30).map((text) => decisionAdd(text)));
    const before = activeItems(sim.state(), "decision").map((item) => item.id);
    const window = windowOf(sim);
    const shownId = window.index.decisions[3];
    const snapshot: HandoffProposalV1 = {
      ...window.proposal,
      decisions: window.proposal.decisions.map((item, at) =>
        at === 3 ? { decision: "A brand new decision", reason: "It changed", sourceRefs: ["s1"], supersedes: item.decision } : item
      ),
      sources: [{ ref: "s1", kind: "agent_report" }],
    };
    expect(parseHandoffProposal(snapshot).ok).toBe(true);
    const plan = savePlan(sim, window, snapshot);
    expect(plan).toEqual({
      ok: true,
      rebased: false,
      ops: [{ type: "decision.supersede", id: shownId, text: "A brand new decision", reason: "It changed", sourceRefs: ["s1"] }],
    });
    if (!plan.ok) return;
    sim.accept(plan.ops);
    const after = sim.state();
    expect(after.items.filter((item) => item.kind === "decision" && item.status === "retired").map((item) => item.id)).toEqual([shownId]);
    expect(activeItems(after, "decision")).toHaveLength(30);
    expect(before.filter((id) => id !== shownId).every((id) => findItem(after, id)?.status === "reported")).toBe(true);
  });

  it("an old caller that drops a decision to make room is refused, as today, and nothing is retired", () => {
    const sim = new LedgerSim();
    sim.accept(texts(30).map((text) => decisionAdd(text)));
    const window = windowOf(sim);
    const snapshot: HandoffProposalV1 = { ...window.proposal, decisions: [...window.proposal.decisions.slice(1), { decision: "Brand new", reason: "Because" }] };
    expect(savePlan(sim, window, snapshot)).toEqual({
      ok: false,
      status: 400,
      code: "invalid",
      error: `Decision cannot disappear without sourced supersession: ${window.proposal.decisions[0].decision}`,
      headRevision: sim.head,
    });
    expect(activeItems(sim.state(), "decision")).toHaveLength(30);
  });

  it("replacing a shown decision with the words of one it was not shown merges into the hidden one", () => {
    const sim = new LedgerSim();
    sim.accept(texts(30).map((text) => decisionAdd(text)));
    const window = windowOf(sim);
    const hidden = texts(30)[0];
    expect(window.proposal.decisions.map((item) => item.decision)).not.toContain(hidden);
    const shown = window.proposal.decisions[7];
    const snapshot: HandoffProposalV1 = {
      ...window.proposal,
      decisions: [...window.proposal.decisions.slice(0, 7), { decision: hidden, reason: "Typed again", supersedes: shown.decision }],
    };
    const plan = savePlan(sim, window, snapshot);
    expect(plan).toMatchObject({ ok: true, ops: [{ type: "decision.supersede", id: window.index.decisions[7], text: hidden }] });
    if (!plan.ok) return;
    expect(sim.accept(plan.ops)).toEqual([{ status: "merged", id: "d-1" }]);
    // The shown one is retired in favour of the hidden one, and no duplicate appears.
    const state = sim.state();
    expect(state.items.filter((item) => item.kind === "decision")).toHaveLength(30);
    expect(activeItems(state, "decision")).toHaveLength(29);
  });
});

describe("the v1 diff: decisions", () => {
  it("adds a new decision with its sources, and maps a stored source to its ID", () => {
    const sim = project();
    const window = windowOf(sim);
    const snapshot: HandoffProposalV1 = {
      ...window.proposal,
      decisions: [...window.proposal.decisions, { decision: "Use S3 for uploads", reason: "Cheap", sourceRefs: ["a", "b"] }],
      sources: [{ ref: "a", kind: "capture", sourceId: "obj_9" }, { ref: "b", label: "chat", kind: "agent_report" }],
    };
    expect(savePlan(sim, window, snapshot)).toEqual({
      ok: true,
      rebased: false,
      ops: [{ type: "decision.add", text: "Use S3 for uploads", reason: "Cheap", sourceRefs: ["obj_9", "b"] }],
    });
  });

  it("refuses a supersession that names a decision the caller was not shown, or one the snapshot still keeps", () => {
    const sim = project();
    const window = windowOf(sim);
    const base = window.proposal.decisions;
    const stranger: HandoffProposalV1 = { ...window.proposal, decisions: [...base, { decision: "New", reason: "r", supersedes: "Never heard of it" }] };
    expect(savePlan(sim, window, stranger)).toMatchObject({ ok: false, status: 400, error: "Invalid decision supersession: Never heard of it" });
    const kept: HandoffProposalV1 = { ...window.proposal, decisions: [base[0], { decision: "New", reason: "r", supersedes: base[1].decision }, base[1]] };
    expect(savePlan(sim, window, kept)).toMatchObject({ ok: false, error: `Invalid decision supersession: ${base[1].decision}` });
  });

  it("lets a decision vanish only when the ledger has already retired it", () => {
    const sim = project();
    const window = windowOf(sim);
    expect(window.proposal.decisions.map((item) => item.decision)).toEqual(["Use Redis", "Use Postgres"]);
    const withoutRedis: HandoffProposalV1 = { ...window.proposal, decisions: window.proposal.decisions.filter((item) => item.decision !== "Use Redis") };
    expect(savePlan(sim, window, withoutRedis)).toMatchObject({ ok: false, error: "Decision cannot disappear without sourced supersession: Use Redis" });
    sim.accept([decisionRetire("d-2", "Dropped")], { base: sim.head });
    expect(savePlan(sim, window, withoutRedis, 1)).toEqual({ ok: true, ops: [], rebased: true });
  });

  it("treats the placeholder decision as no decision", () => {
    const sim = new LedgerSim();
    const window = windowOf(sim);
    expect(savePlan(sim, window, window.proposal)).toEqual({ ok: true, ops: [], rebased: false });
    const snapshot: HandoffProposalV1 = { ...window.proposal, decisions: [{ decision: "First decision", reason: "Because" }] };
    expect(savePlan(sim, window, snapshot)).toMatchObject({ ok: true, ops: [{ type: "decision.add", text: "First decision" }] });
  });

  it("approves a carried decision only through a pinned capture it links", () => {
    const sim = project();
    const window = windowOf(sim);
    const upgrade = (sources: HandoffProposalV1["sources"]): HandoffProposalV1 => ({
      ...window.proposal,
      sources,
      decisions: window.proposal.decisions.map((item, at) => (at === 0 ? { ...item, status: "approved" as const, sourceRefs: ["pin"] } : item)),
    });
    expect(savePlan(sim, window, upgrade([{ ref: "pin", kind: "capture", sourceId: "cap_1" }]))).toMatchObject({
      ok: true,
      ops: [{ type: "decision.approve", id: "d-2", captureRef: "cap_1" }],
    });
    expect(savePlan(sim, window, upgrade([{ ref: "pin", kind: "agent_report" }]))).toMatchObject({
      ok: false,
      status: 400,
      error: expect.stringContaining("requires a linked, project-owned pinned decision capture"),
    });
  });

  it("adds and approves a new decision in one call, and only the server's pin check makes it approved", () => {
    const sim = project();
    const window = windowOf(sim);
    const snapshot: HandoffProposalV1 = {
      ...window.proposal,
      sources: [{ ref: "pin", kind: "capture", sourceId: "cap_1" }],
      decisions: [...window.proposal.decisions, { decision: "Use S3", reason: "Cheap", status: "approved", sourceRefs: ["pin"] }],
    };
    const plan = savePlan(sim, window, snapshot);
    expect(plan).toMatchObject({ ok: true, ops: [{ type: "decision.add", text: "Use S3", sourceRefs: ["cap_1"] }, { type: "decision.approve", id: "$0", captureRef: "cap_1" }] });
    if (!plan.ok) return;
    const unchecked = project();
    expect(unchecked.accept(plan.ops).map((outcome) => outcome.status)).toEqual(["applied", "refused"]);
    expect(findItem(unchecked.state(), "d-3")).toMatchObject({ text: "Use S3", status: "reported", approvedVia: null });
    sim.accept(plan.ops, serverVerified);
    expect(findItem(sim.state(), "d-3")).toMatchObject({ text: "Use S3", status: "approved", approvedVia: "cap_1" });
  });

  it("replaces an approved decision with an approved one in a single v1 save", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it", ["pin"]), decisionApprove("$0", "cap_1")], serverVerified);
    const window = windowOf(sim);
    const snapshot: HandoffProposalV1 = {
      ...window.proposal,
      sources: [{ ref: "pin2", kind: "capture", sourceId: "cap_2" }],
      decisions: [{ decision: "Use SQLite", reason: "Single file", status: "approved", sourceRefs: ["pin2"], supersedes: "Use Postgres" }],
    };
    const plan = savePlan(sim, window, snapshot);
    expect(plan).toMatchObject({
      ok: true,
      ops: [{ type: "decision.supersede", id: "d-1", text: "Use SQLite", sourceRefs: ["cap_2"] }, { type: "decision.approve", id: "$0", captureRef: "cap_2" }],
    });
    if (!plan.ok) return;
    // The replacement is held until the second op approves it; the end state is the v1 rule's.
    expect(sim.accept(plan.ops, serverVerified).map((outcome) => outcome.status)).toEqual(["disputed", "applied"]);
    const state = sim.state();
    expect(findItem(state, "d-1")).toMatchObject({ status: "retired", supersededBy: ["d-2"] });
    expect(findItem(state, "d-2")).toMatchObject({ status: "approved", supersedes: "d-1", approvedVia: "cap_2" });
    expect(state.disputes).toEqual([]);
  });

  it("holds a v1 supersession of an approved decision as a dispute, the way an agent's op is", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it", ["pin"]), decisionApprove("$0", "cap_1")], serverVerified);
    const window = windowOf(sim);
    const snapshot: HandoffProposalV1 = { ...window.proposal, decisions: [{ decision: "Use SQLite", reason: "Single file", supersedes: "Use Postgres" }] };
    const plan = savePlan(sim, window, snapshot);
    expect(plan).toMatchObject({ ok: true, ops: [{ type: "decision.supersede", id: "d-1" }] });
    if (!plan.ok) return;
    expect(sim.accept(plan.ops)).toEqual([{ status: "disputed", subject: "d-1", id: "d-2" }]);
    expect(findItem(sim.state(), "d-1")?.status).toBe("approved");
  });
});

describe("the v1 diff: constraints, tasks, blockers, evidence, goal, and next action", () => {
  it("adds a constraint, keeps an agent's that is left out, and files a dispute for a human's", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres"), constraintAdd("Keep it small")]);
    sim.accept([constraintAdd("No new payment provider")], { origin: "human" });
    const window = windowOf(sim);
    expect(window.proposal.constraints).toEqual(["No new payment provider", "Keep it small"]);
    const plan = savePlan(sim, window, { ...window.proposal, constraints: ["Keep it fast"] });
    expect(plan).toMatchObject({ ok: true, ops: [{ type: "constraint.add", text: "Keep it fast" }, { type: "constraint.retire", id: "c-2" }] });
    if (!plan.ok) return;
    sim.accept(plan.ops);
    const state = sim.state();
    // Neither omission retired anything: "Keep it small" is kept, and the person's is only disputed.
    expect(findItem(state, "c-1")?.status).toBe("reported");
    expect(findItem(state, "c-2")).toMatchObject({ status: "reported", origin: "human" });
    expect(findItem(state, "c-3")).toMatchObject({ text: "Keep it fast", origin: "agent" });
    expect(state.disputes).toMatchObject([{ subject: "c-2", cause: "precedence" }]);
  });

  it("moves, adds, and removes tasks and resolves blockers, and leaves what the caller did not touch", () => {
    const sim = project();
    sim.accept([task("Review the PR", "unverified"), blocker("Waiting on design")]);
    const window = windowOf(sim);
    expect(window.proposal.unverified).toEqual(["Review the PR", "Fix rounding"]);
    const snapshot: HandoffProposalV1 = {
      ...window.proposal,
      completed: ["Cart totals", "Fix rounding"],
      unverified: ["Add the e2e test"],
      blockers: ["Waiting on design"],
    };
    const plan = savePlan(sim, window, snapshot);
    expect(plan).toMatchObject({
      ok: true,
      ops: [
        { type: "task.upsert", text: "Add the e2e test", status: "unverified" },
        { type: "task.upsert", id: "t-1", text: "Fix rounding", status: "done" },
        { type: "task.drop", id: "t-3" },
        { type: "blocker.resolve", id: "b-1" },
      ],
    });
    if (!plan.ok) return;
    sim.accept(plan.ops);
    const ws = workstreamOf(sim.state(), "main");
    expect(ws?.tasks.map((item) => [item.text, item.status])).toEqual([["Fix rounding", "done"], ["Cart totals", "done"], ["Add the e2e test", "unverified"]]);
    expect(ws?.blockers.map((item) => item.text)).toEqual(["Waiting on design"]);
  });

  it("records evidence the base did not hold, and only that", () => {
    const sim = project();
    sim.accept([{ type: "evidence.record", command: "npm test", exitCode: 1, tree: TREE, capturedAt: 1_000 }]);
    const window = windowOf(sim);
    expect(window.proposal.evidence).toEqual([{ command: "npm test", exitCode: 1, tree: TREE, capturedBy: "agent", capturedAt: 1_000 }]);
    const fresh = { command: "npm test", exitCode: 0, tree: TREE_B, capturedBy: "agent" as const, capturedAt: 2_000 };
    const plan = savePlan(sim, window, { ...window.proposal, evidence: [fresh, ...(window.proposal.evidence ?? [])] });
    expect(plan).toEqual({ ok: true, rebased: false, ops: [{ type: "evidence.record", command: "npm test", exitCode: 0, tree: TREE_B, capturedAt: 2_000 }] });
    if (!plan.ok) return;
    sim.accept(plan.ops);
    expect(workstreamOf(sim.state(), "main")?.evidence).toMatchObject([{ command: "npm test", exitCode: 0, capturedAt: 2_000 }]);
    // Leaving a check out of a later snapshot removes nothing.
    const next = windowOf(sim);
    expect(savePlan(sim, next, { ...next.proposal, evidence: undefined })).toEqual({ ok: true, ops: [], rebased: false });
  });

  it("seals a changed goal and next action on the writer's branch", () => {
    const sim = project();
    const window = windowOf(sim);
    expect(savePlan(sim, window, { ...window.proposal, goal: "Ship v2", nextAction: "Write the spec" })).toMatchObject({
      ok: true,
      ops: [{ type: "seal", goal: "Ship v2", nextAction: "Write the spec" }, { type: "task.upsert" }, { type: "task.upsert" }, { type: "blocker.add" }],
    });
    expect(savePlan(sim, window, { ...window.proposal, nextAction: "Write the spec" })).toEqual({
      ok: true,
      rebased: false,
      ops: [{ type: "seal", nextAction: "Write the spec" }],
    });
  });

  it("puts the lists the snapshot holds back after a new goal, because a new goal moves the old ones out", () => {
    const sim = project();
    const window = windowOf(sim);
    const plan = savePlan(sim, window, { ...window.proposal, goal: "Ship v2", nextAction: "Write the spec", unverified: ["Fix rounding", "Add docs"], completed: [], blockers: [] });
    expect(plan).toEqual({
      ok: true,
      rebased: false,
      ops: [
        { type: "seal", goal: "Ship v2", nextAction: "Write the spec" },
        { type: "task.upsert", text: "Fix rounding", status: "unverified" },
        { type: "task.upsert", text: "Add docs", status: "unverified" },
      ],
    });
    if (!plan.ok) return;
    sim.accept(plan.ops);
    const ws = workstreamOf(sim.state(), "main");
    expect(ws?.goal).toBe("Ship v2");
    expect(ws?.tasks.map((item) => item.text)).toEqual(["Fix rounding", "Add docs"]);
    // The done task and the blocker the caller left out went stale with the old goal.
    expect(ws?.stale.tasks.map((item) => item.text)).toEqual(["Fix rounding", "Cart totals"]);
    expect(ws?.stale.blockers.map((item) => item.text)).toEqual(["CI is red"]);
    const next = windowOf(sim);
    expect(next.proposal).toMatchObject({ goal: "Ship v2", completed: [], unverified: ["Add docs", "Fix rounding"], blockers: [] });
  });

  it("keeps a newer next action when the caller changed only the goal", () => {
    const sim = project();
    const window = windowOf(sim);
    sim.accept([seal("Review the PR")], { base: sim.head });
    const plan = planV1Save({ base: window, baseRevision: 1, headRevision: sim.head, snapshot: { ...window.proposal, goal: "Ship v2" }, state: sim.state() });
    // Say the lists again, as for any new goal, but keep the next action that stands.
    expect(plan).toEqual({
      ok: true,
      rebased: true,
      ops: [
        { type: "seal", goal: "Ship v2", nextAction: "Review the PR" },
        { type: "task.upsert", text: "Fix rounding", status: "unverified" },
        { type: "task.upsert", text: "Cart totals", status: "done" },
        { type: "blocker.add", text: "CI is red" },
      ],
    });
  });

  it("applies the snapshot to the branch it was saved on and leaves other branches' tasks alone", () => {
    const sim = project();
    sim.accept([task("Port the API", "unverified")], { branch: "feat/x" });
    // A caller on feat/x whose view was built from main's lines removes them: they are not its to touch.
    const mainWindow = windowOf(sim, "main");
    const snapshot: HandoffProposalV1 = { ...mainWindow.proposal, repo: repoOn("feat/x"), unverified: [], completed: [], blockers: [] };
    expect(savePlan(sim, mainWindow, snapshot)).toEqual({ ok: true, ops: [], rebased: false });
  });

  it("finds the items behind a base view that kept no IDs, by text", () => {
    const sim = project();
    const window = windowOf(sim);
    expect(indexFromState(window.proposal, sim.state())).toEqual(window.index);
    const snapshot: HandoffProposalV1 = { ...window.proposal, unverified: [], blockers: [] };
    const withIndex = savePlan(sim, window, snapshot);
    const without = savePlan(sim, { proposal: window.proposal }, snapshot);
    expect(without).toEqual(withIndex);
    expect(withIndex).toMatchObject({ ok: true, ops: [{ type: "task.drop", id: "t-1" }, { type: "blocker.resolve", id: "b-1" }] });
  });
});

describe("a stale v1 save (section F rows 8 and 9, v1 side)", () => {
  it("succeeds when it merges cleanly, and keeps every v2 change made since", () => {
    const sim = project();
    const window = windowOf(sim);
    const base = sim.head;
    // Other writers worked after the caller was shown revision `base`.
    sim.accept([decisionAdd("Use S3 for uploads"), constraintAdd("Keep the CLI offline"), task("Write docs", "open"), blocker("Waiting on design")], { base });
    sim.accept([decisionRetire("d-2", "Cache dropped")], { base });
    const snapshot: HandoffProposalV1 = {
      ...window.proposal,
      unverified: [...window.proposal.unverified, "Add the e2e test"],
      constraints: [...window.proposal.constraints, "Never log tokens"],
    };
    // The caller's view still lists Redis, which another writer retired; it did not touch it.
    const plan = savePlan(sim, window, snapshot, base);
    expect(plan).toEqual({
      ok: true,
      rebased: true,
      ops: [{ type: "constraint.add", text: "Never log tokens" }, { type: "task.upsert", text: "Add the e2e test", status: "unverified" }],
    });
    if (!plan.ok) return;
    sim.accept(plan.ops, { base });
    const state = sim.state();
    expect(activeItems(state, "decision").map((item) => item.text)).toEqual(["Use Postgres", "Use S3 for uploads"]);
    expect(activeItems(state, "constraint").map((item) => item.text)).toEqual(["No new payment provider", "Keep the CLI offline", "Never log tokens"]);
    expect(workstreamOf(state, "main")?.tasks.map((item) => item.text)).toEqual(["Fix rounding", "Cart totals", "Write docs", "Add the e2e test"]);
    expect(workstreamOf(state, "main")?.blockers.map((item) => item.text)).toEqual(["CI is red", "Waiting on design"]);
  });

  describe("gets the same 409 as today when it touches what a newer revision changed", () => {
    function conflictOf(newer: unknown[], patch: (window: LedgerWindow) => HandoffProposalV1) {
      const sim = project();
      const window = windowOf(sim);
      const base = sim.head;
      sim.accept(newer, { base });
      return { result: savePlan(sim, window, patch(window), base), base, head: sim.head };
    }

    function expectConflict(outcome: ReturnType<typeof conflictOf>, part: string) {
      const { result, base, head } = outcome;
      expect(result).toMatchObject({ ok: false, status: 409, code: "stale-revision", headRevision: head });
      if (result.ok) return;
      expect(result.error).toContain(`Stale handoff revision. Expected base ${base}, current revision is ${head}.`);
      expect(result.conflicts?.join("; ")).toContain(part);
    }

    it("a decision another writer retired", () => {
      const outcome = conflictOf([decisionRetire("d-1", "Dropped")], (window) => ({
        ...window.proposal,
        decisions: [window.proposal.decisions[0], { decision: "Use SQLite", reason: "r", supersedes: "Use Postgres" }],
      }));
      expectConflict(outcome, "d-1 was retired or replaced since you saw it");
    });

    it("a task another writer moved", () => {
      expectConflict(conflictOf([task("Fix rounding", "done", "t-1")], (window) => ({ ...window.proposal, unverified: [] })), `"Fix rounding" was moved since you saw it`);
      expectConflict(conflictOf([task("Cart totals", "unverified", "t-2")], (window) => ({ ...window.proposal, completed: [] })), `"Cart totals" was moved since you saw it`);
    });

    it("a goal another writer changed", () => {
      expectConflict(conflictOf([seal("Review the PR", "Ship v2")], (window) => ({ ...window.proposal, goal: "A third goal" })), "the goal was changed since you saw it");
    });

    it("a next action another writer changed", () => {
      expectConflict(conflictOf([seal("Review the PR")], (window) => ({ ...window.proposal, nextAction: "Something else" })), "the next action was changed since you saw it");
    });

    it("but not a change to what the newer revision already says, and not lists a new goal already moved out", () => {
      const same = conflictOf([seal("Review the PR", "Ship v2")], (window) => ({ ...window.proposal, goal: "Ship v2", nextAction: "Review the PR" }));
      expect(same.result.ok).toBe(true);
      // The new goal made the old lists stale, so a removal of them is already true.
      const moot = conflictOf([task("Fix rounding", "done", "t-1"), seal("Review the PR", "Ship v2")], (window) => ({ ...window.proposal, unverified: [] }));
      expect(moot.result).toMatchObject({ ok: true, ops: [] });
    });
  });

  it("refuses a base revision above the head", () => {
    const sim = project();
    const window = windowOf(sim);
    expect(savePlan(sim, window, window.proposal, sim.head + 1)).toEqual({
      ok: false,
      status: 400,
      code: "invalid",
      error: `baseRevision ${sim.head + 1} is above the current revision ${sim.head}.`,
      headRevision: sim.head,
    });
  });

  it("round trips: what a v1 caller saves is what the next window shows, and saving that again changes nothing", () => {
    const sim = project();
    const window = windowOf(sim);
    const snapshot: HandoffProposalV1 = {
      ...window.proposal,
      goal: "Ship v2",
      nextAction: "Write the spec",
      completed: [...window.proposal.completed, "Fix rounding"],
      unverified: [],
      blockers: [],
      constraints: [...window.proposal.constraints, "Never log tokens"],
    };
    const plan = savePlan(sim, window, snapshot);
    if (!plan.ok) throw new Error(plan.error);
    sim.accept(plan.ops);
    const next = windowOf(sim);
    expect(next.proposal).toMatchObject({
      goal: "Ship v2",
      nextAction: "Write the spec",
      completed: ["Fix rounding", "Cart totals"],
      unverified: [],
      blockers: [],
      constraints: ["Never log tokens", "No new payment provider"],
    });
    expectStrictParse(next);
    expect(savePlan(sim, next, next.proposal)).toEqual({ ok: true, ops: [], rebased: false });
  });
});
