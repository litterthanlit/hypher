/**
 * The checkpointed fold and the pruning of shadow checks (M2 slice 4a), through the ledger's handlers on
 * the in-memory Convex in shared/ledgerFakeConvex.ts. What is proved here: a call continues from the
 * stored checkpoint and reads rows in proportion to the ops it adds, not to the log; it ends in exactly
 * the rows a full replay from the log ends in; a replay happens when the fold version changed or the
 * cache is found inconsistent, and not otherwise; and a state or a log past a limit is refused by name.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendCall, backfillProject, setMode, shadowFollowUp, status } from "./ledger";
import { commitForUser } from "./structuredHandoffs";
import { CHECKPOINT_META_KEY, checkpointRows } from "../shared/ledgerCheckpoint";
import { foldLedgerFrom, LEDGER_FOLD_VERSION } from "../shared/ledgerFold";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { cacheRows, entryOfRow, LEDGER_MAX_LOG_ENTRIES, LEDGER_SHADOW_CHECKS_KEPT, LEDGER_SHADOW_PRUNE_BATCH, opRow, type OpRow } from "../shared/ledgerStore";
import { canonicalJson, type HandoffProposalV1 } from "../shared/structuredHandoff";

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
const LEDGER_TABLES = ["handoffOps", "ledgerItems", "workstreams", "ledgerDisputes", "ledgerCheckpoints", "projectLedger"];

async function world() {
  const fake = new FakeConvex();
  const projectId = await fake.seed("objects", { userId: "u1", kind: "project", createdAt: 1, modifiedAt: 1, name: "Hypher", githubRepo: "litterthanlit/hypher" });
  let head = 0;
  let clock = 100;
  let appended = 0;
  const w = {
    fake,
    projectId,
    append: (call: unknown) => fake.run(append, { userId: "u1", projectId, call, now: 500 }),
    /** One more call of a few ops, rebased from the head, the way a v2 caller would send it. */
    async grow(calls: number) {
      for (let n = 0; n < calls; n += 1) {
        appended += 1;
        const i = appended;
        const ops: unknown[] = [
          { type: "decision.add", text: `Decision ${i}`, reason: "Because it was agreed." },
          { type: "task.upsert", text: `Task ${i}`, status: "open" },
        ];
        if (i % 3 === 0) ops.push({ type: "seal", nextAction: `Next ${i}`, ...(i % 9 === 0 ? { goal: `Goal ${i}` } : {}) });
        if (i % 4 === 0) ops.push({ type: "constraint.add", text: `Constraint ${i}` });
        if (i % 5 === 0) ops.push({ type: "decision.retire", id: `d-${i - 4}`, reason: "Done." });
        if (i % 7 === 0) ops.push({ type: "decision.amend", id: `d-${i - 1}`, reason: `Better reason ${i}` });
        const result = await w.append({ baseRevision: head, repo, ops });
        if (!result.ok) throw new Error(`call ${i} refused: ${result.error}`);
        head = result.revision;
      }
    },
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
    backfill: (extra: Record<string, unknown> = {}) => fake.run(backfill, { userId: "u1", projectId, now: 900, ...extra }),
    drain: () => fake.drain(handlers),
    status: () => fake.run(showStatus as Handler, { userId: "u1", projectId, checks: 5 }),
    ledgerRow: () => fake.rows("projectLedger")[0],
    checks: () => fake.rows("ledgerShadowChecks").sort((a, b) => a.revision - b.revision),
    log() {
      return fake.rows("handoffOps").sort((a, b) => a.seq - b.seq).map((row) => {
        const read = entryOfRow(row as unknown as OpRow);
        if (!read.ok) throw new Error(read.error);
        return read.entry;
      });
    },
    /** The ledger the log folds to, from nothing. */
    fold() {
      return foldLedgerFrom(null, w.log());
    },
    /** Make the next call replay, the way a fold version change does. */
    forceReplay() {
      fake.edit(w.ledgerRow()._id, { foldVersion: LEDGER_FOLD_VERSION - 1 });
    },
    /** The ledger tables without ids and creation times, in a fixed order, to compare two databases. */
    ledgerTables() {
      const dump = fake.dump();
      const strip = (row: Record<string, unknown>) => {
        // `updatedAt` is the clock of whichever mutation wrote the ledger row last.
        const { _id, _creationTime, updatedAt: _updatedAt, ...rest } = row;
        return canonicalJson(rest);
      };
      return Object.fromEntries(LEDGER_TABLES.map((table) => [table, (dump[table] ?? []).map(strip).sort()]));
    },
  };
  return w;
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

const proposal = (overrides: Partial<HandoffProposalV1> = {}): HandoffProposalV1 => ({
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
});

/** The most branches a checkpoint may hold in this file's tests; past it, storing is refused by name. */
const bound = vi.hoisted(() => ({ branches: Infinity }));
vi.mock("../shared/ledgerCheckpoint", async (original) => {
  const real = await original<typeof import("../shared/ledgerCheckpoint")>();
  return {
    ...real,
    checkpointRows: (cp: Parameters<typeof real.checkpointRows>[0]) =>
      cp.workstreams.length > bound.branches ? { ok: false as const, error: "the checkpoint is over the bound" } : real.checkpointRows(cp),
  };
});
afterEach(() => { bound.branches = Infinity; });

describe("a call continues from the checkpoint", () => {
  it("reads rows in proportion to what it adds, not to the log, and ends where a full replay ends", async () => {
    const calls = 60;
    const continued = await world();
    await continued.grow(calls);
    const opsBefore = continued.fake.rows("handoffOps").length;
    expect(opsBefore).toBeGreaterThan(150);
    await continued.grow(1);
    const used = continued.fake.lastRun;
    // The only log row it reads is the last one, to find where the next op goes. The 150 earlier are not read.
    expect(used.reads.handoffOps ?? 0).toBeLessThanOrEqual(1);
    // The cache rows it reads are the few that the new ops changed (an index lookup of up to three each).
    expect(used.reads.ledgerItems ?? 0).toBeLessThanOrEqual(6);
    expect(used.reads.workstreams ?? 0).toBeLessThanOrEqual(3);
    // The checkpoint is the one set of rows it reads whole.
    expect(used.reads.ledgerCheckpoints ?? 0).toBeGreaterThan(0);
    expect(used.reads.ledgerCheckpoints ?? 0).toBeLessThan(10);
    expect(used.scanned).toBeLessThan(40);

    // The same calls, but the last one had to replay: it reads the whole log.
    const replayed = await world();
    await replayed.grow(calls);
    replayed.forceReplay();
    await replayed.grow(1);
    // Every row of the log, and the last one again to find where the next op goes.
    expect(replayed.fake.lastRun.reads.handoffOps).toBe(opsBefore + 1);
    expect(replayed.fake.lastRun.scanned).toBeGreaterThan(used.scanned * 4);

    // Both end in the same rows: the log, the cache, the checkpoint, and the ledger row.
    expect(continued.ledgerTables()).toEqual(replayed.ledgerTables());
  });

  it("leaves the cache and the checkpoint equal to what folding the whole log gives", async () => {
    const w = await world();
    await w.grow(45);
    const { state, checkpoint } = w.fold();
    const rows = cacheRows(state);
    const stored = (table: string) => w.fake.rows(table).map(({ _id, _creationTime, userId, projectId, ...rest }) => canonicalJson(rest)).sort();
    expect(stored("ledgerItems")).toEqual(rows.items.map((row) => canonicalJson(row)).sort());
    expect(stored("workstreams")).toEqual(rows.workstreams.map((row) => canonicalJson(row)).sort());
    expect(stored("ledgerDisputes")).toEqual(rows.disputes.map((row) => canonicalJson(row)).sort());
    const expected = checkpointRows(checkpoint);
    if (!expected.ok) throw new Error(expected.error);
    expect(stored("ledgerCheckpoints")).toEqual(expected.rows.map((row) => canonicalJson(row)).sort());
    expect(w.ledgerRow()).toMatchObject({ opSeq: state.opSeq, counters: state.counters, foldVersion: LEDGER_FOLD_VERSION });
    // It does exercise what was added in this slice: an amend, a goal, a retirement, a constraint.
    expect(state.items.some((item) => item.kind === "decision" && item.reason?.startsWith("Better reason"))).toBe(true);
    expect(state.workstreams[0].goal).toMatch(/^Goal /);
  });

  it("writes only the checkpoint parts that changed, and `meta`", async () => {
    const w = await world();
    await w.grow(80);
    const parts = w.fake.rows("ledgerCheckpoints").length;
    expect(parts).toBeGreaterThanOrEqual(5);
    await w.grow(1);
    const written = w.fake.lastRun.written;
    // The new ops, a few cache rows, the ledger row, `meta`, and the one or two parts the new records live in.
    expect(written).toBeLessThan(16);
    const before = w.fake.dump().ledgerCheckpoints;
    await w.grow(1);
    const after = w.fake.dump().ledgerCheckpoints;
    const changed = after.filter((row) => JSON.stringify(row) !== JSON.stringify(before.find((old) => old._id === row._id))).length;
    expect(changed).toBeLessThanOrEqual(5);
    expect(changed).toBeLessThan(parts);
  });

  it("answers an idempotent retry without reading the checkpoint, and a refusal without writing", async () => {
    const w = await world();
    await w.grow(5);
    const key = "retry-1";
    const first = await w.append({ baseRevision: 5, repo, idempotencyKey: key, ops: [{ type: "decision.add", text: "Once", reason: "r" }] });
    const before = w.fake.dump();
    const again = await w.append({ baseRevision: 5, repo, idempotencyKey: key, ops: [{ type: "decision.add", text: "Once", reason: "r" }] });
    expect(again).toEqual({ ...first, replay: true });
    expect(w.fake.lastRun.reads.ledgerCheckpoints ?? 0).toBe(0);
    expect(w.fake.dump()).toEqual(before);
  });
});

describe("no save's answer changes", () => {
  const strip = (value: Record<string, unknown>) => {
    const { handoffId: _h, eventId: _e, matchedProjectId: _m, ...rest } = value;
    return rest;
  };

  // Slice 4b: `on` no longer answers and stores as `off` does (a save is stored as the ledger's window), so it is not in this comparison.
  it("gives the same answers and writes the same v1 rows in modes off and shadow, through follow-ups that checkpoint and prune", async () => {
    const run = async (value: "off" | "shadow") => {
      const w = await world();
      if (value !== "off") await w.setMode(value);
      const answers: unknown[] = [];
      for (let at = 1; at <= 14; at += 1) {
        answers.push(strip(await w.save(proposal({
          decisions: [{ decision: "Keep guest checkout", reason: at % 4 === 0 ? `Reason ${at}` : "User said so" }],
          constraints: [`Constraint ${at}`],
          unverified: [`Task ${at}`],
          nextAction: `Next ${at}`,
          ...(at % 5 === 0 ? { goal: `Goal ${at}` } : {}),
        }))));
        await w.drain();
      }
      // Saves the v1 rules refuse are refused the same way: a stale base, and a decision that vanishes.
      const stale = await w.fake.run(commit, {
        userId: "u1", projectId: w.projectId, expectedBaseRevision: 3, idempotencyKey: "stale-1", proposal: proposal(), source: "codex",
        title: "Handoff", body: "b", repo: "litterthanlit/hypher", now: 900,
      });
      const vanishing = await w.fake.run(commit, {
        userId: "u1", projectId: w.projectId, expectedBaseRevision: 14, idempotencyKey: "vanish-1", proposal: proposal({ decisions: [{ decision: "Another", reason: "r" }] }), source: "codex",
        title: "Handoff", body: "b", repo: "litterthanlit/hypher", now: 901,
      });
      await w.drain();
      const v1 = ["handoffs", "agentEvents"].map((table) => w.fake.rows(table).map(({ _id, _creationTime, projectId, eventId, ...row }) => row));
      return { answers, refused: [strip(stale), strip(vanishing)], v1, ledgerRows: w.fake.rows("handoffOps").length };
    };
    const off = await run("off");
    const shadow = await run("shadow");
    expect(off.refused[0]).toMatchObject({ ok: false });
    expect(off.refused[1]).toMatchObject({ ok: false });
    expect(shadow.answers).toEqual(off.answers);
    expect(shadow.refused).toEqual(off.refused);
    expect(shadow.v1).toEqual(off.v1);
    // And the ledger did its work only where it was asked to.
    expect(off.ledgerRows).toBe(0);
    expect(shadow.ledgerRows).toBeGreaterThan(30);
  }, 60_000);
});

describe("the shadow follow-up continues from the checkpoint", () => {
  it("reads the log rows it needs, and no more, after any number of saves", async () => {
    const w = await world();
    await w.setMode("shadow");
    let next = proposal();
    for (let at = 1; at <= 25; at += 1) {
      // Each save carries its own tasks and blocker, so the diff drops the last ones and adds these.
      next = proposal({
        decisions: [{ decision: "Keep guest checkout", reason: at % 5 === 0 ? `Reason ${at}` : "User said so" }],
        constraints: [`Constraint ${at}`],
        unverified: [`Task ${at} a`, `Task ${at} b`, `Task ${at} c`],
        blockers: [`Blocker ${at}`],
        nextAction: `Next ${at}`,
        ...(at % 6 === 0 ? { goal: `Goal ${at}` } : {}),
      });
      await w.save(next);
      await w.drain();
    }
    expect(w.checks()).toHaveLength(25);
    // No save differs, reason edits included.
    expect(w.checks().every((check) => check.result === "clean")).toBe(true);
    const ops = w.fake.rows("handoffOps").length;
    expect(ops).toBeGreaterThan(150);
    // Five reasons edited in place and four edited back: nine ops, and not one shows as a difference.
    expect(w.fake.rows("handoffOps").filter((row) => row.type === "decision.amend").length).toBe(9);
    await w.save(proposal({ ...next, nextAction: "One more" }));
    await w.drain();
    // The follow-up for the last save: one log row (the last), the base snapshot and the saved row.
    expect(w.fake.lastRun.reads.handoffOps ?? 0).toBeLessThanOrEqual(1);
    expect(w.fake.lastRun.reads.handoffs ?? 0).toBeLessThanOrEqual(3);
    expect(w.fake.lastRun.scanned).toBeLessThan(30);
    expect((await w.status()).checkpoint).toMatchObject({ present: true, current: true, opSeq: ops + 1, foldVersion: LEDGER_FOLD_VERSION });
    // The ledger it ended in is the one the log folds to.
    expect(w.ledgerRow().opSeq).toBe(w.fold().state.opSeq);
  }, 60_000);

  it("folds a batch of saved revisions without folding the log again for each", async () => {
    const w = await world();
    let next = proposal();
    for (let at = 1; at <= 12; at += 1) {
      next = proposal({ unverified: [`Task ${at}`], nextAction: `Next ${at}`, completed: at > 1 ? [`Task ${at - 1}`] : [] });
      await w.save(next);
    }
    const result = await w.backfill();
    expect(result).toMatchObject({ ok: true, folded: 12, clean: 12 });
    expect(result.writes.checkpointRowsWritten).toBeGreaterThan(0);
    expect(w.ledgerRow()).toMatchObject({ revision: 12, foldVersion: LEDGER_FOLD_VERSION });
    expect((await w.status()).checkpoint).toMatchObject({ present: true, current: true });
  });
});

describe("when the fold version changes, an existing ledger is replayed", () => {
  /** A ledger as fold version 1 left it: no checkpoint, workstream rows without goals, the version stamped 1. */
  async function aged() {
    const w = await world();
    await w.setMode("shadow");
    let next = proposal({ constraints: ["No new payment provider"] });
    await w.save(next);
    next = proposal({
      constraints: ["No new payment provider", "Keep the CLI offline"],
      decisions: [{ decision: "Require accounts", reason: "Claude changed the plan", sourceRefs: ["claude-session"], supersedes: "Keep guest checkout" }],
      completed: ["Cart totals"], unverified: ["Account flow remains unimplemented"], nextAction: "Build the account flow",
      sources: [{ ref: "claude-session", kind: "agent_report" }],
    });
    await w.save(next);
    next = proposal({
      constraints: ["No new payment provider", "Keep the CLI offline"],
      decisions: [{ decision: "Offer accounts", reason: "Both groups need it", sourceRefs: ["codex-session"], supersedes: "Require accounts" }],
      goal: "Ship accounts", unverified: ["Flag rollout"], blockers: ["CI is red"], nextAction: "Fix the failing test",
      evidence: [{ command: "npm test", exitCode: 1, tree: "a".repeat(40), capturedBy: "agent", capturedAt: 90 }],
    });
    await w.save(next);
    await w.drain();
    return { w, last: next };
  }

  function ageIt(w: Awaited<ReturnType<typeof world>>) {
    w.fake.edit(w.ledgerRow()._id, { foldVersion: 1 });
    for (const row of w.fake.rows("ledgerCheckpoints")) w.fake.edit(row._id, { payload: "stale" });
    for (const row of w.fake.rows("workstreams")) {
      const { goals: _goals, ...rest } = row;
      w.fake.edit(row._id, { goals: undefined });
      void rest;
    }
    // An older fold also stored an outcome and an item the new one does not agree with.
    w.fake.edit(w.fake.rows("handoffOps")[0]._id, { outcome: { status: "refused", reason: "old fold" } });
    w.fake.edit(w.fake.rows("ledgerItems")[0]._id, { text: "Something an older fold wrote", status: "retired" });
  }

  it("replays on the next call, to the same rows the new fold computes from nothing", async () => {
    const { w, last } = await aged();
    const fresh = await aged();
    ageIt(w);
    expect(w.fake.rows("workstreams").every((row) => row.goals === undefined)).toBe(true);
    const next = proposal({ ...last, nextAction: "Open the PR" });
    await w.save(next);
    await fresh.w.save(next);
    const [ran] = await w.drain();
    await fresh.w.drain();
    expect(ran.result).toMatchObject({ ok: true, folded: 1, replayed: true });
    expect((ran.result as { replayedBecause: string }).replayedBecause).toContain("folded by version 1");
    expect(fresh.w.fake.scheduled).toEqual([]);
    expect(w.ledgerTables()).toEqual(fresh.w.ledgerTables());
    expect(w.checks().map((check) => [check.revision, check.result])).toEqual([[1, "clean"], [2, "clean"], [3, "clean"], [4, "clean"]]);
    expect(w.ledgerRow()).toMatchObject({ foldVersion: LEDGER_FOLD_VERSION, revision: 4 });
    // The stored outcome the older fold got wrong was rewritten.
    expect(w.fake.rows("handoffOps")[0].outcome.status).not.toBe("refused");
    expect(w.fake.rows("workstreams")[0].goals).toBeDefined();
  });

  it("replays once: the call after it continues from the checkpoint it wrote", async () => {
    const { w, last } = await aged();
    ageIt(w);
    await w.save(proposal({ ...last, nextAction: "Open the PR" }));
    await w.drain();
    const ops = w.fake.rows("handoffOps").length;
    await w.save(proposal({ ...last, nextAction: "Merge it" }));
    const [second] = await w.drain();
    expect(second.result).toMatchObject({ ok: true, folded: 1 });
    expect(second.result).not.toHaveProperty("replayed");
    expect(w.fake.lastRun.reads.handoffOps ?? 0).toBeLessThanOrEqual(1);
    expect(ops).toBeGreaterThan(5);
  });

  it("replays for a backfill too, with nothing new to fold", async () => {
    const { w } = await aged();
    ageIt(w);
    const result = await w.backfill();
    expect(result).toMatchObject({ ok: true, folded: 0, replayed: true });
    expect((await w.status()).checkpoint).toMatchObject({ present: true, current: true });
    expect(w.fake.rows("ledgerItems")[0].text).not.toBe("Something an older fold wrote");
  });

  it("is found by an append as well, which reads the whole log once and not again", async () => {
    const w = await world();
    await w.grow(30);
    const ops = w.fake.rows("handoffOps").length;
    w.forceReplay();
    await w.grow(1);
    expect(w.fake.lastRun.reads.handoffOps).toBeGreaterThanOrEqual(ops);
    await w.grow(1);
    expect(w.fake.lastRun.reads.handoffOps ?? 0).toBeLessThanOrEqual(1);
  });
});

describe("a cache that is found inconsistent is replayed, and one that is not is not", () => {
  const replays = async (w: Awaited<ReturnType<typeof world>>) => {
    const ops = w.fake.rows("handoffOps").length;
    await w.grow(1);
    return (w.fake.lastRun.reads.handoffOps ?? 0) >= ops;
  };

  it("does not replay for a healthy ledger", async () => {
    const w = await world();
    await w.grow(20);
    expect(await replays(w)).toBe(false);
  });

  it("replays and heals a missing checkpoint", async () => {
    const w = await world();
    await w.grow(20);
    for (const row of w.fake.rows("ledgerCheckpoints")) await w.fake.run(async (ctx) => ctx.db.delete(row._id), {});
    expect(await replays(w)).toBe(true);
    expect(w.fake.rows("ledgerCheckpoints").length).toBeGreaterThan(0);
    expect(await replays(w)).toBe(false);
  });

  it("replays and heals a damaged part, a part that was removed, an extra part, and a checkpoint at another op", async () => {
    const damage: Array<[string, (w: Awaited<ReturnType<typeof world>>) => Promise<unknown>]> = [
      ["a part with its text changed", async (w) => w.fake.edit(w.fake.rows("ledgerCheckpoints").find((row) => row.key === "d:0")!._id, { payload: "[]" })],
      ["a part that is gone", (w) => w.fake.run(async (ctx) => ctx.db.delete(w.fake.rows("ledgerCheckpoints").find((row) => row.key === "t:0")!._id), {})],
      ["a part nobody promised", (w) => w.fake.seed("ledgerCheckpoints", { userId: "u1", projectId: w.projectId, key: "d:9", payload: "[]" })],
      ["a checkpoint at another op", async (w) => {
        const meta = w.fake.rows("ledgerCheckpoints").find((row) => row.key === "meta")!;
        w.fake.edit(meta._id, { payload: JSON.stringify({ ...JSON.parse(meta.payload), opSeq: 3 }) });
      }],
    ];
    for (const [name, hurt] of damage) {
      const w = await world();
      await w.grow(20);
      const good = w.ledgerTables();
      await hurt(w);
      expect(await replays(w), name).toBe(true);
      const healed = await world();
      await healed.grow(21);
      expect(w.ledgerTables(), name).toEqual(healed.ledgerTables());
      expect(good).not.toEqual(healed.ledgerTables());
    }
  });

  it("does not find a cache row edited by hand in a call that leaves it alone, and the next replay mends it", async () => {
    const w = await world();
    await w.grow(12);
    const item = w.fake.rows("ledgerItems").find((row) => row.displayId === "d-2")!;
    w.fake.edit(item._id, { text: "Edited by hand" });
    // A call that changes other rows trusts the rows it does not touch.
    await w.grow(1);
    expect(w.fake.rows("ledgerItems").find((row) => row.displayId === "d-2")?.text).toBe("Edited by hand");
    w.forceReplay();
    await w.grow(1);
    expect(w.fake.rows("ledgerItems").find((row) => row.displayId === "d-2")?.text).toBe("Decision 2");
  });

  it("replays when the ledger row is behind or ahead of the log", async () => {
    const behind = await world();
    await behind.grow(12);
    behind.fake.edit(behind.ledgerRow()._id, { opSeq: 4 });
    expect(await replays(behind)).toBe(true);
    const ahead = await world();
    await ahead.grow(12);
    await ahead.fake.seed("handoffOps", {
      userId: "u1", projectId: ahead.projectId,
      ...opRow({ seq: ahead.fake.rows("handoffOps").length + 1, revision: 99, baseRevision: 0, index: 0, op: { type: "decision.add", text: "A stray op", reason: "r" }, origin: "agent", branch: "main", repo, at: 1 }, { idempotencyKey: "stray", contentHash: "x" }),
    });
    expect(await replays(ahead)).toBe(true);
    expect(ahead.fold().state.items.some((item) => item.text === "A stray op")).toBe(true);
    expect(ahead.ledgerRow().opSeq).toBe(ahead.fold().state.opSeq);
  });
});

describe("what a log longer than a replay can take does", () => {
  /** A ledger of `count` single-op calls with a checkpoint, the way real calls leave it, without making each call. */
  async function checkpointed(count: number, decisions = count) {
    const w = await world();
    const entries = [];
    for (let at = 1; at <= count; at += 1) {
      entries.push({ seq: at, revision: at, baseRevision: at - 1, index: 0, op: { type: "decision.add", text: `Decision ${at % decisions}: ${"d".repeat(40)}`, reason: "Because it was agreed." }, origin: "agent" as const, branch: "main", repo, at: 1 });
    }
    for (const entry of entries) await w.fake.seed("handoffOps", { userId: "u1", projectId: w.projectId, ...opRow(entry, { idempotencyKey: `seed-${entry.seq}`, contentHash: "seed" }) });
    const folded = foldLedgerFrom(null, entries);
    const rows = checkpointRows(folded.checkpoint);
    if (!rows.ok) throw new Error(rows.error);
    for (const row of rows.rows) await w.fake.seed("ledgerCheckpoints", { userId: "u1", projectId: w.projectId, ...row });
    await w.fake.seed("projectLedger", { userId: "u1", projectId: w.projectId, mode: "off", revision: count, opSeq: count, counters: folded.state.counters, foldVersion: LEDGER_FOLD_VERSION, updatedAt: 1 });
    return w;
  }

  it("takes a call that continues from the checkpoint, however long the log, and reads none of it", async () => {
    const w = await checkpointed(LEDGER_MAX_LOG_ENTRIES + 500);
    const result = await w.append({ baseRevision: LEDGER_MAX_LOG_ENTRIES + 500, repo, ops: [{ type: "decision.add", text: "The one after the cap", reason: "r" }] });
    expect(result).toMatchObject({ ok: true, revision: LEDGER_MAX_LOG_ENTRIES + 501 });
    expect(w.fake.lastRun.reads.handoffOps ?? 0).toBeLessThanOrEqual(1);
    expect(w.fake.rows("handoffOps")).toHaveLength(LEDGER_MAX_LOG_ENTRIES + 501);
    expect(w.ledgerRow().opSeq).toBe(LEDGER_MAX_LOG_ENTRIES + 501);
  }, 120_000);

  it("goes on from the checkpoint of the fold before, however long the log, and folds none of it again", async () => {
    const w = await checkpointed(LEDGER_MAX_LOG_ENTRIES + 500, 40);
    w.fake.edit(w.ledgerRow()._id, { foldVersion: LEDGER_FOLD_VERSION - 1 });
    const meta = w.fake.rows("ledgerCheckpoints").find((row) => row.key === CHECKPOINT_META_KEY)!;
    w.fake.edit(meta._id, { payload: JSON.stringify({ ...JSON.parse(meta.payload as string), foldVersion: LEDGER_FOLD_VERSION - 1 }) });
    const next = { baseRevision: LEDGER_MAX_LOG_ENTRIES + 500, repo, ops: [{ type: "decision.add", text: "The one after the update", reason: "r" }] };
    expect(await w.append(next)).toMatchObject({ ok: true, revision: LEDGER_MAX_LOG_ENTRIES + 501 });
    expect(w.fake.lastRun.reads.handoffOps ?? 0).toBeLessThanOrEqual(1);
    expect(w.ledgerRow()).toMatchObject({ foldVersion: LEDGER_FOLD_VERSION, opSeq: LEDGER_MAX_LOG_ENTRIES + 501 });
    expect((await w.status()).checkpoint).toMatchObject({ current: true });
    expect(await w.append({ ...next, baseRevision: LEDGER_MAX_LOG_ENTRIES + 501, ops: [{ type: "decision.add", text: "And another", reason: "r" }] })).toMatchObject({ ok: true });
  }, 120_000);

  it("refuses a replay of it by name, writes nothing, and says what to do about it", async () => {
    const w = await checkpointed(LEDGER_MAX_LOG_ENTRIES + 500);
    w.forceReplay();
    const before = w.fake.dump();
    const result = await w.append({ baseRevision: LEDGER_MAX_LOG_ENTRIES + 500, repo, ops: [{ type: "decision.add", text: "Too late", reason: "r" }] });
    expect(result).toMatchObject({ ok: false, status: 409, code: "ledger-full" });
    expect(result.error).toContain("Nothing was trimmed");
    expect(result.error).toContain("had to replay");
    expect(w.fake.dump()).toEqual(before);
  }, 120_000);
});

describe("a state too big to checkpoint", () => {
  it("is refused by name, before anything is written, and the call before it is not affected", async () => {
    const w = await world();
    // Stands in for a state past the bound, which would take thousands of calls to reach.
    bound.branches = 3;
    for (let at = 0; at < bound.branches; at += 1) {
      const result = await w.append({ baseRevision: at, repo: { ...repo, branch: `feat/${at}` }, ops: [{ type: "seal", nextAction: `Next ${at}` }] });
      if (!result.ok) throw new Error(`call ${at} refused: ${result.error}`);
    }
    const before = w.fake.dump();
    const refused = await w.append({ baseRevision: bound.branches, repo: { ...repo, branch: "feat/one-too-many" }, ops: [{ type: "seal", nextAction: "Too many" }] });
    expect(refused).toMatchObject({ ok: false, status: 409, code: "too-large" });
    expect(refused.error).toContain(`over the bound`);
    expect(w.fake.dump()).toEqual(before);
    // The same project still takes a call on a branch it has.
    expect(await w.append({ baseRevision: bound.branches, repo: { ...repo, branch: "feat/0" }, ops: [{ type: "seal", nextAction: "Again" }] })).toMatchObject({ ok: true });
  }, 120_000);
});

describe("pruning the shadow checks", () => {
  /** Check rows for revisions `from` to `through`, as the sync would have left them. */
  async function seedChecks(w: Awaited<ReturnType<typeof world>>, projectId: string, from: number, through: number, userId = "u1") {
    for (let revision = from; revision <= through; revision += 1) {
      await w.fake.seed("ledgerShadowChecks", {
        userId, projectId, revision, result: "clean", diffs: [], diffCount: 0, expected: [], expectedCount: 0, attempts: 1, opCount: 0, checkedAt: revision,
      });
    }
  }
  /**
   * A shadow-mode project whose ledger stands at `revision` with an empty log, as if its first
   * `revision` saves were folded long ago: a saved row at `revision` for the sync to diff the next one against.
   */
  async function projectAt(revision: number) {
    const w = await world();
    await w.setMode("shadow");
    await w.save(proposal());
    const [first] = w.fake.rows("handoffs");
    const { _id, _creationTime, ...template } = first;
    w.fake.edit(first._id, { revision });
    w.fake.edit(w.ledgerRow()._id, { revision, opSeq: 0 });
    w.fake.scheduled.length = 0;
    /** Save the next revision, as v1 does, without scheduling a follow-up, and let the backfill fold it. */
    const next = async () => {
      const latest = Math.max(...w.fake.rows("handoffs").map((row) => row.revision));
      await w.fake.seed("handoffs", { ...template, revision: latest + 1, idempotencyKey: `seed-${latest + 1}` });
      return await w.backfill();
    };
    return { w, next };
  }
  const countFor = (w: Awaited<ReturnType<typeof world>>, projectId: string, userId = "u1") =>
    w.fake.rows("ledgerShadowChecks").filter((row) => row.projectId === projectId && row.userId === userId).length;
  const revisionsOf = (w: Awaited<ReturnType<typeof world>>, projectId: string, userId = "u1") =>
    w.fake.rows("ledgerShadowChecks").filter((row) => row.projectId === projectId && row.userId === userId).map((row) => row.revision).sort((a, b) => a - b);

  it("deletes the oldest rows of this project beyond the latest 200, at most 25 at a time, and never another project's or user's", async () => {
    const { w, next } = await projectAt(300);
    const other = await w.fake.seed("objects", { userId: "u1", kind: "project", createdAt: 1, modifiedAt: 1, name: "Other", githubRepo: "litterthanlit/other" });
    await seedChecks(w, w.projectId, 1, 300);
    await seedChecks(w, other, 1, 300);
    await seedChecks(w, w.projectId, 1, 40, "u2");

    // The sync for revision 301 writes its check and deletes up to 25 of revisions 1 to 101, the oldest first.
    const result = await next();
    expect(result).toMatchObject({ ok: true, folded: 1, toRevision: 301 });
    expect(result.writes.checksPruned).toBe(LEDGER_SHADOW_PRUNE_BATCH);
    expect(countFor(w, w.projectId)).toBe(300 + 1 - LEDGER_SHADOW_PRUNE_BATCH);
    expect(revisionsOf(w, w.projectId).slice(0, 2)).toEqual([LEDGER_SHADOW_PRUNE_BATCH + 1, LEDGER_SHADOW_PRUNE_BATCH + 2]);
    // The latest 200 are all still there.
    const kept = revisionsOf(w, w.projectId);
    for (let revision = 102; revision <= 301; revision += 1) expect(kept).toContain(revision);
    // Nothing of another project, and nothing of another user's rows that name this project.
    expect(countFor(w, other)).toBe(300);
    expect(countFor(w, w.projectId, "u2")).toBe(40);
  });

  it("converges on the latest 200 as saves go on, and holds there", async () => {
    const { w, next } = await projectAt(300);
    await seedChecks(w, w.projectId, 1, 300);
    const sizes: number[] = [];
    for (let save = 0; save < 8; save += 1) {
      await next();
      sizes.push(countFor(w, w.projectId));
    }
    expect(sizes).toEqual([276, 252, 228, 204, 200, 200, 200, 200]);
    const kept = revisionsOf(w, w.projectId);
    expect(kept[0]).toBe(308 - LEDGER_SHADOW_CHECKS_KEPT + 1);
    expect(kept[kept.length - 1]).toBe(308);
  }, 60_000);

  it("deletes nothing while the project has 200 or fewer", async () => {
    const { w, next } = await projectAt(199);
    await seedChecks(w, w.projectId, 1, 199);
    const result = await next();
    expect(result.writes.checksPruned).toBe(0);
    expect(countFor(w, w.projectId)).toBe(200);
    const again = await next();
    expect(again.writes.checksPruned).toBe(1);
    expect(countFor(w, w.projectId)).toBe(200);
  });

  it("deletes nothing when a sync has no check to write", async () => {
    const { w, next } = await projectAt(300);
    await seedChecks(w, w.projectId, 1, 300);
    const before = countFor(w, w.projectId);
    await next();
    expect(countFor(w, w.projectId)).toBeLessThan(before + 1);
    const idle = await w.backfill();
    expect(idle).toMatchObject({ code: "up-to-date" });
    expect(countFor(w, w.projectId)).toBe(before + 1 - LEDGER_SHADOW_PRUNE_BATCH);
  });

  it("is reported by status, with the checkpoint", async () => {
    const w = await world();
    expect(await w.status()).toMatchObject({ checksKept: LEDGER_SHADOW_CHECKS_KEPT, checkpoint: { present: false, current: false, parts: 0 } });
  });
});
