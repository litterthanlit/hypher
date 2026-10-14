/**
 * Slice 4a, on the pure fold: `decision.amend`, two goal changes at once on one branch, and an add of
 * text that a retirement the writer had not seen has already taken. The races run in both arrival
 * orders from the same base, as in ledgerRaces.test.ts. The checkpoint is in ledgerCheckpoint.test.ts.
 */
import { describe, expect, it } from "vitest";
import { findItem, foldLedger, workstreamOf } from "./ledgerFold";
import { renderLedgerNote } from "./ledgerNote";
import { workstreamRow } from "./ledgerStore";
import { buildV1Window, NO_GOAL_YET, planV1Save, windowGoal } from "./ledgerV1";
import { parseHandoffProposal, type HandoffDecision } from "./structuredHandoff";
import {
  bothOrders,
  constraintAdd,
  constraintRetire,
  decisionAdd,
  decisionAmend,
  decisionApprove,
  decisionRetire,
  decisionSupersede,
  LedgerSim,
  normalize,
  repoOn,
  seal,
  seeded,
} from "./ledgerTestKit";

const verified = (ref: string) => ({ context: () => ({ origin: "agent" as const, verifiedCaptureRef: ref }) });
const task = (text: string, status: "open" | "unverified" | "done" = "open") => ({ type: "task.upsert", text, status });
const noteOf = (sim: LedgerSim, branch = "main") => renderLedgerNote({ state: sim.state(), branch, revision: sim.head, now: 0 });

describe("decision.amend", () => {
  it("changes the reason of an active decision, and says so again as a no-op", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it")]);
    expect(sim.accept([decisionAmend("d-1", "The pilot needs it")])).toEqual([{ status: "applied", id: "d-1" }]);
    expect(findItem(sim.state(), "d-1")).toMatchObject({ reason: "The pilot needs it", status: "reported", text: "Use Postgres" });
    expect(sim.accept([decisionAmend("d-1", "The pilot needs it")])).toEqual([{ status: "noop", id: "d-1", note: "d-1 already has this reason." }]);
    expect(sim.state().disputes).toEqual([]);
  });

  it("refuses a retired decision, an unknown one, and a constraint", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres"), constraintAdd("Keep it small")]);
    sim.accept([decisionRetire("d-1")]);
    const outcomes = sim.accept([decisionAmend("d-1"), decisionAmend("d-9")]);
    expect(outcomes[0]).toMatchObject({ status: "refused", reason: expect.stringContaining("d-1 is retired") });
    expect(outcomes[1]).toEqual({ status: "refused", reason: "d-9 is not a known decision" });
    // A constraint has no reason, and `c-1` is not a decision ID: the op does not parse.
    expect(sim.call([{ type: "decision.amend", id: "c-1", reason: "x" }])).toMatchObject({ ok: false, error: "ops[0].id must look like d-7" });
    // The reason has to be there, and within the same limit as everywhere.
    expect(sim.call([{ type: "decision.amend", id: "d-1" }]).ok).toBe(false);
    expect(sim.call([{ type: "decision.amend", id: "d-1", reason: "r".repeat(281) }]).ok).toBe(false);
    expect(sim.call([{ type: "decision.amend", id: "d-1", reason: "r", extra: 1 }]).ok).toBe(false);
  });

  it("lets a person's amend and an agent's amend of an agent's decision stand, and the later one wins", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it")]);
    expect(sim.accept([decisionAmend("d-1", "Agent view")])).toEqual([{ status: "applied", id: "d-1" }]);
    expect(sim.accept([decisionAmend("d-1", "Person's view")], { origin: "human" })).toEqual([{ status: "applied", id: "d-1" }]);
    expect(findItem(sim.state(), "d-1")?.reason).toBe("Person's view");
  });

  it("holds an agent's amend of a human-sourced decision: nothing changes and a dispute is filed", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "The person decided")], { origin: "human" });
    expect(sim.accept([decisionAmend("d-1", "Cheaper")], { actor: { agent: "codex" } })).toEqual([{ status: "disputed", subject: "d-1", id: "d-1" }]);
    const state = sim.state();
    expect(findItem(state, "d-1")).toMatchObject({ reason: "The person decided", status: "reported", origin: "human" });
    expect(state.disputes).toMatchObject([{ subject: "d-1", cause: "precedence", claims: [{ kind: "amend", origin: "agent", reason: "Cheaper", itemId: null, text: null, by: "codex" }] }]);
    // The person's own amend of it is not held.
    expect(sim.accept([decisionAmend("d-1", "Still the person")], { origin: "human" })).toEqual([{ status: "applied", id: "d-1" }]);
    expect(findItem(sim.state(), "d-1")?.reason).toBe("Still the person");
  });

  it("holds an agent's and a person's amend of an approved decision: the ladder is literal", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it")]);
    sim.accept([decisionApprove("d-1", "cap_1")], verified("cap_1"));
    expect(sim.accept([decisionAmend("d-1", "Agent view")])).toEqual([{ status: "disputed", subject: "d-1", id: "d-1" }]);
    expect(sim.accept([decisionAmend("d-1", "Person's view")], { origin: "human" })).toEqual([{ status: "disputed", subject: "d-1", id: "d-1" }]);
    const state = sim.state();
    expect(findItem(state, "d-1")).toMatchObject({ status: "approved", reason: "Team knows it" });
    expect(state.disputes).toMatchObject([{ subject: "d-1", cause: "precedence", claims: [{ kind: "amend", origin: "agent", reason: "Agent view" }, { kind: "amend", origin: "human", reason: "Person's view" }] }]);
  });

  it("keeps one held proposal per standing, the smallest reason, whichever order they arrive in", () => {
    const { ab, ba } = bothOrders(
      (sim) => {
        sim.accept([decisionAdd("Use Postgres", "Team knows it")]);
        sim.accept([decisionApprove("d-1", "cap_1")], verified("cap_1"));
      },
      { ops: [decisionAmend("d-1", "Zebra reason")], options: { actor: { agent: "codex" } } },
      { ops: [decisionAmend("d-1", "Apple reason")], options: { actor: { agent: "claude" } } }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(normalize(ab).disputes).toMatchObject([{ claims: [{ kind: "amend", reason: "Apple reason" }] }]);
    expect(ab.disputes[0].claims).toHaveLength(1);
    expect(ab.disputes[0].claims[0].by).toBe(ba.disputes[0].claims[0].by);
  });

  it("holds the same way when an approval and an amend race, in either order", () => {
    const { ab, ba } = bothOrders(
      (sim) => void sim.accept([decisionAdd("Use Postgres", "Team knows it")]),
      { ops: [decisionAmend("d-1", "Cheaper")] },
      { ops: [decisionApprove("d-1", "cap_1")], options: verified("cap_1") }
    );
    // Amended first, the change stood for a moment; the approval raised the decision above it, and a
    // change is a claim like a retirement, so it is held again. Approved first, it is held at once.
    expect(normalize(ab)).toEqual(normalize(ba));
    for (const state of [ab, ba]) {
      expect(findItem(state, "d-1")).toMatchObject({ status: "approved", reason: "Team knows it" });
      expect(state.disputes).toMatchObject([{ subject: "d-1", cause: "precedence", claims: [{ kind: "amend", reason: "Cheaper" }] }]);
    }
  });

  it("holds the same way when a person's add of the same text raises the decision, in either order", () => {
    const { ab, ba } = bothOrders(
      (sim) => void sim.accept([decisionAdd("Use Postgres", "Team knows it")]),
      { ops: [decisionAmend("d-1", "Cheaper")] },
      { ops: [decisionAdd("use postgres", "The person says so")], options: { origin: "human" } }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(findItem(ab, "d-1")).toMatchObject({ origin: "human", reason: "Team knows it" });
    expect(ab.disputes).toMatchObject([{ subject: "d-1", claims: [{ kind: "amend", reason: "Cheaper" }] }]);
  });

  it("falls back to the reason it was recorded with when a person's add raises the decision past an agent's change", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it")]);
    sim.accept([decisionAmend("d-1", "An agent's reason")]);
    expect(findItem(sim.state(), "d-1")?.reason).toBe("An agent's reason");
    // A person adds the same text: the decision is now a person's, and the agent's change is held.
    sim.accept([decisionAdd("use postgres", "x")], { origin: "human" });
    expect(findItem(sim.state(), "d-1")).toMatchObject({ origin: "human", reason: "Team knows it" });
    expect(sim.state().disputes).toMatchObject([{ subject: "d-1", claims: [{ kind: "amend", origin: "agent", reason: "An agent's reason" }] }]);
  });

  it("does not let an agent's later change overwrite a person's, and holds it, in either order when they race", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it")]);
    sim.accept([decisionAmend("d-1", "A person's reason")], { origin: "human" });
    expect(sim.accept([decisionAmend("d-1", "An agent's later reason")])).toEqual([{ status: "disputed", subject: "d-1", id: "d-1" }]);
    expect(findItem(sim.state(), "d-1")?.reason).toBe("A person's reason");
    expect(sim.state().disputes).toMatchObject([{ claims: [{ kind: "amend", origin: "agent", reason: "An agent's later reason" }] }]);

    const { ab, ba } = bothOrders(
      (setup) => void setup.accept([decisionAdd("Use Postgres", "Team knows it")]),
      { ops: [decisionAmend("d-1", "Agent's")], options: { origin: "agent" } },
      { ops: [decisionAmend("d-1", "Person's")], options: { origin: "human" } }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(findItem(ab, "d-1")?.reason).toBe("Person's");
    expect(ab.disputes).toMatchObject([{ claims: [{ kind: "amend", origin: "agent", reason: "Agent's" }] }]);
  });

  it("is the same in either order when a retire or a supersede of the decision races it", () => {
    for (const other of [decisionRetire("d-1", "Not needed"), decisionSupersede("d-1", "Use SQLite", "Single file")]) {
      const { ab, ba } = bothOrders(
        (setup) => void setup.accept([decisionAdd("Use Postgres", "Team knows it")]),
        { ops: [decisionAmend("d-1", "Cheaper")] },
        { ops: [other] }
      );
      expect(normalize(ab)).toEqual(normalize(ba));
      expect(findItem(ab, "d-1")).toMatchObject({ status: "retired", reason: "Cheaper" });
    }
    // Told so, when it is the amend that came second.
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it")]);
    sim.accept([decisionRetire("d-1", "Not needed")], { base: 1 });
    expect(sim.accept([decisionAmend("d-1", "Cheaper")], { base: 1 })).toEqual([{ status: "noop", id: "d-1", note: "d-1 was retired by a call you had not seen." }]);
    // A writer who saw the retirement gets the refusal.
    expect(sim.accept([decisionAmend("d-1", "Cheaper still")], { base: 2 })).toMatchObject([{ status: "refused" }]);
  });

  it("keeps the later of two changes that were made one after the other, and the smaller of two made at once", () => {
    const after = new LedgerSim();
    after.accept([decisionAdd("Use Postgres", "Team knows it")]);
    after.accept([decisionAmend("d-1", "Zebra")]);
    expect(after.accept([decisionAmend("d-1", "Apple's neighbour")])).toEqual([{ status: "applied", id: "d-1" }]);
    expect(findItem(after.state(), "d-1")?.reason).toBe("Apple's neighbour");
    const { ab, ba } = bothOrders(
      (sim) => void sim.accept([decisionAdd("Use Postgres", "Team knows it")]),
      { ops: [decisionAmend("d-1", "Zebra")] },
      { ops: [decisionAmend("d-1", "Apple")] }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(findItem(ab, "d-1")?.reason).toBe("Apple");
    // The writer whose change did not stay is told so.
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it")]);
    sim.accept([decisionAmend("d-1", "Apple")], { base: 1 });
    expect(sim.accept([decisionAmend("d-1", "Zebra")], { base: 1 })).toEqual([
      { status: "noop", id: "d-1", note: "A change to the reason of d-1 made at the same time stands instead of yours." },
    ]);
  });

  it("does not show a held proposal that says what the reason says now, and not on a retired decision", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it")], { origin: "human" });
    sim.accept([decisionAmend("d-1", "Cheaper")]);
    expect(sim.state().disputes).toHaveLength(1);
    sim.accept([decisionAmend("d-1", "Cheaper")], { origin: "human" });
    expect(sim.state().disputes).toEqual([]);
    sim.accept([decisionAmend("d-1", "Another view")]);
    expect(sim.state().disputes).toHaveLength(1);
    sim.accept([decisionRetire("d-1", "Gone")], { origin: "human" });
    expect(sim.state().disputes).toEqual([]);
  });

  it("works on a decision an agent proposed to replace another, and on a replacement still held", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "The person decided")], { origin: "human" });
    sim.accept([decisionSupersede("d-1", "Use SQLite", "Single file")]);
    expect(findItem(sim.state(), "d-2")?.status).toBe("disputed");
    expect(sim.accept([decisionAmend("d-2", "Single file, no server")])).toEqual([{ status: "applied", id: "d-2" }]);
    expect(findItem(sim.state(), "d-2")?.reason).toBe("Single file, no server");
  });

  it("shows in the v1 window, first with the other disputed items, and in the note as a dispute", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "The person decided")], { origin: "human" });
    sim.accept([decisionAdd("Use Redis", "Fast")]);
    sim.accept([decisionAmend("d-1", "Cheaper")], { actor: { agent: "codex" } });
    sim.accept([decisionAmend("d-2", "Faster than Postgres")]);
    const window = buildV1Window({ state: sim.state(), repo: repoOn() });
    expect(window.proposal.decisions).toMatchObject([
      { decision: "Use Postgres", reason: "The person decided" },
      { decision: "Use Redis", reason: "Faster than Postgres" },
    ]);
    expect(parseHandoffProposal(window.proposal).ok).toBe(true);
    const note = noteOf(sim);
    expect(note).toContain('d-1 (human-sourced) stays in force: codex proposed to change its reason to "Cheaper".');
    expect(note).toContain("d-1: Use Postgres (human-sourced; disputed, see Disputes), because The person decided.");
    expect(note).toContain("because Faster than Postgres.");
  });
});

describe("an add of text that a retirement its writer had not seen has taken", () => {
  const setup = (sim: LedgerSim) => void sim.accept([decisionAdd("Use Postgres", "Team knows it"), constraintAdd("No new payment provider")]);

  it("makes a person's add raise the item and hold the retire, in either arrival order (decision)", () => {
    const { ab, ba } = bothOrders(
      setup,
      { ops: [decisionAdd("use postgres", "The person says so")], options: { origin: "human" } },
      { ops: [decisionRetire("d-1", "Not needed")], options: { origin: "agent" } }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(ab.items.filter((item) => item.kind === "decision")).toHaveLength(1);
    expect(findItem(ab, "d-1")).toMatchObject({ status: "reported", origin: "human", retiredReason: null, reason: "Team knows it" });
    expect(normalize(ab).disputes).toMatchObject([{ subject: "d:use postgres", cause: "precedence", claims: [{ kind: "retire", reason: "Not needed", origin: "agent" }] }]);
  });

  it("does the same for a constraint", () => {
    const { ab, ba } = bothOrders(
      setup,
      { ops: [constraintAdd("NO NEW PAYMENT PROVIDER")], options: { origin: "human" } },
      { ops: [constraintRetire("c-1", "Not needed")], options: { origin: "agent" } }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(ab.items.filter((item) => item.kind === "constraint")).toHaveLength(1);
    expect(findItem(ab, "c-1")).toMatchObject({ status: "reported", origin: "human" });
    expect(ab.disputes).toHaveLength(1);
  });

  it("leaves an agent's add and an agent's retire retired in either order, and names the add's answer", () => {
    const { ab, ba } = bothOrders(
      setup,
      { ops: [decisionAdd("use postgres", "Also agreed")] },
      { ops: [decisionRetire("d-1", "Not needed")] }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(findItem(ab, "d-1")?.status).toBe("retired");
    expect(ab.items.filter((item) => item.kind === "decision")).toHaveLength(1);
    // The add that came second is told that the item it joined was retired by a call it had not seen.
    const sim = new LedgerSim();
    setup(sim);
    sim.accept([decisionRetire("d-1", "Not needed")], { base: 1 });
    expect(sim.accept([decisionAdd("use postgres", "Also agreed")], { base: 1 })).toEqual([
      { status: "merged", id: "d-1", note: "d-1 was retired by a call you had not seen; that retirement stands." },
    ]);
  });

  it("tells a person whose add raised a retired item what became of the retirement", () => {
    const sim = new LedgerSim();
    setup(sim);
    sim.accept([decisionRetire("d-1", "Not needed")], { base: 1 });
    expect(sim.accept([decisionAdd("use postgres", "The person says so")], { base: 1, origin: "human" })).toEqual([
      { status: "merged", id: "d-1", note: "d-1 was retired by a call you had not seen; your add outranks that retirement, which is now a dispute." },
    ]);
  });

  it("makes a new item when the writer saw the retirement, or made it in the same call", () => {
    const seen = new LedgerSim();
    setup(seen);
    seen.accept([decisionRetire("d-1", "Not needed")], { base: 1 });
    // Based on the revision that retired it: the writer knows, and decides it again.
    expect(seen.accept([decisionAdd("Use Postgres", "Decided again")], { base: 2, origin: "human" })).toEqual([{ status: "applied", id: "d-2" }]);
    const sameCall = new LedgerSim();
    setup(sameCall);
    expect(sameCall.accept([decisionRetire("d-1", "Not needed"), decisionAdd("Use Postgres", "Decided again")], { base: 1 })).toEqual([
      { status: "applied", id: "d-1" },
      { status: "applied", id: "d-2" },
    ]);
  });

  it("does not join an item that is retired by something the writer saw as well as something it did not", () => {
    const sim = new LedgerSim();
    setup(sim);
    sim.accept([decisionRetire("d-1", "Not needed")], { base: 1 }); // revision 2
    sim.accept([decisionRetire("d-1", "Still not needed")], { base: 1, origin: "human" }); // revision 3, a human retire of equal standing to a human item
    // A writer based on revision 2 saw the first retirement.
    expect(sim.accept([decisionAdd("Use Postgres", "Decided again")], { base: 2 })).toEqual([{ status: "applied", id: "d-2" }]);
  });

  it("keeps the old rule for a text that is active: it is joined, nothing is made", () => {
    const sim = new LedgerSim();
    setup(sim);
    expect(sim.accept([decisionAdd("USE POSTGRES", "Again")], { base: 0 })).toEqual([{ status: "merged", id: "d-1" }]);
  });
});

describe("two goal changes at once on one branch", () => {
  const setup = (sim: LedgerSim) =>
    void sim.accept([seal("Start", "Ship guest checkout"), task("Old task"), { type: "blocker.add", text: "Old blocker" }]);
  const goalsOf = (state: ReturnType<LedgerSim["state"]>, branch = "main") => workstreamOf(state, branch)?.goals.map((claim) => claim.text);

  it("holds both, in a fixed order, with no goal until a seal settles them, in either arrival order", () => {
    const { ab, ba } = bothOrders(
      setup,
      { ops: [seal("A next", "Ship v2"), task("A work")], options: { actor: { agent: "codex" } } },
      { ops: [seal("B next", "Plan the release"), task("B work")], options: { actor: { agent: "claude" } } }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    for (const state of [ab, ba]) {
      const ws = workstreamOf(state, "main");
      expect(ws?.goal).toBeNull();
      expect(goalsOf(state)).toEqual(["Plan the release", "Ship v2"]);
      expect(ws?.goals.map((claim) => claim.by)).toEqual(["claude", "codex"]);
      // What the person had before is stale in both orders, and what each writer added after its seal is not.
      expect(ws?.tasks.map((item) => item.text).sort()).toEqual(["A work", "B work"]);
      expect(ws?.stale.tasks.map((item) => item.text)).toEqual(["Old task"]);
      expect(ws?.stale.blockers.map((item) => item.text)).toEqual(["Old blocker"]);
      expect(ws?.blockers).toEqual([]);
    }
  });

  it("is one goal when both say the same", () => {
    const { ab, ba } = bothOrders(setup, { ops: [seal("A next", "Ship v2")] }, { ops: [seal("B next", "Ship v2")] });
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(goalsOf(ab)).toEqual(["Ship v2"]);
    expect(workstreamOf(ab, "main")?.goal).toBe("Ship v2");
  });

  it("holds three, and a different branch keeps its own", () => {
    const sim = new LedgerSim();
    setup(sim);
    sim.accept([seal("A", "Goal A")], { base: 1 });
    sim.accept([seal("B", "Goal B")], { base: 1 });
    sim.accept([seal("C", "Goal C")], { base: 1 });
    sim.accept([seal("Elsewhere", "Feature goal")], { base: 1, branch: "feat/x" });
    const state = sim.state();
    expect(goalsOf(state)).toEqual(["Goal A", "Goal B", "Goal C"]);
    expect(goalsOf(state, "feat/x")).toEqual(["Feature goal"]);
    expect(workstreamOf(state, "feat/x")?.goal).toBe("Feature goal");
  });

  it("is settled by a later seal based on the head, which moves nothing when it picks one of them", () => {
    const sim = new LedgerSim();
    setup(sim);
    sim.accept([seal("A next", "Ship v2"), task("A work")], { base: 1 });
    sim.accept([seal("B next", "Plan the release"), task("B work")], { base: 1 });
    expect(goalsOf(sim.state())).toHaveLength(2);
    sim.accept([seal("Settled", "Ship v2")]);
    const ws = workstreamOf(sim.state(), "main");
    expect(ws).toMatchObject({ goal: "Ship v2", goals: [{ text: "Ship v2" }], nextActions: [{ text: "Settled" }] });
    expect(ws?.tasks.map((item) => item.text).sort()).toEqual(["A work", "B work"]);
  });

  it("is settled by a later seal with a goal of its own, which moves what stood under the contested ones out of the note", () => {
    const sim = new LedgerSim();
    setup(sim);
    sim.accept([seal("A next", "Ship v2"), task("A work")], { base: 1 });
    sim.accept([seal("B next", "Plan the release"), task("B work")], { base: 1 });
    sim.accept([seal("Third", "Fix the CI")]);
    const ws = workstreamOf(sim.state(), "main");
    expect(ws).toMatchObject({ goal: "Fix the CI", goals: [{ text: "Fix the CI" }], tasks: [] });
    expect(ws?.stale.tasks.map((item) => item.text).sort()).toEqual(["A work", "B work", "Old task"]);
  });

  it("is not settled by a seal that names no goal, or by one that did not see both", () => {
    const sim = new LedgerSim();
    setup(sim);
    sim.accept([seal("A next", "Ship v2")], { base: 1 });
    sim.accept([seal("B next", "Plan the release")], { base: 1 });
    sim.accept([seal("Only a next action")]);
    expect(goalsOf(sim.state())).toEqual(["Plan the release", "Ship v2"]);
    // Based on the revision of the first, it saw that goal and not the second.
    sim.accept([seal("Third", "Fix the CI")], { base: 2 });
    expect(goalsOf(sim.state())).toEqual(["Fix the CI", "Plan the release"]);
  });

  it("changes nothing for one writer after another: a goal change based on the head is the old rule", () => {
    const sim = new LedgerSim();
    setup(sim);
    sim.accept([seal("Next", "Ship v2")]);
    sim.accept([seal("Next", "Ship v2")]);
    expect(workstreamOf(sim.state(), "main")).toMatchObject({ goal: "Ship v2", goals: [{ text: "Ship v2" }], stale: { tasks: [{ text: "Old task" }] } });
    sim.accept([task("New task"), seal("Next", "Plan the release")]);
    // A task added before a goal change in the same call is old by the old rule, and stays so.
    expect(workstreamOf(sim.state(), "main")).toMatchObject({ goal: "Plan the release", tasks: [], stale: { tasks: [{ text: "Old task" }, { text: "New task" }] } });
  });

  describe("shown the way contended next actions are", () => {
    const contended = () => {
      const sim = new LedgerSim();
      setup(sim);
      sim.accept([seal("A next", "Ship v2")], { base: 1, actor: { agent: "codex" } });
      sim.accept([seal("B next", "Plan the release")], { base: 1, actor: { agent: "claude" } });
      return sim;
    };

    it("in the v1 window as one goal line that a strict reader accepts, and truncated to the goal limit", () => {
      const sim = contended();
      const window = buildV1Window({ state: sim.state(), repo: repoOn("main") });
      expect(window.proposal.goal).toBe("2 goals were recorded and not settled; ask the user which applies: 1) Plan the release 2) Ship v2");
      expect(parseHandoffProposal(window.proposal).ok).toBe(true);
      const long = new LedgerSim();
      setup(long);
      long.accept([seal("A", "a".repeat(400))], { base: 1 });
      long.accept([seal("B", "b".repeat(400))], { base: 1 });
      const text = buildV1Window({ state: long.state(), repo: repoOn("main") }).proposal.goal;
      expect(text).toHaveLength(600);
      expect(text.endsWith("…")).toBe(true);
      expect(parseHandoffProposal(buildV1Window({ state: long.state(), repo: repoOn("main") }).proposal).ok).toBe(true);
      expect(windowGoal(undefined)).toBe(NO_GOAL_YET);
      expect(windowGoal(workstreamOf(setupAlone(), "main"))).toBe("Ship guest checkout");
    });

    function setupAlone() {
      const sim = new LedgerSim();
      setup(sim);
      return sim.state();
    }

    it("in the note as a line that says none has settled it and asks the user", () => {
      const note = noteOf(contended());
      expect(note).toContain("Goal: 2 goals were recorded on main and none has settled it; ask the user which applies: 1) Plan the release (claude) 2) Ship v2 (codex).");
    });

    it("in the cache row as every goal that stands, and no single goal", () => {
      const row = workstreamRow(workstreamOf(contended().state(), "main")!);
      expect(row.goal).toBeUndefined();
      expect(row.goals.map((claim) => claim.text)).toEqual(["Plan the release", "Ship v2"]);
      const settled = new LedgerSim();
      setup(settled);
      const one = workstreamRow(workstreamOf(settled.state(), "main")!);
      expect(one.goal).toBe("Ship guest checkout");
      expect(one.goals).toHaveLength(1);
    });

    it("to a v1 caller that saved without changing the goal: the line is carried and no goal op is made", () => {
      const sim = contended();
      const window = buildV1Window({ state: sim.state(), repo: repoOn("main") });
      const plan = planV1Save({ base: window, baseRevision: sim.head, headRevision: sim.head, snapshot: { ...window.proposal, nextAction: "Do it" }, state: sim.state() });
      expect(plan).toMatchObject({ ok: true, ops: [{ type: "seal", nextAction: "Do it" }] });
      if (plan.ok) expect(plan.ops[0]).not.toHaveProperty("goal");
    });

    it("to a v1 caller that picks one: it settles them", () => {
      const sim = contended();
      const window = buildV1Window({ state: sim.state(), repo: repoOn("main") });
      const plan = planV1Save({ base: window, baseRevision: sim.head, headRevision: sim.head, snapshot: { ...window.proposal, goal: "Ship v2" }, state: sim.state() });
      expect(plan.ok).toBe(true);
      if (!plan.ok) return;
      sim.accept(plan.ops);
      expect(workstreamOf(sim.state(), "main")).toMatchObject({ goal: "Ship v2", goals: [{ text: "Ship v2" }] });
    });

    it("to a v1 caller that saw one goal and changes it while another change landed: the 409 it gets today", () => {
      const sim = new LedgerSim();
      setup(sim);
      const window = buildV1Window({ state: sim.state(), repo: repoOn("main") });
      sim.accept([seal("A next", "Ship v2")]);
      const plan = planV1Save({ base: window, baseRevision: 1, headRevision: sim.head, snapshot: { ...window.proposal, goal: "Plan the release" }, state: sim.state() });
      expect(plan).toMatchObject({ ok: false, status: 409, code: "stale-revision", conflicts: ["the goal was changed since you saw it"] });
    });
  });
});

describe("a v1 reason edit and the diff", () => {
  const start = () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "Team knows it"), decisionAdd("Use Redis", "Fast")]);
    return sim;
  };
  const save = (sim: LedgerSim, change: (decisions: HandoffDecision[]) => void, base?: ReturnType<typeof buildV1Window>) => {
    const window = base ?? buildV1Window({ state: sim.state(), repo: repoOn("main") });
    const decisions = window.proposal.decisions.map((item) => ({ ...item }));
    change(decisions);
    return planV1Save({ base: window, baseRevision: sim.head, headRevision: sim.head, snapshot: { ...window.proposal, decisions }, state: sim.state() });
  };

  it("makes one decision.amend, and only for the decision that changed", () => {
    const sim = start();
    const plan = save(sim, (decisions) => { decisions[0].reason = "The pilot needs it"; });
    expect(plan).toMatchObject({ ok: true, ops: [{ type: "decision.amend", id: "d-2", reason: "The pilot needs it" }] });
    expect(save(sim, () => {})).toMatchObject({ ok: true, ops: [] });
  });

  it("names a reason someone else changed since the caller saw it, as a conflict", () => {
    const sim = start();
    const window = buildV1Window({ state: sim.state(), repo: repoOn("main") });
    const revision = sim.head;
    sim.accept([decisionAmend("d-1", "Somebody else's")]);
    const plan = planV1Save({ base: window, baseRevision: revision, headRevision: sim.head, snapshot: { ...window.proposal, decisions: window.proposal.decisions.map((item) => (item.decision === "Use Postgres" ? { ...item, reason: "Mine" } : item)) }, state: sim.state() });
    expect(plan).toMatchObject({ ok: false, status: 409, code: "stale-revision", conflicts: ["the reason of d-1 was changed since you saw it"] });
    // The same edit the other writer made is not a conflict, and not an op.
    const same = planV1Save({ base: window, baseRevision: revision, headRevision: sim.head, snapshot: { ...window.proposal, decisions: window.proposal.decisions.map((item) => (item.decision === "Use Postgres" ? { ...item, reason: "Somebody else's" } : item)) }, state: sim.state() });
    expect(same).toMatchObject({ ok: true, ops: [] });
  });

  it("makes no op for a decision that was retired meanwhile, or for a reason the ledger would refuse", () => {
    const sim = start();
    const window = buildV1Window({ state: sim.state(), repo: repoOn("main") });
    sim.accept([decisionRetire("d-1")]);
    const edited = { ...window.proposal, decisions: window.proposal.decisions.map((item) => (item.decision === "Use Postgres" ? { ...item, reason: "New" } : item)) };
    expect(planV1Save({ base: window, baseRevision: 1, headRevision: sim.head, snapshot: edited, state: sim.state() })).toMatchObject({ ok: true, ops: [] });
    const fresh = start();
    expect(save(fresh, (decisions) => { decisions[0].reason = "r".repeat(300); })).toMatchObject({ ok: true, ops: [] });
  });

  it("goes through the fold: applied for an agent's decision, held for an approved one", () => {
    const sim = start();
    const plan = save(sim, (decisions) => { decisions[0].reason = "The pilot needs it"; });
    if (!plan.ok) throw new Error(plan.error);
    expect(sim.accept(plan.ops)).toEqual([{ status: "applied", id: "d-2" }]);
    expect(findItem(sim.state(), "d-2")?.reason).toBe("The pilot needs it");
    sim.accept([decisionApprove("d-1", "cap_1")], verified("cap_1"));
    const held = save(sim, (decisions) => { decisions.find((item) => item.decision === "Use Postgres")!.reason = "Other"; });
    if (!held.ok) throw new Error(held.error);
    expect(sim.accept(held.ops)).toEqual([{ status: "disputed", subject: "d-1", id: "d-1" }]);
    expect(findItem(sim.state(), "d-1")).toMatchObject({ status: "approved", reason: "Team knows it" });
  });
});

describe("the fold of an old log under the new fold", () => {
  it("does not change what a log of fold version 1 ops means: no amend, no concurrent goals, no unseen retirement", () => {
    // A log as the v1 sync wrote it: every revision based on the one before.
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres"), constraintAdd("Keep it small"), seal("First", "Goal one"), task("Fix it")]);
    sim.accept([decisionSupersede("d-1", "Use SQLite"), seal("Second", "Goal two")]);
    sim.accept([decisionRetire("d-2"), decisionAdd("Use Postgres"), task("Again")]);
    const state = foldLedger(sim.log);
    expect(state.items.map((item) => [item.id, item.status])).toEqual([["d-1", "retired"], ["c-1", "reported"], ["d-2", "retired"], ["d-3", "reported"]]);
    expect(workstreamOf(state, "main")).toMatchObject({ goal: "Goal two", goals: [{ text: "Goal two" }], tasks: [{ text: "Again" }], stale: { tasks: [{ text: "Fix it" }] } });
  });
});

describe("the new rules against each other, two calls from one base, in both arrival orders", () => {
  it("reach the same state over 3,000 random pairs of amends, retirements, replacements, adds, approvals, and goal changes", () => {
    const random = seeded(2026);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
    const seen = { heldGoals: 0, heldAmends: 0, retiredAmended: 0, stale: 0 };
    for (let round = 0; round < 3_000; round += 1) {
      const start = new LedgerSim();
      start.accept([
        decisionAdd("Use Postgres", "Team knows it"), decisionAdd("Use Redis", "Fast"), constraintAdd("Never upload code"),
        seal("Start", "Goal 0"), task("Old task"), { type: "blocker.add", text: "Old blocker" },
        { type: "evidence.record", command: "npm test", exitCode: 1, tree: "a".repeat(40), capturedAt: 5 },
      ]);
      if (random() < 0.4) start.accept([decisionApprove("d-1", "cap_1")], verified("cap_1"));
      if (random() < 0.3) start.accept([decisionAdd("Use Mongo", "From a person")], { origin: "human" });
      if (random() < 0.3) start.accept([decisionAmend("d-2", "Faster")], { origin: pick(["human", "agent"] as const) });
      if (random() < 0.3) start.accept([seal("Mid", pick(["Goal 0", "Goal B"])), task("Mid task")]);
      let writer = 0;
      const make = () => {
        writer += 1;
        const me = `w${writer}`;
        const origin = pick(["human", "agent", "agent"] as const);
        // Each writer's own tasks, blockers, and checks have their own words: two writers who say the
        // same thing in a task are a different rule (they merge), and not what is under test.
        const own = [task(`Task ${me}`), { type: "blocker.add", text: `Blocker ${me}` }, { type: "evidence.record", command: `cmd ${me}`, exitCode: 0, tree: "b".repeat(40), capturedAt: 10 + writer }];
        const goal = () => seal(pick(["N1", "N2"]), pick(["Goal A", "Goal B", "Goal 0"]));
        const roll = random();
        const ops: unknown[] =
          roll < 0.14 ? [decisionAmend(pick(["d-1", "d-2"]), pick(["Alpha", "Beta", "Gamma"]))]
          : roll < 0.24 ? [decisionRetire(pick(["d-1", "d-2"]), "Gone")]
          : roll < 0.32 ? [decisionSupersede(pick(["d-1", "d-2"]), `Use ${me}`, "Changed")]
          : roll < 0.42 ? [decisionAdd(pick(["use postgres", "Use Redis", "Use Neo4j"]), "Because")]
          : roll < 0.48 ? [constraintAdd(pick(["never upload code", "Never upload code"]))]
          : roll < 0.52 ? [constraintRetire("c-1", "Gone")]
          : roll < 0.58 ? [decisionApprove(pick(["d-1", "d-2"]), "cap_2")]
          : roll < 0.74 ? [goal(), ...own.slice(0, 1 + Math.floor(random() * 3))]
          : roll < 0.88 ? [...own.slice(0, 1 + Math.floor(random() * 3)), goal()]
          : roll < 0.94 ? [seal(pick(["N1", "N2"])), ...own.slice(0, 1)]
          : [goal()];
        return { ops, options: { origin, actor: { agent: me }, key: `k-${round}-${writer}`, context: (op: { type: string; captureRef?: unknown }) => ({ origin, ...(op.type === "decision.approve" ? { verifiedCaptureRef: String(op.captureRef) } : {}) }) } };
      };
      const a = make();
      const b = make();
      const { ab, ba } = bothOrders((sim) => { sim.log = [...start.log]; sim.head = start.head; }, a, b);
      expect(normalize(ab), `round ${round}: ${JSON.stringify([a.ops, a.options.origin, b.ops, b.options.origin])}`).toEqual(normalize(ba));
      if (ab.workstreams.some((ws) => ws.goals.length > 1)) seen.heldGoals += 1;
      if (ab.disputes.some((dispute) => dispute.claims.some((claim) => claim.kind === "amend"))) seen.heldAmends += 1;
      if (ab.items.some((item) => item.status === "retired" && item.reason !== null && item.reason !== "Team knows it" && item.reason !== "Fast")) seen.retiredAmended += 1;
      if (ab.workstreams.some((ws) => ws.stale.tasks.length > 1)) seen.stale += 1;
    }
    for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(20);
  }, 60_000);
});

