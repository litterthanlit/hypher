/** Which decisions count as turned down by the user, with whose reason, and in what order they are listed. */
import { describe, expect, it } from "vitest";
import { bothOrders, constraintAdd, constraintRetire, decisionAdd, decisionRetire, decisionSupersede, LedgerSim } from "./ledgerTestKit";
import type { LedgerState } from "./ledgerFold";
import { rejectedIdeas, stockReason, type StockReason } from "./rejectedIdeas";

const user = { origin: "human" } as const;
const agent = { origin: "agent" } as const;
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

  it.each<[StockReason, suggestion: boolean, rule: boolean]>([
    ["The builder said no", true, true],
    ["Rejected by builder in dispute on #", true, true],
    ["Retired by builder", true, false],
    ["Retired by builder to resolve dispute", true, false],
    ["Replaced by #", false, false],
    ["Removed from ledger by builder", false, false],
    ["Updated by builder in Hypher", false, false],
    ["Changed by builder in Hypher", false, false],
    ["Marked stale by builder", false, false],
    ["Excluded from handoffs by builder", false, false],
    ["Archived by builder in Hypher", false, false],
    ["Deleted by builder in Hypher", false, false],
    ["Moved out of project by builder", false, false],
  ])("reads Hypher's own words %j as what the press meant, and never as the user's reason", (reason, suggestion, rule) => {
    for (const [origin, expected] of [[agent, suggestion], [user, rule]] as const) {
      const sim = new LedgerSim();
      sim.accept([decisionAdd("Use Redis")], origin);
      sim.accept([decisionRetire("d-1", stockReason(reason, "d-12"))], user);
      expect(listed(sim.state())).toEqual(expected ? [["Use Redis", null]] : []);
    }
  });

  it("lists a rule the user wrote and then ended with a reason of their own", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")], user);
    sim.accept([decisionRetire("d-1", "Costs too much")], user);
    expect(listed(sim.state())).toEqual([["Use Redis", "Costs too much"]]);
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

  it("lists an idea turned down twice once, with the reason the user gave either time", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionRetire("d-1", "Too slow")], user);
    sim.accept([decisionAdd("use Redis")]);
    sim.accept([decisionRetire("d-2", stockReason("The builder said no"))], user);
    expect(rejectedIdeas(sim.state())).toEqual([{ id: "d-2", text: "use Redis", reason: "Too slow", revision: 4 }]);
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
