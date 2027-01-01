/** Which suggestions count as turned down by the user, with what reason, and in what order they are listed. */
import { describe, expect, it } from "vitest";
import { bothOrders, constraintAdd, constraintRetire, decisionAdd, decisionApprove, decisionRetire, decisionSupersede, LedgerSim } from "./ledgerTestKit";
import type { LedgerState } from "./ledgerFold";
import { rejectedIdeas, stockReason, type StockReason } from "./rejectedIdeas";

const user = { origin: "human" } as const;
/** The user, with the pin behind what they approved. */
const pinned = { context: () => ({ origin: "human" as const, verifiedCaptureRef: "cap_1" }) };
const listed = (state: LedgerState) => rejectedIdeas(state).map(({ text, reason }) => [text, reason]);

describe("rejectedIdeas", () => {
  it("lists what the user turned down, and nothing that an agent ended, that was replaced, or that was a rule", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Refill with setInterval"), decisionAdd("Keep a log"), decisionAdd("Use Redis"), decisionAdd("Use Postgres"), decisionAdd("Use tabs"), constraintAdd("Keep it small")]);
    sim.accept([decisionRetire("d-1", "Leaks a timer per key"), decisionRetire("d-2", stockReason("The builder said no"))], user);
    sim.accept([decisionRetire("d-3", "Not needed"), decisionSupersede("d-4", "Use SQLite")]);
    sim.accept([decisionSupersede("d-5", "Use spaces"), constraintRetire("c-1", "Too strict")], user);
    expect(listed(sim.state())).toEqual([["Refill with setInterval", "Leaks a timer per key"], ["Keep a log", null]]);
  });

  it.each<[StockReason, turnsDown: boolean]>([
    ["The builder said no", true],
    ["Rejected by builder in dispute on #", true],
    ["Retired by builder", true],
    ["Retired by builder to resolve dispute", true],
    ["Replaced by #", false],
    ["Removed from ledger by builder", false],
    ["Updated by builder in Hypher", false],
    ["Changed by builder in Hypher", false],
    ["Marked stale by builder", false],
    ["Excluded from handoffs by builder", false],
    ["Archived by builder in Hypher", false],
    ["Deleted by builder in Hypher", false],
    ["Moved out of project by builder", false],
  ])("reads Hypher's own words %j as what the press meant, and never as the user's reason", (reason, turnsDown) => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionRetire("d-1", stockReason(reason, "d-12"))], user);
    expect(listed(sim.state())).toEqual(turnsDown ? [["Use Redis", null]] : []);
  });

  it.each([
    ["wrote", (sim: LedgerSim) => sim.accept([decisionAdd("Use Redis")], user)],
    ["approved", (sim: LedgerSim) => {
      sim.accept([decisionAdd("Use Redis")]);
      sim.accept([decisionApprove("d-1", "cap_1")], pinned);
    }],
  ])("does not list a decision the user %s and then ended, whatever the reason", (_how, putInForce) => {
    for (const reason of ["Superseded", stockReason("Retired by builder")]) {
      const sim = new LedgerSim();
      putInForce(sim);
      sim.accept([decisionRetire("d-1", reason)], pinned);
      expect(sim.state().items[0]).toMatchObject({ status: "retired", retiredReason: reason });
      expect(listed(sim.state())).toEqual([]);
    }
  });

  it("does not list it either when they take the approval back after that, or retire it again from a page that was behind", () => {
    const approved = new LedgerSim();
    approved.accept([decisionAdd("Use Redis")]);
    approved.accept([decisionApprove("d-1", "cap_1")], pinned);
    approved.accept([decisionRetire("d-1", "Superseded")], pinned);
    approved.accept([{ type: "decision.unapprove", id: "d-1" }], pinned);
    expect(approved.state().items[0]).toMatchObject({ status: "retired", approvedVia: null, retiredReason: "Superseded" });
    expect(listed(approved.state())).toEqual([]);

    const written = new LedgerSim();
    written.accept([decisionAdd("Use Redis")], user);
    written.accept([decisionSupersede("d-1", "Use Valkey")], user);
    written.accept([decisionRetire("d-1", "Said twice")], { ...user, base: 1 });
    expect(written.state().items[0]).toMatchObject({ status: "retired", retiredReason: "Said twice" });
    expect(listed(written.state())).toEqual([]);
  });

  it("keeps listing an idea that only an agent brought back, and stops when the user does", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionRetire("d-1", "Too slow")], user);
    sim.accept([decisionAdd("use redis")]);
    expect(listed(sim.state())).toEqual([["Use Redis", "Too slow"]]);
    sim.accept([decisionAdd("Use Redis")], user);
    expect(listed(sim.state())).toEqual([]);
  });

  it("drops a no the user has since overruled, also when that later decision has ended", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionRetire("d-1", "Too slow")], user);
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionApprove("d-2", "cap_1")], pinned);
    expect(listed(sim.state())).toEqual([]);
    sim.accept([decisionRetire("d-2", "Superseded")], pinned);
    expect(sim.state().items.map((item) => item.status)).toEqual(["retired", "retired"]);
    expect(listed(sim.state())).toEqual([]);

    // The next no counts again, without the reason that was overruled.
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionRetire("d-3", stockReason("The builder said no"))], user);
    expect(listed(sim.state())).toEqual([["Use Redis", null]]);
  });

  it.each([
    ["later", (sim: LedgerSim) => {
      sim.accept([decisionAdd("Use Redis")]);
      sim.accept([decisionApprove("d-2", "cap_1")], pinned);
    }],
    ["in the call that recorded it", (sim: LedgerSim) =>
      sim.accept([decisionAdd("Use Redis"), decisionApprove("$0", "cap_1")], { context: () => ({ origin: "agent", verifiedCaptureRef: "cap_1" }) })],
  ])("does not bring an overruled no back when the user withdraws an approval given %s", (_when, approve) => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionRetire("d-1", "Too slow")], user);
    approve(sim);
    sim.accept([{ type: "decision.unapprove", id: "d-2" }], pinned);
    expect(sim.state().items[1]).toMatchObject({ status: "reported", approvedVia: null });
    expect(listed(sim.state())).toEqual([]);

    // It is a suggestion again, so a no to it counts.
    sim.accept([decisionRetire("d-2", "Costs money")], user);
    expect(listed(sim.state())).toEqual([["Use Redis", "Costs money"]]);
  });

  it.each(["Use Redis.", "use  redis", "Decision: Use Redis"])("knows the idea again in %j", (again) => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionRetire("d-1", "Too slow")], user);
    sim.accept([decisionAdd(again), decisionAdd("Use Redis Cluster")]);
    sim.accept([decisionApprove("d-3", "cap_1")], pinned);
    expect(listed(sim.state())).toEqual([["Use Redis", "Too slow"]]);
    sim.accept([decisionApprove("d-2", "cap_1")], pinned);
    expect(listed(sim.state())).toEqual([]);
  });

  it("drops a no once the user makes the same words a rule, and not when an agent does", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Never log tokens")]);
    sim.accept([decisionRetire("d-1", "Said elsewhere")], user);
    sim.accept([constraintAdd("Never log tokens")]);
    expect(listed(sim.state())).toEqual([["Never log tokens", "Said elsewhere"]]);
    sim.accept([constraintAdd("Never log tokens")], user);
    expect(listed(sim.state())).toEqual([]);
  });

  it("does not list an idea in force when the user turns down a second entry with the same words", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionRetire("d-1", "Not needed")]);
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionApprove("d-1", "cap_1")], pinned);
    sim.accept([decisionRetire("d-2", "Said twice")], user);
    expect(sim.state().items.map((item) => item.status)).toEqual(["approved", "retired"]);
    expect(listed(sim.state())).toEqual([]);
  });

  it.each([
    ["ends the first", decisionApprove("d-1", "cap_1"), decisionRetire("d-1", "Superseded")],
    ["takes their approval of the first back", decisionApprove("d-1", "cap_1"), { type: "decision.unapprove", id: "d-1" }],
    ["replaces the first", decisionAdd("Use Redis"), decisionSupersede("d-1", "Use Redis 7")],
    ["approves what an agent had proposed in place of the first", decisionApprove("d-1", "cap_1"), decisionApprove("d-3", "cap_1")],
  ])("counts a no to a second entry only when it comes after the user %s", (_how, back, end) => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis"), decisionAdd("Use Redis.")]);
    sim.accept([back], pinned);
    sim.accept([decisionSupersede("d-1", "Use Valkey")]);
    sim.accept([decisionRetire("d-2", "Said twice")], user);
    sim.accept([end], pinned);
    expect(listed(sim.state())).toEqual([]);
    sim.accept([decisionAdd("use redis.")]);
    sim.accept([decisionRetire(sim.state().items.at(-1)!.id, "Too slow")], user);
    expect(listed(sim.state())).toEqual([["use redis.", "Too slow"]]);
  });

  it("lists an idea turned down twice once, with the reason the user gave either time", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionRetire("d-1", "Too slow")], user);
    sim.accept([decisionAdd("use Redis")]);
    sim.accept([decisionRetire("d-2", stockReason("The builder said no"))], user);
    expect(rejectedIdeas(sim.state())).toEqual([{ id: "d-2", text: "use Redis", reason: "Too slow", revision: 4 }]);
  });

  it("goes by the user's last answer when two entries have the same words, not by the last entry", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis"), decisionAdd("Use Redis.")]);
    sim.accept([decisionRetire("d-2", "Too slow")], user);
    sim.accept([decisionRetire("d-1", "Costs money")], user);
    expect(rejectedIdeas(sim.state())).toEqual([{ id: "d-1", text: "Use Redis", reason: "Costs money", revision: 3 }]);
  });

  it("takes a yes from a page that had not seen the no as the last answer, though the entry stays retired", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis"), decisionAdd("Use Redis.")]);
    sim.accept([decisionRetire("d-1", "Too slow")], user);
    sim.accept([decisionRetire("d-2", "Too slow")], user);
    sim.accept([decisionAdd("Use Redis")], { ...user, base: 1 });
    expect(sim.state().items.map((item) => item.status)).toEqual(["retired", "retired"]);
    expect(listed(sim.state())).toEqual([]);
  });

  it("puts the ones with a reason first, then the latest no", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("One"), decisionAdd("Two"), decisionAdd("Three"), decisionAdd("Four")]);
    sim.accept([decisionRetire("d-3", "Slow")], user);
    sim.accept([decisionRetire("d-4", stockReason("The builder said no"))], user);
    sim.accept([decisionRetire("d-1", "Costly")], user);
    sim.accept([decisionRetire("d-2", stockReason("The builder said no"))], user);
    expect(listed(sim.state())).toEqual([["One", "Costly"], ["Three", "Slow"], ["Two", null], ["Four", null]]);
  });

  it.each([
    ["retires", decisionRetire("d-1", "Not needed")],
    ["replaces", decisionSupersede("d-1", "Use SQLite")],
  ])("hears the user's no whether it lands before or after an agent %s the same decision", (_how, op) => {
    const { ab, ba } = bothOrders(
      (sim) => sim.accept([decisionAdd("Use Redis")]),
      { ops: [op] },
      { ops: [decisionRetire("d-1", "Too slow")], options: user }
    );
    expect(listed(ab)).toEqual([["Use Redis", "Too slow"]]);
    expect(listed(ba)).toEqual(listed(ab));
  });
});
