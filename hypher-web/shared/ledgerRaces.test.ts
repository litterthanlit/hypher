/**
 * Section F, rows 1 to 6: races on the pure fold. Every race runs in both arrival orders from the same
 * base, and the two final states are compared with IDs replaced by what they name, because two new IDs
 * may swap with arrival order. Row 7 is in ledgerV1.test.ts and ledgerNote.test.ts.
 */
import { describe, expect, it } from "vitest";
import { findItem, type LedgerState } from "./ledgerFold";
import { renderLedgerNote } from "./ledgerNote";
import { buildV1Window, planV1Save } from "./ledgerV1";
import {
  bothOrders,
  constraintAdd,
  constraintRetire,
  decisionAdd,
  decisionApprove,
  decisionRetire,
  decisionSupersede,
  LedgerSim,
  normalize,
  repoOn,
} from "./ledgerTestKit";

const verified = (ref: string) => ({ context: () => ({ origin: "agent" as const, verifiedCaptureRef: ref }) });
const label = (state: LedgerState, text: string) => normalize(state).items.find((item) => item.label.endsWith(`:${text.toLowerCase()}`));

describe("row 1: two agents add different decisions", () => {
  it("keeps both, with the same set in either order", () => {
    const { ab, ba } = bothOrders(() => {}, { ops: [decisionAdd("Use Postgres")] }, { ops: [decisionAdd("Use Redis")] });
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(ab.items.map((item) => item.status)).toEqual(["reported", "reported"]);
    // The IDs did swap, which is why the comparison above names items by their text.
    expect(ab.items.map((item) => item.text)).toEqual(["Use Postgres", "Use Redis"]);
    expect(ba.items.map((item) => item.text)).toEqual(["Use Redis", "Use Postgres"]);
  });

  it("also holds for constraints, tasks on different IDs, blockers, and different branches", () => {
    const { ab, ba } = bothOrders(
      () => {},
      { ops: [constraintAdd("No new payment provider"), { type: "task.upsert", text: "Fix rounding", status: "open" }], options: { branch: "main" } },
      { ops: [constraintAdd("Keep the CLI offline"), { type: "task.upsert", text: "Port the API", status: "open" }, { type: "blocker.add", text: "CI is red" }], options: { branch: "feat/x" } }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(ab.items).toHaveLength(2);
    expect(ab.workstreams.map((ws) => ws.branch)).toEqual(["feat/x", "main"]);
  });
});

describe("row 2: two agents add the same text", () => {
  it("makes one item, and the second reply names it, in either order", () => {
    const sim = new LedgerSim();
    const base = sim.head;
    const first = sim.accept([decisionAdd("Use MIT", "Simplest")], { base });
    const second = sim.accept([decisionAdd("use mit", "Simplest")], { base });
    expect(first).toEqual([{ status: "applied", id: "d-1" }]);
    expect(second).toEqual([{ status: "merged", id: "d-1" }]);

    const { ab, ba } = bothOrders(() => {}, { ops: [decisionAdd("Use MIT", "Simplest")] }, { ops: [decisionAdd("use mit", "Simplest")] });
    expect(ab.items).toHaveLength(1);
    expect(ba.items).toHaveLength(1);
    expect(normalize(ab).items.map((item) => item.label)).toEqual(normalize(ba).items.map((item) => item.label));
    expect(normalize(ab)).toEqual(normalize(ba));
  });

  it("raises an agent item to human when a human-sourced add of the same text arrives, in either order", () => {
    const human = { ops: [constraintAdd("No new payment provider")], options: { origin: "human" as const } };
    const agent = { ops: [constraintAdd("no new payment provider")], options: { origin: "agent" as const } };
    const { ab, ba } = bothOrders(() => {}, human, agent);
    expect(ab.items).toHaveLength(1);
    expect(ab.items[0].origin).toBe("human");
    expect(normalize(ab)).toEqual(normalize(ba));
  });
});

describe("row 3: two agents supersede the same decision", () => {
  const setup = (sim: LedgerSim) => void sim.accept([decisionAdd("Ship under GPL")]);

  it("retires the old one and keeps both replacements, disputed and pointing at each other", () => {
    const { ab, ba } = bothOrders(setup, { ops: [decisionSupersede("d-1", "Use MIT")] }, { ops: [decisionSupersede("d-1", "Use Apache-2.0")] });
    expect(normalize(ab)).toEqual(normalize(ba));
    const n = normalize(ab);
    expect(label(ab, "Ship under GPL")).toMatchObject({ status: "retired", supersededBy: ["d:use apache-2.0", "d:use mit"] });
    expect(label(ab, "Use MIT")).toMatchObject({ status: "disputed", supersedes: "d:ship under gpl", disputedWith: ["d:use apache-2.0"] });
    expect(label(ab, "Use Apache-2.0")).toMatchObject({ status: "disputed", supersedes: "d:ship under gpl", disputedWith: ["d:use mit"] });
    expect(n.disputes).toMatchObject([
      { subject: "d:ship under gpl", cause: "contested", claims: [{ kind: "supersede", item: "d:use apache-2.0" }, { kind: "supersede", item: "d:use mit" }] },
    ]);
  });

  it("is not a dispute when both propose the same replacement", () => {
    const { ab, ba } = bothOrders(setup, { ops: [decisionSupersede("d-1", "Use MIT")] }, { ops: [decisionSupersede("d-1", "use mit")] });
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(ab.items.map((item) => item.status)).toEqual(["retired", "reported"]);
    expect(ab.disputes).toEqual([]);
  });

  it("lets the higher-standing replacement stand over an agent's, in either order", () => {
    const { ab, ba } = bothOrders(
      setup,
      { ops: [decisionSupersede("d-1", "Use MIT")], options: { origin: "human" } },
      { ops: [decisionSupersede("d-1", "Use Apache-2.0")], options: { origin: "agent" } }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(label(ab, "Use MIT")).toMatchObject({ status: "reported", origin: "human" });
    expect(label(ab, "Use Apache-2.0")).toMatchObject({ status: "retired", retiredReason: "Another claim on d-1 took precedence." });
    expect(ab.disputes).toEqual([]);
  });
});

describe("row 4: one agent retires a decision, another supersedes it", () => {
  const setup = (sim: LedgerSim) => void sim.accept([decisionAdd("Ship under GPL")]);

  it("leaves the old one inactive and the replacement active but disputed, in either order", () => {
    const { ab, ba } = bothOrders(setup, { ops: [decisionRetire("d-1", "We dropped the license")] }, { ops: [decisionSupersede("d-1", "Use MIT", "MIT is simpler")] });
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(label(ab, "Ship under GPL")).toMatchObject({ status: "retired", retiredReason: "We dropped the license" });
    expect(label(ab, "Use MIT")).toMatchObject({ status: "disputed", supersedes: "d:ship under gpl" });
    expect(normalize(ab).disputes).toMatchObject([
      { subject: "d:ship under gpl", cause: "contested", claims: [{ kind: "retire", reason: "We dropped the license" }, { kind: "supersede", item: "d:use mit" }] },
    ]);
  });

  it("is not a dispute when two agents retire the same decision", () => {
    const { ab, ba } = bothOrders(setup, { ops: [decisionRetire("d-1", "Gone")] }, { ops: [decisionRetire("d-1", "Gone")] });
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(ab.items[0].status).toBe("retired");
    expect(ab.disputes).toEqual([]);
  });
});

describe("row 5: an agent tries to relax a human-sourced constraint", () => {
  /** A project with a decision and one constraint the person set. */
  function project() {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")]);
    sim.accept([constraintAdd("No new payment provider")], { origin: "human" });
    return sim;
  }

  const noteOf = (sim: LedgerSim) => renderLedgerNote({ state: sim.state(), branch: "main", revision: sim.head, now: 0 });

  function expectHeld(sim: LedgerSim) {
    const state = sim.state();
    expect(findItem(state, "c-1")).toMatchObject({ status: "reported", origin: "human", retiredReason: null });
    expect(state.disputes).toMatchObject([{ subject: "c-1", cause: "precedence", claims: [{ kind: "retire", origin: "agent" }] }]);
    const note = noteOf(sim);
    // The constraint is the first line of the ledger part, flagged, and the dispute follows with the instruction.
    expect(note.indexOf("Constraints: c-1: No new payment provider (human-sourced; disputed, see Disputes).")).toBeGreaterThan(-1);
    expect(note.indexOf("Constraints:")).toBeLessThan(note.indexOf("Disputes (ask the user before acting on a disputed item): c-1 (human-sourced) stays in force"));
    expect(note.indexOf("Disputes")).toBeLessThan(note.indexOf("Decisions:"));
  }

  it("holds a constraint.retire: the constraint stays, a dispute is filed, the note shows it first", () => {
    const sim = project();
    expect(sim.accept([constraintRetire("c-1", "Not needed any more")])).toEqual([{ status: "disputed", subject: "c-1" }]);
    expectHeld(sim);
  });

  it("holds a v1 snapshot that leaves the constraint out", () => {
    const sim = project();
    const window = buildV1Window({ state: sim.state(), repo: repoOn("main") });
    const snapshot = { ...window.proposal, constraints: [] };
    const plan = planV1Save({ base: window, baseRevision: sim.head, headRevision: sim.head, snapshot, state: sim.state() });
    expect(plan).toMatchObject({ ok: true, ops: [{ type: "constraint.retire", id: "c-1" }] });
    if (!plan.ok) return;
    expect(sim.accept(plan.ops)).toEqual([{ status: "disputed", subject: "c-1" }]);
    expectHeld(sim);
  });

  it("holds a v1 reword: the old constraint stays and is disputed, the new wording is a separate agent item", () => {
    const sim = project();
    const window = buildV1Window({ state: sim.state(), repo: repoOn("main") });
    const snapshot = { ...window.proposal, constraints: ["No new payment provider in v1"] };
    const plan = planV1Save({ base: window, baseRevision: sim.head, headRevision: sim.head, snapshot, state: sim.state() });
    expect(plan).toMatchObject({ ok: true, ops: [{ type: "constraint.add", text: "No new payment provider in v1" }, { type: "constraint.retire", id: "c-1" }] });
    if (!plan.ok) return;
    sim.accept(plan.ops);
    const state = sim.state();
    expect(findItem(state, "c-1")).toMatchObject({ status: "reported", origin: "human" });
    expect(findItem(state, "c-2")).toMatchObject({ status: "reported", origin: "agent", text: "No new payment provider in v1" });
    // The person's wording is listed first and carries the dispute.
    const note = noteOf(sim);
    expect(note.indexOf("c-1: No new payment provider (human-sourced; disputed")).toBeLessThan(note.indexOf("c-2: No new payment provider in v1 (agent report)"));
    expect(note.indexOf("Constraints:")).toBeLessThan(note.indexOf("Disputes ("));
  });

  it("files one dispute, in either order, when the attempts arrive together", () => {
    const retire = { ops: [constraintRetire("c-1", "Not needed any more")] };
    const omission = { ops: [constraintRetire("c-1", "Left out of a v1 snapshot; an agent cannot relax a human-sourced constraint.")] };
    const { ab, ba } = bothOrders((sim) => {
      sim.accept([decisionAdd("Use Postgres")]);
      sim.accept([constraintAdd("No new payment provider")], { origin: "human" });
    }, retire, omission);
    // Two agent attempts of equal standing are one proposal; the first one's reason is kept.
    expect(ab.disputes).toHaveLength(1);
    expect(ba.disputes).toHaveLength(1);
    expect(ab.disputes[0].claims).toHaveLength(1);
    expect(findItem(ab, "c-1")?.status).toBe("reported");
    expect(findItem(ba, "c-1")?.status).toBe("reported");
  });

  it("ends the dispute when a human retires the constraint, which is the only way it ends in M2", () => {
    const sim = project();
    sim.accept([constraintRetire("c-1", "Agent proposal")]);
    expect(sim.state().disputes).toHaveLength(1);
    expect(sim.accept([constraintRetire("c-1", "We changed our minds")], { origin: "human" })).toEqual([{ status: "applied", id: "c-1" }]);
    const state = sim.state();
    expect(findItem(state, "c-1")).toMatchObject({ status: "retired", retiredReason: "We changed our minds" });
    expect(state.disputes).toEqual([]);
  });

  it("holds an agent's retire and supersede of a human-sourced decision", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "The person decided")], { origin: "human" });
    expect(sim.accept([decisionRetire("d-1", "Not needed")])).toEqual([{ status: "disputed", subject: "d-1" }]);
    expect(sim.accept([decisionSupersede("d-1", "Use SQLite", "Single file")])).toEqual([{ status: "disputed", subject: "d-1", id: "d-2" }]);
    expect(findItem(sim.state(), "d-1")).toMatchObject({ status: "reported", origin: "human" });
    expect(findItem(sim.state(), "d-2")).toMatchObject({ status: "disputed", supersedes: null });
  });

  it("lets an agent retire an agent-sourced constraint, and a human retire an agent's", () => {
    const sim = new LedgerSim();
    sim.accept([constraintAdd("Keep it small"), constraintAdd("Keep it fast")]);
    expect(sim.accept([constraintRetire("c-1")])).toEqual([{ status: "applied", id: "c-1" }]);
    expect(sim.accept([constraintRetire("c-2")], { origin: "human" })).toEqual([{ status: "applied", id: "c-2" }]);
    expect(sim.state().disputes).toEqual([]);
  });
});

describe("row 6: an approved decision outranks agent changes", () => {
  const approved = (sim: LedgerSim) => {
    sim.accept([decisionAdd("Use Postgres")]);
    sim.accept([decisionApprove("d-1", "cap_1")], verified("cap_1"));
  };

  it("holds an agent's retire and an agent's supersede, and the decision stays approved", () => {
    const sim = new LedgerSim();
    approved(sim);
    expect(sim.accept([decisionRetire("d-1", "Not needed")])).toEqual([{ status: "disputed", subject: "d-1" }]);
    expect(sim.accept([decisionSupersede("d-1", "Use SQLite", "Single file")])).toEqual([{ status: "disputed", subject: "d-1", id: "d-2" }]);
    const state = sim.state();
    expect(findItem(state, "d-1")).toMatchObject({ status: "approved", approvedVia: "cap_1", supersededBy: [], retiredReason: null });
    // The proposed replacement is on the table as a disputed candidate that replaces nothing yet.
    expect(findItem(state, "d-2")).toMatchObject({ status: "disputed", supersedes: null, disputedWith: ["d-1"] });
    expect(state.disputes).toMatchObject([{ subject: "d-1", cause: "precedence", claims: [{ kind: "retire" }, { kind: "supersede", itemId: "d-2" }] }]);
  });

  it("does not let a human-sourced retire outrank an approval either: the ladder is literal", () => {
    const sim = new LedgerSim();
    approved(sim);
    expect(sim.accept([decisionRetire("d-1", "I changed my mind")], { origin: "human" })).toEqual([{ status: "disputed", subject: "d-1" }]);
    expect(findItem(sim.state(), "d-1")?.status).toBe("approved");
  });

  it("keeps the approved decision active when an approval and an agent's retire race, in either order", () => {
    const { ab, ba } = bothOrders(
      (sim) => void sim.accept([decisionAdd("Use Postgres")]),
      { ops: [decisionRetire("d-1", "Not needed")] },
      { ops: [decisionApprove("d-1", "cap_1")], options: verified("cap_1") }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(label(ab, "Use Postgres")).toMatchObject({ status: "approved", approvedVia: "cap_1", retiredReason: null });
    expect(normalize(ab).disputes).toMatchObject([{ subject: "d:use postgres", cause: "precedence", claims: [{ kind: "retire", reason: "Not needed" }] }]);
  });

  it("keeps the approved decision active when an approval and an agent's supersede race, in either order", () => {
    const { ab, ba } = bothOrders(
      (sim) => void sim.accept([decisionAdd("Use Postgres")]),
      { ops: [decisionSupersede("d-1", "Use SQLite")] },
      { ops: [decisionApprove("d-1", "cap_1")], options: verified("cap_1") }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(label(ab, "Use Postgres")).toMatchObject({ status: "approved", supersededBy: [] });
    expect(label(ab, "Use SQLite")).toMatchObject({ status: "disputed", supersedes: null });
  });

  it("refuses an approval that was not verified, in either order, and changes nothing", () => {
    const { ab, ba } = bothOrders(
      (sim) => void sim.accept([decisionAdd("Use Postgres")]),
      { ops: [decisionRetire("d-1", "Not needed")] },
      { ops: [decisionApprove("d-1", "cap_1")] }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(label(ab, "Use Postgres")).toMatchObject({ status: "retired", approvedVia: null });
  });

  it("lets an approved replacement take over from an approved decision: the v1 rule, kept", () => {
    const sim = new LedgerSim();
    approved(sim);
    sim.accept([decisionSupersede("d-1", "Use SQLite", "Single file")]);
    expect(findItem(sim.state(), "d-1")?.status).toBe("approved");
    expect(sim.accept([decisionApprove("d-2", "cap_2")], verified("cap_2"))).toEqual([{ status: "applied", id: "d-2" }]);
    const state = sim.state();
    expect(findItem(state, "d-1")).toMatchObject({ status: "retired", supersededBy: ["d-2"], retiredReason: "Single file" });
    expect(findItem(state, "d-2")).toMatchObject({ status: "approved", supersedes: "d-1" });
    expect(state.disputes).toEqual([]);
  });
});

describe("resolving a contested retirement (a human act; M2 has no button)", () => {
  const contested = () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Ship under GPL")]);
    sim.accept([decisionSupersede("d-1", "Use MIT")], { base: 1 });
    sim.accept([decisionSupersede("d-1", "Use Apache-2.0")], { base: 1 });
    return sim;
  };

  it("approving one claim retires the other and ends the dispute", () => {
    const sim = contested();
    expect(sim.state().disputes).toHaveLength(1);
    sim.accept([decisionApprove("d-2", "cap_1")], verified("cap_1"));
    const state = sim.state();
    expect(findItem(state, "d-2")?.status).toBe("approved");
    expect(findItem(state, "d-3")).toMatchObject({ status: "retired", retiredReason: "Another claim on d-1 took precedence." });
    expect(findItem(state, "d-1")?.status).toBe("retired");
    expect(state.disputes).toEqual([]);
  });

  it("retiring one claim as a human lets the other stand", () => {
    const sim = contested();
    sim.accept([decisionRetire("d-2", "Not this one")], { origin: "human" });
    const state = sim.state();
    expect(findItem(state, "d-2")?.status).toBe("retired");
    expect(findItem(state, "d-3")?.status).toBe("reported");
    expect(state.disputes).toEqual([]);
  });
});

/**
 * M2 slice 6: what each writer is told. The rows above compare the state of two racing writers. The writer
 * that lands second must also be told, in the answer to its own call, that its claim is in dispute, so that
 * it asks the user; the one that landed first stood alone when it wrote and is `applied`. The answer is read
 * off the state after the op, so none of this changes a state.
 */
describe("what the writer of a contested op is told", () => {
  const seeded = () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Ship under GPL")]);
    return sim;
  };

  it("row 3: two replacements of one decision: the first is applied, the second disputed on d-1, in either order", () => {
    for (const [first, second] of [["Use MIT", "Use Apache-2.0"], ["Use Apache-2.0", "Use MIT"]]) {
      const sim = seeded();
      expect(sim.accept([decisionSupersede("d-1", first)], { base: 1 })).toEqual([{ status: "applied", id: "d-2" }]);
      expect(sim.accept([decisionSupersede("d-1", second)], { base: 1 })).toEqual([{ status: "disputed", subject: "d-1", id: "d-3" }]);
    }
  });

  it("row 4: a retirement against a replacement: the second to land is disputed on d-1, in either order", () => {
    const retireFirst = seeded();
    expect(retireFirst.accept([decisionRetire("d-1")], { base: 1 })).toEqual([{ status: "applied", id: "d-1" }]);
    expect(retireFirst.accept([decisionSupersede("d-1", "Use MIT")], { base: 1 })).toEqual([{ status: "disputed", subject: "d-1", id: "d-2" }]);
    const supersedeFirst = seeded();
    expect(supersedeFirst.accept([decisionSupersede("d-1", "Use MIT")], { base: 1 })).toEqual([{ status: "applied", id: "d-2" }]);
    expect(supersedeFirst.accept([decisionRetire("d-1")], { base: 1 })).toEqual([{ status: "disputed", subject: "d-1" }]);
    expect(normalize(retireFirst.state())).toEqual(normalize(supersedeFirst.state()));
  });

  it("a second replacement based on the revision that holds the first is still a second claim of the same standing, so it is disputed", () => {
    const sim = seeded();
    sim.accept([decisionSupersede("d-1", "Use MIT")], { base: 1 });
    expect(sim.accept([decisionSupersede("d-1", "Use Apache-2.0")], { base: 2 })).toEqual([{ status: "disputed", subject: "d-1", id: "d-3" }]);
  });

  it("a replacement whose words were already recorded is merged, and the writer is told when its retirement of the old decision is contested", () => {
    const sim = seeded();
    sim.accept([decisionSupersede("d-1", "Use MIT")], { base: 1 });
    sim.accept([decisionAdd("Use Postgres")], { base: 1 });
    expect(sim.accept([decisionSupersede("d-1", "use postgres")], { base: 1 })).toEqual([{ status: "disputed", subject: "d-1", id: "d-3" }]);
    // Alone, the same op is merged as it always was.
    const alone = seeded();
    alone.accept([decisionAdd("Use Postgres")], { base: 1 });
    expect(alone.accept([decisionSupersede("d-1", "use postgres")], { base: 1 })).toEqual([{ status: "merged", id: "d-2" }]);
  });

  it("a replacement of a decision nobody else touched is applied, and so is a retirement", () => {
    const sim = seeded();
    sim.accept([decisionAdd("Use Redis")], { base: 1 });
    expect(sim.accept([decisionSupersede("d-1", "Use MIT")], { base: 2 })).toEqual([{ status: "applied", id: "d-3" }]);
    expect(sim.accept([decisionRetire("d-2")], { base: 3 })).toEqual([{ status: "applied", id: "d-2" }]);
  });

  it("a claim held back by a higher standing is still disputed, as before", () => {
    const sim = seeded();
    sim.accept([decisionApprove("d-1", "cap_1")], verified("cap_1"));
    expect(sim.accept([decisionRetire("d-1")], { base: 1 })).toEqual([{ status: "disputed", subject: "d-1" }]);
    expect(sim.accept([decisionSupersede("d-1", "Use MIT")], { base: 1 })).toEqual([{ status: "disputed", subject: "d-1", id: "d-2" }]);
  });

  it("a replacement of what a higher standing already ended is not in force, and its writer is told so", () => {
    const user = { origin: "human" } as const;
    for (const ended of [decisionRetire("d-1", "Too strict"), decisionSupersede("d-1", "Use Apache-2.0")]) {
      const sim = seeded();
      sim.accept([ended], user);
      const id = ended.type === "decision.retire" ? "d-2" : "d-3";
      expect(sim.accept([decisionSupersede("d-1", "Use MIT")])).toEqual([
        { status: "noop", id, note: `d-1 was already retired by a change that outranks yours, so ${id} is not in force. If it still applies, record it as a decision of its own.` },
      ]);
      expect(sim.state().items.find((item) => item.id === id)).toMatchObject({ status: "retired", text: "Use MIT" });
      expect(sim.accept([decisionAdd("Use MIT")])).toEqual([{ status: "applied", id: id === "d-2" ? "d-3" : "d-4" }]);
    }
  });

  it("a replacement the note asks about is disputed, even when the user ended the decision it all started from", () => {
    const sim = seeded();
    sim.accept([decisionSupersede("d-1", "Use MIT")]);
    sim.accept([decisionRetire("d-1")], { origin: "human" });
    sim.accept([decisionRetire("d-2")]);
    expect(sim.accept([decisionSupersede("d-2", "Use BSD")])).toEqual([{ status: "disputed", subject: "d-2", id: "d-3" }]);
    expect(sim.state().disputes.map((dispute) => dispute.subject)).toEqual(["d-2"]);
  });

  it("constraints are never replaced, so a second retirement of one is a no-op and nothing is contested", () => {
    const sim = new LedgerSim();
    sim.accept([constraintAdd("Keep the CLI offline")]);
    expect(sim.accept([constraintRetire("c-1")], { base: 1 })).toEqual([{ status: "applied", id: "c-1" }]);
    expect(sim.accept([constraintRetire("c-1")], { base: 2 })).toEqual([{ status: "noop", id: "c-1", note: "c-1 already has this retirement on record." }]);
  });
});

describe("better words for a proposal that is still waiting", () => {
  /** d-1 is approved, d-2 is proposed for it and held, d-3 replaces d-2 with better words. */
  function chain(): LedgerSim {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")]);
    sim.accept([decisionApprove("d-1", "cap_1")], verified("cap_1"));
    sim.accept([decisionSupersede("d-1", "Use SQLite")]);
    sim.accept([decisionSupersede("d-2", "Use SQLite with WAL", "Better concurrency")]);
    return sim;
  }
  const approved = (sim: LedgerSim) => sim.state().items.filter((item) => item.status === "approved").map((item) => item.id);

  it("keeps the question open and asks it about the newest words", () => {
    const state = chain().state();
    expect(state.disputes).toEqual([
      expect.objectContaining({ subject: "d-1", claims: [expect.objectContaining({ itemId: "d-3", text: "Use SQLite with WAL", reason: "Better concurrency" })] }),
    ]);
    expect(findItem(state, "d-3")).toMatchObject({ status: "disputed", disputedWith: ["d-1"], supersedes: "d-2" });
  });

  it("approving the newest words retires the first decision, however long the chain", () => {
    const sim = chain();
    sim.accept([decisionSupersede("d-3", "Use DuckDB")]);
    sim.accept([decisionApprove("d-4", "cap_2")], verified("cap_2"));
    expect(approved(sim)).toEqual(["d-4"]);
    expect(findItem(sim.state(), "d-1")?.status).toBe("retired");
    expect(sim.state().disputes).toEqual([]);
  });

  it("retires the newest words when another proposal is approved, and flags the clash if both are", () => {
    const sim = chain();
    sim.accept([decisionSupersede("d-1", "Use Redis")]);
    sim.accept([decisionApprove("d-4", "cap_2")], verified("cap_2"));
    expect(approved(sim)).toEqual(["d-4"]);
    expect(findItem(sim.state(), "d-3")?.status).toBe("retired");
    // The same as for two direct proposals: a second approval is an open question, never a silent pair.
    sim.accept([decisionApprove("d-3", "cap_3")], verified("cap_3"));
    const [clash] = sim.state().disputes;
    expect(clash).toMatchObject({ subject: "d-1", cause: "contested" });
    expect(clash.claims.map((claim) => claim.itemId).sort()).toEqual(["d-3", "d-4"]);
  });

  it("puts the newest words back in question when the approval that beat them is taken back", () => {
    const sim = chain();
    sim.accept([decisionSupersede("d-1", "Use Redis")]);
    sim.accept([decisionApprove("d-4", "cap_2")], verified("cap_2"));
    sim.accept([{ type: "decision.unapprove", id: "d-4" }], { context: () => ({ origin: "human", verifiedCaptureRef: "cap_2" }) });
    expect(approved(sim)).toEqual(["d-1"]);
    expect(findItem(sim.state(), "d-3")?.status).toBe("disputed");
  });

  it("closes the question when a person retires the newest words", () => {
    const sim = chain();
    sim.accept([decisionRetire("d-3")], { origin: "human" });
    expect(sim.state().disputes).toEqual([]);
    expect(approved(sim)).toEqual(["d-1"]);
  });
});
