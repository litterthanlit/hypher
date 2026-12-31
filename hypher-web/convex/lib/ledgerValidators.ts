import { v } from "convex/values";
import { repoSnapshotValidator } from "./structuredHandoffValidators";

/**
 * Validators for the decision ledger tables (M2). Op types, statuses, origins, and the mode are plain
 * strings, checked in `shared/ledger*.ts` and never closed literals: adding one must not need a schema
 * deploy, and an older writer must not be broken by a newer value (design, section I).
 */

/** Keep equal to LedgerActor in shared/ledgerOps.ts. */
export const ledgerActorValidator = v.object({
  agent: v.optional(v.string()),
  client: v.optional(v.string()),
  clientVersion: v.optional(v.string()),
  session: v.optional(v.string()),
});

/** Keep equal to `OutcomeRow` in shared/ledgerStore.ts. */
export const ledgerOutcomeValidator = v.object({
  status: v.string(),
  id: v.optional(v.string()),
  note: v.optional(v.string()),
  subject: v.optional(v.string()),
  reason: v.optional(v.string()),
});

export const ledgerCountersValidator = v.object({
  d: v.number(),
  c: v.number(),
  t: v.number(),
  b: v.number(),
});

const taskValidator = v.object({ id: v.string(), text: v.string(), status: v.string(), seq: v.number() });
const blockerValidator = v.object({ id: v.string(), text: v.string(), seq: v.number() });
const evidenceValidator = v.object({
  command: v.string(),
  exitCode: v.number(),
  tree: v.string(),
  capturedBy: v.string(),
  capturedAt: v.number(),
  seq: v.number(),
});

export const ledgerNextActionValidator = v.object({
  text: v.string(),
  revision: v.number(),
  seq: v.number(),
  origin: v.string(),
  by: v.optional(v.string()),
});

export const ledgerStaleValidator = v.object({
  tasks: v.array(taskValidator),
  blockers: v.array(blockerValidator),
  evidence: v.array(evidenceValidator),
});

export const ledgerTasksValidator = v.array(taskValidator);
export const ledgerBlockersValidator = v.array(blockerValidator);
export const ledgerEvidenceListValidator = v.array(evidenceValidator);

export const ledgerDisputeClaimValidator = v.object({
  kind: v.string(),
  origin: v.string(),
  reason: v.string(),
  itemId: v.optional(v.string()),
  text: v.optional(v.string()),
  seq: v.number(),
  by: v.optional(v.string()),
});

/** Keep equal to `OpResult` in shared/ledgerApi.ts. */
const opResultValidator = v.object({
  index: v.number(),
  type: v.string(),
  status: v.string(),
  id: v.optional(v.string()),
  subject: v.optional(v.string()),
  note: v.optional(v.string()),
  reason: v.optional(v.string()),
  ask: v.optional(v.string()),
});

/** What `record_ops` answers (M2 slice 5). Keep equal to the answer built in convex/ledgerApi.ts. */
export const recordOpsWireValidator = v.object({
  ok: v.boolean(),
  status: v.number(),
  code: v.optional(v.string()),
  error: v.optional(v.string()),
  replay: v.optional(v.boolean()),
  revision: v.optional(v.number()),
  headRevision: v.optional(v.number()),
  idempotencyKey: v.optional(v.string()),
  matchedProjectId: v.optional(v.union(v.string(), v.null())),
  matchedProjectName: v.optional(v.string()),
  branch: v.optional(v.string()),
  handoffId: v.optional(v.string()),
  eventId: v.optional(v.string()),
  results: v.optional(v.array(opResultValidator)),
  counts: v.optional(v.record(v.string(), v.number())),
  ask: v.optional(v.array(v.string())),
  /** Decisions this call recorded that no person has approved. The route turns them into the approval link. */
  awaitingApproval: v.optional(v.array(v.string())),
  transfersCode: v.optional(v.boolean()),
  checksOut: v.optional(v.boolean()),
});

/** What the ledger read route answers (M2 slice 5). The lists are `Page<…>` of shared/ledgerApi.ts; they are checked there, not here. */
export const ledgerReadWireValidator = v.object({
  ok: v.boolean(),
  status: v.number(),
  code: v.optional(v.string()),
  error: v.optional(v.string()),
  /** False, with `mode` and `message`, for a project whose ledger is not on. */
  ledgerOn: v.optional(v.boolean()),
  mode: v.optional(v.string()),
  message: v.optional(v.string()),
  headRevision: v.optional(v.number()),
  matchedProjectId: v.optional(v.union(v.string(), v.null())),
  matchedProjectName: v.optional(v.string()),
  revision: v.optional(v.number()),
  branch: v.optional(v.string()),
  counts: v.optional(v.record(v.string(), v.number())),
  note: v.optional(v.string()),
  items: v.optional(v.any()),
  disputes: v.optional(v.any()),
  workstreams: v.optional(v.any()),
  /** The files the branch's newest save was made at, when `section` is `workstreams`. */
  lastSave: v.optional(repoSnapshotValidator),
  transfersCode: v.optional(v.boolean()),
  checksOut: v.optional(v.boolean()),
});
