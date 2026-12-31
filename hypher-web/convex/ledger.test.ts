/**
 * The ledger's Convex functions (M2 slice 3), through their handlers on the in-memory Convex in
 * shared/ledgerFakeConvex.ts: the append mutation (section F row 10), the mode and the shadow follow-up
 * after a v1 save, and the backfill (row 12). The repo's other Convex tests call `_handler` on a small
 * fake `db`; this one is the same idea with the real schema and the real indexes behind it.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { appendCall, backfillProject, setMode, shadowFollowUp, status } from "./ledger";
import { commitForUser } from "./structuredHandoffs";
import { foldLedger, LEDGER_FOLD_VERSION } from "../shared/ledgerFold";
import { entryOfRow, LEDGER_MAX_LOG_ENTRIES, opRow, type OpRow } from "../shared/ledgerStore";
import { buildV1Window } from "../shared/ledgerV1";
import { FakeConvex, CONVEX_LIMITS } from "../shared/ledgerFakeConvex";
import type { HandoffProposalV1 } from "../shared/structuredHandoff";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;
const append = handlerOf(appendCall);
const commit = handlerOf(commitForUser);
const mode = handlerOf(setMode);
const followUp = handlerOf(shadowFollowUp);
const backfill = handlerOf(backfillProject);
const showStatus = handlerOf(status);
const handlers = { "ledger:shadowFollowUp": followUp, "ledger:backfillProject": backfill };

const repo = { repository: "litterthanlit/hypher", branch: "main", commit: "abc123", dirty: false };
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

async function world() {
  const fake = new FakeConvex();
  const projectId = await fake.seed("objects", { userId: "u1", kind: "project", createdAt: 1, modifiedAt: 1, name: "Hypher", githubRepo: "litterthanlit/hypher" });
  let head = 0;
  let clock = 100;
  return {
    fake,
    projectId,
    /** A v1 save through the real `commitForUser`, against the head, the way every v1 save is made today. */
    async save(next: HandoffProposalV1, source = "codex") {
      clock += 1;
      const result = await fake.run(commit, {
        userId: "u1", projectId, expectedBaseRevision: head, idempotencyKey: `save-${head + 1}`, proposal: next, source,
        title: "Handoff", body: "Agent reported state", repo: "litterthanlit/hypher", now: clock,
      });
      if (result.ok) head = result.revision;
      return result;
    },
    setMode: (value: "off" | "shadow" | "on") => fake.run(mode, { userId: "u1", projectId, mode: value, now: 50 }),
    append: (call: unknown, extra: Record<string, unknown> = {}) => fake.run(append, { userId: "u1", projectId, call, now: 500, ...extra }),
    backfill: (extra: Record<string, unknown> = {}) => fake.run(backfill, { userId: "u1", projectId, now: 900, ...extra }),
    drain: () => fake.drain(handlers),
    status: () => fake.run(showStatus as Handler, { userId: "u1", projectId, checks: 50 }),
    ledgerRow: () => fake.rows("projectLedger")[0],
    checks: () => fake.rows("ledgerShadowChecks").sort((a, b) => a.revision - b.revision),
    /** The ledger as the log folds it, read back from the stored op rows. */
    state() {
      const entries = fake.rows("handoffOps").sort((a, b) => a.seq - b.seq).map((row) => {
        const read = entryOfRow(row as unknown as OpRow);
        if (!read.ok) throw new Error(read.error);
        return read.entry;
      });
      return foldLedger(entries);
    },
  };
}

// A revision the ledger cannot fold is logged as a warning; the tests that cause one do not need to print it.
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

const call = (ops: unknown[], extra: Record<string, unknown> = {}) => ({ baseRevision: 0, repo, ops, ...extra });
const decisionAdd = (text: string, reason = "Because it was agreed.") => ({ type: "decision.add", text, reason });

describe("append and fold in one transaction", () => {
  it("appends the ops, bumps the project's ledger row, and writes the folded rows", async () => {
    const w = await world();
    const result = await w.append(call([decisionAdd("Use Postgres"), { type: "constraint.add", text: "No new payment provider" }, { type: "seal", goal: "Ship v2", nextAction: "Write the spec" }]));
    expect(result).toMatchObject({ ok: true, replay: false, revision: 1 });
    expect(result.outcomes.map((outcome: { status: string }) => outcome.status)).toEqual(["applied", "applied", "applied"]);

    expect(w.fake.rows("handoffOps").map((row) => [row.seq, row.type, row.revision, row.origin, row.outcome.status])).toEqual([
      [1, "decision.add", 1, "agent", "applied"],
      [2, "constraint.add", 1, "agent", "applied"],
      [3, "seal", 1, "agent", "applied"],
    ]);
    expect(w.ledgerRow()).toMatchObject({ userId: "u1", projectId: w.projectId, mode: "off", revision: 1, opSeq: 3, counters: { d: 2, c: 2, t: 1, b: 1 }, foldVersion: LEDGER_FOLD_VERSION });
    expect(w.fake.rows("ledgerItems").map((row) => [row.displayId, row.status])).toEqual([["d-1", "reported"], ["c-1", "reported"]]);
    expect(w.fake.rows("workstreams")).toMatchObject([{ branch: "main", goal: "Ship v2", nextActions: [{ text: "Write the spec" }] }]);
    // The folded rows are what the log folds to, not a patched copy.
    expect(w.state().items.map((item) => item.id)).toEqual(["d-1", "c-1"]);
  });

  it("returns the original revision for an identical retry, with no duplicate ops (row 10)", async () => {
    const w = await world();
    const first = await w.append(call([decisionAdd("Use Postgres")], { idempotencyKey: "k-1" }));
    const before = w.fake.dump();
    const retry = await w.append(call([decisionAdd("Use Postgres")], { idempotencyKey: "k-1" }));
    expect(retry).toEqual({ ...first, replay: true });
    expect(w.fake.dump()).toEqual(before);
    expect(w.fake.rows("handoffOps")).toHaveLength(1);

    // With no key the call is keyed by its base revision and its ops, so a retry is found the same way.
    const keyless = await w.append(call([decisionAdd("Use Redis")], { baseRevision: 1 }));
    expect(keyless).toMatchObject({ ok: true, replay: false, revision: 2 });
    expect(await w.append(call([decisionAdd("Use Redis")], { baseRevision: 1 }))).toMatchObject({ ok: true, replay: true, revision: 2 });
    expect(w.fake.rows("handoffOps")).toHaveLength(2);
  });

  it("refuses the same key with a different body, and writes nothing (row 10)", async () => {
    const w = await world();
    await w.append(call([decisionAdd("Use Postgres")], { idempotencyKey: "k-1" }));
    const before = w.fake.dump();
    const refused = await w.append(call([decisionAdd("Use SQLite")], { idempotencyKey: "k-1" }));
    expect(refused).toMatchObject({ ok: false, status: 409, code: "key-reuse", headRevision: 1 });
    expect(refused.error).toContain("Idempotency key already used at revision 1 with a different body");
    expect(w.fake.dump()).toEqual(before);
    // A new body under a new key is accepted: the key, not the text, was the problem.
    expect(await w.append(call([decisionAdd("Use SQLite")], { idempotencyKey: "k-2", baseRevision: 1 }))).toMatchObject({ ok: true, revision: 2 });
  });

  it("refuses a malformed call, a base above the head, and a project that is not the user's, and writes nothing", async () => {
    const w = await world();
    const before = w.fake.dump();
    expect(await w.append(call([{ type: "decision.add", text: "x" }]))).toMatchObject({ ok: false, status: 400, code: "invalid" });
    expect(await w.append(call([decisionAdd("Use Postgres")], { baseRevision: 5 }))).toMatchObject({ ok: false, status: 400, code: "invalid", headRevision: 0 });
    // A call cannot name its own origin: `human` is the server's to set.
    expect(await w.append(call([decisionAdd("Use Postgres")], { origin: "human" }))).toMatchObject({ ok: false, code: "invalid", error: "call.origin is not allowed" });
    expect(await w.append({ ...call([{ ...decisionAdd("Use Postgres"), origin: "human" }]) })).toMatchObject({ ok: false, code: "invalid" });
    expect(await w.fake.run(append, { userId: "u2", projectId: w.projectId, call: call([decisionAdd("Use Postgres")]), now: 1 })).toMatchObject({ ok: false, code: "wrong-project" });
    expect(w.fake.dump()).toEqual(before);
  });

  it("keeps an op type it does not know in the log, unapplied, and answers that it is unsupported", async () => {
    const w = await world();
    const result = await w.append(call([{ type: "idea.defer", text: "Maybe a canvas", "odd key": 1 }, decisionAdd("Use Postgres")]));
    expect(result.outcomes).toEqual([{ status: "unsupported" }, { status: "applied", id: "d-1" }]);
    const [unknown] = w.fake.rows("handoffOps");
    expect(unknown).toMatchObject({ type: "idea.defer", origin: "agent", outcome: { status: "unsupported" } });
    expect(JSON.parse(unknown.payload)).toEqual({ type: "idea.defer", text: "Maybe a canvas", "odd key": 1 });
  });

  it("writes only the rows that changed", async () => {
    const w = await world();
    await w.append(call([decisionAdd("Use Postgres"), decisionAdd("Use Redis"), { type: "constraint.add", text: "Keep it small" }, { type: "seal", goal: "Ship v2", nextAction: "Write the spec" }]));
    const before = w.fake.dump();
    await w.append(call([decisionAdd("Use S3 for uploads")], { baseRevision: 1 }));
    const after = w.fake.dump();
    const changed = (table: string) =>
      (after[table] ?? []).filter((row) => JSON.stringify(row) !== JSON.stringify((before[table] ?? []).find((old) => old._id === row._id))).length;
    expect(changed("handoffOps")).toBe(1);
    expect(changed("ledgerItems")).toBe(1);
    expect(changed("workstreams")).toBe(0);
    expect(changed("ledgerDisputes")).toBe(0);
    expect(changed("projectLedger")).toBe(1);
    // The op, the item, the ledger row, and the checkpoint: the part the new item lives in, and `meta`.
    expect(changed("ledgerCheckpoints")).toBe(2);
    expect(w.fake.lastRun.written).toBe(5);
  });

  it("applies an approval only for a capture that is project-owned, active, and pinned as a decision", async () => {
    const w = await world();
    const pinned = await w.fake.seed("objects", { userId: "u1", kind: "note", createdAt: 1, modifiedAt: 1, projectId: w.projectId, content: "Use Postgres", pinnedAsDecision: true });
    const loose = await w.fake.seed("objects", { userId: "u1", kind: "note", createdAt: 1, modifiedAt: 1, projectId: w.projectId });
    const result = await w.append(call([
      decisionAdd("Use Postgres"),
      decisionAdd("Use Redis"),
      { type: "decision.approve", id: "$0", captureRef: pinned },
      { type: "decision.approve", id: "$1", captureRef: loose },
    ]));
    expect(result.outcomes.map((outcome: { status: string }) => outcome.status)).toEqual(["applied", "applied", "applied", "refused"]);
    const state = w.state();
    expect(state.items.find((item) => item.id === "d-1")).toMatchObject({ status: "approved", approvedVia: pinned, origin: "agent" });
    expect(state.items.find((item) => item.id === "d-2")).toMatchObject({ status: "reported", approvedVia: null });
    const stored = w.fake.rows("handoffOps");
    expect(stored[2]).toMatchObject({ verifiedCaptureRef: pinned });
    expect(stored[3].verifiedCaptureRef).toBeUndefined();
    expect(stored.every((row) => row.origin === "agent")).toBe(true);
  });
});

describe("replaying the cache from the log", () => {
  it("rebuilds the folded rows and the stored outcomes when the fold version differs, and trusts nothing it held", async () => {
    const w = await world();
    await w.append(call([decisionAdd("Use Postgres"), { type: "constraint.add", text: "Keep it small" }]));
    const good = w.fake.dump();
    // An older fold wrote the cache: a stale version, a wrong item, an extra item, and a wrong outcome.
    w.fake.edit(w.ledgerRow()._id, { foldVersion: 0, counters: { d: 9, c: 9, t: 9, b: 9 } });
    const [d1] = w.fake.rows("ledgerItems");
    w.fake.edit(d1._id, { text: "Something else", status: "retired" });
    await w.fake.seed("ledgerItems", { userId: "u1", projectId: w.projectId, displayId: "d-99", kind: "decision", text: "Ghost", status: "reported", origin: "agent", sourceRefs: [], supersededBy: [], disputedWith: [], branch: "main", seq: 1, revision: 1 });
    w.fake.edit(w.fake.rows("handoffOps")[0]._id, { outcome: { status: "refused", reason: "old fold" } });

    await w.append(call([decisionAdd("Use Redis")], { baseRevision: 1 }));
    expect(w.ledgerRow()).toMatchObject({ foldVersion: LEDGER_FOLD_VERSION, revision: 2, opSeq: 3, counters: { d: 3, c: 2, t: 1, b: 1 } });
    expect(w.fake.rows("ledgerItems").map((row) => [row.displayId, row.text, row.status])).toEqual([
      ["d-1", "Use Postgres", "reported"],
      ["c-1", "Keep it small", "reported"],
      ["d-2", "Use Redis", "reported"],
    ]);
    expect(w.fake.rows("handoffOps")[0].outcome).toEqual(good.handoffOps[0].outcome);
  });

  it("answers a retry with the outcomes it stored, and rewrites an outcome an older fold stored only on a replay, with the cache rows exactly as they were", async () => {
    const w = await world();
    await w.append(call([decisionAdd("Accounts required in v1")]));
    const supersede = (text: string) => ({ type: "decision.supersede", id: "d-1", text, reason: `Because ${text}` });
    const first = await w.append(call([supersede("Guest checkout only")], { baseRevision: 1, idempotencyKey: "k-a" }));
    const second = await w.append(call([supersede("Accounts later")], { baseRevision: 1, idempotencyKey: "k-b" }));
    expect(first.outcomes[0]).toMatchObject({ status: "applied", id: "d-2" });
    // The second writer is told the claim is contested: this fold answers disputed. A project that saved
    // under the earlier fold holds `applied` here, and no production row is required to match the new answer.
    expect(second.outcomes[0]).toMatchObject({ status: "disputed", subject: "d-1", id: "d-3" });
    const oldAnswer = { status: "applied", id: "d-3" };
    const secondRow = () => w.fake.rows("handoffOps").find((row) => row.revision === 3)!;
    w.fake.edit(secondRow()._id, { outcome: oldAnswer });

    // An identical retry returns what was stored, as it was told then, and writes nothing.
    const before = w.fake.dump();
    const retry = await w.append(call([supersede("Accounts later")], { baseRevision: 1, idempotencyKey: "k-b" }));
    expect(retry).toMatchObject({ ok: true, replay: true, revision: 3 });
    expect(retry.outcomes[0]).toEqual(oldAnswer);
    expect(w.fake.dump()).toEqual(before);

    // A replay of the cache (here: the fold version differs) recomputes every outcome from the log and rewrites
    // the one that differs. The items, the dispute, and the workstreams come out exactly as they were.
    const cache = () => ({ items: w.fake.rows("ledgerItems"), disputes: w.fake.rows("ledgerDisputes"), workstreams: w.fake.rows("workstreams") });
    const cacheBefore = JSON.parse(JSON.stringify(cache()));
    expect(cacheBefore.disputes).toHaveLength(1);
    w.fake.edit(w.ledgerRow()._id, { foldVersion: 0 });
    const replayed = await w.backfill();
    expect(replayed).toMatchObject({ ok: true, replayed: true });
    expect(w.ledgerRow()).toMatchObject({ foldVersion: LEDGER_FOLD_VERSION, revision: 3 });
    expect(secondRow().outcome).toMatchObject({ status: "disputed", subject: "d-1", id: "d-3" });
    expect(JSON.parse(JSON.stringify(cache()))).toEqual(cacheBefore);
  });

  it("repairs a cache that is behind the log, when a backfill finds nothing new to fold", async () => {
    const w = await world();
    await w.append(call([decisionAdd("Use Postgres")]));
    w.fake.edit(w.ledgerRow()._id, { opSeq: 0 });
    const [item] = w.fake.rows("ledgerItems");
    w.fake.edit(item._id, { text: "Wrong" });
    const result = await w.backfill();
    expect(result).toMatchObject({ ok: true, folded: 0, replayed: true });
    expect(w.fake.rows("ledgerItems")[0].text).toBe("Use Postgres");
    expect(w.ledgerRow().opSeq).toBe(1);
  });
});

describe("the log's limits", () => {
  /** Ops `from` to `to` of single-op calls, as the stored rows would hold them. */
  async function fillLog(w: Awaited<ReturnType<typeof world>>, from: number, to: number) {
    for (let at = from; at <= to; at += 1) {
      const row = opRow(
        { seq: at, revision: 1, baseRevision: 0, index: at - 1, op: { type: "decision.add", text: `Decision ${at}: ${"d".repeat(60)}`, reason: "Because it was agreed." }, origin: "agent", branch: "main", repo, at: 1 },
        { idempotencyKey: "seed", contentHash: "seed" }
      );
      await w.fake.seed("handoffOps", { userId: "u1", projectId: w.projectId, ...row });
    }
  }
  async function fullLog(w: Awaited<ReturnType<typeof world>>, count: number) {
    await fillLog(w, 1, count);
    await w.fake.seed("projectLedger", { userId: "u1", projectId: w.projectId, mode: "off", revision: 1, opSeq: count, counters: { d: count + 1, c: 1, t: 1, b: 1 }, foldVersion: 1, updatedAt: 1 });
  }

  it("takes one more call at the cap minus one, well inside what one transaction may read and write", async () => {
    const w = await world();
    await fullLog(w, LEDGER_MAX_LOG_ENTRIES - 1);
    const result = await w.append(call([decisionAdd("The last one the log holds")], { baseRevision: 1 }));
    expect(result).toMatchObject({ ok: true, revision: 2 });
    const used = w.fake.lastRun;
    // Reading the log (and the cache the first fold has to write) stays a fraction of each limit.
    expect(used.scanned).toBeLessThan(CONVEX_LIMITS.documentsScanned / 2);
    expect(used.bytesRead).toBeLessThan(CONVEX_LIMITS.bytesRead / 4);
    // This is a replay (the seeded ledger row was folded by another version and has no checkpoint), the
    // worst case: every cache row, a checkpoint of about 80 parts, and an outcome for each of the
    // 3,999 seeded ops, which carry none. About 8,100 documents, half of what a transaction may write.
    expect(used.written).toBeLessThan(CONVEX_LIMITS.documentsWritten * 0.6);
  }, 60_000);

  it("refuses a call that would pass the cap by name, and writes nothing", async () => {
    const w = await world();
    await fullLog(w, LEDGER_MAX_LOG_ENTRIES);
    const before = w.fake.dump();
    const result = await w.append(call([decisionAdd("One too many")], { baseRevision: 1 }));
    expect(result).toMatchObject({ ok: false, status: 409, code: "ledger-full" });
    expect(result.error).toContain("Nothing was trimmed");
    expect(w.fake.dump()).toEqual(before);
  }, 60_000);

  it("still answers an identical retry once the log is full, and refuses a new call by name", async () => {
    const w = await world();
    const first = await w.append(call([decisionAdd("Use Postgres")], { idempotencyKey: "k-1" }));
    await fillLog(w, 2, LEDGER_MAX_LOG_ENTRIES);
    expect(await w.append(call([decisionAdd("Use Postgres")], { idempotencyKey: "k-1" }))).toEqual({ ...first, replay: true });
    expect(await w.append(call([decisionAdd("Another")], { idempotencyKey: "k-2", baseRevision: 1 }))).toMatchObject({ ok: false, code: "ledger-full" });
  }, 60_000);

  it("refuses a log with a gap or a payload it cannot read, instead of folding a guess", async () => {
    const w = await world();
    await w.append(call([decisionAdd("Use Postgres")]));
    const [row] = w.fake.rows("handoffOps");
    // A replay is what reads the whole log, so the cache is marked as folded by another version.
    w.fake.edit(w.ledgerRow()._id, { foldVersion: 0 });
    w.fake.edit(row._id, { payload: "{not json" });
    expect(await w.append(call([decisionAdd("Use Redis")], { baseRevision: 1 }))).toMatchObject({ ok: false, status: 409, code: "corrupt-log" });
    w.fake.edit(row._id, { payload: JSON.stringify({ type: "decision.add", text: "Use Postgres", reason: "r" }), seq: 3 });
    expect(await w.append(call([decisionAdd("Use Redis")], { baseRevision: 1 }))).toMatchObject({ ok: false, code: "corrupt-log" });
  });
});

// ---- Saved v1 revisions: the shadow follow-up and the backfill -----------------------------------

/** The recorded shape of a switch: a decision replaced twice, constraints that grow, an evidence item, and lists that move. */
function chain(): HandoffProposalV1[] {
  const first = proposal({
    constraints: ["No new payment provider"],
    unverified: ["Tests not run"],
  });
  const second = proposal({
    constraints: ["No new payment provider", "Keep the CLI offline"],
    decisions: [{ decision: "Require accounts", reason: "Claude changed the plan", status: "reported", sourceRefs: ["claude-session"], supersedes: "Keep guest checkout" }],
    completed: ["Cart totals"],
    unverified: ["Account flow remains unimplemented"],
    nextAction: "Build the account flow",
    sources: [{ ref: "claude-session", kind: "agent_report" }],
  });
  const third = proposal({
    constraints: ["No new payment provider", "Keep the CLI offline"],
    decisions: [{ decision: "Offer accounts and keep guest checkout behind a flag", reason: "Both groups need it", sourceRefs: ["codex-session"], supersedes: "Require accounts" }],
    completed: ["Cart totals"],
    unverified: ["Account flow remains unimplemented", "Flag rollout"],
    blockers: ["CI is red"],
    nextAction: "Fix the failing test",
    evidence: [{ command: "npm test", exitCode: 1, tree: TREE, capturedBy: "agent", capturedAt: 90 }],
  });
  const fourth = proposal({
    constraints: ["No new payment provider", "Keep the CLI offline"],
    decisions: third.decisions,
    completed: ["Cart totals", "Account flow remains unimplemented"],
    unverified: ["Flag rollout"],
    blockers: [],
    nextAction: "Open the PR",
    evidence: [{ command: "npm test", exitCode: 0, tree: "b".repeat(40), capturedBy: "agent", capturedAt: 120 }],
  });
  return [first, second, third, fourth];
}

/** What a reader sees of a snapshot, with lists as sets: the window is ordered by recency, a snapshot is not. */
function viewOf(p: HandoffProposalV1) {
  const lines = (list: string[]) => list.map((item) => item.toLowerCase()).sort();
  return {
    goal: p.goal,
    nextAction: p.nextAction,
    constraints: lines(p.constraints),
    completed: lines(p.completed),
    unverified: lines(p.unverified),
    blockers: lines(p.blockers),
    decisions: p.decisions
      .map((item) => ({ decision: item.decision, reason: item.reason, status: item.status ?? "reported", supersedes: item.supersedes ?? null }))
      .sort((a, b) => (a.decision < b.decision ? -1 : 1)),
    evidence: (p.evidence ?? []).map((item) => [item.command, item.exitCode, item.tree, item.capturedAt]).sort(),
  };
}

const windowOf = (w: Awaited<ReturnType<typeof world>>, branch = "main") =>
  buildV1Window({ state: w.state(), repo: { ...repo, branch } }).proposal;

const strip = (value: Record<string, unknown>) => {
  const { handoffId: _h, eventId: _e, matchedProjectId: _m, ...rest } = value;
  return rest;
};

describe("mode off: a v1 save is as it was", () => {
  it("schedules nothing and writes no ledger rows, with no row and with a row set to off", async () => {
    const w = await world();
    const first = await w.save(chain()[0]);
    expect(first).toMatchObject({ ok: true, code: "saved", revision: 1 });
    await w.setMode("off");
    expect(await w.save(chain()[1])).toMatchObject({ ok: true, revision: 2 });
    expect(w.fake.scheduled).toEqual([]);
    for (const table of ["handoffOps", "ledgerItems", "workstreams", "ledgerDisputes", "ledgerShadowChecks"]) expect(w.fake.rows(table)).toEqual([]);
    expect(w.ledgerRow()).toMatchObject({ mode: "off", revision: 0, opSeq: 0 });
  });

  it("adds one indexed read of the ledger row to the save, and touches no other ledger table", async () => {
    const w = await world();
    const tables: string[] = [];
    const realQuery = w.fake.db.query;
    w.fake.db.query = (table: string) => {
      tables.push(table);
      return realQuery(table);
    };
    await w.save(chain()[0]);
    // The reads a v1 save made before this slice (the head, the idempotency key), the ledger row, and the
    // decisions a person pinned since the last save. Nothing else.
    expect(tables).toEqual(["handoffs", "handoffs", "projectLedger", "objects"]);
    expect(w.fake.lastRun.calls).toBe(5);
  });
});

describe("mode shadow: the follow-up after a v1 save", () => {
  it("leaves the save exactly as it was, and schedules one follow-up that the save does not wait for", async () => {
    const off = await world();
    const plain = await off.save(chain()[0]);
    const shadow = await world();
    await shadow.setMode("shadow");
    const saved = await shadow.save(chain()[0]);
    expect(strip(saved)).toEqual(strip(plain));
    // The same documents were written to the v1 tables.
    const v1 = (w: typeof shadow) => ["handoffs", "agentEvents"].map((table) => w.fake.rows(table).map(({ _id, _creationTime, projectId, eventId, ...row }) => row));
    expect(v1(shadow)).toEqual(v1(off));
    expect(shadow.fake.scheduled).toEqual([{ name: "ledger:shadowFollowUp", args: { userId: "u1", projectId: shadow.projectId, revision: 1 }, delayMs: 0 }]);
    expect(shadow.fake.rows("handoffOps")).toEqual([]);
  });

  it("writes the ops and a zero diff for a clean save", async () => {
    const w = await world();
    await w.setMode("shadow");
    await w.save(chain()[0]);
    const ran = await w.drain();
    expect(ran).toHaveLength(1);
    expect(ran[0].result).toMatchObject({ ok: true, folded: 1, fromRevision: 0, toRevision: 1, clean: 1, differs: 0, more: false });
    expect(w.fake.rows("handoffOps").map((row) => [row.type, row.revision, row.baseRevision, row.origin, row.actor.agent])).toEqual([
      ["decision.add", 1, 0, "agent", "codex"],
      ["constraint.add", 1, 0, "agent", "codex"],
      ["seal", 1, 0, "agent", "codex"],
      ["task.upsert", 1, 0, "agent", "codex"],
    ]);
    expect(w.checks()).toMatchObject([{ revision: 1, result: "clean", diffs: [], diffCount: 0, expected: [], expectedCount: 0, attempts: 1, opCount: 4 }]);
    expect(w.ledgerRow()).toMatchObject({ mode: "shadow", revision: 1, opSeq: 4 });
    expect(viewOf(windowOf(w))).toEqual(viewOf(chain()[0]));
  });

  it("follows every save, keeps the ledger's revision equal to the saved one, and keeps its mode", async () => {
    const w = await world();
    await w.setMode("shadow");
    for (const next of chain()) {
      await w.save(next);
      await w.drain();
    }
    expect(w.checks().map((check) => [check.revision, check.result])).toEqual([[1, "clean"], [2, "clean"], [3, "clean"], [4, "clean"]]);
    expect(w.ledgerRow()).toMatchObject({ mode: "shadow", revision: 4 });
    expect(viewOf(windowOf(w))).toEqual(viewOf(chain()[3]));
    const state = w.state();
    expect(state.items.map((item) => [item.id, item.status, item.supersededBy])).toEqual([
      ["d-1", "retired", ["d-2"]],
      ["c-1", "reported", []],
      ["d-2", "retired", ["d-3"]],
      ["c-2", "reported", []],
      ["d-3", "reported", []],
    ]);
  });

  // Slice 4b: `on` is no longer `shadow`. A save folds itself in its own transaction, so nothing follows it;
  // the saves, the resumes, and the guards of the mode are in ledgerOn.test.ts.
  it("does not treat mode on as shadow: the save folds itself and schedules no follow-up", async () => {
    const w = await world();
    await w.setMode("on");
    expect(await w.save(chain()[0])).toMatchObject({ ok: true, revision: 1 });
    expect(w.fake.scheduled).toEqual([]);
    expect(w.checks()).toEqual([]);
    expect(w.ledgerRow()).toMatchObject({ mode: "on", revision: 1 });
    expect(w.fake.rows("handoffOps").length).toBeGreaterThan(0);
  });

  it("does nothing when the mode went back to off before the follow-up ran", async () => {
    const w = await world();
    await w.setMode("shadow");
    await w.save(chain()[0]);
    await w.setMode("off");
    const [ran] = await w.drain();
    expect(ran.result).toEqual({ ok: true, skipped: "off" });
    expect(w.fake.rows("handoffOps")).toEqual([]);
    expect(w.checks()).toEqual([]);
  });

  it("catches up from the first saved revision when the mode is set after saves exist", async () => {
    const w = await world();
    await w.save(chain()[0]);
    await w.save(chain()[1]);
    await w.setMode("shadow");
    await w.save(chain()[2]);
    await w.drain();
    expect(w.checks().map((check) => [check.revision, check.result])).toEqual([[1, "clean"], [2, "clean"], [3, "clean"]]);
    expect(viewOf(windowOf(w))).toEqual(viewOf(chain()[2]));
  });

  it("changes nothing when a second follow-up runs for a save that is already folded", async () => {
    const w = await world();
    await w.setMode("shadow");
    await w.save(chain()[0]);
    await w.drain();
    const before = w.fake.dump();
    const again = await w.fake.run(followUp, { userId: "u1", projectId: w.projectId, revision: 1, now: 777 });
    expect(again).toMatchObject({ ok: true, code: "up-to-date", folded: 0 });
    expect(w.fake.dump()).toEqual(before);
    expect(w.fake.lastRun.written).toBe(0);
  });

  it("ignores a packet handoff from before revisions, and folds the structured ones", async () => {
    const w = await world();
    await w.fake.seed("handoffs", { userId: "u1", projectId: w.projectId, generatedAt: 5, targetTool: "Manual", packetContent: "old", sourceCaptures: [], requestedTask: "old", status: "used" });
    await w.save(chain()[0]);
    expect(await w.backfill()).toMatchObject({ ok: true, folded: 1, toRevision: 1, clean: 1 });
  });
});

describe("the mode", () => {
  it("is set by an internal mutation, starts a project's row empty, and keeps what the row holds", async () => {
    const w = await world();
    expect(await w.setMode("shadow")).toEqual({ ok: true, mode: "shadow", previous: "off" });
    expect(w.ledgerRow()).toMatchObject({ mode: "shadow", revision: 0, opSeq: 0, counters: { d: 1, c: 1, t: 1, b: 1 }, foldVersion: LEDGER_FOLD_VERSION, updatedAt: 50 });
    // Slice 4b: `on` is refused unless the ledger is at the revision of the newest saved handoff (the guards are in ledgerOn.test.ts).
    await w.save(chain()[0]);
    await w.drain();
    const on = await w.setMode("on");
    expect(on).toMatchObject({ ok: true, mode: "on", previous: "shadow" });
    expect(Object.keys(on).sort()).toEqual(["mode", "note", "ok", "previous"]);
    expect(w.fake.rows("projectLedger")).toHaveLength(1);
    expect(w.ledgerRow()).toMatchObject({ mode: "on", revision: 1, opSeq: 4 });
    expect(await w.setMode("off")).toMatchObject({ previous: "on" });
  });

  it("refuses a project that is not the user's and a mode that is not one", async () => {
    const w = await world();
    expect(await w.fake.run(mode, { userId: "u2", projectId: w.projectId, mode: "shadow" })).toEqual({ ok: false, error: "project-not-found" });
    expect(w.fake.rows("projectLedger")).toEqual([]);
    // A value the code does not know reads as off, whatever wrote it.
    await w.setMode("shadow");
    w.fake.edit(w.ledgerRow()._id, { mode: "turbo" });
    await w.save(chain()[0]);
    expect(w.fake.scheduled).toEqual([]);
  });
});

describe("a follow-up that fails", () => {
  it("is recorded, and the v1 save before and after it is unaffected", async () => {
    const w = await world();
    await w.setMode("shadow");
    await w.save(chain()[0]);
    await w.drain();
    // The ledger's log is damaged, and the cache is marked as folded by another version, so the next
    // follow-up has to replay it. The next v1 save does not notice.
    w.fake.edit(w.fake.rows("handoffOps")[0]._id, { payload: "{not json" });
    w.fake.edit(w.ledgerRow()._id, { foldVersion: LEDGER_FOLD_VERSION - 1 });
    const saved = await w.save(chain()[1]);
    expect(saved).toMatchObject({ ok: true, code: "saved", revision: 2 });
    const [ran] = await w.drain();
    const failed = ran.result as { stuck: { error: string } };
    expect(failed).toMatchObject({ ok: false, folded: 0, stuck: { revision: 2 } });
    expect(failed.stuck.error).toContain("log row 1 holds a payload that is not JSON");
    expect(w.checks()[1]).toMatchObject({ revision: 2, result: "failed", attempts: 1, opCount: 0 });
    expect(w.checks()[1].error).toContain("not JSON");
    expect(w.fake.rows("handoffs")).toHaveLength(2);
    expect(w.ledgerRow()).toMatchObject({ revision: 1 });

    // Mended, the next sync retries revision 2 and folds the revisions after it too.
    w.fake.edit(w.fake.rows("handoffOps")[0]._id, { payload: JSON.stringify({ type: "decision.add", text: "Keep guest checkout", reason: "User said so", sourceRefs: ["codex-session"] }) });
    await w.save(chain()[2]);
    const [retry] = await w.drain();
    expect(retry.result).toMatchObject({ ok: true, folded: 2, fromRevision: 1, toRevision: 3 });
    expect(w.checks().map((check) => [check.revision, check.result, check.attempts])).toEqual([[1, "clean", 1], [2, "clean", 2], [3, "clean", 1]]);
    expect(viewOf(windowOf(w))).toEqual(viewOf(chain()[2]));
  });

  it("is recorded as the only write when planning throws, whatever the cause", async () => {
    const w = await world();
    await w.setMode("shadow");
    await w.save(chain()[0]);
    const realQuery = w.fake.db.query;
    w.fake.db.query = (table: string) => {
      if (table === "handoffOps") throw new Error("boom");
      return realQuery(table);
    };
    const [ran] = await w.drain();
    w.fake.db.query = realQuery;
    expect(ran.result).toMatchObject({ ok: false, stuck: { revision: 1, error: "boom" } });
    expect(w.checks()).toMatchObject([{ revision: 1, result: "failed", error: "boom", attempts: 1 }]);
    expect(w.fake.rows("handoffOps")).toEqual([]);
    expect(w.fake.rows("handoffs")).toHaveLength(1);
  });

  it("never fails the save when the ledger cannot be read or the follow-up cannot be scheduled", async () => {
    for (const break_ of ["scheduler", "ledger read"]) {
      const w = await world();
      await w.setMode("shadow");
      const realQuery = w.fake.db.query;
      const run = (revision: number, next: HandoffProposalV1) =>
        w.fake.run(
          (ctx, args) => {
            const broken = break_ === "scheduler"
              ? { ...ctx, scheduler: { runAfter: async () => { throw new Error("no scheduler"); } } }
              : { ...ctx, db: { ...ctx.db, query: (table: string) => { if (table === "projectLedger") throw new Error("ledger unreachable"); return realQuery(table); } } };
            return commit(broken, args);
          },
          { userId: "u1", projectId: w.projectId, expectedBaseRevision: revision - 1, idempotencyKey: `k-${revision}`, proposal: next, source: "codex", title: "t", body: "b", repo: "litterthanlit/hypher", now: 100 + revision }
        );
      const logged = console.error;
      console.error = () => {};
      try {
        expect(await run(1, chain()[0])).toMatchObject({ ok: true, code: "saved", revision: 1 });
        expect(await run(2, chain()[1])).toMatchObject({ ok: true, code: "saved", revision: 2 });
      } finally {
        console.error = logged;
      }
      expect(w.fake.rows("handoffs")).toHaveLength(2);
      expect(w.fake.scheduled).toEqual([]);
    }
  });

  it("stops at a revision the ledger's checks refuse, says why, and folds it once the cause is gone", async () => {
    const w = await world();
    await w.save(chain()[0]);
    // Revisions saved before a length cap existed: the strict parser would refuse them, and so do the ledger's checks.
    const [r1] = w.fake.rows("handoffs");
    const { _id: _i, _creationTime: _c, ...base } = r1;
    const legacy = (revision: number, nextAction: string) =>
      w.fake.seed("handoffs", { ...base, revision, idempotencyKey: `legacy-${revision}`, proposal: proposal({ constraints: ["c".repeat(300)], nextAction }) });
    const second = await legacy(2, "Next");
    const third = await legacy(3, "Later");

    const stopped = await w.backfill();
    expect(stopped).toMatchObject({ ok: false, folded: 1, toRevision: 1, more: false, stuck: { revision: 2 } });
    expect(stopped.stuck.error).toContain("ops: ops[0].text is too long");
    expect(w.checks().map((check) => [check.revision, check.result])).toEqual([[1, "clean"], [2, "failed"]]);
    expect(w.ledgerRow().revision).toBe(1);
    // Nothing after the stuck revision was folded: skipping it would make every later fold wrong.
    expect(w.fake.rows("handoffOps").every((row) => row.revision === 1)).toBe(true);

    w.fake.edit(second, { proposal: proposal({ constraints: ["c".repeat(100)], nextAction: "Next" }) });
    w.fake.edit(third, { proposal: proposal({ constraints: ["c".repeat(100)], nextAction: "Later" }) });
    expect(await w.backfill()).toMatchObject({ ok: true, folded: 2, fromRevision: 1, toRevision: 3 });
    expect(w.checks().map((check) => [check.revision, check.result, check.attempts])).toEqual([[1, "clean", 1], [2, "clean", 2], [3, "clean", 1]]);
  });

  it("stops at a missing revision instead of folding the ones after it", async () => {
    const w = await world();
    await w.save(chain()[0]);
    const [r1] = w.fake.rows("handoffs");
    const { _id: _i, _creationTime: _c, ...base } = r1;
    await w.fake.seed("handoffs", { ...base, revision: 3, idempotencyKey: "gap-3", proposal: chain()[1] });
    expect(await w.backfill()).toMatchObject({ ok: false, folded: 1, stuck: { revision: 3, error: "revision 2 is missing; the next saved one is 3" } });
  });
});

describe("backfill (row 12)", () => {
  it("folds a recorded-shape chain: the ledger's v1 window equals the last snapshot and every diff is zero", async () => {
    const w = await world();
    for (const next of chain()) expect(await w.save(next)).toMatchObject({ ok: true });
    const savedBefore = w.fake.rows("handoffs");
    expect(w.fake.rows("handoffOps")).toEqual([]);

    const result = await w.backfill();
    expect(result).toMatchObject({ ok: true, folded: 4, fromRevision: 0, toRevision: 4, clean: 4, differs: 0, more: false });
    expect(w.checks().map((check) => [check.revision, check.result, check.diffCount, check.expectedCount])).toEqual([[1, "clean", 0, 0], [2, "clean", 0, 0], [3, "clean", 0, 0], [4, "clean", 0, 0]]);

    // The same check, made here and not by the code under test: the window holds the last snapshot.
    expect(viewOf(windowOf(w))).toEqual(viewOf(chain()[3]));
    const state = w.state();
    expect(state.items.filter((item) => item.kind === "decision").map((item) => [item.id, item.text, item.status, item.supersedes])).toEqual([
      ["d-1", "Keep guest checkout", "retired", null],
      ["d-2", "Require accounts", "retired", "d-1"],
      ["d-3", "Offer accounts and keep guest checkout behind a flag", "reported", "d-2"],
    ]);
    expect(state.items.filter((item) => item.kind === "constraint").map((item) => item.text)).toEqual(["No new payment provider", "Keep the CLI offline"]);
    expect(state.workstreams[0]).toMatchObject({ branch: "main", evidence: [{ command: "npm test", exitCode: 0 }] });
    // The ledger folded each revision as one call, so its revision is the saved one.
    expect(w.ledgerRow()).toMatchObject({ revision: 4, mode: "off" });
    expect(new Set(w.fake.rows("handoffOps").map((row) => row.origin))).toEqual(new Set(["agent"]));
    // The v1 rows were only read.
    expect(w.fake.rows("handoffs")).toEqual(savedBefore);
  });

  it("changes nothing when run a second time", async () => {
    const w = await world();
    for (const next of chain()) await w.save(next);
    await w.backfill();
    const before = w.fake.dump();
    const again = await w.backfill();
    expect(again).toMatchObject({ ok: true, code: "up-to-date", folded: 0, fromRevision: 4, toRevision: 4, more: false });
    expect(w.fake.dump()).toEqual(before);
    expect(w.fake.lastRun.written).toBe(0);
  });

  it("works in batches, scheduling itself until the project is caught up", async () => {
    const w = await world();
    for (const next of chain()) await w.save(next);
    const first = await w.backfill({ maxRows: 3 });
    expect(first).toMatchObject({ ok: true, folded: 3, toRevision: 3, more: true });
    expect(w.fake.scheduled).toEqual([{ name: "ledger:backfillProject", args: { userId: "u1", projectId: w.projectId, maxRows: 3 }, delayMs: 0 }]);
    const ran = await w.drain();
    expect(ran.map((item) => (item.result as { folded: number }).folded)).toEqual([1]);
    expect(w.ledgerRow().revision).toBe(4);
    expect(viewOf(windowOf(w))).toEqual(viewOf(chain()[3]));
    expect(w.fake.scheduled).toEqual([]);
  });

  it("leaves a project in the mode it had, and gives one with no row a row in off", async () => {
    const none = await world();
    await none.save(chain()[0]);
    await none.backfill();
    expect(none.ledgerRow()).toMatchObject({ mode: "off", revision: 1 });
    const shadow = await world();
    await shadow.setMode("shadow");
    await shadow.save(chain()[0]);
    shadow.fake.scheduled.length = 0;
    await shadow.backfill();
    expect(shadow.ledgerRow()).toMatchObject({ mode: "shadow", revision: 1 });
  });

  it("reads a row the strict parser would refuse, as an older save could have left it", async () => {
    const w = await world();
    await w.save(chain()[0]);
    const [stored] = w.fake.rows("handoffs");
    // No sources at all: refused for new saves, readable when it was stored.
    w.fake.edit(stored._id, { proposal: { ...stored.proposal, sources: [], decisions: [{ decision: "Keep guest checkout", reason: "User said so" }] } });
    expect(await w.backfill()).toMatchObject({ ok: true, folded: 1, clean: 1 });
    expect(viewOf(windowOf(w)).decisions).toMatchObject([{ decision: "Keep guest checkout" }]);
  });

  it("stops at a row it cannot read, keeps what came before it, and says where", async () => {
    const w = await world();
    for (const next of chain().slice(0, 3)) await w.save(next);
    const [, second] = w.fake.rows("handoffs").sort((a, b) => a.revision - b.revision);
    w.fake.edit(second._id, { proposal: { schemaVersion: 1, goal: 42 } });
    const result = await w.backfill();
    expect(result).toMatchObject({ ok: false, folded: 1, toRevision: 1, stuck: { revision: 2 } });
    expect(result.stuck.error).toContain("cannot be read");
    expect(w.checks().map((check) => [check.revision, check.result])).toEqual([[1, "clean"], [2, "failed"]]);
  });
});

describe("approvals in the backfill", () => {
  const approvedSave = (captureIds: string[]) => proposal({
    decisions: [{ decision: "Use Postgres", reason: "Team knows it", status: "approved", sourceRefs: captureIds.map((_, at) => `pin-${at}`) }],
    sources: captureIds.map((sourceId, at) => ({ ref: `pin-${at}`, kind: "capture" as const, sourceId })),
  });
  const capture = (w: Awaited<ReturnType<typeof world>>, over: Record<string, unknown> = {}) =>
    w.fake.seed("objects", { userId: "u1", kind: "note", createdAt: 1, modifiedAt: 1, projectId: w.projectId, content: "Use Postgres", pinnedAsDecision: true, captureType: "decision", ...over });

  it("approves a decision that cites a capture pinned as a decision, as an agent's op with the verified capture", async () => {
    const w = await world();
    const pin = await capture(w);
    expect(await w.save(approvedSave([pin]))).toMatchObject({ ok: true });
    await w.backfill();
    expect(w.state().items[0]).toMatchObject({ text: "Use Postgres", status: "approved", approvedVia: pin, origin: "agent" });
    expect(w.fake.rows("handoffOps").find((row) => row.type === "decision.approve")).toMatchObject({ verifiedCaptureRef: pin, origin: "agent", outcome: { status: "applied" } });
    expect(w.checks()).toMatchObject([{ result: "clean", diffCount: 0, expectedCount: 0 }]);
    expect(viewOf(windowOf(w))).toEqual(viewOf(approvedSave([pin])));
  });

  it("brings in an approved decision whose capture is no longer pinned as an agent report", async () => {
    const w = await world();
    const pin = await capture(w);
    expect(await w.save(approvedSave([pin]))).toMatchObject({ ok: true });
    w.fake.edit(pin, { pinnedAsDecision: false });
    await w.backfill();
    expect(w.state().items[0]).toMatchObject({ text: "Use Postgres", status: "reported", approvedVia: null, origin: "agent", sourceRefs: [pin] });
    const approve = w.fake.rows("handoffOps").find((row) => row.type === "decision.approve");
    expect(approve).toBeUndefined();
    // It is a difference the design chose, said out loud, and not a failure.
    expect(w.checks()).toMatchObject([{ result: "clean", diffCount: 0, expectedCount: 1 }]);
    expect(w.checks()[0].expected[0]).toContain("approval not verified");
    expect(windowOf(w).decisions[0].status).toBeUndefined();
  });

  it("brings in an approved decision with no stored capture at all as an agent report", async () => {
    const w = await world();
    await w.save(chain()[0]);
    // Approved with only an agent report behind it: new saves refuse this, an older row can hold it.
    const [stored] = w.fake.rows("handoffs");
    w.fake.edit(stored._id, { proposal: { ...stored.proposal, decisions: [{ decision: "Keep guest checkout", reason: "User said so", status: "approved", sourceRefs: ["codex-session"] }] } });
    await w.backfill();
    expect(w.state().items[0]).toMatchObject({ text: "Keep guest checkout", status: "reported", approvedVia: null, origin: "agent", sourceRefs: ["codex-session"] });
    expect(w.checks()).toMatchObject([{ result: "clean", expectedCount: 1 }]);
  });

  it("approves through the capture that is pinned when a decision cites two", async () => {
    const w = await world();
    const loose = await capture(w, { pinnedAsDecision: false });
    const pin = await capture(w);
    expect(await w.save(approvedSave([loose, pin]))).toMatchObject({ ok: true });
    await w.backfill();
    expect(w.state().items[0]).toMatchObject({ status: "approved", approvedVia: pin });
    expect(w.checks()).toMatchObject([{ result: "clean", diffCount: 0, expectedCount: 0 }]);
  });
});

describe("the pin check agrees with the one a v1 save makes", () => {
  const variants: Array<[string, (w: Awaited<ReturnType<typeof world>>) => Record<string, unknown> | string]> = [
    ["pinned in this project", () => ({})],
    ["not pinned", () => ({ pinnedAsDecision: false })],
    ["archived", () => ({ captureStatus: "archived" })],
    ["stale", () => ({ stale: true })],
    ["kept out of packets", () => ({ excludeFromPackets: true })],
    ["in another project", () => ({ projectId: "objects:9999" })],
    ["confirmed into this project", (w) => ({ projectId: "objects:9999", confirmedProjectId: w.projectId })],
    ["another user's", () => ({ userId: "u2" })],
    ["a project row", () => ({ kind: "project" })],
    ["not an id", () => "not-an-id"],
  ];
  it.each(variants)("%s", async (_name, make) => {
    const w = await world();
    const made = make(w);
    const id = typeof made === "string"
      ? made
      : await w.fake.seed("objects", { userId: "u1", kind: "note", createdAt: 1, modifiedAt: 1, projectId: w.projectId, content: "Use Postgres", pinnedAsDecision: true, captureType: "decision", ...made });
    const saved = await w.save(proposal({
      decisions: [{ decision: "Use Postgres", reason: "Team knows it", status: "approved", sourceRefs: ["pin"] }],
      sources: [{ ref: "pin", kind: "capture", sourceId: id }],
    }));
    const { verifyPinnedCaptures } = await import("./lib/ledgerEngine");
    const verified = await verifyPinnedCaptures(w.fake.ctx, "u1", w.projectId as any, [id]);
    expect(verified.has(id)).toBe(saved.ok === true);
  });
});

describe("what a person reads", () => {
  it("reports the mode, how far behind the ledger is, and the latest checks", async () => {
    const w = await world();
    await w.save(chain()[0]);
    await w.save(chain()[1]);
    expect(await w.status()).toMatchObject({ mode: "off", hasRow: false, revision: 0, headRevision: 2, behindBy: 2, checked: 0 });
    await w.setMode("shadow");
    await w.backfill();
    expect(await w.status()).toMatchObject({
      mode: "shadow", hasRow: true, revision: 2, opSeq: w.fake.rows("handoffOps").length, foldVersion: LEDGER_FOLD_VERSION, codeFoldVersion: LEDGER_FOLD_VERSION, headRevision: 2, behindBy: 0,
      checked: 2, clean: 2, differs: 0, failed: 0,
      latest: [{ revision: 2, result: "clean", diffCount: 0 }, { revision: 1, result: "clean", diffCount: 0 }],
    });
  });
});

describe("a long chain stays inside what one transaction may do", () => {
  it("folds sixty saved revisions in batches, each inside the limits, to a window equal to the last snapshot", async () => {
    const w = await world();
    let decisions: HandoffProposalV1["decisions"] = [];
    let current = chain()[0];
    for (let at = 1; at <= 60; at += 1) {
      if (decisions.length < 8) {
        decisions = [...decisions, { decision: `Decision ${at}`, reason: "Because", sourceRefs: ["codex-session"] }];
      } else {
        // v1 keeps eight: the oldest is replaced by name.
        const [oldest, ...rest] = decisions;
        decisions = [...rest, { decision: `Decision ${at}`, reason: "Because", sourceRefs: ["codex-session"], supersedes: oldest.decision }];
      }
      current = {
        ...chain()[0],
        decisions,
        unverified: [`Task ${at}`],
        completed: at > 1 ? [`Task ${at - 1}`] : [],
        nextAction: `Next ${at}`,
      };
      expect(await w.save(current), `save ${at}`).toMatchObject({ ok: true });
    }
    const first = await w.backfill();
    expect(first).toMatchObject({ ok: true, folded: 20, more: true });
    const batches = [w.fake.lastRun];
    for (const ran of await w.drain()) {
      expect(ran.result).toMatchObject({ ok: true });
      batches.push(w.fake.lastRun);
    }
    expect(w.ledgerRow().revision).toBe(60);
    expect(w.checks()).toHaveLength(60);
    expect(w.checks().every((check) => check.result === "clean")).toBe(true);
    expect(viewOf(windowOf(w))).toEqual(viewOf(current));
    expect(w.fake.rows("ledgerItems").filter((item) => item.status === "retired")).toHaveLength(52);
    for (const used of batches) {
      expect(used.scanned).toBeLessThan(CONVEX_LIMITS.documentsScanned / 4);
      expect(used.written).toBeLessThan(CONVEX_LIMITS.documentsWritten / 4);
    }
  }, 60_000);
});
