/**
 * Section F, rows 9 to 11, and the rules for unknown and malformed ops: revisions, idempotency, and
 * next actions on branches, on the pure fold and the call planner.
 */
import { describe, expect, it } from "vitest";
import { planLedgerCall } from "./ledgerCall";
import { workstreamOf } from "./ledgerFold";
import { ledgerCallContentHash, parseLedgerCall } from "./ledgerOps";
import { bothOrders, decisionAdd, LedgerSim, normalize, repoOn, seal } from "./ledgerTestKit";

describe("a task named by the words the note shows for it", () => {
  const plan = (text: string, extra: object = {}) => {
    const parsed = parseLedgerCall({ baseRevision: 1, repo: repoOn(), ops: [{ type: "task.upsert", text, status: "done", ...extra }] });
    if (!parsed.ok) throw new Error(parsed.error);
    const planned = planLedgerCall({ headRevision: 1, lastSeq: 1, existingKey: null, call: parsed.value, tasks: [{ text: "Return List<Item>" }] });
    if (!planned.ok) throw new Error(planned.error);
    return { op: planned.entries[0].op, sameHash: planned.contentHash === ledgerCallContentHash(parsed.value) };
  };

  it("is logged in its own words, and the call keeps the hash a retry will have", () => {
    expect(plan("return List‹Item›")).toEqual({ op: { type: "task.upsert", text: "Return List<Item>", status: "done" }, sameHash: true });
  });

  it("leaves every other task as it was written", () => {
    expect(plan("Return Set‹Item›").op).toMatchObject({ text: "Return Set‹Item›" });
    expect(plan("Return List‹Item›", { id: "t-4" }).op).toMatchObject({ text: "Return List‹Item›" });
  });
});

describe("row 9: a stale base", () => {
  it("rebases a v2 call: ops land on the current state and every earlier change stays", () => {
    const sim = new LedgerSim();
    expect(sim.call([decisionAdd("Use Postgres")], { base: 0 })).toMatchObject({ ok: true, revision: 1 });
    // A second caller was shown revision 0 and never saw the first.
    expect(sim.call([decisionAdd("Use Redis")], { base: 0 })).toMatchObject({ ok: true, revision: 2, outcomes: [{ status: "applied", id: "d-2" }] });
    expect(sim.state().items.map((item) => item.text)).toEqual(["Use Postgres", "Use Redis"]);
    expect(sim.state().revision).toBe(2);
    expect(sim.log.map((entry) => [entry.revision, entry.baseRevision])).toEqual([[1, 0], [2, 0]]);
  });

  it("refuses a baseRevision above the head, and adds nothing", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")]);
    const result = sim.call([decisionAdd("Use Redis")], { base: 2 });
    expect(result).toEqual({ ok: false, status: 400, code: "invalid", error: "baseRevision 2 is above the current revision 1." });
    expect(sim.log).toHaveLength(1);
    expect(sim.head).toBe(1);
    // The head itself, and every revision before it, is fine.
    expect(sim.call([decisionAdd("Use Redis")], { base: 1 }).ok).toBe(true);
    expect(sim.call([decisionAdd("Use SQLite")], { base: 0 }).ok).toBe(true);
  });

  it("gives every accepted call the next revision, even one that adds no entries", () => {
    const parsed = parseLedgerCall({ baseRevision: 4, repo: repoOn(), ops: [{ type: "idea.defer" }] });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const nothing = planLedgerCall({ headRevision: 4, lastSeq: 9, existingKey: null, call: { ...parsed.value, ops: [] } });
    expect(nothing).toMatchObject({ ok: true, replay: false, revision: 5, entries: [] });
    const some = planLedgerCall({ headRevision: 4, lastSeq: 9, existingKey: null, call: parsed.value, actor: { agent: "codex" }, at: 77 });
    expect(some).toMatchObject({ ok: true, revision: 5, entries: [{ seq: 10, revision: 5, baseRevision: 4, index: 0, origin: "agent", branch: "main", at: 77, actor: { agent: "codex" } }] });
  });

  it("takes origin and verification only from the caller's context", () => {
    const parsed = parseLedgerCall({
      baseRevision: 0,
      repo: repoOn(),
      ops: [{ type: "decision.add", text: "A", reason: "r" }, { type: "decision.approve", id: "$0", captureRef: "cap_1" }],
    });
    if (!parsed.ok) throw new Error(parsed.error);
    const plain = planLedgerCall({ headRevision: 0, lastSeq: 0, existingKey: null, call: parsed.value });
    expect(plain.ok && plain.entries.map((entry) => [entry.origin, entry.verifiedCaptureRef])).toEqual([["agent", undefined], ["agent", undefined]]);
    const decorated = planLedgerCall({
      headRevision: 0,
      lastSeq: 0,
      existingKey: null,
      call: parsed.value,
      context: (op, index) => (index === 1 ? { origin: "human", verifiedCaptureRef: "cap_1" } : { origin: "agent" }),
    });
    expect(decorated.ok && decorated.entries.map((entry) => [entry.origin, entry.verifiedCaptureRef])).toEqual([["agent", undefined], ["human", "cap_1"]]);
  });
});

describe("row 10: idempotency", () => {
  it("returns the original revision and results for an identical retry, and adds nothing", () => {
    const sim = new LedgerSim();
    const first = sim.call([decisionAdd("Use Postgres"), decisionAdd("Use Redis")], { key: "save-1", base: 0 });
    expect(first).toMatchObject({ ok: true, replay: false, revision: 1 });
    const again = sim.call([decisionAdd("Use Postgres"), decisionAdd("Use Redis")], { key: "save-1", base: 0 });
    expect(again).toEqual({ ...first, replay: true });
    expect(sim.log).toHaveLength(2);
    expect(sim.state().items).toHaveLength(2);
    expect(sim.head).toBe(1);
  });

  it("still returns the original revision when the head has moved on since", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")], { key: "save-1" });
    sim.accept([decisionAdd("Use Redis")]);
    sim.accept([decisionAdd("Use SQLite")]);
    expect(sim.call([decisionAdd("Use Postgres")], { key: "save-1", base: 0 })).toMatchObject({ ok: true, replay: true, revision: 1 });
    expect(sim.head).toBe(3);
  });

  it("derives a key from the base revision and the ops when none is named", () => {
    const sim = new LedgerSim();
    expect(sim.call([decisionAdd("Use Postgres")], { base: 0 })).toMatchObject({ replay: false, revision: 1 });
    expect(sim.call([decisionAdd("Use Postgres")], { base: 0 })).toMatchObject({ replay: true, revision: 1 });
    // The same ops from a newer base are a new call, not a retry (it merges into the same decision).
    expect(sim.call([decisionAdd("Use Postgres")], { base: 1 })).toMatchObject({ replay: false, revision: 2, outcomes: [{ status: "merged", id: "d-1" }] });
  });

  it("refuses the same key with a different body, and adds nothing", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")], { key: "save-1" });
    const result = sim.call([decisionAdd("Use Redis")], { key: "save-1" });
    expect(result).toEqual({
      ok: false,
      status: 409,
      code: "key-reuse",
      error: "Idempotency key already used at revision 1 with a different body. Use a new key for a new call.",
    });
    expect(sim.call([decisionAdd("Use Postgres")], { key: "save-1", branch: "feat/x" })).toMatchObject({ ok: false, code: "key-reuse" });
    expect(sim.call([decisionAdd("Use Postgres")], { key: "save-1", base: 0 })).toMatchObject({ ok: true, replay: true });
    expect(sim.log).toHaveLength(1);
  });

  it("hashes the body, not who sent it or what the repository looked like", () => {
    const body = { baseRevision: 0, repo: repoOn("main", "aaa"), ops: [decisionAdd("Use Postgres")] };
    expect(ledgerCallContentHash(body)).toBe(ledgerCallContentHash({ ...body, repo: repoOn("main", "bbb") }));
    expect(ledgerCallContentHash(body)).not.toBe(ledgerCallContentHash({ ...body, ops: [decisionAdd("Use Postgres", "Another reason")] }));
  });
});

describe("row 11: next actions", () => {
  it("keeps each branch's own next action when two branches both set one", () => {
    const { ab, ba } = bothOrders(() => {}, { ops: [seal("Fix rounding", "Ship checkout")], options: { branch: "main" } }, { ops: [seal("Port the API", "Port it")], options: { branch: "feat/x" } });
    expect(normalize(ab)).toEqual(normalize(ba));
    expect(workstreamOf(ab, "main")).toMatchObject({ goal: "Ship checkout", nextActions: [{ text: "Fix rounding" }] });
    expect(workstreamOf(ab, "feat/x")).toMatchObject({ goal: "Port it", nextActions: [{ text: "Port the API" }] });
  });

  it("shows both when two agents on one branch set it from the same base, in a fixed order", () => {
    const { ab, ba } = bothOrders(
      () => {},
      { ops: [seal("Fix rounding")], options: { actor: { agent: "codex" } } },
      { ops: [seal("Add the e2e test")], options: { actor: { agent: "claude-code" } } }
    );
    expect(normalize(ab)).toEqual(normalize(ba));
    // By text, so arrival order never shows.
    expect(workstreamOf(ab, "main")?.nextActions.map((claim) => [claim.text, claim.by])).toEqual([
      ["Add the e2e test", "claude-code"],
      ["Fix rounding", "codex"],
    ]);
    expect(workstreamOf(ba, "main")?.nextActions.map((claim) => claim.text)).toEqual(["Add the e2e test", "Fix rounding"]);
  });

  it("settles it with the next seal based on that revision, and only for what that seal had seen", () => {
    const sim = new LedgerSim();
    sim.accept([seal("Fix rounding")], { base: 0 });
    sim.accept([seal("Add the e2e test")], { base: 0 });
    expect(workstreamOf(sim.state(), "main")?.nextActions).toHaveLength(2);
    // Based on revision 1 only: it saw the first, not the second.
    sim.accept([seal("Review the diff")], { base: 1 });
    expect(workstreamOf(sim.state(), "main")?.nextActions.map((claim) => claim.text)).toEqual(["Add the e2e test", "Review the diff"]);
    // Based on the head: it saw them all.
    sim.accept([seal("Merge it")], { base: sim.head });
    expect(workstreamOf(sim.state(), "main")?.nextActions.map((claim) => claim.text)).toEqual(["Merge it"]);
  });

  it("does not show one agent's two seals in a single call as a disagreement, and merges the same text", () => {
    const sim = new LedgerSim();
    sim.accept([seal("First idea"), seal("Second idea")]);
    expect(workstreamOf(sim.state(), "main")?.nextActions.map((claim) => claim.text)).toEqual(["Second idea"]);
    sim.accept([seal("Third idea")], { base: 0 });
    sim.accept([seal("third IDEA")], { base: 0 });
    expect(workstreamOf(sim.state(), "main")?.nextActions.map((claim) => claim.text)).toEqual(["Second idea", "third IDEA"]);
  });
});

describe("unknown and malformed ops", () => {
  it("logs an unknown op type as unsupported, applies nothing, and says so in the reply", () => {
    const sim = new LedgerSim();
    const result = sim.call([{ type: "idea.defer", text: "Maybe SSO" }]);
    expect(result).toMatchObject({ ok: true, revision: 1, outcomes: [{ status: "unsupported" }] });
    expect(sim.log).toHaveLength(1);
    expect(sim.log[0].op).toEqual({ type: "idea.defer", text: "Maybe SSO" });
    expect(sim.state()).toMatchObject({ items: [], workstreams: [], disputes: [], counters: { d: 1, c: 1, t: 1, b: 1 } });
  });

  it("refuses the whole call when one known op is malformed: nothing is logged, applied, or counted", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")]);
    const result = sim.call([decisionAdd("Use Redis"), { type: "decision.retire", id: "d-1" }, { type: "idea.defer" }]);
    expect(result).toEqual({ ok: false, status: 400, code: "invalid", error: "ops[1].reason must be a string" });
    expect(sim.log).toHaveLength(1);
    expect(sim.head).toBe(1);
    expect(sim.state().items.map((item) => item.text)).toEqual(["Use Postgres"]);
  });
});
