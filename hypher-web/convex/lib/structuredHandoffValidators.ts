import { v } from "convex/values";

/** Keep equal to `OpResult` in shared/ledgerApi.ts. */
export const opResultValidator = v.object({
  index: v.number(),
  type: v.string(),
  status: v.string(),
  id: v.optional(v.string()),
  subject: v.optional(v.string()),
  note: v.optional(v.string()),
  reason: v.optional(v.string()),
  ask: v.optional(v.string()),
});

export const repoSnapshotValidator = v.object({
  repository: v.optional(v.string()),
  branch: v.string(),
  commit: v.string(),
  dirty: v.boolean(),
  worktreePath: v.optional(v.string()),
  dirtyFingerprint: v.optional(v.string()),
});

/** Keep equal to HandoffEvidence in shared/structuredHandoff.ts. */
export const handoffEvidenceValidator = v.object({
  command: v.string(),
  exitCode: v.number(),
  tree: v.string(),
  capturedBy: v.union(v.literal("agent"), v.literal("hook")),
  capturedAt: v.number(),
});

export const handoffProposalValidator = v.object({
  schemaVersion: v.literal(1),
  goal: v.string(),
  constraints: v.array(v.string()),
  decisions: v.array(v.object({
    decision: v.string(),
    reason: v.string(),
    status: v.optional(v.union(v.literal("reported"), v.literal("approved"))),
    sourceRefs: v.optional(v.array(v.string())),
    supersedes: v.optional(v.string()),
  })),
  completed: v.array(v.string()),
  unverified: v.array(v.string()),
  blockers: v.array(v.string()),
  nextAction: v.string(),
  sources: v.array(v.object({
    ref: v.string(),
    label: v.optional(v.string()),
    kind: v.optional(v.union(v.literal("agent_report"), v.literal("capture"), v.literal("agent_event"))),
    sourceId: v.optional(v.string()),
  })),
  repo: repoSnapshotValidator,
  evidence: v.optional(v.array(handoffEvidenceValidator)),
});

export const handoffResumeValidator = v.object({
  destination: v.string(),
  destinationProjectId: v.optional(v.string()),
  currentRepo: repoSnapshotValidator,
  result: v.optional(v.union(v.literal("delivered"), v.literal("prepared"), v.literal("failed"))),
  reason: v.optional(v.string()),
});

export const handoffNoteCheckpointValidator = v.object({
  capturedAt: v.number(),
  source: v.string(),
  event: v.string(),
  branch: v.string(),
  commit: v.string(),
  changedFiles: v.array(v.string()),
  evidence: v.optional(v.array(handoffEvidenceValidator)),
});

export const structuredHandoffWireValidator = v.object({
  ok: v.boolean(),
  status: v.number(),
  code: v.optional(v.string()),
  error: v.optional(v.string()),
  eventId: v.optional(v.string()),
  handoffId: v.optional(v.string()),
  matchedProjectId: v.optional(v.union(v.string(), v.null())),
  matchedProjectName: v.optional(v.string()),
  /** Ledger on only: the decisions this save added that nobody has approved yet. */
  awaitingApproval: v.optional(v.array(v.string())),
  needsReview: v.optional(v.boolean()),
  revision: v.optional(v.number()),
  headRevision: v.optional(v.number()),
  preservedRevision: v.optional(v.number()),
  repoMatch: v.optional(v.boolean()),
  warning: v.optional(v.string()),
  transfersCode: v.optional(v.boolean()),
  checksOut: v.optional(v.boolean()),
  proposal: v.optional(handoffProposalValidator),
  repoSnapshot: v.optional(repoSnapshotValidator),
  destination: v.optional(v.string()),
  receiptId: v.optional(v.string()),
  savedAt: v.optional(v.number()),
  sourceAgent: v.optional(v.string()),
  /** Mode `on` only: the budgeted ledger note for the caller's branch, which is the text of `prepare_handoff`. */
  ledgerNote: v.optional(v.string()),
  /** Present when an unsealed checkpoint newer than `savedAt` exists for `(userId, projectId, branch)`. */
  checkpoint: v.optional(handoffNoteCheckpointValidator),
  /** Present when `currentRepo.dirtyFingerprint` supplied a valid `tree:<hex>` hash. */
  currentTree: v.optional(v.string()),
  /** Decisions a person approved that the proposal's list of eight has no room for. Ledger off only. */
  unshownDecisions: v.optional(v.array(v.string())),
  /** A retried seal in mode `on` only: what became of each op, as the first answer said it (`recordOpsWireValidator`). */
  results: v.optional(v.array(opResultValidator)),
  counts: v.optional(v.record(v.string(), v.number())),
  ask: v.optional(v.array(v.string())),
});
