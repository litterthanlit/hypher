import { describe, expect, it } from "vitest";
import {
  activeItems,
  findItem,
  foldLedger,
  latestWorkstream,
  LEDGER_FOLD_VERSION,
  workstreamOf,
} from "./ledgerFold";
import type { LedgerLogEntry } from "./ledgerOps";
import {
  constraintAdd,
  constraintRetire,
  decisionAdd,
  decisionApprove,
  decisionRetire,
  decisionSupersede,
  LedgerSim,
  randomLedger,
  seal,
} from "./ledgerTestKit";

const TREE = "a".repeat(40);
const TREE_B = "b".repeat(40);

function entry(seq: number, op: unknown, extra: Partial<LedgerLogEntry> = {}): LedgerLogEntry {
  return { seq, revision: seq, baseRevision: seq - 1, index: 0, op: op as LedgerLogEntry["op"], origin: "agent", branch: "main", ...extra };
}

describe("ledger fold: IDs", () => {
  it("assigns IDs per kind in log order and never reuses one", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres"), constraintAdd("No new payment provider"), decisionAdd("Use Redis")]);
    sim.accept([decisionRetire("d-1")]);
    sim.accept([decisionAdd("Use SQLite"), constraintAdd("Keep the CLI offline"), { type: "task.upsert", text: "Wire it", status: "open" }, { type: "blocker.add", text: "CI is red" }]);
    const state = sim.state();
    expect(state.items.map((item) => item.id)).toEqual(["d-1", "c-1", "d-2", "d-3", "c-2"]);
    expect(findItem(state, "d-1")?.status).toBe("retired");
    // d-1 is retired, not freed: the next decision is d-3, not d-1.
    expect(state.counters).toEqual({ d: 4, c: 3, t: 2, b: 2 });
  });

  it("spends no ID on a merge, a refusal, a no-op, or an unsupported op", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")]);
    const outcomes = sim.accept([
      decisionAdd("use postgres"),
      decisionRetire("d-9"),
      { type: "idea.defer", text: "later" },
      decisionRetire("d-1"),
      decisionRetire("d-1"),
    ]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["merged", "refused", "unsupported", "applied", "noop"]);
    expect(sim.state().counters.d).toBe(2);
  });
});

describe("ledger fold: decisions and constraints", () => {
  it("records a decision as an agent report with its reason, sources, and branch", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it", ["s2", "s1"])], { branch: "feat/db" });
    expect(sim.state().items[0]).toMatchObject({
      id: "d-1", kind: "decision", text: "Use Postgres", reason: "Team knows it", status: "reported", origin: "agent",
      sourceRefs: ["s1", "s2"], supersedes: null, supersededBy: [], retiredReason: null, approvedVia: null, branch: "feat/db",
    });
  });

  it("supersede links the two and keeps the reason; retire keeps its reason", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres"), decisionAdd("Use Redis")]);
    sim.accept([decisionSupersede("d-1", "Use SQLite", "Single file is simpler"), decisionRetire("d-2", "Not needed")]);
    const state = sim.state();
    expect(findItem(state, "d-1")).toMatchObject({ status: "retired", supersededBy: ["d-3"], retiredReason: "Single file is simpler" });
    expect(findItem(state, "d-3")).toMatchObject({ status: "reported", supersedes: "d-1", reason: "Single file is simpler" });
    expect(findItem(state, "d-2")).toMatchObject({ status: "retired", retiredReason: "Not needed", supersededBy: [] });
    expect(state.disputes).toEqual([]);
    expect(activeItems(state, "decision").map((item) => item.id)).toEqual(["d-3"]);
  });

  it("merges the same text case-insensitively and names the existing ID", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "First reason", ["a"])]);
    const outcomes = sim.accept([decisionAdd("USE POSTGRES", "Second reason", ["b"])]);
    expect(outcomes).toEqual([{ status: "merged", id: "d-1" }]);
    const state = sim.state();
    expect(state.items).toHaveLength(1);
    // The first writer's words stand; sources only ever accumulate.
    expect(state.items[0]).toMatchObject({ text: "Use Postgres", reason: "First reason", sourceRefs: ["a", "b"] });
  });

  it("does not merge into a retired item: the text can be decided again", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")]);
    sim.accept([decisionRetire("d-1")]);
    expect(sim.accept([decisionAdd("Use Postgres")])).toEqual([{ status: "applied", id: "d-2" }]);
  });

  it("refuses a supersede that says the same, or names nothing; merges a replacement that already exists", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres"), decisionAdd("Use SQLite"), constraintAdd("Keep it small")]);
    const outcomes = sim.accept([
      decisionSupersede("d-1", "use postgres"),
      decisionSupersede("d-9", "Anything"),
      decisionSupersede("d-1", "Use SQLite"),
    ]);
    expect(outcomes[0]).toMatchObject({ status: "refused" });
    expect(outcomes[1]).toMatchObject({ status: "refused", reason: "d-9 is not a known decision" });
    // d-2 already says it, so d-1 is retired in its favour and no third decision appears.
    expect(outcomes[2]).toEqual({ status: "merged", id: "d-2" });
    const state = sim.state();
    expect(findItem(state, "d-1")?.status).toBe("retired");
    expect(state.items.filter((item) => item.kind === "decision")).toHaveLength(2);
  });

  it("keeps a constraint's kind separate from a decision's", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Keep it small"), constraintAdd("Keep it small")]);
    expect(sim.state().items.map((item) => item.id)).toEqual(["d-1", "c-1"]);
    expect(sim.accept([constraintRetire("c-1", "Done"), constraintRetire("c-1", "Done")]).map((o) => o.status)).toEqual(["applied", "noop"]);
  });
});

describe("ledger fold: provenance and approval", () => {
  it("never reaches approved without a verified capture", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")]);
    expect(sim.accept([decisionApprove("d-1", "cap_1")])).toEqual([
      { status: "refused", reason: "The capture is not verified as a project-owned, active capture pinned as a decision in the same words." },
    ]);
    // Verified for a different capture than the one named.
    expect(sim.accept([decisionApprove("d-1", "cap_1")], { context: () => ({ origin: "agent", verifiedCaptureRef: "cap_2" }) })[0]).toMatchObject({ status: "refused" });
    expect(sim.state().items[0]).toMatchObject({ status: "reported", approvedVia: null });
    expect(sim.accept([decisionApprove("d-1", "cap_1")], { context: () => ({ origin: "agent", verifiedCaptureRef: "cap_1" }) })).toEqual([{ status: "applied", id: "d-1" }]);
    expect(sim.state().items[0]).toMatchObject({ status: "approved", approvedVia: "cap_1", origin: "agent" });
  });

  it("cannot be made approved or human by anything the writer puts in an op", () => {
    const sim = new LedgerSim();
    // A writer cannot name a status or an origin: the op is refused whole.
    for (const field of [{ status: "approved" }, { origin: "human" }, { approvedVia: "cap_1" }]) {
      expect(sim.call([{ ...decisionAdd("Use Postgres"), ...field }]).ok).toBe(false);
    }
    expect(sim.log).toHaveLength(0);
    sim.accept([decisionAdd("Use Postgres", "because", ["cap_1"]), constraintAdd("No new payment provider")]);
    // Citing a capture does not make an agent's item human: only the caller's origin does.
    expect(sim.state().items.map((item) => item.origin)).toEqual(["agent", "agent"]);
  });

  it("takes human only from the caller's origin, exactly, and reads anything else as agent", () => {
    const fold = (origin: unknown) => foldLedger([entry(1, constraintAdd("No new payment provider"), { origin: origin as "human" })]).items[0].origin;
    expect(fold("human")).toBe("human");
    expect(fold("agent")).toBe("agent");
    expect(fold("admin")).toBe("agent");
    expect(fold(undefined)).toBe("agent");
    expect(fold("HUMAN")).toBe("agent");
  });

  it("lets an approval outrank a human retirement, and a second approval is a no-op that keeps the first capture", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres"), decisionRetire("d-1")], { origin: "human" });
    const verified = (ref: string) => ({ context: () => ({ origin: "agent" as const, verifiedCaptureRef: ref }) });
    // A human retired it: an approval (standing 3) outranks that, so it is reinstated.
    expect(sim.accept([decisionApprove("d-1", "cap_1")], verified("cap_1"))).toEqual([{ status: "applied", id: "d-1" }]);
    expect(sim.accept([decisionApprove("d-1", "cap_2")], verified("cap_2"))).toEqual([{ status: "noop", id: "d-1", note: "d-1 is already approved." }]);
    expect(findItem(sim.state(), "d-1")).toMatchObject({ status: "approved", approvedVia: "cap_1" });
  });

  it("lets one call add a decision and approve it through a $n reference", () => {
    const sim = new LedgerSim();
    const outcomes = sim.accept([decisionAdd("Use Postgres"), decisionApprove("$0", "cap_1")], { context: () => ({ origin: "agent", verifiedCaptureRef: "cap_1" }) });
    expect(outcomes).toEqual([{ status: "applied", id: "d-1" }, { status: "applied", id: "d-1" }]);
    expect(findItem(sim.state(), "d-1")?.status).toBe("approved");
    // A reference to the op itself or a later one names nothing.
    const bad = sim.accept([decisionApprove("$1", "cap_1"), decisionApprove("$5", "cap_1")], { context: () => ({ origin: "agent", verifiedCaptureRef: "cap_1" }) });
    expect(bad.every((outcome) => outcome.status === "refused")).toBe(true);
  });
});

describe("ledger fold: since when the user stands behind an item, and until when they did", () => {
  const pinned = (captureRef: string) => ({ context: () => ({ origin: "human" as const, verifiedCaptureRef: captureRef }) });

  it("is what the state after each revision shows, for every item of seeded logs", () => {
    let later = 0, ended = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      const sim = randomLedger(seed, 22);
      const since = new Map<string, number>(), until = new Map<string, number>(), held = new Set<string>();
      for (let revision = 1; revision <= sim.head; revision += 1) {
        for (const { id, origin, approvedVia, status } of foldLedger(sim.log.filter((entry) => entry.revision <= revision)).items) {
          if (origin !== "human" && !approvedVia) continue;
          const isNew = !since.has(id);
          if (isNew) since.set(id, revision);
          if (status !== "retired") {
            held.add(id);
            until.delete(id);
          } else if (held.delete(id) || isNew) until.set(id, revision);
        }
      }
      for (const item of sim.state().items) {
        expect(item.standingSince, `seed ${seed}, ${item.id}`).toBe(since.get(item.id) ?? null);
        expect(item.stoodUntil, `seed ${seed}, ${item.id}`).toBe(until.get(item.id) ?? null);
        if (item.standingSince !== null && item.standingSince > item.revision) later += 1;
        if (item.stoodUntil !== null) ended += 1;
      }
    }
    expect(later).toBeGreaterThan(20);
    expect(ended).toBeGreaterThan(10);
  });

  it("ends with the user's yes to a replacement, not with the call that proposed it, and keeps that date", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionApprove("d-1", "cap_1")], pinned("cap_1"));
    sim.accept([decisionSupersede("d-1", "Use Valkey")]);
    expect(sim.state().items[0]).toMatchObject({ status: "approved", standingSince: 2, stoodUntil: null });
    sim.accept([decisionApprove("d-2", "cap_2")], pinned("cap_2"));
    expect(sim.state().items[0]).toMatchObject({ status: "retired", standingSince: 2, stoodUntil: 4 });
    sim.accept([{ type: "decision.unapprove", id: "d-1" }], pinned("cap_1"));
    expect(sim.state().items[0]).toMatchObject({ status: "retired", standingSince: null, stoodUntil: 4 });
  });

  it("goes on when the decision is back in force because the user took the yes to its replacement back", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionApprove("d-1", "cap_1")], pinned("cap_1"));
    sim.accept([decisionSupersede("d-1", "Use Valkey")]);
    sim.accept([decisionApprove("d-2", "cap_2")], pinned("cap_2"));
    sim.accept([{ type: "decision.unapprove", id: "d-2" }], pinned("cap_2"));
    expect(sim.state().items[0]).toMatchObject({ status: "approved", standingSince: 2, stoodUntil: null });
    expect(sim.state().items[1]).toMatchObject({ status: "disputed", standingSince: null, stoodUntil: 5 });
  });
});

describe("ledger fold: unsupported and malformed ops", () => {
  it("logs an unknown type as unsupported and does not apply it", () => {
    const sim = new LedgerSim();
    const outcomes = sim.accept([{ type: "idea.defer", text: "Maybe SSO" }, decisionAdd("Use Postgres")]);
    expect(outcomes).toEqual([{ status: "unsupported" }, { status: "applied", id: "d-1" }]);
    const state = sim.state();
    expect(sim.log[0].op).toEqual({ type: "idea.defer", text: "Maybe SSO" });
    expect(state.items).toHaveLength(1);
    expect(state.outcomes[0]).toMatchObject({ seq: 1, type: "idea.defer" });
  });

  it("gives a malformed entry already in the log an outcome and no effect, and never throws", () => {
    const state = foldLedger([
      entry(1, { type: "decision.add", text: "no reason" }),
      entry(2, "not even an object" as unknown),
      entry(3, decisionAdd("Use Postgres")),
    ]);
    expect(state.outcomes.map((record) => record.outcome.status)).toEqual(["refused", "refused", "applied"]);
    expect(state.items.map((item) => item.id)).toEqual(["d-1"]);
  });
});

describe("ledger fold: purity", () => {
  it("is a pure function of the log and its fold version", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres"), constraintAdd("Keep it small"), seal("Wire it", "Ship it")]);
    sim.accept([decisionSupersede("d-1", "Use SQLite")]);
    const frozen = JSON.stringify(sim.log);
    const first = foldLedger(sim.log);
    expect(foldLedger(sim.log)).toEqual(first);
    expect(foldLedger(sim.log, LEDGER_FOLD_VERSION)).toEqual(first);
    expect(JSON.stringify(sim.log)).toBe(frozen);
    expect(first.foldVersion).toBe(LEDGER_FOLD_VERSION);
    // The state is a copy: changing it does not reach the next fold.
    first.items[0].text = "tampered";
    expect(foldLedger(sim.log).items[0].text).toBe("Use Postgres");
  });

  it("refuses a fold version it does not know rather than guess", () => {
    expect(() => foldLedger([], LEDGER_FOLD_VERSION + 1)).toThrow(RangeError);
    expect(() => foldLedger([], LEDGER_FOLD_VERSION - 1)).toThrow(RangeError);
    expect(foldLedger([])).toMatchObject({ items: [], disputes: [], workstreams: [], opSeq: 0, revision: 0 });
  });
});

describe("ledger fold: workstreams", () => {
  const upsert = (text: string, status: "open" | "unverified" | "done" = "open", id?: string) => ({ type: "task.upsert", text, status, ...(id ? { id } : {}) });
  const evidence = (command: string, exitCode: number, capturedAt: number, tree = TREE) => ({ type: "evidence.record", command, exitCode, tree, capturedAt });

  it("keeps tasks and blockers per branch with project-wide IDs", () => {
    const sim = new LedgerSim();
    sim.accept([upsert("Fix rounding"), { type: "blocker.add", text: "CI is red" }], { branch: "main" });
    sim.accept([upsert("Port the API")], { branch: "feat/x" });
    const state = sim.state();
    expect(workstreamOf(state, "main")?.tasks).toMatchObject([{ id: "t-1", text: "Fix rounding", status: "open" }]);
    expect(workstreamOf(state, "feat/x")?.tasks).toMatchObject([{ id: "t-2", text: "Port the API" }]);
    expect(workstreamOf(state, "main")?.blockers).toMatchObject([{ id: "b-1" }]);
    expect(workstreamOf(state, "feat/x")?.blockers).toEqual([]);
    // A task is not reachable from another branch.
    expect(sim.accept([upsert("Hijack", "done", "t-1"), { type: "task.drop", id: "t-1" }], { branch: "feat/x" })).toEqual([
      { status: "refused", reason: "t-1 belongs to branch main" },
      { status: "refused", reason: "t-1 belongs to branch main" },
    ]);
  });

  it("upserts by ID, merges by text, and drops", () => {
    const sim = new LedgerSim();
    sim.accept([upsert("Fix rounding")]);
    expect(sim.accept([upsert("fix rounding", "unverified"), upsert("Fix rounding now", "done", "t-1"), upsert("Missing", "done", "t-9")])).toEqual([
      { status: "merged", id: "t-1" },
      { status: "applied", id: "t-1" },
      { status: "refused", reason: "t-9 is not a known task" },
    ]);
    expect(workstreamOf(sim.state(), "main")?.tasks).toMatchObject([{ id: "t-1", text: "Fix rounding now", status: "done" }]);
    expect(sim.accept([{ type: "task.drop", id: "t-1" }, { type: "task.drop", id: "t-1" }, upsert("Back", "open", "t-1")]).map((o) => o.status)).toEqual(["applied", "noop", "refused"]);
    expect(workstreamOf(sim.state(), "main")?.tasks).toEqual([]);
  });

  it("adds, merges, and resolves blockers", () => {
    const sim = new LedgerSim();
    expect(sim.accept([{ type: "blocker.add", text: "CI is red" }, { type: "blocker.add", text: "ci is RED" }])).toEqual([{ status: "applied", id: "b-1" }, { status: "merged", id: "b-1" }]);
    expect(sim.accept([{ type: "blocker.resolve", id: "b-1" }, { type: "blocker.resolve", id: "b-1" }, { type: "blocker.resolve", id: "b-4" }]).map((o) => o.status)).toEqual(["applied", "noop", "refused"]);
    expect(workstreamOf(sim.state(), "main")?.blockers).toEqual([]);
  });

  it("keeps the newest evidence per command, newest first, and ignores an older or identical record", () => {
    const sim = new LedgerSim();
    sim.accept([evidence("npm test", 1, 1_000), evidence("npm run lint", 0, 3_000)]);
    const outcomes = sim.accept([evidence("npm test", 0, 2_000, TREE_B), evidence("npm test", 1, 1_500), evidence("npm test", 0, 2_000, TREE_B)]);
    expect(outcomes.map((o) => o.status)).toEqual(["applied", "noop", "noop"]);
    expect(workstreamOf(sim.state(), "main")?.evidence).toMatchObject([
      { command: "npm run lint", exitCode: 0, capturedAt: 3_000 },
      { command: "npm test", exitCode: 0, capturedAt: 2_000, tree: TREE_B, capturedBy: "agent" },
    ]);
  });

  it("sets the goal and next action on a seal, and records when and by whom", () => {
    const sim = new LedgerSim();
    sim.accept([seal("Fix rounding", "Ship guest checkout")], { at: 5_000, actor: { agent: "codex" } });
    const ws = workstreamOf(sim.state(), "main");
    expect(ws).toMatchObject({ goal: "Ship guest checkout", lastSealAt: 5_000, lastRevision: 1, nextActions: [{ text: "Fix rounding", by: "codex", revision: 1 }] });
    expect(ws?.repo).toMatchObject({ branch: "main" });
  });

  it("moves old tasks, blockers, and evidence to stale when the goal changes, and only then", () => {
    const sim = new LedgerSim();
    sim.accept([upsert("Fix rounding"), { type: "blocker.add", text: "CI is red" }, evidence("npm test", 1, 1_000)]);
    // The first goal is not a change: nothing is old yet.
    sim.accept([seal("Fix rounding", "Ship guest checkout")]);
    expect(workstreamOf(sim.state(), "main")).toMatchObject({ tasks: [{ text: "Fix rounding" }], stale: { tasks: [] } });
    // The same goal again is not a change either.
    sim.accept([seal("Fix rounding", "Ship guest checkout")]);
    expect(workstreamOf(sim.state(), "main")?.tasks).toHaveLength(1);
    sim.accept([seal("Draft the spec", "Plan the next release")]);
    sim.accept([upsert("Write the spec")]);
    const ws = workstreamOf(sim.state(), "main");
    expect(ws).toMatchObject({
      goal: "Plan the next release",
      tasks: [{ text: "Write the spec" }],
      blockers: [],
      evidence: [],
      stale: { tasks: [{ text: "Fix rounding" }], blockers: [{ text: "CI is red" }], evidence: [{ command: "npm test" }] },
    });
    // Stale is hidden, not lost: the log still holds every op.
    expect(sim.log).toHaveLength(7);
  });

  it("finds the most recently active workstream for a branch that has none", () => {
    const sim = new LedgerSim();
    sim.accept([seal("A next", "A goal")], { branch: "a" });
    sim.accept([seal("B next", "B goal")], { branch: "b" });
    sim.accept([upsert("More A work")], { branch: "a" });
    const state = sim.state();
    expect(latestWorkstream(state)?.branch).toBe("a");
    expect(workstreamOf(state, "c")).toBeUndefined();
    expect(state.workstreams.map((ws) => ws.branch)).toEqual(["a", "b"]);
  });
});

it("only a human unpin verified against the approving capture can revoke approval", () => {
  const ops = [
    entry(1, decisionAdd("Keep guest checkout")),
    entry(2, decisionApprove("d-1", "pin"), { verifiedCaptureRef: "pin" }),
  ];
  const unpin = { type: "decision.unapprove", id: "d-1" };
  for (const context of [
    { origin: "agent", verifiedCaptureRef: "pin" },
    { origin: "human", verifiedCaptureRef: "other" },
    { origin: "human" },
  ] as const) {
    const state = foldLedger([...ops, entry(3, unpin, context)]);
    expect(state.outcomes[2].outcome.status).toBe("refused");
    expect(state.items[0].approvedVia).toBe("pin");
  }
  const state = foldLedger([...ops, entry(3, unpin, { origin: "human", verifiedCaptureRef: "pin" })]);
  expect(state.items[0]).toMatchObject({ status: "reported", approvedVia: null, origin: "agent", standingSince: null, stoodUntil: 3 });
});
