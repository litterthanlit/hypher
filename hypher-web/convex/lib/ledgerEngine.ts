/**
 * The decision ledger's storage engine (M2 slice 3): read the log, plan, then write. Every function
 * here takes one project of one user, and every table it touches is indexed by `userId` and
 * `projectId`, the way `handoffs` is.
 *
 * Plan first, write second. A Convex mutation that throws rolls back every write it made, including a
 * failure record, so all the work that can fail (parsing, diffing, planning, folding, size checks)
 * happens in `plan*`, which only reads. `applyPlan` then writes rows built by those functions and
 * does not decide anything. A failure while planning is recorded and nothing else is written; a
 * failure while writing is not caught, so the whole mutation rolls back and no half a fold survives.
 *
 * Checkpoint (slice 4a). A call does not read the log. It reads the stored checkpoint (the fold's
 * whole state, in `ledgerCheckpoints`), folds only the ops it adds, and writes back the checkpoint
 * parts, cache rows, and ops that changed. The log is read whole only in a replay, which happens when
 * the fold version changed or the cache is found inconsistent: the ledger row was folded by another
 * version, its `opSeq` is not the log's last seq, or the checkpoint is missing, damaged, or not at the
 * ledger row's position. A replay folds the log from nothing, rewrites the checkpoint, and compares
 * every cache row.
 *
 * Limits (shared/ledgerStore.ts and shared/ledgerCheckpoint.ts have the numbers and where they come
 * from): a normal call has no limit on the length of the log, only on the size of the state, which the
 * checkpoint bounds at 6,000,000 bytes. A replay is read with `take`, never `collect`, and is capped
 * at LEDGER_MAX_LOG_ENTRIES. Cache rows are written only when they changed. A call that would pass a
 * limit is refused by name, never trimmed.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  foldLedgerFrom,
  LEDGER_FOLD_VERSION,
  stateOfCheckpoint,
  type LedgerCheckpoint,
  type LedgerOutcomeRecord,
  type LedgerState,
  type OpOutcome,
} from "../../shared/ledgerFold";
import { checkpointFromRows, checkpointRows, LEDGER_CHECKPOINT_MAX_PARTS } from "../../shared/ledgerCheckpoint";
import { planLedgerCall } from "../../shared/ledgerCall";
import {
  ledgerCallContentHash,
  ledgerCallKey,
  parseLedgerCall,
  type LedgerActor,
  type LedgerCall,
  type LedgerLogEntry,
} from "../../shared/ledgerOps";
import type { ShadowComparison } from "../../shared/ledgerShadow";
import {
  agentContext,
  cacheRows,
  diffCache,
  entryOfRow,
  LEDGER_MAX_LOG_ENTRIES,
  LEDGER_SHADOW_CHECKS_KEPT,
  LEDGER_SHADOW_PRUNE_BATCH,
  opRow,
  outcomeRow,
  rowProblem,
  syncBatchSize,
  type CacheWrites,
  type OpRow,
  type OutcomeRow,
} from "../../shared/ledgerStore";
import { approvalCaptureIds, stepV1Row } from "../../shared/ledgerSync";
import { canonicalJson, headFromRow, type HandoffProposalV1 } from "../../shared/structuredHandoff";

type Reader = Pick<QueryCtx, "db">;
type Writer = Pick<MutationCtx, "db">;

export type LedgerRow = Doc<"projectLedger">;
type Counters = LedgerRow["counters"];

const MAX_ERROR = 600;

function clip(text: string): string {
  return text.length > MAX_ERROR ? `${text.slice(0, MAX_ERROR - 1)}…` : text;
}

export async function loadLedgerRow(ctx: Reader, userId: string, projectId: Id<"objects">): Promise<LedgerRow | null> {
  return await ctx.db
    .query("projectLedger")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .first();
}

export async function ownedProject(ctx: Reader, userId: string, projectId: Id<"objects">): Promise<Doc<"objects"> | null> {
  const project = await ctx.db.get(projectId);
  return project && project.userId === userId && project.kind === "project" ? project : null;
}

// ---- Reading the log -------------------------------------------------------------------------

type LogRead =
  | { ok: true; docs: Doc<"handoffOps">[]; entries: LedgerLogEntry[] }
  | { ok: false; code: "ledger-full" | "corrupt-log"; error: string };

/** The whole log in seq order, for a replay, bounded: one more than the cap is read to tell "full" from "exactly full". */
async function readLog(ctx: Reader, userId: string, projectId: Id<"objects">, why: string): Promise<LogRead> {
  const docs = await ctx.db
    .query("handoffOps")
    .withIndex("by_user_project_seq", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .take(LEDGER_MAX_LOG_ENTRIES + 1);
  if (docs.length > LEDGER_MAX_LOG_ENTRIES) {
    return {
      ok: false,
      code: "ledger-full",
      error: `The ledger log holds more than ${LEDGER_MAX_LOG_ENTRIES} ops, the most one transaction replays from the start. Nothing was trimmed. A call that continues from the checkpoint is not limited by this; this one had to replay (${why}).`,
    };
  }
  const entries: LedgerLogEntry[] = [];
  for (const doc of docs) {
    const read = entryOfRow(doc);
    if (!read.ok) return { ok: false, code: "corrupt-log", error: read.error };
    if (read.entry.seq !== entries.length + 1) {
      return { ok: false, code: "corrupt-log", error: `the log has no op ${entries.length + 1}; the next one is ${read.entry.seq}` };
    }
    entries.push(read.entry);
  }
  return { ok: true, docs, entries };
}

async function lastLoggedSeq(ctx: Reader, userId: string, projectId: Id<"objects">): Promise<number> {
  const last = await ctx.db
    .query("handoffOps")
    .withIndex("by_user_project_seq", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .first();
  return last?.seq ?? 0;
}

// ---- Where a fold starts ---------------------------------------------------------------------

async function readCheckpointDocs(ctx: Reader, userId: string, projectId: Id<"objects">): Promise<Doc<"ledgerCheckpoints">[]> {
  return await ctx.db
    .query("ledgerCheckpoints")
    .withIndex("by_user_project_key", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .take(LEDGER_CHECKPOINT_MAX_PARTS + 2);
}

/** What a fold continues from. */
type Base = {
  /** `checkpoint`: the stored checkpoint is trusted. `replay`: the log was folded again, because it could not be. */
  via: "checkpoint" | "replay";
  /** Why a replay happened. */
  why: string | null;
  /** The fold up to `lastSeq`; null for an empty ledger. */
  checkpoint: LedgerCheckpoint | null;
  /** The state of `checkpoint`. After a replay its outcomes are those of every entry in the log. */
  state: LedgerState;
  /** The seq of the last op in the log, which is where the next op goes after. */
  lastSeq: number;
  /** The checkpoint rows stored now, so the next checkpoint is written as a difference. */
  stored: Doc<"ledgerCheckpoints">[];
  /** The log a replay read, to rewrite the outcomes it stored; null for a checkpoint. */
  log: { docs: Doc<"handoffOps">[]; count: number } | null;
};

type BaseResult = { ok: true; base: Base } | { ok: false; code: "ledger-full" | "corrupt-log" | "fold-failed"; error: string };

/**
 * Why the stored checkpoint cannot be continued from, or the checkpoint. It is trusted only when the
 * ledger row was folded by this code's fold version, is at the log's last op, and the stored rows are a
 * whole, readable checkpoint at that same op. Anything else is a replay.
 */
function trustCheckpoint(
  ledger: LedgerRow | null,
  lastSeq: number,
  stored: Doc<"ledgerCheckpoints">[]
): { ok: true; checkpoint: LedgerCheckpoint | null } | { ok: false; why: string } {
  if (!ledger) return lastSeq === 0 ? { ok: true, checkpoint: null } : { ok: false, why: "the log has ops and the project has no ledger row" };
  if (ledger.foldVersion !== LEDGER_FOLD_VERSION) {
    return { ok: false, why: `the cache was folded by version ${ledger.foldVersion} and this code folds ${LEDGER_FOLD_VERSION}` };
  }
  if (ledger.opSeq !== lastSeq) return { ok: false, why: `the cache is at op ${ledger.opSeq} and the log at op ${lastSeq}` };
  if (lastSeq === 0) return { ok: true, checkpoint: null };
  if (stored.length > LEDGER_CHECKPOINT_MAX_PARTS + 1) return { ok: false, why: "there are more checkpoint rows than a checkpoint can have" };
  const read = checkpointFromRows(stored);
  if (!read.ok) return { ok: false, why: read.error };
  if (read.checkpoint.foldVersion !== ledger.foldVersion || read.checkpoint.opSeq !== ledger.opSeq) {
    return { ok: false, why: `the checkpoint is at op ${read.checkpoint.opSeq} (fold ${read.checkpoint.foldVersion}) and the cache at op ${ledger.opSeq}` };
  }
  return { ok: true, checkpoint: read.checkpoint };
}

/**
 * The checkpoint to fold on from: two indexed reads (the log's last op, the checkpoint rows) and no
 * log. When the checkpoint cannot be trusted the log is read whole and folded, which is a replay.
 */
async function loadBase(ctx: Reader, userId: string, projectId: Id<"objects">, ledger: LedgerRow | null): Promise<BaseResult> {
  const lastSeq = await lastLoggedSeq(ctx, userId, projectId);
  const stored = await readCheckpointDocs(ctx, userId, projectId);
  const trusted = trustCheckpoint(ledger, lastSeq, stored);
  if (trusted.ok) {
    return { ok: true, base: { via: "checkpoint", why: null, checkpoint: trusted.checkpoint, state: stateOfCheckpoint(trusted.checkpoint), lastSeq, stored, log: null } };
  }
  const log = await readLog(ctx, userId, projectId, trusted.why);
  if (!log.ok) return log;
  try {
    const folded = foldLedgerFrom(null, log.entries);
    return {
      ok: true,
      base: { via: "replay", why: trusted.why, checkpoint: folded.checkpoint, state: folded.state, lastSeq: log.entries.length, stored, log: { docs: log.docs, count: log.entries.length } },
    };
  } catch (error) {
    return { ok: false, code: "fold-failed", error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The captures, among `ids`, that are project-owned, active, and pinned as a decision. The same
 * conditions as `validateProposalSources` in structuredHandoffs.ts, which decides whether a v1 save
 * may call a decision approved; a test holds the two together.
 */
export async function verifyPinnedCaptures(
  ctx: Reader,
  userId: string,
  projectId: Id<"objects">,
  ids: Iterable<string>,
  known: Map<string, boolean> = new Map()
): Promise<Set<string>> {
  const verified = new Set<string>();
  for (const id of ids) {
    let pinned = known.get(id);
    if (pinned === undefined) {
      let capture: Doc<"objects"> | null;
      try {
        capture = await ctx.db.get(id as Id<"objects">);
      } catch {
        capture = null;
      }
      pinned = Boolean(
        capture
          && capture.userId === userId
          && capture.kind !== "project"
          && (capture.projectId === String(projectId) || capture.confirmedProjectId === String(projectId))
          && capture.captureStatus !== "archived"
          && !capture.stale
          && !capture.excludeFromPackets
          && capture.pinnedAsDecision
      );
      known.set(id, pinned);
    }
    if (pinned) verified.add(id);
  }
  return verified;
}

// ---- The write plan --------------------------------------------------------------------------

type ItemDoc = Omit<Doc<"ledgerItems">, "_id" | "_creationTime">;
type WorkstreamDoc = Omit<Doc<"workstreams">, "_id" | "_creationTime">;
type DisputeDoc = Omit<Doc<"ledgerDisputes">, "_id" | "_creationTime">;
type CheckpointDoc = Omit<Doc<"ledgerCheckpoints">, "_id" | "_creationTime">;

export type CheckWrite = {
  revision: number;
  handoffId?: Id<"handoffs">;
  result: "clean" | "differs" | "failed";
  comparison?: ShadowComparison;
  error?: string;
  opCount: number;
  /** The stored row for this revision, when an earlier attempt left one. */
  existing?: Doc<"ledgerShadowChecks">;
};

export type WritePlan = {
  userId: string;
  projectId: Id<"objects">;
  ledger: LedgerRow | null;
  /** The mode a new row starts in. An existing row keeps its mode. */
  mode: string;
  head: { revision: number; opSeq: number; counters: Counters } | null;
  newOps: OpRow[];
  outcomePatches: Array<{ id: Id<"handoffOps">; outcome: OutcomeRow }>;
  items: CacheWrites<ItemDoc>;
  workstreams: CacheWrites<WorkstreamDoc>;
  disputes: CacheWrites<DisputeDoc>;
  /** The checkpoint rows that changed. */
  checkpoint: CacheWrites<CheckpointDoc>;
  checks: CheckWrite[];
  /** Check rows older than the latest ones kept, at most LEDGER_SHADOW_PRUNE_BATCH, all of this project. */
  pruneChecks: Array<Id<"ledgerShadowChecks">>;
  now: number;
};

export type WriteSummary = {
  opsAppended: number;
  outcomesRewritten: number;
  cacheInserted: number;
  cacheReplaced: number;
  cacheRemoved: number;
  /** Checkpoint rows inserted, replaced, or removed. */
  checkpointRowsWritten: number;
  checksWritten: number;
  checksPruned: number;
};

async function planCache(
  ctx: Reader,
  userId: string,
  projectId: Id<"objects">,
  state: LedgerState
): Promise<Pick<WritePlan, "items" | "workstreams" | "disputes">> {
  const cap = LEDGER_MAX_LOG_ENTRIES + 1;
  const [items, workstreams, disputes] = await Promise.all([
    ctx.db.query("ledgerItems").withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId)).take(cap),
    ctx.db.query("workstreams").withIndex("by_user_project_branch", (q) => q.eq("userId", userId).eq("projectId", projectId)).take(cap),
    ctx.db.query("ledgerDisputes").withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId)).take(cap),
  ]);
  if (items.length > LEDGER_MAX_LOG_ENTRIES || workstreams.length > LEDGER_MAX_LOG_ENTRIES || disputes.length > LEDGER_MAX_LOG_ENTRIES) {
    throw new Error("the folded cache holds more rows than the log can have produced; replay it from a cleared cache");
  }
  const rows = cacheRows(state);
  const scope = { userId, projectId };
  const itemDocs: ItemDoc[] = rows.items.map((row) => ({ ...scope, ...row }));
  const workstreamDocs: WorkstreamDoc[] = rows.workstreams.map((row) => ({ ...scope, ...row }));
  const disputeDocs: DisputeDoc[] = rows.disputes.map((row) => ({ ...scope, ...row }));
  for (const doc of itemDocs) {
    const problem = rowProblem(`item ${doc.displayId}`, doc);
    if (problem) throw new Error(problem);
  }
  for (const doc of workstreamDocs) {
    const problem = rowProblem(`workstream ${doc.branch}`, doc);
    if (problem) throw new Error(problem);
  }
  for (const doc of disputeDocs) {
    const problem = rowProblem(`dispute ${doc.disputeId}`, doc);
    if (problem) throw new Error(problem);
  }
  return {
    items: diffCache(items, itemDocs, (row) => row.displayId),
    workstreams: diffCache(workstreams, workstreamDocs, (row) => row.branch),
    disputes: diffCache(disputes, disputeDocs, (row) => row.disputeId),
  };
}

type CacheDocs = { items: ItemDoc[]; workstreams: WorkstreamDoc[]; disputes: DisputeDoc[] };

function cacheDocs(userId: string, projectId: Id<"objects">, state: LedgerState): CacheDocs {
  const rows = cacheRows(state);
  const scope = { userId, projectId };
  return {
    items: rows.items.map((row) => ({ ...scope, ...row })),
    workstreams: rows.workstreams.map((row) => ({ ...scope, ...row })),
    disputes: rows.disputes.map((row) => ({ ...scope, ...row })),
  };
}

/**
 * What to write so the stored rows of one table follow a change of state, without reading the rest of
 * the table: only a row that differs between `was` and `now` is looked up (by its key, through an
 * index) and replaced, inserted, or removed. A key stored twice keeps its first row. This trusts that
 * the stored rows equal `was`; a replay is what finds out when they do not.
 */
async function deltaWrites<Row extends object>(
  was: readonly Row[],
  now: readonly Row[],
  keyOf: (row: Row) => string,
  find: (key: string) => Promise<Array<Row & { _id: string; _creationTime?: number }>>,
  problemOf: (row: Row) => string | null
): Promise<CacheWrites<Row>> {
  const before = new Map(was.map((row) => [keyOf(row), canonicalJson(row)]));
  const wanted = new Set<string>();
  const writes: CacheWrites<Row> = { insert: [], replace: [], remove: [] };
  for (const row of now) {
    const key = keyOf(row);
    wanted.add(key);
    if (before.get(key) === canonicalJson(row)) continue;
    const problem = problemOf(row);
    if (problem) throw new Error(problem);
    const [first, ...extra] = await find(key);
    if (!first) {
      writes.insert.push(row);
    } else {
      const { _id, _creationTime, ...fields } = first;
      if (canonicalJson(fields) !== canonicalJson(row)) writes.replace.push({ id: _id, row });
    }
    for (const doc of extra) writes.remove.push(doc._id);
  }
  for (const row of was) {
    const key = keyOf(row);
    if (wanted.has(key)) continue;
    for (const doc of await find(key)) writes.remove.push(doc._id);
  }
  return writes;
}

/** The cache writes for a fold that continued from a checkpoint: the rows that changed between the two states. */
async function planCacheDelta(
  ctx: Reader,
  userId: string,
  projectId: Id<"objects">,
  before: LedgerState,
  after: LedgerState
): Promise<Pick<WritePlan, "items" | "workstreams" | "disputes">> {
  const was = cacheDocs(userId, projectId, before);
  const now = cacheDocs(userId, projectId, after);
  const items = await deltaWrites(
    was.items,
    now.items,
    (row) => row.displayId,
    (key) => ctx.db.query("ledgerItems").withIndex("by_user_project_display", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("displayId", key)).take(3),
    (row) => rowProblem(`item ${row.displayId}`, row)
  );
  const workstreams = await deltaWrites(
    was.workstreams,
    now.workstreams,
    (row) => row.branch,
    (key) => ctx.db.query("workstreams").withIndex("by_user_project_branch", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("branch", key)).take(3),
    (row) => rowProblem(`workstream ${row.branch}`, row)
  );
  const disputes = await deltaWrites(
    was.disputes,
    now.disputes,
    (row) => row.disputeId,
    (key) => ctx.db.query("ledgerDisputes").withIndex("by_user_project_dispute", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("disputeId", key)).take(3),
    (row) => rowProblem(`dispute ${row.disputeId}`, row)
  );
  return { items, workstreams, disputes };
}

/** The cache writes after a fold from `base`: a replay compares every stored row, a checkpoint only what changed. */
async function planCacheFor(ctx: Reader, userId: string, projectId: Id<"objects">, base: Base, after: LedgerState) {
  return base.via === "replay" ? await planCache(ctx, userId, projectId, after) : await planCacheDelta(ctx, userId, projectId, base.state, after);
}

/**
 * The checkpoint rows to write so the stored ones equal `checkpoint`; none stored for an empty ledger
 * (null). Throws, before any write, when it does not fit.
 */
function planCheckpoint(userId: string, projectId: Id<"objects">, checkpoint: LedgerCheckpoint | null, stored: Doc<"ledgerCheckpoints">[]): CacheWrites<CheckpointDoc> {
  const rows = checkpoint ? checkpointRows(checkpoint) : { ok: true as const, rows: [], bytes: 0 };
  if (!rows.ok) throw new Error(rows.error);
  const docs: CheckpointDoc[] = rows.rows.map((row) => ({ userId, projectId, ...row }));
  return diffCache(stored, docs, (row) => row.key);
}

/**
 * The check rows to delete after a sync writes `checks`: this project's rows more than
 * LEDGER_SHADOW_CHECKS_KEPT revisions older than the newest, oldest first, at most one batch. The
 * query is by user and project, so no other project's row can be named.
 */
async function planCheckPruning(ctx: Reader, userId: string, projectId: Id<"objects">, checks: CheckWrite[]): Promise<Array<Id<"ledgerShadowChecks">>> {
  if (checks.length === 0) return [];
  const cutoff = Math.max(...checks.map((check) => check.revision)) - LEDGER_SHADOW_CHECKS_KEPT;
  if (cutoff < 1) return [];
  const old = await ctx.db
    .query("ledgerShadowChecks")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId).lte("revision", cutoff))
    .order("asc")
    .take(LEDGER_SHADOW_PRUNE_BATCH);
  return old.map((row) => row._id);
}

/** True when the cache was written by another fold, or the log has moved past what the row says: replay from the log. */
function needsReplay(ledger: LedgerRow | null, lastSeq: number): boolean {
  return Boolean(ledger && (ledger.foldVersion !== LEDGER_FOLD_VERSION || ledger.opSeq !== lastSeq));
}

/** Outcomes are a cache of the fold too: after a replay, rewrite the ones that differ. */
function outcomeRewrites(docs: Doc<"handoffOps">[], outcomes: LedgerOutcomeRecord[]): WritePlan["outcomePatches"] {
  const patches: WritePlan["outcomePatches"] = [];
  docs.forEach((doc, at) => {
    const next = outcomes[at] ? outcomeRow(outcomes[at].outcome) : undefined;
    if (next && canonicalJson(doc.outcome) !== canonicalJson(next)) patches.push({ id: doc._id, outcome: next });
  });
  return patches;
}

const NO_WRITES = { insert: [], replace: [], remove: [] };

export async function applyPlan(ctx: Writer, plan: WritePlan): Promise<WriteSummary> {
  const { userId, projectId } = plan;
  for (const op of plan.newOps) await ctx.db.insert("handoffOps", { userId, projectId, ...op });
  for (const patch of plan.outcomePatches) await ctx.db.patch(patch.id, { outcome: patch.outcome });
  const caches = [plan.items, plan.workstreams, plan.disputes];
  const summary: WriteSummary = {
    opsAppended: plan.newOps.length,
    outcomesRewritten: plan.outcomePatches.length,
    cacheInserted: caches.reduce((sum, writes) => sum + writes.insert.length, 0),
    cacheReplaced: caches.reduce((sum, writes) => sum + writes.replace.length, 0),
    cacheRemoved: caches.reduce((sum, writes) => sum + writes.remove.length, 0),
    checkpointRowsWritten: plan.checkpoint.insert.length + plan.checkpoint.replace.length + plan.checkpoint.remove.length,
    checksWritten: plan.checks.length,
    checksPruned: plan.pruneChecks.length,
  };
  for (const id of plan.items.remove) await ctx.db.delete(id as Id<"ledgerItems">);
  for (const item of plan.items.replace) await ctx.db.replace(item.id as Id<"ledgerItems">, item.row);
  for (const row of plan.items.insert) await ctx.db.insert("ledgerItems", row);
  for (const id of plan.workstreams.remove) await ctx.db.delete(id as Id<"workstreams">);
  for (const item of plan.workstreams.replace) await ctx.db.replace(item.id as Id<"workstreams">, item.row);
  for (const row of plan.workstreams.insert) await ctx.db.insert("workstreams", row);
  for (const id of plan.disputes.remove) await ctx.db.delete(id as Id<"ledgerDisputes">);
  for (const item of plan.disputes.replace) await ctx.db.replace(item.id as Id<"ledgerDisputes">, item.row);
  for (const row of plan.disputes.insert) await ctx.db.insert("ledgerDisputes", row);
  for (const id of plan.checkpoint.remove) await ctx.db.delete(id as Id<"ledgerCheckpoints">);
  for (const item of plan.checkpoint.replace) await ctx.db.replace(item.id as Id<"ledgerCheckpoints">, item.row);
  for (const row of plan.checkpoint.insert) await ctx.db.insert("ledgerCheckpoints", row);
  if (plan.head) {
    const head = { ...plan.head, foldVersion: LEDGER_FOLD_VERSION, updatedAt: plan.now };
    if (plan.ledger) await ctx.db.patch(plan.ledger._id, head);
    else await ctx.db.insert("projectLedger", { userId, projectId, mode: plan.mode, ...head });
  }
  for (const check of plan.checks) {
    const row = {
      userId,
      projectId,
      revision: check.revision,
      ...(check.handoffId ? { handoffId: check.handoffId } : {}),
      result: check.result,
      diffs: check.comparison?.diffs ?? [],
      diffCount: check.comparison?.diffCount ?? 0,
      expected: check.comparison?.expected ?? [],
      expectedCount: check.comparison?.expectedCount ?? 0,
      ...(check.error ? { error: clip(check.error) } : {}),
      attempts: (check.existing?.attempts ?? 0) + 1,
      opCount: check.opCount,
      checkedAt: plan.now,
    };
    if (check.existing) await ctx.db.replace(check.existing._id, row);
    else await ctx.db.insert("ledgerShadowChecks", row);
  }
  for (const id of plan.pruneChecks) await ctx.db.delete(id);
  return summary;
}

async function existingCheck(ctx: Reader, userId: string, projectId: Id<"objects">, revision: number) {
  return await ctx.db
    .query("ledgerShadowChecks")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("revision", revision))
    .first();
}

/**
 * Record that a revision could not be folded, in a transaction that writes nothing else. The next
 * sync retries it, so the row keeps counting attempts and always holds the latest reason.
 */
export async function recordFailure(
  ctx: Writer & Reader,
  input: { userId: string; projectId: Id<"objects">; revision: number; handoffId?: Id<"handoffs">; error: string; now: number }
): Promise<void> {
  const existing = await existingCheck(ctx, input.userId, input.projectId, input.revision);
  const plan: WritePlan = {
    ...emptyPlan(input.userId, input.projectId, null, input.now),
    checks: [{ revision: input.revision, handoffId: input.handoffId, result: "failed", error: input.error, opCount: 0, existing: existing ?? undefined }],
  };
  await applyPlan(ctx, plan);
}

/** A plan that writes nothing; the callers fill in what they write. */
function emptyPlan(userId: string, projectId: Id<"objects">, ledger: LedgerRow | null, now: number): WritePlan {
  return {
    userId,
    projectId,
    ledger,
    mode: "off",
    head: null,
    newOps: [],
    outcomePatches: [],
    items: NO_WRITES,
    workstreams: NO_WRITES,
    disputes: NO_WRITES,
    checkpoint: NO_WRITES,
    checks: [],
    pruneChecks: [],
    now,
  };
}

// ---- One call (the append mutation) ----------------------------------------------------------

export type AppendResult =
  | { ok: true; replay: boolean; revision: number; idempotencyKey: string; outcomes: OpOutcome[] }
  | { ok: false; status: number; code: string; error: string; headRevision: number };

export type AppendPlan =
  | { kind: "done"; result: AppendResult }
  | { kind: "write"; plan: WritePlan; result: AppendResult };

/**
 * Plan one v2-shaped call: check it, decide with `planLedgerCall` whether it is accepted, a retry, or
 * refused, and fold its ops onto the checkpoint. An identical retry (same key, same body) answers with
 * the original revision and the outcomes stored with its ops; the same key with another body is refused.
 */
export async function planAppend(
  ctx: Reader,
  input: { userId: string; projectId: Id<"objects">; call: unknown; actor?: LedgerActor; now: number }
): Promise<AppendPlan> {
  const { userId, projectId } = input;
  const refuse = (status: number, code: string, error: string, headRevision = 0): AppendPlan => ({
    kind: "done",
    result: { ok: false, status, code, error, headRevision },
  });
  if (!(await ownedProject(ctx, userId, projectId))) return refuse(400, "wrong-project", "project-not-found");
  const parsed = parseLedgerCall(input.call);
  if (!parsed.ok) return refuse(400, "invalid", parsed.error);
  const call: LedgerCall = parsed.value;
  const ledger = await loadLedgerRow(ctx, userId, projectId);
  const headRevision = ledger?.revision ?? 0;

  // An identical retry is answered from what was stored, before anything is folded: it needs no fold,
  // and it still gets its answer when the log is too long to replay.
  const key = ledgerCallKey(call);
  const keyed = await ctx.db
    .query("handoffOps")
    .withIndex("by_user_project_idempotency", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("idempotencyKey", key))
    .take(call.ops.length + 1);
  const replayOf = (revision: number): AppendPlan => ({
    kind: "done",
    result: {
      ok: true,
      replay: true,
      revision,
      idempotencyKey: key,
      outcomes: keyed
        .filter((doc) => doc.revision === revision)
        .sort((a, b) => a.index - b.index)
        .flatMap((doc) => (doc.outcome ? [doc.outcome as unknown as OpOutcome] : [])),
    },
  });
  if (keyed.length && keyed[0].contentHash === ledgerCallContentHash(call)) return replayOf(keyed[0].revision);

  const loaded = await loadBase(ctx, userId, projectId, ledger);
  if (!loaded.ok) return refuse(loaded.code === "fold-failed" ? 500 : 409, loaded.code, loaded.error, headRevision);
  const { base } = loaded;
  const captureIds = call.ops.flatMap((op) => (op.type === "decision.approve" && typeof op.captureRef === "string" ? [op.captureRef] : []));
  const verified = await verifyPinnedCaptures(ctx, userId, projectId, captureIds);
  const planned = planLedgerCall({
    headRevision,
    lastSeq: base.lastSeq,
    existingKey: keyed.length ? { revision: keyed[0].revision, contentHash: keyed[0].contentHash } : null,
    call,
    context: agentContext(verified),
    actor: input.actor,
    at: input.now,
  });
  if (!planned.ok) return refuse(planned.status, planned.code, planned.error, planned.headRevision);
  if (planned.replay) return replayOf(planned.revision);

  // A replay folds the whole log in this transaction, so the log it leaves must be one a replay can read again.
  if (base.log && base.log.count + planned.entries.length > LEDGER_MAX_LOG_ENTRIES) {
    return refuse(409, "ledger-full", `This call adds ${planned.entries.length} ops to a log of ${base.log.count}; the most one transaction replays is ${LEDGER_MAX_LOG_ENTRIES}, and this call had to replay (${base.why}). Nothing was trimmed.`, headRevision);
  }
  let folded: ReturnType<typeof foldLedgerFrom>;
  try {
    folded = foldLedgerFrom(base.checkpoint, planned.entries);
  } catch (error) {
    return refuse(500, "fold-failed", error instanceof Error ? error.message : String(error), headRevision);
  }
  const outcomes = folded.state.outcomes;
  const outcomeBySeq = new Map(outcomes.map((record) => [record.seq, record.outcome]));
  let cache: Awaited<ReturnType<typeof planCacheFor>>;
  let checkpoint: CacheWrites<CheckpointDoc>;
  try {
    cache = await planCacheFor(ctx, userId, projectId, base, folded.state);
    checkpoint = planCheckpoint(userId, projectId, folded.checkpoint, base.stored);
  } catch (error) {
    return refuse(409, "too-large", error instanceof Error ? error.message : String(error), headRevision);
  }
  const plan: WritePlan = {
    ...emptyPlan(userId, projectId, ledger, input.now),
    head: { revision: planned.revision, opSeq: folded.state.opSeq, counters: folded.state.counters },
    newOps: planned.entries.map((entry) => opRow(entry, planned, outcomeBySeq.get(entry.seq))),
    outcomePatches: base.log ? outcomeRewrites(base.log.docs, base.state.outcomes) : [],
    ...cache,
    checkpoint,
  };
  return {
    kind: "write",
    plan,
    result: { ok: true, replay: false, revision: planned.revision, idempotencyKey: planned.idempotencyKey, outcomes: outcomes.map((record) => record.outcome) },
  };
}

// ---- A sync of saved v1 revisions (the shadow follow-up and the backfill) --------------------

export type SyncResult = {
  ok: boolean;
  /** `up-to-date`: nothing to fold. `wrong-project`: not this user's project. */
  code?: "up-to-date" | "wrong-project";
  folded: number;
  fromRevision: number;
  toRevision: number;
  /** Folded revisions whose window equals the snapshot (a clean one has no unchosen differences). */
  clean: number;
  differs: number;
  /** More saved revisions wait; the caller schedules another sync. */
  more: boolean;
  /** The first revision that could not be folded, and why. The sync stops there and retries it next time. */
  stuck?: { revision: number; error: string };
  /** The cache was rebuilt from the log because its fold version or position did not match, or its checkpoint could not be used. */
  replayed?: boolean;
  /** Why it was rebuilt. */
  replayedBecause?: string;
  writes?: WriteSummary;
};

export type SyncPlan =
  | { kind: "done"; result: SyncResult }
  | { kind: "write"; plan: WritePlan; result: SyncResult };

type Folded = { row: Doc<"handoffs">; check: CheckWrite };

/**
 * Plan folding the saved v1 revisions after the ledger's revision into the ledger, in order. Each
 * revision is the diff of its snapshot against the previous one, applied to the ledger as it stands,
 * and is compared with the ledger's window at once. It stops at the first revision it cannot fold:
 * skipping it would make every later fold wrong, so the ledger stays a faithful prefix and says where.
 * The fold continues from the checkpoint, so only the new revisions' ops are folded and no log is read.
 */
export async function planSync(
  ctx: Reader,
  input: { userId: string; projectId: Id<"objects">; maxRows?: number; now: number }
): Promise<SyncPlan> {
  const { userId, projectId, now } = input;
  const empty = (code: SyncResult["code"], fromRevision: number): SyncPlan => ({
    kind: "done",
    result: { ok: code !== "wrong-project", code, folded: 0, fromRevision, toRevision: fromRevision, clean: 0, differs: 0, more: false },
  });
  if (!(await ownedProject(ctx, userId, projectId))) return empty("wrong-project", 0);
  const ledger = await loadLedgerRow(ctx, userId, projectId);
  const fromRevision = ledger?.revision ?? 0;

  const batchSize = syncBatchSize(0, input.maxRows);
  const pending = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId).gt("revision", fromRevision))
    .order("asc")
    .take(batchSize + 1);
  if (pending.length === 0 && !needsReplay(ledger, ledger ? await lastLoggedSeq(ctx, userId, projectId) : 0)) {
    return empty("up-to-date", fromRevision);
  }

  const loaded = await loadBase(ctx, userId, projectId, ledger);
  const batch = pending.slice(0, batchSize);
  const more = pending.length > batchSize;

  const stuckAt = async (row: Doc<"handoffs">, error: string): Promise<CheckWrite> => ({
    revision: row.revision as number,
    handoffId: row._id,
    result: "failed",
    error,
    opCount: 0,
    existing: (await existingCheck(ctx, userId, projectId, row.revision as number)) ?? undefined,
  });
  const stuckPlan = async (row: Doc<"handoffs">, error: string): Promise<SyncPlan> => ({
    kind: "write",
    plan: { ...emptyPlan(userId, projectId, ledger, now), checks: [await stuckAt(row, error)] },
    result: { ok: false, folded: 0, fromRevision, toRevision: fromRevision, clean: 0, differs: 0, more: false, stuck: { revision: row.revision as number, error } },
  });
  if (!loaded.ok) {
    if (batch.length === 0) throw new Error(loaded.error);
    return await stuckPlan(batch[0], loaded.error);
  }
  const { base } = loaded;

  // The snapshot the first row is diffed against: the one before it, as the caller was shown it.
  let prev: HandoffProposalV1 | null = null;
  if (batch.length > 0 && fromRevision > 0) {
    const baseRow = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("revision", fromRevision))
      .first();
    const read = headFromRow(String(projectId), baseRow);
    if (read.kind !== "head") return await stuckPlan(batch[0], `the base revision ${fromRevision} cannot be read`);
    prev = read.head.proposal;
  }

  const folded: Folded[] = [];
  const newOps: OpRow[] = [];
  let state = base.state;
  let checkpoint = base.checkpoint;
  let logLength = base.lastSeq;
  let lastRevision = fromRevision;
  let stuck: { row: Doc<"handoffs">; error: string } | null = null;
  const pins = new Map<string, boolean>();
  for (const row of batch) {
    if (row.revision !== lastRevision + 1) {
      stuck = { row, error: `revision ${lastRevision + 1} is missing; the next saved one is ${row.revision}` };
      break;
    }
    const read = headFromRow(String(projectId), row);
    if (read.kind !== "head") {
      stuck = { row, error: read.kind === "unreadable" ? `the saved handoff cannot be read (${read.error})` : "the row is not a structured handoff" };
      break;
    }
    const { head } = read;
    const verified = await verifyPinnedCaptures(ctx, userId, projectId, approvalCaptureIds(head.proposal), pins);
    const step = stepV1Row({
      checkpoint,
      state,
      prev,
      row: { revision: head.revision, source: head.source, savedAt: head.savedAt, proposal: head.proposal },
      verifiedCaptures: verified,
    });
    if (!step.ok) {
      stuck = { row, error: `${step.kind}: ${step.error}` };
      break;
    }
    // After a replay the log is one a replay read, so it stays one; a checkpoint has no such limit.
    if (base.via === "replay" && logLength + step.entries.length > LEDGER_MAX_LOG_ENTRIES) {
      stuck = { row, error: `adding ${step.entries.length} ops would pass the ${LEDGER_MAX_LOG_ENTRIES} the ledger log may hold when it has to be replayed` };
      break;
    }
    const outcomeBySeq = new Map(step.outcomes.map((record) => [record.seq, record.outcome]));
    for (const entry of step.entries) newOps.push(opRow(entry, step.call as { idempotencyKey: string; contentHash: string }, outcomeBySeq.get(entry.seq)));
    logLength += step.entries.length;
    state = step.state;
    checkpoint = step.checkpoint;
    prev = head.proposal;
    lastRevision = head.revision;
    folded.push({
      row,
      check: {
        revision: head.revision,
        handoffId: row._id,
        result: step.comparison.diffCount ? "differs" : "clean",
        comparison: step.comparison,
        opCount: step.entries.length,
        existing: (await existingCheck(ctx, userId, projectId, head.revision)) ?? undefined,
      },
    });
  }

  const checks = folded.map((item) => item.check);
  if (stuck) checks.push(await stuckAt(stuck.row, stuck.error));
  const replay = base.via === "replay";
  const touchesCache = folded.length > 0 || replay;
  let cache: Pick<WritePlan, "items" | "workstreams" | "disputes"> = { items: NO_WRITES, workstreams: NO_WRITES, disputes: NO_WRITES };
  let checkpointWrites: CacheWrites<CheckpointDoc> = NO_WRITES;
  if (touchesCache) {
    try {
      cache = await planCacheFor(ctx, userId, projectId, base, state);
      checkpointWrites = planCheckpoint(userId, projectId, checkpoint, base.stored);
    } catch (error) {
      // Too large to store: nothing of this batch is written, and the first revision of it says why.
      if (batch.length === 0) throw error;
      return await stuckPlan(batch[0], error instanceof Error ? error.message : String(error));
    }
  }
  const plan: WritePlan = {
    ...emptyPlan(userId, projectId, ledger, now),
    head: touchesCache ? { revision: lastRevision, opSeq: state.opSeq, counters: state.counters } : null,
    newOps,
    outcomePatches: base.log ? outcomeRewrites(base.log.docs, base.state.outcomes) : [],
    ...cache,
    checkpoint: checkpointWrites,
    checks,
    pruneChecks: await planCheckPruning(ctx, userId, projectId, checks),
  };
  const clean = folded.filter((item) => item.check.result === "clean").length;
  return {
    kind: "write",
    plan,
    result: {
      ok: !stuck,
      folded: folded.length,
      fromRevision,
      toRevision: lastRevision,
      clean,
      differs: folded.length - clean,
      more: more && !stuck && folded.length > 0,
      ...(stuck ? { stuck: { revision: stuck.row.revision as number, error: stuck.error } } : {}),
      ...(replay ? { replayed: true, replayedBecause: base.why ?? "" } : {}),
    },
  };
}
