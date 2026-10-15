/**
 * How the ledger is stored: the mode, the batch size, and the rows the log and the folded cache
 * become. The rows are checked without a database, and against the real table validators in
 * convex/ledger.test.ts.
 */
import { describe, expect, it } from "vitest";
import { foldLedger } from "./ledgerFold";
import { constraintAdd, decisionAdd, decisionApprove, decisionSupersede, LedgerSim, seal } from "./ledgerTestKit";
import {
  agentContext,
  cacheRows,
  diffCache,
  entryOfRow,
  followsV1Saves,
  LEDGER_FOLD_ENTRY_BUDGET,
  LEDGER_MAX_ARRAY_LENGTH,
  LEDGER_MAX_DOC_BYTES,
  LEDGER_MAX_ROWS_PER_SYNC,
  ledgerModeOf,
  opRow,
  outcomeRow,
  parseLedgerMode,
  rowProblem,
  syncBatchSize,
} from "./ledgerStore";

describe("the mode", () => {
  it("is off for a missing row, a missing field, or a value this code does not know", () => {
    expect(parseLedgerMode("off")).toBe("off");
    expect(parseLedgerMode("shadow")).toBe("shadow");
    expect(parseLedgerMode("on")).toBe("on");
    for (const value of [undefined, null, "", "SHADOW", "live", 1, {}]) expect(parseLedgerMode(value)).toBe("off");
    expect(ledgerModeOf(null)).toBe("off");
    expect(ledgerModeOf(undefined)).toBe("off");
    expect(ledgerModeOf({})).toBe("off");
    expect(ledgerModeOf({ mode: "shadow" })).toBe("shadow");
  });

  // Slice 4b: in `on` a save folds itself in its own transaction, so no follow-up follows it.
  it("follows v1 saves with a follow-up in shadow, and only there", () => {
    expect(followsV1Saves("off")).toBe(false);
    expect(followsV1Saves("shadow")).toBe(true);
    expect(followsV1Saves("on")).toBe(false);
  });
});

describe("the batch of saved revisions one transaction folds", () => {
  it("is the most allowed for a short log, fewer as the log grows, and at least one", () => {
    expect(syncBatchSize(0)).toBe(LEDGER_MAX_ROWS_PER_SYNC);
    expect(syncBatchSize(300)).toBe(LEDGER_MAX_ROWS_PER_SYNC);
    expect(syncBatchSize(4_000)).toBe(Math.floor(LEDGER_FOLD_ENTRY_BUDGET / 4_001));
    expect(syncBatchSize(4_000)).toBe(4);
    expect(syncBatchSize(1_000_000)).toBe(1);
  });

  it("honors a smaller request, and ignores one that makes no sense", () => {
    expect(syncBatchSize(0, 3)).toBe(3);
    expect(syncBatchSize(0, 3.9)).toBe(3);
    expect(syncBatchSize(0, 500)).toBe(LEDGER_MAX_ROWS_PER_SYNC);
    for (const bad of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(syncBatchSize(0, bad)).toBeGreaterThanOrEqual(1);
      expect(syncBatchSize(0, bad)).toBeLessThanOrEqual(LEDGER_MAX_ROWS_PER_SYNC);
    }
  });
});

describe("log rows", () => {
  const entry = (op: Record<string, unknown>, extra: object = {}) => ({
    seq: 7, revision: 3, baseRevision: 2, index: 1, op: op as { type: string }, origin: "agent" as const, branch: "main",
    repo: { repository: "acme/app", branch: "main", commit: "abc", dirty: true }, at: 99,
    actor: { agent: "codex", client: undefined, clientVersion: "0.1.8" }, ...extra,
  });
  const key = { idempotencyKey: "k", contentHash: "h" };

  it("hold the op as canonical text and read back as the entry that was logged", () => {
    const logged = entry({ text: "Use Postgres", type: "decision.add", reason: "r" }, { verifiedCaptureRef: "cap_1" });
    const row = opRow(logged, key, { status: "applied", id: "d-1" });
    expect(row.payload).toBe('{"reason":"r","text":"Use Postgres","type":"decision.add"}');
    expect(row).toMatchObject({ seq: 7, type: "decision.add", revision: 3, baseRevision: 2, index: 1, origin: "agent", verifiedCaptureRef: "cap_1", idempotencyKey: "k", contentHash: "h", outcome: { status: "applied", id: "d-1" } });
    expect(row.actor).toEqual({ agent: "codex", clientVersion: "0.1.8" });
    expect(JSON.parse(JSON.stringify(row))).toEqual(row);
    const read = entryOfRow(row);
    expect(read).toEqual({ ok: true, entry: { ...logged, actor: { agent: "codex", clientVersion: "0.1.8" } } });
  });

  it("keep an op of an unknown type, with any keys, byte for byte", () => {
    const odd = { type: "idea.defer", "odd key": [1, { "$x": null }], text: "later" };
    const row = opRow(entry(odd), key);
    expect(row.type).toBe("idea.defer");
    expect(entryOfRow(row)).toMatchObject({ ok: true, entry: { op: odd } });
  });

  it("read as agent unless the row says exactly human", () => {
    const row = opRow(entry({ type: "seal", nextAction: "x" }), key);
    expect(entryOfRow({ ...row, origin: "human" })).toMatchObject({ ok: true, entry: { origin: "human" } });
    for (const origin of ["Human", "admin", "", "agent"]) expect(entryOfRow({ ...row, origin })).toMatchObject({ ok: true, entry: { origin: "agent" } });
  });

  it("say why a payload cannot be read, and never guess", () => {
    const row = opRow(entry({ type: "seal", nextAction: "x" }), key);
    expect(entryOfRow({ ...row, payload: "{nope" })).toEqual({ ok: false, error: "log row 7 holds a payload that is not JSON" });
    expect(entryOfRow({ ...row, payload: "[1]" })).toEqual({ ok: false, error: "log row 7 holds a payload that is not an op" });
    expect(entryOfRow({ ...row, payload: '{"text":"no type"}' })).toEqual({ ok: false, error: "log row 7 holds a payload that is not an op" });
  });

  it("leave out what is absent, so nothing stored is undefined or null", () => {
    const row = opRow({ seq: 1, revision: 1, baseRevision: 0, index: 0, op: { type: "seal", nextAction: "x" }, origin: "agent", branch: "main" }, key);
    expect(Object.keys(row).sort()).toEqual(["baseRevision", "branch", "contentHash", "idempotencyKey", "index", "origin", "payload", "revision", "seq", "type"]);
  });

  it("make a human op only for a caller that says so, and an approval verified only for a capture it named", () => {
    const context = agentContext(new Set(["cap_1"]));
    expect(context({ type: "decision.approve", captureRef: "cap_1" })).toEqual({ origin: "agent", verifiedCaptureRef: "cap_1" });
    expect(context({ type: "decision.approve", captureRef: "cap_2" })).toEqual({ origin: "agent" });
    expect(context({ type: "decision.add", captureRef: "cap_1" })).toEqual({ origin: "agent" });
    expect(context({ type: "decision.approve", captureRef: 5 })).toEqual({ origin: "agent" });
  });

  it("round trip a whole log: the fold of the stored rows is the fold of the log", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres", "r", ["note-1"]), constraintAdd("Keep it small"), decisionApprove("$0", "cap_1"), seal("Next", "Goal")], { context: agentContextFor("cap_1") });
    sim.accept([decisionSupersede("d-1", "Use SQLite")], { base: 0 });
    const rows = sim.log.map((item) => opRow(item, { idempotencyKey: "k", contentHash: "h" }));
    const back = rows.map((row) => {
      const read = entryOfRow(JSON.parse(JSON.stringify(row)));
      if (!read.ok) throw new Error(read.error);
      return read.entry;
    });
    expect(foldLedger(back)).toEqual(foldLedger(sim.log));
  });
});

function agentContextFor(capture: string) {
  return (op: { type: string }) => ({ origin: "agent" as const, ...(op.type === "decision.approve" ? { verifiedCaptureRef: capture } : {}) });
}

describe("outcome rows", () => {
  it("keep each outcome's own fields and nothing else", () => {
    expect(outcomeRow({ status: "applied", id: "d-1" })).toEqual({ status: "applied", id: "d-1" });
    expect(outcomeRow({ status: "applied" })).toEqual({ status: "applied" });
    expect(outcomeRow({ status: "merged", id: "d-1", note: "n" })).toEqual({ status: "merged", id: "d-1", note: "n" });
    expect(outcomeRow({ status: "noop", note: "again" })).toEqual({ status: "noop", note: "again" });
    expect(outcomeRow({ status: "disputed", subject: "d-1", id: "d-2" })).toEqual({ status: "disputed", subject: "d-1", id: "d-2" });
    expect(outcomeRow({ status: "refused", reason: "no" })).toEqual({ status: "refused", reason: "no" });
    expect(outcomeRow({ status: "unsupported" })).toEqual({ status: "unsupported" });
  });
});

describe("folded rows", () => {
  /** A ledger with a dispute, an approval, a retirement, tasks, stale lines, evidence, and two branches. */
  function rich() {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Alpha", "r", ["s1"]), decisionAdd("Beta"), constraintAdd("Keep it small"), { type: "task.upsert", text: "Do it", status: "open" }, { type: "blocker.add", text: "CI" }, seal("Next", "Goal")]);
    sim.accept([decisionApprove("d-2", "cap_1")], { context: agentContextFor("cap_1") });
    sim.accept([decisionSupersede("d-1", "Gamma")], { base: 0 });
    sim.accept([decisionSupersede("d-1", "Delta")], { base: 0 });
    sim.accept([{ type: "evidence.record", command: "npm test", exitCode: 1, tree: "a".repeat(40), capturedAt: 5 }, seal("Second", "New goal")]);
    sim.accept([{ type: "task.upsert", text: "Other", status: "done" }, seal("Elsewhere", "Other goal")], { branch: "feat/x" });
    return sim.state();
  }

  it("hold nothing that Convex would refuse: no undefined, no null, and every list present", () => {
    const state = rich();
    const rows = cacheRows(state);
    expect(rows.items.length).toBe(state.items.length);
    expect(rows.workstreams.map((row) => row.branch)).toEqual(["feat/x", "main"]);
    expect(rows.disputes.length).toBeGreaterThan(0);
    for (const row of [...rows.items, ...rows.workstreams, ...rows.disputes]) {
      const text = JSON.stringify(row);
      expect(JSON.parse(text)).toEqual(row);
      expect(text).not.toContain("null");
    }
    expect(rows.items.find((row) => row.displayId === "d-2")).toMatchObject({ status: "approved", approvedVia: "cap_1", kind: "decision", origin: "agent" });
    expect(rows.items.find((row) => row.displayId === "d-1")).toMatchObject({ status: "retired", supersededBy: ["d-3", "d-4"] });
    expect(rows.workstreams.find((row) => row.branch === "main")).toMatchObject({ goal: "New goal", nextActions: [{ text: "Second" }], evidence: [], stale: { tasks: [{ text: "Do it" }], blockers: [{ text: "CI" }], evidence: [{ command: "npm test" }] } });
    expect(rows.disputes[0]).toMatchObject({ disputeId: "x:d-1", subject: "d-1", cause: "contested" });
  });

  it("are a function of the log, so two folds of it give the same rows", () => {
    expect(cacheRows(rich())).toEqual(cacheRows(rich()));
  });
});

describe("writing only the rows that changed", () => {
  type Row = { userId: string; displayId: string; text: string; list?: string[] };
  const stored = (rows: Row[]) => rows.map((row, at) => ({ ...row, _id: `id-${at}`, _creationTime: 1 + at }));
  const diff = (existing: ReturnType<typeof stored>, next: Row[]) => diffCache(existing, next, (row) => row.displayId);
  const a = { userId: "u", displayId: "d-1", text: "A" };
  const b = { userId: "u", displayId: "d-2", text: "B", list: ["x"] };

  it("writes nothing when every row is equal, whatever the order of keys", () => {
    expect(diff(stored([a, b]), [{ text: "B", list: ["x"], displayId: "d-2", userId: "u" }, a])).toEqual({ insert: [], replace: [], remove: [] });
  });

  it("inserts a new row, replaces a changed one, and removes one that is gone", () => {
    const writes = diff(stored([a, b]), [{ ...a, text: "A2" }, { userId: "u", displayId: "d-3", text: "C" }]);
    expect(writes).toEqual({ insert: [{ userId: "u", displayId: "d-3", text: "C" }], replace: [{ id: "id-0", row: { ...a, text: "A2" } }], remove: ["id-1"] });
  });

  it("sees a field that was dropped as a change", () => {
    expect(diff(stored([b]), [{ userId: "u", displayId: "d-2", text: "B" }]).replace).toHaveLength(1);
  });

  it("keeps the first of a row stored twice and removes the rest", () => {
    const writes = diff(stored([a, { ...a, text: "dup" }, b]), [a, b]);
    expect(writes).toEqual({ insert: [], replace: [], remove: ["id-1"] });
  });
});

describe("rows that would not fit", () => {
  it("are named before any write", () => {
    expect(rowProblem("workstream main", { tasks: [] })).toBeNull();
    expect(rowProblem("item d-1", { text: "x".repeat(LEDGER_MAX_DOC_BYTES) })).toContain("item d-1 is");
    expect(rowProblem("workstream main", { tasks: new Array(LEDGER_MAX_ARRAY_LENGTH + 1).fill(1) })).toContain(`over the ${LEDGER_MAX_ARRAY_LENGTH}`);
    expect(rowProblem("workstream main", { stale: { tasks: new Array(LEDGER_MAX_ARRAY_LENGTH).fill(1) } })).toBeNull();
  });
});
