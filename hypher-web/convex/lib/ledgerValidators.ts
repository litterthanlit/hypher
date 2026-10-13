import { v } from "convex/values";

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
