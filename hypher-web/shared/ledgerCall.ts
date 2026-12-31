/**
 * Planning one v2 call against the log (M2 slice 2): revision and idempotency rules, as a result
 * value and not an HTTP call. Pure TypeScript with no database, network, or Node. Nothing calls this yet.
 *
 * A call is one transaction, so a call is the unit that races: this decides whether a call is accepted
 * and which log entries it adds. What the ops did is read off the fold of the log afterwards.
 */
import {
  ledgerCallContentHash,
  ledgerCallKey,
  type LedgerActor,
  type LedgerCall,
  type LedgerLogEntry,
  type LedgerOrigin,
  type LedgerRawOp,
} from "./ledgerOps";

const MAX_KEY = 200;

/** What the caller (the server, later) knows about one op, apart from what the writer sent. */
export type LedgerOpContext = {
  origin: LedgerOrigin;
  /** The capture verified as project-owned, active, and pinned as a decision by a human. */
  verifiedCaptureRef?: string;
};

type Refusal = {
  ok: false;
  status: 400 | 409;
  /** `key-reuse`: the idempotency key was already used with a different body. */
  code: "invalid" | "key-reuse";
  error: string;
  headRevision: number;
};

export type LedgerCallPlan =
  | {
      ok: true;
      /** An identical retry: nothing is added and the original revision is returned. */
      replay: false;
      revision: number;
      idempotencyKey: string;
      contentHash: string;
      entries: LedgerLogEntry[];
    }
  | {
      ok: true;
      replay: true;
      revision: number;
      idempotencyKey: string;
      contentHash: string;
      entries: [];
    }
  | Refusal;

const AGENT: LedgerOpContext = { origin: "agent" };

const plain = (text: string) => text.trim().toLowerCase();
/** Text as an agent may copy it from the note, which writes ‹ and › for < and > (`noteText`). */
const asInNote = (text: string) => plain(text).replace(/</g, "‹").replace(/>/g, "›");

/** A task named by the words the note shows for it is logged in its own words, so the fold finds it. */
function inOwnWords(op: LedgerRawOp, tasks: ReadonlyArray<{ text: string }>): LedgerRawOp {
  if (op.type !== "task.upsert" || op.id || typeof op.text !== "string") return op;
  const text = op.text;
  if (tasks.some((task) => plain(task.text) === plain(text))) return op;
  const shown = tasks.find((task) => asInNote(task.text) === asInNote(text));
  return shown ? { ...op, text: shown.text } : op;
}

/**
 * Accept or refuse a parsed call.
 *
 * - The same idempotency key with the same body is a retry: the original revision, nothing added.
 *   The same key with a different body is refused.
 * - `baseRevision` above the head is refused. Below the head is fine: a v2 caller needs a revision
 *   to rebase from, not one that matches, and its ops land on the current state.
 * - Every accepted call takes the next revision, even one that adds no entries (a v1 save that
 *   changed nothing), so a revision means one accepted call.
 *
 * `context` says who each op is for. Without it every op is an agent's: nothing is human or verified
 * unless the caller says so.
 */
export function planLedgerCall(input: {
  headRevision: number;
  /** The seq of the last entry in the log, 0 for an empty one. */
  lastSeq: number;
  /** An earlier call under the same key, as the server stored it, or null. */
  existingKey: { revision: number; contentHash: string } | null;
  call: LedgerCall;
  context?: (op: LedgerRawOp, index: number) => LedgerOpContext;
  actor?: LedgerActor;
  at?: number;
  /** The unfinished and finished tasks of the call's branch, to know one by the words the note shows for it. */
  tasks?: ReadonlyArray<{ text: string }>;
}): LedgerCallPlan {
  const { call, headRevision } = input;
  const idempotencyKey = ledgerCallKey(call);
  const contentHash = ledgerCallContentHash(call);
  if (!idempotencyKey.trim() || idempotencyKey.length > MAX_KEY) {
    return { ok: false, status: 400, code: "invalid", error: "idempotencyKey is required", headRevision };
  }
  if (input.existingKey) {
    if (input.existingKey.contentHash === contentHash) {
      return { ok: true, replay: true, revision: input.existingKey.revision, idempotencyKey, contentHash, entries: [] };
    }
    return {
      ok: false,
      status: 409,
      code: "key-reuse",
      error: `Idempotency key already used at revision ${input.existingKey.revision} with a different body. Use a new key for a new call.`,
      headRevision,
    };
  }
  if (call.baseRevision > headRevision) {
    return {
      ok: false,
      status: 400,
      code: "invalid",
      error: `baseRevision ${call.baseRevision} is above the current revision ${headRevision}.`,
      headRevision,
    };
  }
  const revision = headRevision + 1;
  const entries: LedgerLogEntry[] = call.ops.map((op, index) => {
    const context = input.context?.(op, index) ?? AGENT;
    return {
      seq: input.lastSeq + index + 1,
      revision,
      baseRevision: call.baseRevision,
      index,
      op: inOwnWords(op, input.tasks ?? []),
      origin: context.origin === "human" ? "human" : "agent",
      ...(context.verifiedCaptureRef ? { verifiedCaptureRef: context.verifiedCaptureRef } : {}),
      branch: call.repo.branch,
      repo: call.repo,
      ...(input.actor ? { actor: input.actor } : {}),
      ...(input.at !== undefined ? { at: input.at } : {}),
    };
  });
  return { ok: true, replay: false, revision, idempotencyKey, contentHash, entries };
}
