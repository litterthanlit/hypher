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
 * Limits (shared/ledgerStore.ts has the numbers and where they come from): the log is read whole and
 * folded again on every call, so it is capped at LEDGER_MAX_LOG_ENTRIES and read with `take`, never
 * `collect`. A sync folds as many rows as the fold budget allows. Cache rows are written only when
 * they changed. A call that would pass a limit is refused by name, never trimmed.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  foldLedger,
  LEDGER_FOLD_VERSION,
  type LedgerOutcomeRecord,
  type LedgerState,
  type OpOutcome,
} from "../../shared/ledgerFold";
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

/** The whole log in seq order, bounded: one more than the cap is read to tell "full" from "exactly full". */
async function readLog(ctx: Reader, userId: string, projectId: Id<"objects">): Promise<LogRead> {
  const docs = await ctx.db
    .query("handoffOps")
    .withIndex("by_user_project_seq", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .take(LEDGER_MAX_LOG_ENTRIES + 1);
  if (docs.length > LEDGER_MAX_LOG_ENTRIES) {
    return {
      ok: false,
      code: "ledger-full",
      error: `The ledger log holds ${LEDGER_MAX_LOG_ENTRIES} ops, the most one transaction folds. Nothing was trimmed. Folding from a checkpoint comes before this limit can be raised.`,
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
  checks: CheckWrite[];
  now: number;
};

export type WriteSummary = {
  opsAppended: number;
  outcomesRewritten: number;
  cacheInserted: number;
  cacheReplaced: number;
  cacheRemoved: number;
  checksWritten: number;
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
    checksWritten: plan.checks.length,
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
    userId: input.userId,
    projectId: input.projectId,
    ledger: null,
    mode: "off",
    head: null,
    newOps: [],
    outcomePatches: [],
    items: NO_WRITES,
    workstreams: NO_WRITES,
    disputes: NO_WRITES,
    checks: [{ revision: input.revision, handoffId: input.handoffId, result: "failed", error: input.error, opCount: 0, existing: existing ?? undefined }],
    now: input.now,
  };
  await applyPlan(ctx, plan);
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
 * refused, and fold the log with its ops added. An identical retry (same key, same body) answers with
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

  // An identical retry is answered from what was stored, before the log is read: it needs no fold, and
  // it still gets its answer when the log has since filled up.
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

  const log = await readLog(ctx, userId, projectId);
  if (!log.ok) return refuse(409, log.code, log.error, headRevision);
  const captureIds = call.ops.flatMap((op) => (op.type === "decision.approve" && typeof op.captureRef === "string" ? [op.captureRef] : []));
  const verified = await verifyPinnedCaptures(ctx, userId, projectId, captureIds);
  const planned = planLedgerCall({
    headRevision,
    lastSeq: log.entries.length,
    existingKey: keyed.length ? { revision: keyed[0].revision, contentHash: keyed[0].contentHash } : null,
    call,
    context: agentContext(verified),
    actor: input.actor,
    at: input.now,
  });
  if (!planned.ok) return refuse(planned.status, planned.code, planned.error, planned.headRevision);
  if (planned.replay) return replayOf(planned.revision);

  if (log.entries.length + planned.entries.length > LEDGER_MAX_LOG_ENTRIES) {
    return refuse(409, "ledger-full", `This call adds ${planned.entries.length} ops to a log of ${log.entries.length}; the most one transaction folds is ${LEDGER_MAX_LOG_ENTRIES}. Nothing was trimmed.`, headRevision);
  }
  const entries = [...log.entries, ...planned.entries];
  let state: LedgerState;
  try {
    state = foldLedger(entries);
  } catch (error) {
    return refuse(500, "fold-failed", error instanceof Error ? error.message : String(error), headRevision);
  }
  const outcomes = state.outcomes.slice(log.entries.length);
  const outcomeBySeq = new Map(outcomes.map((record) => [record.seq, record.outcome]));
  let cache: Awaited<ReturnType<typeof planCache>>;
  try {
    cache = await planCache(ctx, userId, projectId, state);
  } catch (error) {
    return refuse(409, "too-large", error instanceof Error ? error.message : String(error), headRevision);
  }
  const replay = needsReplay(ledger, log.entries.length);
  const plan: WritePlan = {
    userId,
    projectId,
    ledger,
    mode: "off",
    head: { revision: planned.revision, opSeq: state.opSeq, counters: state.counters },
    newOps: planned.entries.map((entry) => opRow(entry, planned, outcomeBySeq.get(entry.seq))),
    outcomePatches: replay ? outcomeRewrites(log.docs, state.outcomes.slice(0, log.entries.length)) : [],
    ...cache,
    checks: [],
    now: input.now,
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
  /** The cache was rebuilt from the log because its fold version or position did not match. */
  replayed?: boolean;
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

  const pending = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId).gt("revision", fromRevision))
    .order("asc")
    .take(syncBatchSize(0, input.maxRows) + 1);
  if (pending.length === 0 && !needsReplay(ledger, ledger ? await lastLoggedSeq(ctx, userId, projectId) : 0)) {
    return empty("up-to-date", fromRevision);
  }

  const log = await readLog(ctx, userId, projectId);
  const batchSize = syncBatchSize(log.ok ? log.entries.length : 0, input.maxRows);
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
    plan: {
      userId, projectId, ledger, mode: "off", head: null, newOps: [], outcomePatches: [],
      items: NO_WRITES, workstreams: NO_WRITES, disputes: NO_WRITES, checks: [await stuckAt(row, error)], now,
    },
    result: { ok: false, folded: 0, fromRevision, toRevision: fromRevision, clean: 0, differs: 0, more: false, stuck: { revision: row.revision as number, error } },
  });
  if (!log.ok) {
    if (batch.length === 0) throw new Error(log.error);
    return await stuckPlan(batch[0], log.error);
  }

  let state: LedgerState;
  try {
    state = foldLedger(log.entries);
  } catch (error) {
    if (batch.length === 0) throw error;
    return await stuckPlan(batch[0], error instanceof Error ? error.message : String(error));
  }

  // The snapshot the first row is diffed against: the one before it, as the caller was shown it.
  let prev: HandoffProposalV1 | null = null;
  if (batch.length > 0 && fromRevision > 0) {
    const baseRow = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("revision", fromRevision))
      .first();
    const base = headFromRow(String(projectId), baseRow);
    if (base.kind !== "head") return await stuckPlan(batch[0], `the base revision ${fromRevision} cannot be read`);
    prev = base.head.proposal;
  }

  const folded: Folded[] = [];
  const newOps: OpRow[] = [];
  let entries = log.entries;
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
      log: entries,
      state,
      prev,
      row: { revision: head.revision, source: head.source, savedAt: head.savedAt, proposal: head.proposal },
      verifiedCaptures: verified,
    });
    if (!step.ok) {
      stuck = { row, error: `${step.kind}: ${step.error}` };
      break;
    }
    if (entries.length + step.entries.length > LEDGER_MAX_LOG_ENTRIES) {
      stuck = { row, error: `adding ${step.entries.length} ops would pass the ${LEDGER_MAX_LOG_ENTRIES} the ledger log may hold` };
      break;
    }
    const outcomeBySeq = new Map(step.outcomes.map((record) => [record.seq, record.outcome]));
    for (const entry of step.entries) newOps.push(opRow(entry, step.call as { idempotencyKey: string; contentHash: string }, outcomeBySeq.get(entry.seq)));
    entries = step.entries.length ? [...entries, ...step.entries] : entries;
    state = step.state;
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
  const replay = needsReplay(ledger, log.entries.length);
  const touchesCache = folded.length > 0 || replay;
  const cache = touchesCache
    ? await planCache(ctx, userId, projectId, state)
    : { items: NO_WRITES, workstreams: NO_WRITES, disputes: NO_WRITES };
  const plan: WritePlan = {
    userId,
    projectId,
    ledger,
    mode: "off",
    head: touchesCache ? { revision: lastRevision, opSeq: state.opSeq, counters: state.counters } : null,
    newOps,
    outcomePatches: replay ? outcomeRewrites(log.docs, state.outcomes.slice(0, log.entries.length)) : [],
    ...cache,
    checks,
    now,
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
      ...(replay ? { replayed: true } : {}),
    },
  };
}
