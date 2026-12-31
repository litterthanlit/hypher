import { describe, expect, it } from "vitest";
import { describeResults, ledgerEventSummary } from "../../shared/ledgerApi";
import { agentUpdateText } from "./agentUpdateText";

const stored = (rows: Array<[type: string, status: string, id?: string, subject?: string]>) =>
  ledgerEventSummary({
    revision: 2,
    branch: "main",
    ...describeResults(rows.map(([type]) => ({ type })), rows.map(([, status, id, subject]) => ({ status, id, subject }))),
  });

describe("agentUpdateText", () => {
  it("says what a ledger save changed, with the words of the items it can find", () => {
    const event = stored([["decision.add", "applied", "d-2"], ["constraint.add", "applied", "c-1"], ["seal", "applied"]]);
    expect(agentUpdateText(event, [{ id: "d-2", text: "Take card payments with Stripe" }])).toEqual({
      title: "Saved 1 decision, 1 rule and the next step",
      body: "New decision: Take card payments with Stripe\nNew rule\nNext step updated",
    });
  });

  it("does not call a held or refused change saved", () => {
    const event = stored([["decision.supersede", "disputed", "d-3", "d-1"], ["decision.add", "refused"]]);
    expect(agentUpdateText(event, [{ id: "d-3", text: "Use Redis" }])).toEqual({
      title: "1 change waits for your answer. 1 change was not saved",
      body: "Changed decision: Use Redis (waiting for your answer)\nNew decision (not saved)",
    });
  });

  it("never calls an update with only refused changes nothing new", () => {
    expect(agentUpdateText(stored([["decision.retire", "refused"], ["idea.defer", "unsupported"]])).title).toBe("2 changes were not saved");
    expect(agentUpdateText(stored([["task.upsert", "applied", "t-1"], ["constraint.add", "refused"]])).title).toBe("Saved 1 task. 1 change was not saved");
    expect(agentUpdateText(stored(Array.from({ length: 25 }, () => ["constraint.add", "refused"] as [string, string]))).title).toBe("25 changes were not saved");
    expect(agentUpdateText(stored([["decision.add", "merged", "d-1"]])).title).toBe("Nothing new to save");
  });

  it("says so when the list was cut", () => {
    const event = stored(Array.from({ length: 25 }, (_, n) => ["task.upsert", "applied", `t-${n + 1}`] as [string, string, string]));
    const shown = agentUpdateText(event);
    expect(shown.title).toBe("Saved 20 tasks and more");
    expect(shown.body.split("\n").at(-1)).toBe("5 more changes");
  });

  it("leaves every other update as the agent wrote it", () => {
    const event = { title: "Handoff: Add payments", body: "Ledger update, revision 2: 1 applied\ndecision.add: applied d-1" };
    expect(agentUpdateText(event)).toEqual(event);
  });
});
