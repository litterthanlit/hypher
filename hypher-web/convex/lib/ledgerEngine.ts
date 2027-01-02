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
 * Mode `on` (slice 4b). `planV1Commit` and `planV1Resume` are the v1 save and resume of a project whose
 * ledger is the truth: a save is diffed against the view the caller was shown, rebased onto the ledger,
 * folded, and planned together with the window its `handoffs` row holds; a resume serves the window of the
 * caller's branch. A refusal there is a plain answer with nothing written; it never falls back to a write
 * that goes around the ledger.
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
  activeItems,
  foldLedgerFrom,
  isClosed,
  latestWorkstream,
  LEDGER_FOLD_VERSION,
  stateOfCheckpoint,
  upgradeCheckpoint,
  workstreamOf,
  type LedgerCheckpoint,
  type LedgerOutcomeRecord,
  type LedgerState,
  type OpOutcome,
} from "../../shared/ledgerFold";
import { checkpointFromRows, checkpointRows, LEDGER_CHECKPOINT_MAX_PARTS } from "../../shared/ledgerCheckpoint";
import { planLedgerCall } from "../../shared/ledgerCall";
import {
  callRefIndex,
  ledgerCallContentHash,
  ledgerCallKey,
  parseLedgerCall,
  type LedgerActor,
  type LedgerCall,
  type LedgerLogEntry,
  type LedgerRawOp,
} from "../../shared/ledgerOps";
import type { ShadowComparison } from "../../shared/ledgerShadow";
import {
  agentContext,
  cacheRows,
  diffCache,
  entryOfRow,
  humanContext,
  ledgerModeOf,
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
import { approvalCaptureIds, stepV1Row, stepV1Save, v1CallKey, WEB_NOTES_KEY, type SourcesOf } from "../../shared/ledgerSync";
import { lastAgentSave, savesAgentWork, windowRowDoc } from "./handoffRows";
import { LEDGER_READ_HINT, LEDGER_TOOLS_LINE } from "../../shared/ledgerApi";
import { NOTHING_SAVED_NEXT, renderNoHandoffNote } from "../../shared/handoffNote";
import { renderLedgerNote, type BranchSave } from "../../shared/ledgerNote";
import { describeOtherWork, findOtherWork, lastSeenAt, leaveTrail, NOT_AGENTS, OTHER_WORK_MS, type AgentSighting } from "../../shared/otherWork";
import { capturePinnedAsDecision } from "./captureChecks";
import { wentWithItsNote } from "../../shared/rejectedIdeas";
import { findSecretInValue } from "../../shared/secretScan";
import { buildV1Window, NO_GOAL_YET, NO_NEXT_ACTION_YET } from "../../shared/ledgerV1";
import {
  canonicalJson,
  compareRepoSnapshot,
  headFromRow,
  isUnobservedRepoSnapshot,
  parseHandoffProposal,
  parseHandoffProposalLenient,
  knownFieldsV1,
  saysTheSame,
  UNOBSERVED_GIT_REF,
  wordsKey,
  type HandoffProposalV1,
  type RepoSnapshot,
  type StructuredHandoffHead,
} from "../../shared/structuredHandoff";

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
  /** `checkpoint`: the stored checkpoint is trusted. `replay`: the log was folded again, or an older fold's checkpoint read again. */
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
  /** The log a replay read, to rewrite the outcomes it stored; null when the fold goes on from a checkpoint. */
  log: { docs: Doc<"handoffOps">[]; count: number } | null;
  /** The ops of the person's web notes, which `state` holds and the log does not yet (`loadStart`). */
  unsaved?: OpRow[];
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
  stored: Doc<"ledgerCheckpoints">[],
  version: number = LEDGER_FOLD_VERSION
): { ok: true; checkpoint: LedgerCheckpoint | null } | { ok: false; why: string } {
  if (!ledger) return lastSeq === 0 ? { ok: true, checkpoint: null } : { ok: false, why: "the log has ops and the project has no ledger row" };
  if (ledger.foldVersion !== version) {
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
 *
 * After an update of the fold it goes on from the checkpoint the older fold left (`upgradeCheckpoint`): the
 * log is not folded again, so nothing gets another number and no log is too long. The cache rows are all
 * compared, as after a replay.
 */
async function loadBase(ctx: Reader, userId: string, projectId: Id<"objects">, ledger: LedgerRow | null): Promise<BaseResult> {
  const lastSeq = await lastLoggedSeq(ctx, userId, projectId);
  const stored = await readCheckpointDocs(ctx, userId, projectId);
  const trusted = trustCheckpoint(ledger, lastSeq, stored);
  if (trusted.ok) {
    return { ok: true, base: { via: "checkpoint", why: null, checkpoint: trusted.checkpoint, state: stateOfCheckpoint(trusted.checkpoint), lastSeq, stored, log: null } };
  }
  const older = ledger && ledger.foldVersion < LEDGER_FOLD_VERSION ? trustCheckpoint(ledger, lastSeq, stored, ledger.foldVersion) : null;
  const upgraded = older?.ok && older.checkpoint ? upgradeCheckpoint(older.checkpoint) : null;
  if (upgraded) {
    return { ok: true, base: { via: "replay", why: trusted.why, checkpoint: upgraded, state: stateOfCheckpoint(upgraded), lastSeq, stored, log: null } };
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

/** What the person wrote on the web before an agent saved, as a handoff. `sourcesOf` is the notes that say a line of it. */
export type WebNotes = { proposal: HandoffProposalV1; savedAt: number; sourcesOf: SourcesOf };

/** A project no agent has saved in, whose ledger is on or begins with the first save. `notes` is null when the person wrote none. */
export type LedgerStart = { notes: WebNotes | null };

/** The person's notes beside what the ledger holds. Words it has already stay as the ledger says, also when the person retired them there. */
function besideLedger(state: LedgerState, notes: HandoffProposalV1): HandoffProposalV1 {
  const held = buildV1Window({ state, repo: notes.repo }).proposal;
  const has = new Set(state.items.filter((item) => !wentWithItsNote(item)).map((item) => wordsKey(item.text)));
  const isNew = (text: string) => !has.has(wordsKey(text));
  return {
    ...notes,
    goal: held.goal === NO_GOAL_YET ? notes.goal : held.goal,
    nextAction: held.nextAction === NO_NEXT_ACTION_YET ? notes.nextAction : held.nextAction,
    constraints: [...held.constraints, ...notes.constraints.filter(isNew)],
    decisions: [...held.decisions, ...notes.decisions.filter((item) => isNew(item.decision))],
    sources: [...notes.sources, ...held.sources],
  };
}

/**
 * `loadBase` for a project no agent has saved in. Until one does, the person's web notes are folded in memory on
 * every read, so a note they change or exclude is never kept. The first agent's accepted call stores them beside
 * its own ops, at the revision it had read: no writer is told of a change it was shown. They are agent ops, as an
 * agent can write project memory too, so nothing here counts as the person's approval.
 *
 * `into` is that first call. What the person wrote on no branch goes to the branch it works on. A goal the call
 * sets replaces theirs here, because a second goal in one call would move their tasks out of the note.
 */
async function loadStart(
  ctx: Reader,
  userId: string,
  projectId: Id<"objects">,
  ledger: LedgerRow | null,
  notes: WebNotes | null | undefined,
  revision: number,
  into?: { repo: RepoSnapshot; setsGoal: boolean }
): Promise<BaseResult> {
  const loaded = await loadBase(ctx, userId, projectId, ledger);
  if (!loaded.ok || !notes) return loaded;
  const { base } = loaded;
  const proposal = { ...besideLedger(base.state, notes.proposal), ...(into ? { repo: into.repo } : {}) };
  if (into?.setsGoal) proposal.goal = buildV1Window({ state: base.state, repo: into.repo }).proposal.goal;
  // A goal is kept with a next action, also where they gave none.
  if (proposal.goal !== NO_GOAL_YET && proposal.nextAction === NO_NEXT_ACTION_YET) proposal.nextAction = NOTHING_SAVED_NEXT;
  const step = stepV1Save({
    checkpoint: base.checkpoint,
    state: base.state,
    prev: null,
    row: { revision, source: "human", savedAt: notes.savedAt, proposal },
    // `loadWebNotes` checked each pin as it read it. A call may ask the database 4,096 times, and there can be more pins.
    verifiedCaptures: new Set(approvalCaptureIds(notes.proposal)),
    sourcesOf: notes.sourcesOf,
  });
  if (!step.ok) return { ok: false, code: "fold-failed", error: step.error };
  if (!step.call) return loaded;
  const call = { ...step.call, idempotencyKey: WEB_NOTES_KEY };
  const outcomes = new Map(step.outcomes.map((record) => [record.seq, record.outcome]));
  return {
    ok: true,
    base: {
      ...base,
      // No cache row holds them yet, so every one is compared, as after a replay.
      via: "replay",
      why: base.why ?? "the web notes are not in the log yet",
      checkpoint: step.checkpoint,
      state: { ...step.state, outcomes: [...base.state.outcomes, ...step.outcomes] },
      lastSeq: base.lastSeq + step.entries.length,
      unsaved: step.entries.map((entry) => opRow(entry, call, outcomes.get(entry.seq))),
    },
  };
}

/**
 * The captures, among `ids`, that are project-owned, active, and pinned as a decision. The same
 * rule (`captureStandsInProject`, then the pin) as `validateProposalSources` in structuredHandoffs.ts,
 * which decides whether a v1 save may call a decision approved; a test holds the two together.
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
      pinned = capturePinnedAsDecision(capture, userId, projectId);
      known.set(id, pinned);
    }
    if (pinned) verified.add(id);
  }
  return verified;
}

/**
 * The pins that approved a decision which was since replaced or retired, and back no active one. An
 * agent may not approve with them again: that would undo the person's newer decision with their older one.
 */
function spentPins(state: LedgerState): Set<string> {
  const refs = (active: boolean) => state.items.flatMap((item) => (item.approvedVia && (item.status !== "retired") === active ? [item.approvedVia] : []));
  const inUse = new Set(refs(true));
  return new Set(refs(false).filter((ref) => !inUse.has(ref)));
}

/** In force as the person's own decision, approved or written by them, so an agent's replacement waits for their answer. */
const heldByPerson = (item: { status: string; origin: string }) =>
  item.status === "approved" || (item.origin === "human" && item.status !== "retired");

/** The person's decision this suggestion was proposed to replace, directly or as better words for another suggestion. */
function heldAncestor(checkpoint: LedgerCheckpoint, id: string, merged: ReadonlyMap<string, string>): string | null {
  const seen = new Set<string>();
  for (let at = checkpoint.items.find((item) => item.id === id); at && !seen.has(at.id);) {
    seen.add(at.id);
    const parent = at.claimOn ?? merged.get(at.id);
    if (!parent) break;
    at = checkpoint.items.find((item) => item.id === parent);
    if (at && heldByPerson(at)) return at.id;
  }
  return null;
}

/**
 * The snapshot with the pin that says each approved decision listed first, because the ledger records
 * the first one as what approved it.
 */
async function matchingPinFirst(ctx: Reader, snapshot: HandoffProposalV1, usable: ReadonlySet<string>): Promise<HandoffProposalV1> {
  const decisions = [];
  for (const decision of snapshot.decisions) {
    let match: string | undefined;
    if (decision.status === "approved") {
      for (const ref of decision.sourceRefs ?? []) {
        const id = snapshot.sources.find((source) => source.ref === ref && source.kind === "capture")?.sourceId;
        const capture = id && usable.has(id) ? await ctx.db.get(id as Id<"objects">) : null;
        if (capture && saysTheSame(decision.decision, capture.content ?? capture.name ?? "")) { match = ref; break; }
      }
      // The matching pin may already have been spent. Never let the v1 adapter fall
      // back to a different pin from the same list. Carried approvals need no new op.
      if (!match) {
        const { status: _status, ...reported } = decision;
        decisions.push(reported);
        continue;
      }
    }
    decisions.push(match ? { ...decision, sourceRefs: [match, ...(decision.sourceRefs ?? []).filter((ref) => ref !== match)] } : decision);
  }
  return { ...snapshot, decisions };
}

/**
 * The approvals of one call that cite a verified pin saying what their decision says. A pin on
 * something else approves nothing, so an agent cannot borrow one for a decision of its own.
 */
async function approvalsInPinnedWords(ctx: Reader, ops: readonly LedgerRawOp[], state: LedgerState, verified: ReadonlySet<string>): Promise<Set<LedgerRawOp>> {
  const matching = new Set<LedgerRawOp>();
  for (const op of ops) {
    if (op.type !== "decision.approve" || typeof op.id !== "string" || typeof op.captureRef !== "string" || !verified.has(op.captureRef)) continue;
    const earlier = callRefIndex(op.id);
    const text = earlier === null ? state.items.find((item) => item.id === op.id)?.text : ops[earlier]?.text;
    const capture = await ctx.db.get(op.captureRef as Id<"objects">);
    if (typeof text === "string" && saysTheSame(text, capture?.content ?? capture?.name ?? "")) matching.add(op);
  }
  return matching;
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
  | {
      kind: "write";
      plan: WritePlan;
      result: AppendResult;
      /**
       * Mode `on` only: the v1 window of the call's branch after it, which the `handoffs` row of this
       * revision holds. A project whose ledger is the truth keeps one row per accepted call.
       */
      window?: HandoffProposalV1;
      /** The call's content hash, for that row's request fingerprint. */
      contentHash: string;
    };

// A first save on an unseen branch can carry a goal borrowed at resume. Once a branch closes,
// neither that writer nor a late writer on the closed branch can safely reuse its old view.
function branchSaveProblem(state: LedgerState, branch: string, base: number, goal: unknown) {
  const own = workstreamOf(state, branch);
  if ((own ? [own] : state.workstreams).some(ws => ws.lastClose && ws.lastClose.revision > base)) {
    return { code: "stale-revision", error: "A branch closed since this view. Resume again before saving. Nothing was saved." };
  }
  if (isClosed(own) && (!goal || goal === NO_GOAL_YET)) {
    return { code: "branch-closed", error: "This branch is closed. To start new work here, save with an explicit goal." };
  }
  return null;
}

/**
 * Plan one v2-shaped call: check it, decide with `planLedgerCall` whether it is accepted, a retry, or
 * refused, and fold its ops onto the checkpoint. An identical retry (same key, same body) answers with
 * the original revision and the outcomes stored with its ops; the same key with another body is refused.
 */
export async function planAppend(
  ctx: Reader,
  input: {
    userId: string;
    projectId: Id<"objects">;
    call: unknown;
    actor?: LedgerActor;
    origin?: "agent" | "human";
    revokedApprovals?: Record<string, string>;
    /** Set when this call begins the ledger, which is then in mode `on`. */
    start?: LedgerStart | null;
    now: number;
  }
): Promise<AppendPlan> {
  const { userId, projectId } = input;
  const refuse = (status: number, code: string, error: string, headRevision = 0): AppendPlan => ({
    kind: "done",
    result: { ok: false, status, code, error, headRevision },
  });
  if (!(await ownedProject(ctx, userId, projectId))) return refuse(400, "wrong-project", "project-not-found");
  // The server makes a person's calls from what they do. Deleting one long note can take back more items than an agent may send.
  const parsed = parseLedgerCall(input.call, input.origin === "human" ? LEDGER_MAX_LOG_ENTRIES : undefined);
  if (!parsed.ok) return refuse(400, "invalid", parsed.error);
  const call: LedgerCall = parsed.value;
  if (input.origin !== "human" && call.ops.some(op => op.type === "workstream.close")) {
    return refuse(403, "owner-only", "Only the project owner can close a branch in Pulse.");
  }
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

  // In mode `on` every accepted call writes the row v1 readers read, so the ledger and the saved
  // handoffs must be at the same revision before this call takes the next one.
  const onMode = Boolean(input.start) || ledgerModeOf(ledger) === "on";
  if (onMode && ledger) {
    const newest = await newestSavedRevision(ctx, userId, projectId);
    const apart = outOfStep(ledger, newest);
    if (apart) return refuse(409, "ledger-out-of-step", `In mode on the ledger and the saved handoffs move together, and they are apart: ${apart} Nothing was written.`, headRevision);
  }

  const goal = call.ops.find(op => op.type === "seal" && op.goal)?.goal;
  const loaded = await loadStart(ctx, userId, projectId, ledger, input.start?.notes, call.baseRevision, { repo: call.repo, setsGoal: Boolean(goal) });
  if (!loaded.ok) return refuse(loaded.code === "fold-failed" ? 500 : 409, loaded.code, loaded.error, headRevision);
  const { base } = loaded;
  if (input.origin !== "human") {
    const problem = branchSaveProblem(base.state, call.repo.branch, call.baseRevision, goal);
    if (problem) return refuse(409, problem.code, problem.error, headRevision);
  }
  const captureIds = call.ops.flatMap((op) => (op.type === "decision.approve" && typeof op.captureRef === "string" ? [op.captureRef] : []));
  const verified = await verifyPinnedCaptures(ctx, userId, projectId, captureIds);
  if (input.origin !== "human") for (const ref of spentPins(base.state)) verified.delete(ref);
  const inPinnedWords = await approvalsInPinnedWords(ctx, call.ops, base.state, verified);
  const revoked = input.origin === "human" && input.revokedApprovals ? new Map(Object.entries(input.revokedApprovals)) : undefined;
  const contextOf = input.origin === "human" ? humanContext(verified, revoked) : agentContext(verified);
  const planned = planLedgerCall({
    headRevision,
    lastSeq: base.lastSeq,
    existingKey: keyed.length ? { revision: keyed[0].revision, contentHash: keyed[0].contentHash } : null,
    call,
    context: (op) => op.type === "decision.approve" && !inPinnedWords.has(op) ? { origin: contextOf(op).origin } : contextOf(op),
    actor: input.actor,
    at: input.now,
    tasks: base.state.workstreams.find((ws) => ws.branch === call.repo.branch)?.tasks,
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
  // A replacement that reused an existing suggestion has no claimOn link.
  // As on the approval page, its held retirement's original op names the suggestion.
  const mergedParents = new Map<string, string>();
  const heldOutcome = async (seq: number) => outcomeBySeq.get(seq) ?? (await ctx.db.query("handoffOps")
    .withIndex("by_user_project_seq", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("seq", seq))
    .first())?.outcome;
  if (onMode && outcomes.some(({ index, outcome }) => outcome.status === "merged" && call.ops[index]?.type === "decision.supersede")) {
    for (const dispute of folded.state.disputes) {
      for (const claim of dispute.claims) {
        if (claim.kind !== "retire" || claim.itemId) continue;
        const first = await heldOutcome(claim.seq);
        if (first?.status === "disputed" && first.id) mergedParents.set(first.id, dispute.subject);
      }
    }
  }
  // The fold coalesces retirements of equal standing. A second supersede
  // reusing different existing words would therefore lose its target and
  // invite approval as a standalone decision. Refuse before writing the call.
  if (onMode) for (const { index, outcome } of outcomes) {
    const op = call.ops[index];
    if (outcome.status !== "merged" || op?.type !== "decision.supersede" || typeof op.id !== "string") continue;
    const ref = callRefIndex(op.id);
    const earlier = ref === null ? null : outcomes[ref]?.outcome;
    const subject = earlier && "id" in earlier ? earlier.id : op.id;
    // Rewording a waiting replacement with words already on record would drop what it waits to replace.
    if (subject && base.state.items.find((item) => item.id === subject)?.status !== "retired") {
      const waitsOn = heldAncestor(folded.checkpoint, subject, mergedParents);
      if (waitsOn && waitsOn !== outcome.id && heldAncestor(folded.checkpoint, outcome.id, mergedParents) !== waitsOn) {
        return refuse(409, "pending-replacement", `${subject} is waiting to replace ${waitsOn}, and ${outcome.id} already says these words. Supersede ${waitsOn} with them instead. Nothing was saved.`, headRevision);
      }
    }
    const claims = folded.state.disputes.find((row) => row.subject === subject)?.claims;
    if (!claims || claims.some((claim) => claim.itemId === outcome.id)) continue;
    const held = claims.find((claim) => claim.kind === "retire");
    if (!held || !folded.state.items.some((item) => item.id === subject && heldByPerson(item))) continue;
    const first = await heldOutcome(held.seq);
    if (first?.status === "disputed" && first.id === outcome.id) continue;
    return refuse(409, "pending-replacement", `Resolve the pending change to ${subject} before reusing a different suggestion. Nothing was saved.`, headRevision);
  }
  let cache: Awaited<ReturnType<typeof planCacheFor>>;
  let checkpoint: CacheWrites<CheckpointDoc>;
  try {
    cache = await planCacheFor(ctx, userId, projectId, base, folded.state);
    checkpoint = planCheckpoint(userId, projectId, folded.checkpoint, base.stored);
  } catch (error) {
    return refuse(409, "too-large", error instanceof Error ? error.message : String(error), headRevision);
  }
  let window: HandoffProposalV1 | undefined;
  if (onMode) {
    const built = windowOf(folded.state, call.repo);
    if (!built.ok) return refuse(500, "window-invalid", `The ledger's window for this branch is not a handoff v1 readers accept: ${built.error}`, headRevision);
    window = built.window;
  }
  const plan: WritePlan = {
    ...emptyPlan(userId, projectId, ledger, input.now),
    ...(input.start ? { mode: "on" } : {}),
    head: { revision: planned.revision, opSeq: folded.state.opSeq, counters: folded.state.counters },
    newOps: [...(base.unsaved ?? []), ...planned.entries.map((entry) => opRow(entry, planned, outcomeBySeq.get(entry.seq)))],
    outcomePatches: base.log ? outcomeRewrites(base.log.docs, base.state.outcomes) : [],
    ...cache,
    checkpoint,
  };
  return {
    kind: "write",
    plan,
    ...(window ? { window } : {}),
    contentHash: planned.contentHash,
    result: { ok: true, replay: false, revision: planned.revision, idempotencyKey: planned.idempotencyKey, outcomes: outcomes.map((record) => record.outcome) },
  };
}

/** What a `record_ops` call leaves in Pulse, the way a v1 save leaves its event: one writeback row per accepted call. */
export type AppendEvent = { source: string; title: string; body: string; repo?: string };

/**
 * Plan one call and store it, in this transaction: the log, the folded rows, the checkpoint, the ledger
 * row, and, in mode `on`, the `handoffs` row of this revision (the window of the call's branch), which is
 * what a v1 reader of the project reads. `event`, when given, is also inserted as a writeback and linked
 * from that row. A refused or replayed call writes nothing. Used by the internal `appendCall` and by
 * `record_ops`, which checks the project, the repository, and the mode before it gets here.
 */
export async function appendAndStore(
  ctx: Writer & Reader,
  input: {
    userId: string;
    projectId: Id<"objects">;
    call: unknown;
    actor?: LedgerActor;
    origin?: "agent" | "human";
    revokedApprovals?: Record<string, string>;
    sealFingerprint?: string;
    start?: LedgerStart | null;
    now: number;
    /** The writeback to leave, given what the call did; called only for an accepted call that stores a row. */
    event?: (done: { revision: number; outcomes: OpOutcome[]; branch: string }) => AppendEvent;
  }
): Promise<{ result: AppendResult; handoffId?: Id<"handoffs">; eventId?: Id<"agentEvents">; branch?: string }> {
  const planned = await planAppend(ctx, {
    userId: input.userId,
    projectId: input.projectId,
    call: input.call,
    actor: input.actor,
    origin: input.origin,
    revokedApprovals: input.revokedApprovals,
    start: input.start,
    now: input.now,
  });
  if (planned.kind !== "write") return { result: planned.result };
  let handoffId: Id<"handoffs"> | undefined;
  let eventId: Id<"agentEvents"> | undefined;
  // In mode `on` every accepted call also writes the row v1 readers read: the window of the call's branch.
  if (planned.window && planned.result.ok) {
    handoffId = await ctx.db.insert("handoffs", windowRowDoc({
      userId: input.userId,
      projectId: input.projectId,
      now: input.now,
      window: planned.window,
      source: input.actor?.agent ?? "ledger",
      agentSave: planned.plan.newOps.some(savesAgentWork),
      revision: planned.result.revision,
      idempotencyKey: planned.result.idempotencyKey,
      requestFingerprint: planned.contentHash,
      ...(input.sealFingerprint ? { sealFingerprint: input.sealFingerprint } : {}),
    }));
    if (input.event) {
      const event = input.event({ revision: planned.result.revision, outcomes: planned.result.outcomes, branch: planned.window.repo.branch });
      eventId = await ctx.db.insert("agentEvents", {
        userId: input.userId,
        projectId: input.projectId,
        source: event.source,
        kind: "handoff",
        title: event.title,
        body: event.body,
        suggestedActions: [planned.window.nextAction],
        branch: planned.window.repo.branch,
        commitSha: planned.window.repo.commit,
        status: "reviewed",
        createdAt: input.now,
        reviewedAt: input.now,
        ...(event.repo ? { repo: event.repo } : {}),
      });
      await ctx.db.patch(handoffId, { eventId });
    }
  }
  await applyPlan(ctx, planned.plan);
  return { result: planned.result, ...(handoffId ? { handoffId } : {}), ...(eventId ? { eventId } : {}), ...(planned.window ? { branch: planned.window.repo.branch } : {}) };
}

// ---- A sync of saved v1 revisions (the shadow follow-up and the backfill) --------------------

export type SyncResult = {
  ok: boolean;
  /** `up-to-date`: nothing to fold. `wrong-project`: not this user's project. `mode-on`: the project's saves fold themselves. */
  code?: "up-to-date" | "wrong-project" | "mode-on";
  /** Why a sync did nothing, when `code` does not say enough. */
  message?: string;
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
    if (base.log && logLength + step.entries.length > LEDGER_MAX_LOG_ENTRIES) {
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

// ---- Mode on: a v1 save and a resume through the ledger (slice 4b) ---------------------------

/** The newest saved revision of the project, 0 for none: what a v1 caller calls the head. */
async function newestSavedRevision(ctx: Reader, userId: string, projectId: Id<"objects">): Promise<number> {
  const row = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .first();
  return typeof row?.revision === "number" ? row.revision : 0;
}

/** Why the ledger cannot take the next revision: it is not at the revision of the newest saved handoff. Null when it is. */
function outOfStep(ledger: LedgerRow, newest: number): string | null {
  if (ledger.revision === newest) return null;
  return ledger.revision < newest
    ? `the ledger is at revision ${ledger.revision} and the saved handoffs are at revision ${newest}, so ${newest - ledger.revision} of them are not in it.`
    : `the ledger is at revision ${ledger.revision} and the newest saved handoff is revision ${newest}.`;
}

/** The v1 window of a branch as a handoff the strict parser accepts, which is what every installed CLI reads. */
function windowOf(state: LedgerState, repo: RepoSnapshot): { ok: true; window: HandoffProposalV1 } | { ok: false; error: string } {
  const parsed = parseHandoffProposal(buildV1Window({ state, repo }).proposal);
  return parsed.ok ? { ok: true, window: parsed.value } : { ok: false, error: parsed.error };
}

/**
 * The view a v1 caller was shown at a saved revision. It is the row's window, except for the writer of
 * that very row, when the row kept what that writer sent: an installed CLI does not read again after it
 * saves, it builds its next snapshot from what it sent, and the window differs from that whenever other
 * writers' changes merged into the same save. Diffed against the window, the next save would look like
 * it removed decisions it never saw.
 *
 * For that writer the view is what it sent, plus the window's decisions that its new snapshot says
 * (carries, or names in `supersedes`): a caller that did read the window again may build on those, and
 * they are visibly the ones it saw. The cost of this guess is small and safe: a line only the window held
 * (a task or blocker another writer added) that the snapshot leaves out is not carried out as a removal,
 * and a person's constraint left out of such a snapshot files no dispute (it stays either way).
 */
export function shownView(
  row: { sourceAgent?: string; submitted?: unknown },
  window: HandoffProposalV1,
  writer: { source: string; branch: string; snapshot: HandoffProposalV1 }
): HandoffProposalV1 {
  if (!row.submitted || row.sourceAgent !== writer.source) return window;
  const read = parseHandoffProposalLenient(row.submitted);
  const sent = read.ok ? knownFieldsV1(read.value) : null;
  if (!sent || sent.repo.branch !== writer.branch) return window;
  const lower = (text: string) => text.toLowerCase();
  const has = new Set(sent.decisions.map((item) => lower(item.decision)));
  const said = new Set(writer.snapshot.decisions.flatMap((item) => [lower(item.decision), ...(item.supersedes ? [lower(item.supersedes)] : [])]));
  const seen = window.decisions.filter((item) => !has.has(lower(item.decision)) && said.has(lower(item.decision)));
  return seen.length ? { ...sent, decisions: [...sent.decisions, ...seen] } : sent;
}

/** A save or resume the ledger cannot take, as the answer a caller gets. Nothing was written. */
export type OnRefusal = {
  kind: "refused";
  status: number;
  code: string;
  error: string;
  headRevision: number;
  /** Why, in a sentence, without the words around it: for a Brief that says the ledger could not be read. */
  reason?: string;
};

function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Plain, for an agent and the person behind it: what was not done, why, and who can act. It does not
 * name a field or a validator, so it cannot be mistaken for a refused `evidence` field (the CLI retries
 * a save without evidence when it reads that).
 */
function refusal(what: "save" | "resume" | "read", status: number, code: string, reason: string, headRevision: number): OnRefusal {
  const text = what === "save"
    ? `Nothing was saved. This project saves through its decision ledger, and the ledger cannot take this save: ${sentence(reason)} Hypher does not write a save around the ledger. The builder needs to look at this project's ledger.`
    : what === "resume"
      ? `No receipt was recorded. This project serves its handoff from its decision ledger, and the ledger cannot be read: ${sentence(reason)} Hypher does not serve a handoff around the ledger. The builder needs to look at this project's ledger.`
      : `This project's decision ledger cannot be read now: ${sentence(reason)} Hypher does not answer from a window around the ledger. The builder needs to look at this project's ledger.`;
  return { kind: "refused", status, code, error: text, headRevision, reason: sentence(reason) };
}

/** What of `view` a snapshot carries, replaces or finishes. Its writer may not have read the rest, so leaving that out says nothing. */
function spokenOf(snapshot: HandoffProposalV1, view: HandoffProposalV1): HandoffProposalV1 {
  const key = (text: string) => text.trim().toLowerCase();
  const said = new Set([
    ...snapshot.decisions.flatMap((item) => [item.decision, item.supersedes ?? ""]),
    ...snapshot.constraints, ...snapshot.unverified, ...snapshot.completed, ...snapshot.blockers,
  ].map(key));
  const spoken = (text: string) => said.has(key(text));
  return {
    ...view,
    constraints: view.constraints.filter(spoken),
    decisions: view.decisions.filter((item) => spoken(item.decision)),
    completed: view.completed.filter(spoken),
    unverified: view.unverified.filter(spoken),
    blockers: view.blockers.filter(spoken),
  };
}

export type V1CommitPlan = OnRefusal | { kind: "write"; plan: WritePlan; window: HandoffProposalV1; revision: number };

/**
 * Plan a v1 save in a project whose ledger mode is `on`: diff the snapshot against the view the caller
 * was shown (`shown`, the saved row at `baseRevision`; null for the first save), rebase the ops onto the
 * ledger as it stands, fold them onto the checkpoint, and plan the cache rows, the checkpoint, the log,
 * and the window the new `handoffs` row holds. Only reads. Anything that goes wrong is a refusal, and a
 * refusal is the whole answer: the caller writes nothing, and never falls back to a plain v1 write.
 *
 * A stale save (`baseRevision` below the head) that merges cleanly is accepted; one that touches what
 * newer revisions changed is the same `stale-revision` 409 a v1 save gets today. The new revision is
 * the head plus one, as for any accepted call.
 */
export async function planV1Commit(
  ctx: Reader,
  input: {
    userId: string;
    projectId: Id<"objects">;
    ledger: LedgerRow;
    start: LedgerStart | null;
    /** The newest saved revision. */
    headRevision: number;
    baseRevision: number;
    shown: HandoffProposalV1 | null;
    snapshot: HandoffProposalV1;
    source: string;
    now: number;
  }
): Promise<V1CommitPlan> {
  const { userId, projectId, ledger, headRevision } = input;
  const refuse = (status: number, code: string, reason: string) => refusal("save", status, code, reason, headRevision);
  const apart = outOfStep(ledger, headRevision);
  if (apart) return refuse(409, "ledger-out-of-step", apart);

  const into = { repo: input.snapshot.repo, setsGoal: input.snapshot.goal !== NO_GOAL_YET };
  const loaded = await loadStart(ctx, userId, projectId, ledger, input.start?.notes, input.baseRevision, into);
  if (!loaded.ok) return refuse(loaded.code === "fold-failed" ? 500 : 409, loaded.code, loaded.error);
  const { base } = loaded;
  const problem = branchSaveProblem(base.state, input.snapshot.repo.branch, input.baseRevision, input.snapshot.goal);
  if (problem) return { kind: "refused", status: 409, ...problem, headRevision };
  const verified = await verifyPinnedCaptures(ctx, userId, projectId, approvalCaptureIds(input.snapshot));
  for (const ref of spentPins(base.state)) verified.delete(ref);
  const snapshot = await matchingPinFirst(ctx, input.snapshot, verified);
  const revision = headRevision + 1;
  const step = stepV1Save({
    checkpoint: base.checkpoint,
    state: base.state,
    prev: input.start ? spokenOf(snapshot, buildV1Window({ state: base.state, repo: snapshot.repo }).proposal) : input.shown,
    row: { revision, source: input.source, savedAt: input.now, proposal: snapshot },
    verifiedCaptures: verified,
    baseRevision: input.baseRevision,
  });
  if (!step.ok) {
    // The diff's own refusals are the answers a v1 caller gets today: a stale 409, or a 400 that names the line.
    if (step.kind === "plan") {
      return { kind: "refused", status: step.status ?? 400, code: step.code ?? "invalid", error: step.error, headRevision };
    }
    return refuse(step.kind === "fold" ? 500 : 409, step.kind === "fold" ? "fold-failed" : "ops-refused", step.error);
  }
  if (base.log && base.log.count + step.entries.length > LEDGER_MAX_LOG_ENTRIES) {
    return refuse(409, "ledger-full", `This save adds ${step.entries.length} ops to a log of ${base.log.count}; the most one transaction replays is ${LEDGER_MAX_LOG_ENTRIES}, and this save had to replay (${base.why}). Nothing was trimmed.`);
  }
  // The window the row holds is what every installed CLI reads, so it must pass the strict parser.
  const built = parseHandoffProposal(step.window.proposal);
  if (!built.ok) return refuse(500, "window-invalid", `the window of this branch is not a handoff v1 readers accept (${built.error})`);

  // A save that changed nothing the ledger keeps still takes a revision, and writes no cache row.
  const touches = step.entries.length > 0 || base.via === "replay";
  let cache: Pick<WritePlan, "items" | "workstreams" | "disputes"> = { items: NO_WRITES, workstreams: NO_WRITES, disputes: NO_WRITES };
  let checkpoint: CacheWrites<CheckpointDoc> = NO_WRITES;
  if (touches) {
    try {
      cache = await planCacheFor(ctx, userId, projectId, base, step.state);
      checkpoint = planCheckpoint(userId, projectId, step.checkpoint, base.stored);
    } catch (error) {
      return refuse(409, "too-large", error instanceof Error ? error.message : String(error));
    }
  }
  const outcomeBySeq = new Map(step.outcomes.map((record) => [record.seq, record.outcome]));
  const call = step.call;
  const plan: WritePlan = {
    ...emptyPlan(userId, projectId, ledger, input.now),
    head: { revision, opSeq: step.state.opSeq, counters: step.state.counters },
    newOps: [...(base.unsaved ?? []), ...(call ? step.entries.map((entry) => opRow(entry, call, outcomeBySeq.get(entry.seq))) : [])],
    outcomePatches: base.log ? outcomeRewrites(base.log.docs, base.state.outcomes) : [],
    ...cache,
    checkpoint,
  };
  return { kind: "write", plan, window: built.value, revision };
}

export type V1ResumePlan =
  | OnRefusal
  | {
      kind: "served";
      /** The window of the caller's branch, or of the most recently active workstream when the caller's branch has none. */
      window: HandoffProposalV1;
      /** The branch the window is of when it is not the caller's: the label a branch with no workstream gets. */
      labeledBranch: string | null;
      branchClosed: boolean;
      /**
       * The budgeted ledger note for the caller's branch (slice 5): constraints first, open disputes,
       * approved decisions, then reported decisions newest first, with "N more" lines that name the read
       * route. The text of `prepare_handoff` is this; the window above is what a v1 reader parses.
       */
      note: string;
      /** Who last saved the job shown, and when. */
      branchSave: BranchSave | null;
    };

/** How many of the newest checkpoints, and of the newest loads, a resume reads to find other agents. */
const SIGHTINGS_READ = 40;
/** More, because one agent's repeated starts each leave a receipt and would push the others out. */
const LOADS_READ = 200;
/** Fewer, because each row holds a whole handoff. */
const SAVES_READ = 20;

/** Where agents were last seen: the newest saves, which every accepted write adds a row for, each branch's checkpoints, and who loaded a handoff where. */
async function agentSightings(ctx: Reader, userId: string, projectId: Id<"objects">, now: number, reader: RepoSnapshot): Promise<AgentSighting[]> {
  const held = (repo: RepoSnapshot) => (compareRepoSnapshot(repo, reader).match ? { held: true as const } : {});
  const checkpoints = await ctx.db
    .query("handoffCheckpoints")
    .withIndex("by_user_project_receivedAt", (q) => q.eq("userId", userId).eq("projectId", projectId).gt("receivedAt", now - OTHER_WORK_MS))
    .order("desc")
    .take(SIGHTINGS_READ);
  const loads = await ctx.db
    .query("handoffDeliveries")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .take(LOADS_READ);
  const saves = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId).gt("revision", 0))
    .order("desc")
    .take(SAVES_READ);
  return [
    ...saves.flatMap(({ sourceAgent, proposal, generatedAt }) =>
      sourceAgent && proposal && !NOT_AGENTS.has(sourceAgent) && !isUnobservedRepoSnapshot(proposal.repo)
        ? [{ branch: proposal.repo.branch, agent: sourceAgent, at: generatedAt, saved: true as const, ...held(proposal.repo) }]
        : []),
    // A laptop can send a checkpoint hours after it was captured, and its clock can run ahead.
    ...checkpoints.flatMap((row) => {
      const { agents, files } = row.recent ?? leaveTrail(null, row, row.receivedAt);
      const { repository, branch, commit, dirty, treeHash } = row;
      // The row holds the files of the agent that left them, and of the last one that saw them. Of the others only the time is left.
      const own = held({ repository, branch, commit, dirty, dirtyFingerprint: `tree:${treeHash}` });
      return agents.map((seen) => ({ branch, files: files.map((item) => item.file), ...seen, ...(seen.agent === row.source || seen.at === lastSeenAt(row) ? own : {}) }));
    }),
    ...loads.flatMap((row) => (row.branch && row.result !== "failed" ? [{ branch: row.branch, agent: row.destination, at: row.createdAt }] : [])),
    // A checkpoint's branch and agent name were stored without a secret scan, and here they reach other agents.
  ].filter(({ branch, agent }) => !findSecretInValue({ branch, agent }));
}

/**
 * What a v1 resume serves in a project whose ledger mode is `on`: the ledger's window for the caller's
 * branch. A branch with no workstream yet gets the most recently active one, labeled with its branch
 * (the window's `repo.branch`, so the destination's repository comparison says it too). Before the first save
 * it is what the person wrote on the web, or a note that says nothing is saved. Only reads; a
 * damaged checkpoint is replayed in memory and mended by the next save.
 */
export async function planV1Resume(
  ctx: Reader,
  input: {
    userId: string;
    projectId: Id<"objects">;
    ledger: LedgerRow | null;
    /** The newest saved handoff; before the first one, revision 0 of the project's repository. */
    head: { revision: number; proposal: Pick<HandoffProposalV1, "repo"> };
    start: LedgerStart | null;
    branch: string;
    /** The agent that is resuming, so the note can name the others. */
    agent: string;
    now: number;
    /** The reader's checkout, to tell whether it already has the files that were saved. */
    currentRepo: RepoSnapshot;
    currentTree?: string | null;
  }
): Promise<V1ResumePlan> {
  const { userId, projectId, ledger, head } = input;
  const refuse = (status: number, code: string, reason: string) => refusal("resume", status, code, reason, head.revision);
  const apart = ledger && outOfStep(ledger, head.revision);
  if (apart) return refuse(409, "ledger-out-of-step", apart);
  const loaded = await loadStart(ctx, userId, projectId, ledger, input.start?.notes, head.revision);
  if (!loaded.ok) return refuse(loaded.code === "fold-failed" ? 500 : 409, loaded.code, loaded.error);
  const { state } = loaded.base;
  const own = workstreamOf(state, input.branch);
  const shown = own ?? latestWorkstream(state);
  const allClosed = !shown && state.workstreams.length > 0;
  const repo: RepoSnapshot = isClosed(own) || allClosed
    ? { repository: head.proposal.repo.repository, branch: own?.branch ?? UNOBSERVED_GIT_REF, commit: UNOBSERVED_GIT_REF, dirty: false }
    : shown ? { ...(shown.repo ?? head.proposal.repo), branch: shown.branch } : head.proposal.repo;
  const built = windowOf(state, repo);
  if (!built.ok) return refuse(500, "window-invalid", `the window of this branch is not a handoff v1 readers accept (${built.error})`);
  const branchSave = isClosed(own) || allClosed ? null : await lastAgentSave(ctx, userId, projectId, repo.branch, head.revision);
  const sightings = await agentSightings(ctx, userId, projectId, input.now, input.currentRepo);
  const otherWork = findOtherWork({
    reader: { branch: input.branch, agent: input.agent },
    saved: state.workstreams.filter((ws) => !isClosed(ws) && ws.repo && !isUnobservedRepoSnapshot(ws.repo)),
    sightings: sightings.filter(({ branch, at }) => {
      const ws = workstreamOf(state, branch);
      return !ws?.lastClose || (!isClosed(ws) && at > ws.lastClose.at);
    }),
    now: input.now,
  });
  const empty = state.opSeq === 0;
  const note = empty
    ? renderNoHandoffNote({
      repository: repo.repository,
      now: input.now,
      lines: [LEDGER_TOOLS_LINE, ...describeOtherWork(otherWork, { now: input.now, max: 200, listLimit: 3 })],
    })
    : renderLedgerNote({
      state,
      branch: input.branch,
      revision: head.revision,
      now: input.now,
      branchSave,
      readHint: LEDGER_READ_HINT,
      ledgerTools: LEDGER_TOOLS_LINE,
      unanchored: isUnobservedRepoSnapshot(repo),
      otherWork,
      ...(input.currentTree ? { currentTree: input.currentTree } : {}),
    });
  return {
    kind: "served",
    window: !branchSave && built.window.nextAction === NO_NEXT_ACTION_YET ? { ...built.window, nextAction: NOTHING_SAVED_NEXT } : built.window,
    branchSave,
    branchClosed: isClosed(own),
    labeledBranch: shown && !own && !isUnobservedRepoSnapshot(repo) ? shown.branch : null,
    note,
  };
}

export type LedgerReadPlan =
  | OnRefusal
  | {
      kind: "state";
      state: LedgerState;
      /** The newest saved revision, which equals the ledger's. */
      revision: number;
      /** The job shown in the note, even when the requested branch is new. */
      branch: string;
      branchSave: BranchSave | null;
    };

/**
 * The ledger's state for a read, in a project whose mode is `on`: folded from the checkpoint (or, if it
 * cannot be trusted, from the log, in memory), never from a v1 row. Only reads. Like a resume, it
 * refuses when the ledger and the saved rows are apart or the ledger cannot be folded; it does not
 * answer from the last window instead.
 */
export async function planLedgerRead(
  ctx: Reader,
  input: { userId: string; projectId: Id<"objects">; ledger: LedgerRow | null; start: LedgerStart | null; branch?: string; skipNote?: boolean; activeOnly?: boolean }
): Promise<LedgerReadPlan> {
  const { userId, projectId, ledger } = input;
  const row = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .first();
  const newest = typeof row?.revision === "number" ? row.revision : 0;
  const refuse = (status: number, code: string, reason: string) => refusal("read", status, code, reason, newest);
  const apart = ledger && outOfStep(ledger, newest);
  if (apart) return refuse(409, "ledger-out-of-step", apart);
  const loaded = await loadStart(ctx, userId, projectId, ledger, input.start?.notes, newest);
  if (!loaded.ok) return refuse(loaded.code === "fold-failed" ? 500 : 409, loaded.code, loaded.error);
  const { state } = loaded.base;
  const own = input.branch ? workstreamOf(state, input.branch) : undefined;
  const shown = own && !(input.activeOnly && isClosed(own)) ? own : latestWorkstream(state);
  const allClosed = !shown && state.workstreams.length > 0;
  const branch = shown?.branch ?? (allClosed ? UNOBSERVED_GIT_REF : row?.proposal?.repo.branch ?? "main");
  return {
    kind: "state",
    state,
    revision: newest,
    branch,
    branchSave: input.skipNote || isClosed(shown) || allClosed ? null : await lastAgentSave(ctx, userId, projectId, branch, newest),
  };
}

/** How many of the newest shadow checks `setMode` reads before it lets a project go to `on`. */
export const LEDGER_ON_CHECKS = 20;

/**
 * Why a project may not be switched to mode `on` now; an empty list means it may. The ledger must be at
 * the revision of the newest saved handoff (behind, and ahead, are both refused), the newest shadow
 * checks must be clean (no difference, none failed), at least one must exist for a project that has
 * saves, the ledger must be able to take a call (its checkpoint readable, or its log replayable
 * within limits), it must hold the approval of every decision a person pinned, because in `on` only the
 * ledger carries them to the next agent, and it must not bring back a constraint a later save dropped.
 * Switching to `shadow` or `off` is never checked.
 */
export async function reasonsNotToSwitchOn(ctx: Reader, userId: string, projectId: Id<"objects">, ledger: LedgerRow | null): Promise<string[]> {
  const reasons: string[] = [];
  const newest = await newestSavedRevision(ctx, userId, projectId);
  const at = ledger?.revision ?? 0;
  if (at < newest) reasons.push(`The ledger is behind: it is at revision ${at} and the saved handoffs are at revision ${newest}. Set the mode to shadow, or run backfillProject, and let it catch up.`);
  if (at > newest) reasons.push(`The ledger is ahead of the saved handoffs: it is at revision ${at} and the newest saved handoff is revision ${newest}.`);
  const checks = await ctx.db
    .query("ledgerShadowChecks")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .take(LEDGER_ON_CHECKS);
  const failed = checks.filter((check) => check.result === "failed").map((check) => check.revision);
  const differs = checks.filter((check) => check.result === "differs").map((check) => check.revision);
  if (failed.length) reasons.push(`The ledger could not fold revision ${failed.join(", ")}: the shadow check failed. Read status.`);
  if (differs.length) reasons.push(`The ledger and the saved snapshot differ at revision ${differs.join(", ")}. Read status.`);
  if (newest >= 1 && checks.length === 0) reasons.push("No shadow comparison has been recorded for this project. Set the mode to shadow, make a save, and read status.");
  const loaded = await loadBase(ctx, userId, projectId, ledger);
  if (!loaded.ok) {
    reasons.push(`The ledger cannot take a call now: ${sentence(loaded.error)}`);
    return reasons;
  }
  const { state } = loaded.base;
  const approvedBy = new Set(state.items.flatMap((item) => (item.status === "approved" && item.approvedVia ? [item.approvedVia] : [])));
  const waiting = await ctx.db
    .query("objects")
    .withIndex("by_project_pin_awaiting", (q) => q.eq("projectId", String(projectId)).eq("pinAwaitingSave", true))
    .collect();
  const missing = waiting.filter((row) => {
    const text = (row.content ?? row.name ?? "").trim();
    // A pin with no words, or with a secret in them, is shown to no agent in any mode.
    return capturePinnedAsDecision(row, userId, projectId) && !approvedBy.has(String(row._id)) && text && !findSecretInValue(text);
  });
  if (missing.length) {
    reasons.push(`The ledger does not hold the approval of these pinned decisions, so agents would stop seeing them as approved: ${missing.map((row) => row._id).join(", ")}. Resume, save, and let the ledger catch up. If a note already full of approved decisions leaves one out, unpin it, switch, and pin it again.`);
  }
  const newestRow = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .first();
  const read = headFromRow(String(projectId), newestRow);
  if (read.kind === "head") {
    const said = new Set(read.head.proposal.constraints.map((text) => text.toLowerCase()));
    const returning = activeItems(state, "constraint").filter((item) => item.origin === "agent" && !said.has(item.text.toLowerCase()));
    // Once a project has been in `on`, its ledger may rightly hold constraints past the window. Before that, one the newest save lacks was dropped.
    if (returning.length) {
      const history = await derivedLog(ctx, userId, projectId, at);
      if (history.ok) {
        reasons.push(`The ledger would bring back constraints that a later save left out: ${returning.map((item) => item.id).join(", ")}. It was folded by older code. Run rebuildProject.`);
      } else if (!history.wasOn) {
        reasons.push(`Cannot verify why the ledger holds constraints missing from the newest save. ${history.reason}`);
      }
    }
  }
  return reasons;
}

/** The most saved handoffs `derivedLog` reads to prove none was written in mode `on`. */
const REBUILD_MAX_HANDOFFS = 500;

/**
 * The project's log, if its saved handoffs can give back all of it: every entry stands for a saved v1
 * revision, and no saved row is a window written in mode `on`. Otherwise why not.
 */
async function derivedLog(ctx: Reader, userId: string, projectId: Id<"objects">, through: number): Promise<{ ok: true; log: Doc<"handoffOps">[] } | { ok: false; reason: string; wasOn?: true }> {
  const log = await ctx.db
    .query("handoffOps")
    .withIndex("by_user_project_seq", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .take(LEDGER_MAX_LOG_ENTRIES + 1);
  const direct = { ok: false, wasOn: true, reason: "The ledger holds ops that no saved handoff can give back, because the project was in mode on. Rebuilding would lose them." } as const;
  if (log.some((row) => row.origin !== "agent" || row.idempotencyKey !== v1CallKey(row.revision))) {
    return direct;
  }
  if (log.length > LEDGER_MAX_LOG_ENTRIES) return { ok: false, reason: `The ledger log holds more than ${LEDGER_MAX_LOG_ENTRIES} ops, which is more than one rebuild may delete.` };
  const saved = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId).gt("revision", 0))
    .take(REBUILD_MAX_HANDOFFS + 1);
  if (saved.some((row) => row.submitted !== undefined)) {
    return { ok: false, wasOn: true, reason: "Some saved handoffs were written in mode on. They are windows of the ledger, not snapshots, so it cannot be rebuilt from them." };
  }
  if (saved.length > REBUILD_MAX_HANDOFFS) return { ok: false, reason: `The project has more than ${REBUILD_MAX_HANDOFFS} saved handoffs, which is more than one rebuild checks.` };
  for (let index = 0; index < Math.max(through, saved.length); index++) {
    const row = saved[index];
    if (row?.revision !== index + 1 || headFromRow(String(projectId), row).kind !== "head") {
      return { ok: false, reason: `Cannot read saved handoff revision ${index + 1}. Check the saved history first.` };
    }
  }
  // A direct ledger call can choose a v1-shaped key. Only its window stores the call's content hash.
  if (log.some((op) => saved[op.revision - 1]?.requestFingerprint === op.contentHash)) return direct;
  return { ok: true, log };
}

/**
 * Delete a project's ledger rows so a backfill can fold its saved handoffs again from nothing, for a
 * ledger folded by code that got a revision wrong. Only a ledger that is wholly derived may go: anything
 * else (a person's approval, an agent's own op) exists in the log alone and would be lost. Returns why
 * it refused, with nothing deleted, or null.
 */
export async function clearDerivedLedger(ctx: MutationCtx, userId: string, projectId: Id<"objects">, ledger: LedgerRow | null): Promise<string | null> {
  if (ledgerModeOf(ledger) !== "off") return "Set the mode to off first, so that no save feeds the ledger while it is rebuilt.";
  const derived = await derivedLog(ctx, userId, projectId, ledger?.revision ?? 0);
  if (!derived.ok) return derived.reason;
  const cache = await Promise.all([
    ctx.db.query("ledgerItems").withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId)).collect(),
    ctx.db.query("workstreams").withIndex("by_user_project_branch", (q) => q.eq("userId", userId).eq("projectId", projectId)).collect(),
    ctx.db.query("ledgerDisputes").withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId)).collect(),
    ctx.db.query("ledgerCheckpoints").withIndex("by_user_project_key", (q) => q.eq("userId", userId).eq("projectId", projectId)).collect(),
    ctx.db.query("ledgerShadowChecks").withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId)).collect(),
  ]);
  for (const row of [...derived.log, ...cache.flat(), ...(ledger ? [ledger] : [])]) await ctx.db.delete(row._id);
  return null;
}
