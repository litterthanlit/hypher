/**
 * How the ledger is stored (M2 slice 3): the mode, the limits one transaction is designed against, and
 * the plain rows the log and the folded cache become. Pure TypeScript with no database, network, Node,
 * Convex, or Next.js, so the mapping is tested without a database and the Convex code only moves rows.
 *
 * The log is truth. A log row holds one op as sent; the folded rows (items, workstreams, disputes) are
 * a cache that `foldLedger` can rebuild from the log at any time. Op types, statuses, origins, and the
 * mode are plain strings here: they are checked in shared code, never closed database literals, so a
 * new one is not a schema change (design, section I).
 */
import type { LedgerOpContext } from "./ledgerCall";
import type { LedgerDispute, LedgerItem, LedgerState, LedgerWorkstream, OpOutcome } from "./ledgerFold";
import { isClosed } from "./ledgerFold";
import type { LedgerActor, LedgerLogEntry, LedgerRawOp } from "./ledgerOps";
import { canonicalJson, type RepoSnapshot } from "./structuredHandoff";

/**
 * `off`: the ledger does nothing. `shadow`: every accepted v1 save is also folded into the ledger and
 * compared, after the save commits. `on` (slice 4b): the ledger is the truth; a v1 save is folded in the
 * same transaction and its row holds the ledger's window, and a resume serves the window.
 */
export const LEDGER_MODES = ["off", "shadow", "on"] as const;
export type LedgerMode = (typeof LEDGER_MODES)[number];

/** A mode as stored. A missing row, a missing field, or a value this code does not know is `off`. */
export function parseLedgerMode(value: unknown): LedgerMode {
  return typeof value === "string" && (LEDGER_MODES as readonly string[]).includes(value) ? (value as LedgerMode) : "off";
}

export function ledgerModeOf(row: { mode?: unknown } | null | undefined): LedgerMode {
  return parseLedgerMode(row?.mode);
}

/**
 * Whether a v1 save in this mode is followed by the shadow follow-up, a separate mutation that folds it
 * and compares. Only `shadow`: in `on` the save folds itself, and in `off` nothing does.
 */
export function followsV1Saves(mode: LedgerMode): boolean {
  return mode === "shadow";
}

/**
 * Limits one mutation is designed against. Convex documents (docs.convex.dev/production/state/limits,
 * read October 13, 2026) these per query or mutation: 32,000 documents scanned, 16 MiB read, 16 MiB
 * written, 16,000 documents written, 4,096 `db.get` and `db.query` calls, and 1 second of JavaScript;
 * 1 MiB and 16 levels of nesting per document, 8,192 elements per array. Re-read that page before
 * raising a number here.
 *
 * A normal call continues the fold from a stored checkpoint and reads only the ops after it, so the
 * log can grow past any number. Only a replay reads the whole log: it happens when the fold version
 * changes or the cache is found inconsistent, and it folds in one transaction. So 4,000 is the
 * longest log a REPLAY takes; a replay of a longer one is refused by name (`ledger-full`), never
 * trimmed, and a log that long cannot be re-folded until replay is made resumable. Folding 4,000
 * entries took about 30 ms in Node; the cap leaves room for the slower Convex runtime. 4,000 entries
 * read about 2 MB (about 0.5 KB each, measured in convex/ledger.test.ts) and scan 4,000 of the 32,000
 * documents; the cache rows add at most as many again, since an entry creates at most one item.
 */
export const LEDGER_MAX_LOG_ENTRIES = 4_000;
/** Entries one transaction may fold in all, when it folds the log again for every saved row it takes in. */
export const LEDGER_FOLD_ENTRY_BUDGET = 20_000;
/** Saved v1 rows one sync folds, however short the log. A row is at most 57 ops, so 20 rows write well under 2,000 documents. */
export const LEDGER_MAX_ROWS_PER_SYNC = 20;
/**
 * `ledgerShadowChecks` keeps the checks of the latest 200 revisions of a project and no more. One row
 * is at most 20 differences and 20 expected differences of a few hundred characters (under 10 KB,
 * usually under 1 KB), so 200 rows are about 2 MB at worst for a project, and `status` reads at most
 * 500. The 14 of 14 proof of slice 3 needs 14. At ten saves a day 200 is three weeks of history.
 */
export const LEDGER_SHADOW_CHECKS_KEPT = 200;
/** Check rows one mutation deletes, so a project far past the limit is pruned over several saves and no save carries the cost. */
export const LEDGER_SHADOW_PRUNE_BATCH = 25;
/** A cache row over this is refused before any write, instead of failing inside one (limit: 1 MiB). */
export const LEDGER_MAX_DOC_BYTES = 700_000;
/** Limit: 8,192 elements. */
export const LEDGER_MAX_ARRAY_LENGTH = 8_000;

/**
 * Rows to fold in one transaction: fewer as `logLength` grows, so folds times log length stays inside
 * the budget. That is for a caller that folds the whole log again for every row. The engine continues
 * from a checkpoint and passes 0.
 */
export function syncBatchSize(logLength: number, requested?: number): number {
  const asked = typeof requested === "number" && Number.isFinite(requested) ? Math.floor(requested) : LEDGER_MAX_ROWS_PER_SYNC;
  const cap = Math.max(1, Math.min(LEDGER_MAX_ROWS_PER_SYNC, asked));
  const byBudget = Math.floor(LEDGER_FOLD_ENTRY_BUDGET / Math.max(logLength + 1, 1));
  return Math.max(1, Math.min(cap, byBudget));
}

/** Convex stores `undefined` and `null` as nothing here: an absent optional field. */
function compact<Row extends object>(value: Record<string, unknown>): Row {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== null)) as Row;
}

// ---- The log ---------------------------------------------------------------------------------

export type OutcomeRow = { status: string; id?: string; note?: string; subject?: string; reason?: string };

export function outcomeRow(outcome: OpOutcome): OutcomeRow {
  switch (outcome.status) {
    case "applied":
    case "merged":
    case "noop":
      return compact<OutcomeRow>({ status: outcome.status, id: outcome.id, note: outcome.note });
    case "disputed":
      return compact<OutcomeRow>({ status: outcome.status, subject: outcome.subject, id: outcome.id });
    case "refused":
      return { status: outcome.status, reason: outcome.reason };
    default:
      return { status: outcome.status };
  }
}

/** One log entry as a row. `payload` is the op as canonical JSON text, so an op this code does not know can hold any keys. */
export type OpRow = {
  seq: number;
  type: string;
  payload: string;
  index: number;
  revision: number;
  baseRevision: number;
  branch: string;
  origin: string;
  actor?: LedgerActor;
  verifiedCaptureRef?: string;
  repo?: RepoSnapshot;
  at?: number;
  idempotencyKey: string;
  contentHash: string;
  outcome?: OutcomeRow;
};

function actorRow(actor: LedgerActor | undefined): LedgerActor | undefined {
  if (!actor) return undefined;
  const row = compact<LedgerActor>({ agent: actor.agent, client: actor.client, clientVersion: actor.clientVersion, session: actor.session });
  return Object.keys(row).length ? row : undefined;
}

export function opRow(entry: LedgerLogEntry, call: { idempotencyKey: string; contentHash: string }, outcome?: OpOutcome): OpRow {
  return compact<OpRow>({
    seq: entry.seq,
    type: typeof entry.op.type === "string" ? entry.op.type : "",
    payload: canonicalJson(entry.op),
    index: entry.index,
    revision: entry.revision,
    baseRevision: entry.baseRevision,
    branch: entry.branch,
    origin: entry.origin,
    actor: actorRow(entry.actor),
    verifiedCaptureRef: entry.verifiedCaptureRef,
    repo: entry.repo,
    at: entry.at,
    idempotencyKey: call.idempotencyKey,
    contentHash: call.contentHash,
    outcome: outcome ? outcomeRow(outcome) : undefined,
  });
}

/** The entry a stored row stands for, or why it cannot be read. `human` only when the row says exactly that. */
export function entryOfRow(row: OpRow): { ok: true; entry: LedgerLogEntry } | { ok: false; error: string } {
  let op: unknown;
  try {
    op = JSON.parse(row.payload);
  } catch {
    return { ok: false, error: `log row ${row.seq} holds a payload that is not JSON` };
  }
  if (!op || typeof op !== "object" || Array.isArray(op) || typeof (op as { type?: unknown }).type !== "string") {
    return { ok: false, error: `log row ${row.seq} holds a payload that is not an op` };
  }
  return {
    ok: true,
    entry: {
      seq: row.seq,
      revision: row.revision,
      baseRevision: row.baseRevision,
      index: row.index,
      op: op as LedgerRawOp,
      origin: row.origin === "human" ? "human" : "agent",
      ...(row.verifiedCaptureRef ? { verifiedCaptureRef: row.verifiedCaptureRef } : {}),
      branch: row.branch,
      ...(row.repo ? { repo: row.repo } : {}),
      ...(row.actor ? { actor: row.actor } : {}),
      ...(row.at !== undefined ? { at: row.at } : {}),
    },
  };
}

/** Agent routes always use agentContext: an agent can carry `decision.approve`, never human origin. */
export function agentContext(verifiedCaptures: ReadonlySet<string>): (op: LedgerRawOp) => LedgerOpContext {
  return (op) =>
    op.type === "decision.approve" && typeof op.captureRef === "string" && verifiedCaptures.has(op.captureRef)
      ? { origin: "agent", verifiedCaptureRef: op.captureRef }
      : { origin: "agent" };
}

/** Server-verified human actions (signed-in web UI or browser-confirmed CLI action) mint `human` ops. */
export function humanContext(
  verifiedCaptures: ReadonlySet<string>,
  revokedApprovals?: ReadonlyMap<string, string>
): (op: LedgerRawOp) => LedgerOpContext {
  return (op) => {
    if (op.type === "decision.approve" && typeof op.captureRef === "string" && verifiedCaptures.has(op.captureRef)) {
      return { origin: "human", verifiedCaptureRef: op.captureRef };
    }
    if ((op.type === "decision.retire" || op.type === "decision.unapprove") && typeof op.id === "string") {
      const revoked = revokedApprovals?.get(op.id);
      if (revoked) return { origin: "human", verifiedCaptureRef: revoked };
    }
    return { origin: "human" };
  };
}

// ---- The folded cache ------------------------------------------------------------------------

export type ItemRow = {
  displayId: string;
  kind: string;
  text: string;
  reason?: string;
  status: string;
  origin: string;
  sourceRefs: string[];
  supersedes?: string;
  supersededBy: string[];
  retiredReason?: string;
  approvedVia?: string;
  disputedWith: string[];
  branch: string;
  seq: number;
  revision: number;
};

export function itemRow(item: LedgerItem): ItemRow {
  return compact<ItemRow>({
    displayId: item.id,
    kind: item.kind,
    text: item.text,
    reason: item.reason,
    status: item.status,
    origin: item.origin,
    sourceRefs: [...item.sourceRefs],
    supersedes: item.supersedes,
    supersededBy: [...item.supersededBy],
    retiredReason: item.retiredReason,
    approvedVia: item.approvedVia,
    disputedWith: [...item.disputedWith],
    branch: item.branch,
    seq: item.seq,
    revision: item.revision,
  });
}

export type WorkstreamRow = {
  branch: string;
  closed?: boolean;
  lastClose?: LedgerWorkstream["lastClose"];
  /** The goal when exactly one stands. */
  goal?: string;
  /** Every goal that stands: more than one means writers disagreed and none has settled it. */
  goals: Array<{ text: string; revision: number; seq: number; origin: string; by?: string }>;
  nextActions: Array<{ text: string; revision: number; seq: number; origin: string; by?: string }>;
  tasks: Array<{ id: string; text: string; status: string; seq: number }>;
  blockers: Array<{ id: string; text: string; seq: number }>;
  evidence: Array<{ command: string; exitCode: number; tree: string; capturedBy: string; capturedAt: number; seq: number }>;
  stale: {
    tasks: Array<{ id: string; text: string; status: string; seq: number }>;
    blockers: Array<{ id: string; text: string; seq: number }>;
    evidence: Array<{ command: string; exitCode: number; tree: string; capturedBy: string; capturedAt: number; seq: number }>;
  };
  repo?: RepoSnapshot;
  lastSeq: number;
  lastRevision: number;
  lastSealAt?: number;
};

export function workstreamRow(ws: LedgerWorkstream): WorkstreamRow {
  return compact<WorkstreamRow>({
    branch: ws.branch,
    closed: isClosed(ws) || undefined,
    lastClose: ws.lastClose,
    goal: ws.goal,
    goals: ws.goals.map((claim) => compact<WorkstreamRow["goals"][number]>({ text: claim.text, revision: claim.revision, seq: claim.seq, origin: claim.origin, by: claim.by })),
    nextActions: ws.nextActions.map((claim) => compact<WorkstreamRow["nextActions"][number]>({ text: claim.text, revision: claim.revision, seq: claim.seq, origin: claim.origin, by: claim.by })),
    tasks: ws.tasks.map((task) => ({ id: task.id, text: task.text, status: task.status, seq: task.seq })),
    blockers: ws.blockers.map((blocker) => ({ id: blocker.id, text: blocker.text, seq: blocker.seq })),
    evidence: ws.evidence.map((item) => ({ ...item })),
    stale: {
      tasks: ws.stale.tasks.map((task) => ({ id: task.id, text: task.text, status: task.status, seq: task.seq })),
      blockers: ws.stale.blockers.map((blocker) => ({ id: blocker.id, text: blocker.text, seq: blocker.seq })),
      evidence: ws.stale.evidence.map((item) => ({ ...item })),
    },
    repo: ws.repo ?? undefined,
    lastSeq: ws.lastSeq,
    lastRevision: ws.lastRevision,
    lastSealAt: ws.lastSealAt,
  });
}

export type DisputeRow = {
  disputeId: string;
  subject: string;
  cause: string;
  claims: Array<{ kind: string; origin: string; reason: string; itemId?: string; text?: string; seq: number; by?: string }>;
};

export function disputeRow(dispute: LedgerDispute): DisputeRow {
  return {
    disputeId: dispute.id,
    subject: dispute.subject,
    cause: dispute.cause,
    claims: dispute.claims.map((claim) => compact<DisputeRow["claims"][number]>({ kind: claim.kind, origin: claim.origin, reason: claim.reason, itemId: claim.itemId, text: claim.text, seq: claim.seq, by: claim.by })),
  };
}

export type CacheRows = { items: ItemRow[]; workstreams: WorkstreamRow[]; disputes: DisputeRow[] };

export function cacheRows(state: LedgerState): CacheRows {
  return { items: state.items.map(itemRow), workstreams: state.workstreams.map(workstreamRow), disputes: state.disputes.map(disputeRow) };
}

/** Why a cache row cannot be written, or null. Checked before the first write, so a refusal never leaves half a fold. */
export function rowProblem(label: string, row: unknown): string | null {
  const text = JSON.stringify(row);
  if (text.length > LEDGER_MAX_DOC_BYTES) return `${label} is ${text.length} bytes, over the ${LEDGER_MAX_DOC_BYTES} this ledger keeps in one document`;
  let longest = 0;
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      longest = Math.max(longest, value.length);
      for (const item of value) walk(item);
    } else if (value && typeof value === "object") {
      for (const item of Object.values(value)) walk(item);
    }
  };
  walk(row);
  if (longest > LEDGER_MAX_ARRAY_LENGTH) return `${label} holds a list of ${longest}, over the ${LEDGER_MAX_ARRAY_LENGTH} this ledger keeps in one document`;
  return null;
}

export type CacheWrites<Row> = {
  insert: Row[];
  replace: Array<{ id: string; row: Row }>;
  remove: string[];
};

/**
 * What to write so the stored rows equal `next`, writing only rows that changed. `existing` are the
 * stored documents; a row is unchanged when everything but the system fields is equal. A key stored
 * twice keeps its first row and removes the rest, so a doubled row heals.
 */
export function diffCache<Row extends object>(
  existing: ReadonlyArray<Row & { _id: string; _creationTime?: number }>,
  next: readonly Row[],
  keyOf: (row: Row) => string
): CacheWrites<Row> {
  const stored = new Map<string, Row & { _id: string; _creationTime?: number }>();
  const writes: CacheWrites<Row> = { insert: [], replace: [], remove: [] };
  for (const doc of existing) {
    const key = keyOf(doc);
    if (stored.has(key)) writes.remove.push(doc._id);
    else stored.set(key, doc);
  }
  const wanted = new Set<string>();
  for (const row of next) {
    const key = keyOf(row);
    wanted.add(key);
    const doc = stored.get(key);
    if (!doc) {
      writes.insert.push(row);
      continue;
    }
    const { _id, _creationTime, ...fields } = doc;
    if (canonicalJson(fields) !== canonicalJson(row)) writes.replace.push({ id: _id, row });
  }
  for (const [key, doc] of stored) if (!wanted.has(key)) writes.remove.push(doc._id);
  return writes;
}
