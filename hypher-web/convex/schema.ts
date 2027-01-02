import { progress } from "./lib/councilPractice";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { handoffProposalValidator, repoSnapshotValidator } from "./lib/structuredHandoffValidators";
import {
  ledgerActorValidator,
  ledgerBlockersValidator,
  ledgerCountersValidator,
  ledgerDisputeClaimValidator,
  ledgerEvidenceListValidator,
  ledgerNextActionValidator,
  ledgerOutcomeValidator,
  ledgerStaleValidator,
  ledgerTasksValidator,
} from "./lib/ledgerValidators";

export default defineSchema({
  userMeta: defineTable({
    userId: v.string(),
    legacyClaimed: v.boolean(),
    demoSeeded: v.optional(v.boolean()),
    /** Pre-rendered digest copy for the demo workspace (Try Hypher). */
    demoDigestText: v.optional(v.string()),
    onboardingWelcomeSeenAt: v.optional(v.number()),
    onboardingTourCompletedAt: v.optional(v.number()),
  }).index("by_user", ["userId"]),

  subscriptions: defineTable({
    userId: v.string(),
    stripeCustomerId: v.string(),
    stripeSubscriptionId: v.optional(v.string()),
    status: v.string(),
    plan: v.optional(v.union(v.literal("pro_monthly"), v.literal("lifetime"))),
    currentPeriodEnd: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_stripe_customer", ["stripeCustomerId"]),

  betaInvites: defineTable({
    prefix: v.string(),
    remainderBcrypt: v.string(),
    label: v.string(),
    maxRedemptions: v.number(),
    redemptionCount: v.number(),
    createdBy: v.string(),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
  })
    .index("by_prefix", ["prefix"])
    .index("by_createdAt", ["createdAt"]),

  betaAccess: defineTable({
    userId: v.string(),
    inviteId: v.optional(v.id("betaInvites")),
    grantedBy: v.optional(v.string()),
    grantedAt: v.number(),
  }).index("by_user", ["userId"]),

  betaFeedback: defineTable({
    userId: v.string(),
    category: v.union(v.literal("bug"), v.literal("friction"), v.literal("idea"), v.literal("praise")),
    message: v.string(),
    pagePath: v.optional(v.string()),
    userAgent: v.optional(v.string()),
    status: v.union(v.literal("new"), v.literal("reviewed"), v.literal("closed")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status", ["status"])
    .index("by_createdAt", ["createdAt"]),

  betaRequests: defineTable({
    name: v.string(),
    email: v.string(),
    emailNorm: v.string(),
    role: v.string(),
    work: v.string(),
    pain: v.string(),
    link: v.optional(v.string()),
    howFound: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("archived")
    ),
    adminNotes: v.optional(v.string()),
    idealUserType: v.optional(v.string()),
    inviteId: v.optional(v.id("betaInvites")),
    invitePrefix: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    reviewedAt: v.optional(v.number()),
    reviewedBy: v.optional(v.string()),
    archivedAt: v.optional(v.number()),
  })
    .index("by_email", ["emailNorm"])
    .index("by_status", ["status"])
    .index("by_createdAt", ["createdAt"]),

  objects: defineTable({
    userId: v.optional(v.string()),
    kind: v.union(v.literal("project"), v.literal("note"), v.literal("artifact")),
    createdAt: v.number(),
    modifiedAt: v.number(),

    // Project fields
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    status: v.optional(v.string()),
    priority: v.optional(v.number()),
    blockers: v.optional(v.string()),
    lastActivity: v.optional(v.number()),

    // GitHub fields (Phase 6)
    githubRepo: v.optional(v.string()),       // "owner/repo"
    githubLastSync: v.optional(v.number()),   // timestamp

    // Note fields
    content: v.optional(v.string()),
    maturity: v.optional(v.string()),

    // Artifact fields
    type: v.optional(v.string()),
    fileReference: v.optional(v.string()),
    thumbnailDataUrl: v.optional(v.string()),

    // Shared fields
    embedding: v.optional(v.array(v.float64())),
    embeddingText: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    projectId: v.optional(v.union(v.string(), v.null())),
    source: v.optional(v.string()),
    captureType: v.optional(v.union(
      v.literal("thought"),
      v.literal("decision"),
      v.literal("bug"),
      v.literal("task"),
      v.literal("design_note"),
      v.literal("code_note"),
      v.literal("meeting_note"),
      v.literal("user_insight"),
      v.literal("agent_output"),
      v.literal("link_reference"),
      v.literal("open_question")
    )),
    suggestedProjectId: v.optional(v.union(v.string(), v.null())),
    confirmedProjectId: v.optional(v.union(v.string(), v.null())),
    confidence: v.optional(v.number()),
    captureStatus: v.optional(v.union(v.literal("unsorted"), v.literal("sorted"), v.literal("archived"))),
    linkedHandoffId: v.optional(v.string()),
    excludeFromPackets: v.optional(v.boolean()),
    pinnedAsDecision: v.optional(v.boolean()),
    // Set by the server when a person pins a decision. Cleared by the first save that carries it.
    pinAwaitingSave: v.optional(v.boolean()),
    convertedToTask: v.optional(v.boolean()),
    stale: v.optional(v.boolean()),
    lastSurfacedAt: v.optional(v.number()),
    reviewedAt: v.optional(v.number()),
    canvasPosition: v.optional(v.object({ x: v.number(), y: v.number() })),
    canvasColor: v.optional(v.string()),
    canvasSize: v.optional(v.object({ w: v.number(), h: v.number() })),
  })
    .index("by_kind", ["kind"])
    .index("by_user_project_modified", ["userId", "projectId", "modifiedAt"])
    .index("by_projectId", ["projectId"])
    .index("by_project_pin_awaiting", ["projectId", "pinAwaitingSave"])
    .index("by_user", ["userId"]),

  connections: defineTable({
    userId: v.optional(v.string()),
    sourceId: v.string(),
    targetId: v.string(),
    sourceKind: v.string(),
    targetKind: v.string(),
    type: v.union(
      v.literal("manual"),
      v.literal("ai_suggested"),
      v.literal("ai_confirmed"),
      v.literal("dismissed")
    ),
    confidence: v.number(),
    reason: v.string(),
    createdAt: v.number(),
  })
    .index("by_source", ["sourceId"])
    .index("by_target", ["targetId"])
    .index("by_type", ["type"])
    .index("by_user", ["userId"]),

  // One bounded permission record per Council. No prompts, replies, jobs or credentials.
  councilControls: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    requestId: v.string(),
    approval: v.string(),
    seats: v.array(v.string()),
    rehearsal: v.optional(v.object({
      ...progress,
      winner: v.optional(v.union(v.literal("a"), v.literal("b"))),
    })),
    expires: v.number(),
    updated: v.number(),
    state: v.union(
      v.literal("active"), v.literal("stopped"), v.literal("revoked"),
      v.literal("expired"), v.literal("uncertain"), v.literal("complete"),
    ),
    turns: v.array(v.object({
      seat: v.string(),
      round: v.union(v.literal(1), v.literal(2)),
      answer: v.union(v.null(), v.string()),
      // Absent on the phone rehearsal and pre-attempt control records.
      attemptId: v.optional(v.string()),
      issuedAt: v.optional(v.number()),
      usageMicros: v.optional(v.number()),
    })),
  })
    .index("by_project", ["projectId"])
    .index("by_request", ["requestId"])
    .index("by_approval", ["approval"])
    .index("by_user_project", ["userId", "projectId"]),

  projectMemories: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    summary: v.string(),
    currentGoal: v.optional(v.string()),
    // First-use fields with no capture of their own, safe to retain across exclusions.
    coldStartSeed: v.optional(v.object({
      goal: v.optional(v.string()),
      nextAction: v.optional(v.string()),
    })),
    // A deleted capture can still be quoted anywhere in the aggregate.
    rebuildColdStart: v.optional(v.boolean()),
    currentDirection: v.string(),
    recentChanges: v.array(v.string()),
    importantDecisions: v.optional(v.array(v.string())),
    constraints: v.optional(v.array(v.string())),
    openQuestions: v.array(v.string()),
    activeTasks: v.optional(v.array(v.string())),
    blockers: v.optional(v.array(v.string())),
    staleAssumptions: v.optional(v.array(v.string())),
    acceptanceCriteria: v.optional(v.array(v.string())),
    agentWarnings: v.optional(v.array(v.string())),
    handoffNotes: v.optional(v.array(v.string())),
    acceptedCrystallizedSuggestions: v.optional(v.array(v.object({
      kind: v.union(
        v.literal("decision"),
        v.literal("constraint"),
        v.literal("do_not_do"),
        v.literal("current_task"),
        v.literal("open_action"),
        v.literal("acceptance_criterion"),
        v.literal("agent_warning"),
        v.literal("handoff_note")
      ),
      text: v.string(),
      sourceType: v.union(
        v.literal("capture"),
        v.literal("handoff"),
        v.literal("returned_agent_output"),
        v.literal("user_note")
      ),
      sourceId: v.optional(v.string()),
      suggestionId: v.optional(v.string()),
      createdAt: v.number(),
      status: v.optional(v.union(
        v.literal("active"),
        v.literal("stale"),
        v.literal("excluded")
      )),
      updatedAt: v.optional(v.number()),
    }))),
    nextActions: v.array(v.object({
      id: v.string(),
      title: v.string(),
      rationale: v.string(),
      requiredContext: v.optional(v.array(v.string())),
      suggestedTargetTool: v.optional(v.union(
        v.literal("ChatGPT"),
        v.literal("Claude"),
        v.literal("Cursor"),
        v.literal("Windsurf"),
        v.literal("Linear"),
        v.literal("GitHub"),
        v.literal("GitHub Copilot"),
        v.literal("MCP tool"),
        v.literal("Manual")
      )),
      confidence: v.optional(v.number()),
      sourceCaptureIds: v.optional(v.array(v.string())),
      status: v.union(v.literal("suggested"), v.literal("accepted"), v.literal("dismissed")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })),
    generatedAt: v.number(),
    sourceUpdatedAt: v.number(),
    lastUpdatedAt: v.optional(v.number()),
    model: v.string(),
    error: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_user_project", ["userId", "projectId"]),

  handoffs: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    generatedAt: v.number(),
    targetTool: v.union(
      v.literal("ChatGPT"),
      v.literal("Claude"),
      v.literal("Cursor"),
      v.literal("Windsurf"),
      v.literal("Linear"),
      v.literal("GitHub"),
      v.literal("GitHub Copilot"),
      v.literal("MCP tool"),
      v.literal("Manual")
    ),
    packetContent: v.string(),
    sourceCaptures: v.array(v.string()),
    requestedTask: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("used"),
      v.literal("completed"),
      v.literal("discarded")
    ),
    userNotes: v.optional(v.string()),
    returnedAgentOutput: v.optional(v.string()),
    /** Structured agent-switch snapshot. Absent on older packet handoffs. */
    schemaVersion: v.optional(v.literal(1)),
    revision: v.optional(v.number()),
    idempotencyKey: v.optional(v.string()),
    requestFingerprint: v.optional(v.string()),
    /** Canonical fingerprint of the hosted MCP `seal` request, so retries replay before replanning against a newer head. */
    sealFingerprint: v.optional(v.string()),
    eventId: v.optional(v.id("agentEvents")),
    sourceAgent: v.optional(v.string()),
    /** In ledger mode, whether this revision saved agent work on proposal.repo.branch.
     * The server already records the writer and time in sourceAgent and generatedAt. */
    agentSave: v.optional(v.boolean()),
    proposal: v.optional(handoffProposalValidator),
    /**
     * Only in a project whose ledger mode is `on` (M2 slice 4b), where `proposal` is the v1 window of
     * the writer's branch: the snapshot the v1 writer sent, as it sent it. A writer that does not re-read
     * after saving builds its next snapshot from this, so the next save is diffed against it.
     */
    submitted: v.optional(handoffProposalValidator),
  })
    .index("by_user", ["userId"])
    .index("by_user_project", ["userId", "projectId"])
    .index("by_user_status", ["userId", "status"])
    .index("by_user_project_revision", ["userId", "projectId", "revision"])
    .index("by_user_project_branch_save", ["userId", "projectId", "proposal.repo.branch", "agentSave", "revision"])
    .index("by_user_project_idempotency", ["userId", "projectId", "idempotencyKey"]),

  handoffDeliveries: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    handoffId: v.id("handoffs"),
    revision: v.number(),
    destination: v.string(),
    /** The branch the agent was on. Mode `on` only, so the next agent can be told who else is at work (shared/otherWork.ts). */
    branch: v.optional(v.string()),
    result: v.union(v.literal("prepared"), v.literal("acknowledged"), v.literal("delivered"), v.literal("failed")),
    acknowledgedAt: v.optional(v.number()),
    reason: v.optional(v.string()),
    repoWarning: v.optional(v.string()),
    /** What the destination's truth check found, reported by the CLI. Counts and flags; never file names. Written once. */
    verdict: v.optional(v.object({
      kind: v.string(),
      stop: v.boolean(),
      ahead: v.optional(v.number()),
      behind: v.optional(v.number()),
      filesChanged: v.optional(v.number()),
      filesUnavailable: v.optional(v.boolean()),
      commitMissing: v.optional(v.boolean()),
      shallow: v.optional(v.boolean()),
      reportedAt: v.number(),
    })),
    createdAt: v.number(),
  })
    .index("by_user_project", ["userId", "projectId"])
    .index("by_user_createdAt", ["userId", "createdAt"])
    .index("by_handoff", ["handoffId"]),

  /**
   * Baton checkpoints: the latest per user, project, and branch. What a hook
   * records at a turn end (commit, tree hash, changed file names), never
   * contents. Kept apart from agentEvents so they never show in Pulse as
   * writebacks, and never rewrite the note.
   */
  handoffCheckpoints: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    repository: v.string(),
    branch: v.string(),
    commit: v.string(),
    treeHash: v.string(),
    dirty: v.boolean(),
    changedFiles: v.array(v.string()),
    source: v.string(),
    event: v.string(),
    capturedAt: v.number(),
    evidence: v.optional(
      v.array(
        v.object({
          command: v.string(),
          exitCode: v.number(),
          tree: v.string(),
          capturedBy: v.union(v.literal("agent"), v.literal("hook")),
          capturedAt: v.number(),
        }),
      ),
    ),
    receivedAt: v.number(),
    /** Agents and file names from this branch's earlier checkpoints, kept for hours (shared/otherWork.ts). */
    recent: v.optional(
      v.object({
        agents: v.array(v.object({ agent: v.string(), at: v.number(), left: v.optional(v.literal(true)) })),
        files: v.array(v.object({ file: v.string(), at: v.number() })),
      }),
    ),
  })
    .index("by_user_project_branch", ["userId", "projectId", "branch"])
    .index("by_user_project_receivedAt", ["userId", "projectId", "receivedAt"]),

  /**
   * The decision ledger (M2), additive. The log is truth; `ledgerItems`, `workstreams`, and
   * `ledgerDisputes` are a cache that `foldLedger` rebuilds from it. Every row is scoped by user and
   * project, the way `handoffs` is. Op types, statuses, origins, and the mode are strings checked in
   * shared/ledger*.ts, never closed literals (design, section I). Only internal functions touch
   * these tables; the public ones (`record_ops` and the read route, slice 5) are actions in
   * convex/ledgerApi.ts that call them.
   *
   * One row per project. Every ledger write reads and patches it, which serializes writes per
   * project. A missing row means `off`.
   */
  projectLedger: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    /** `off`, `shadow`, or `on`. Unknown values read as `off`. */
    mode: v.string(),
    /** The revision of the last accepted call. While v1 saves feed the ledger it is the last v1 revision folded. */
    revision: v.number(),
    /** The seq of the last log entry the cache was folded from. */
    opSeq: v.number(),
    /** The next number for each kind of ID (`d-`, `c-`, `t-`, `b-`). */
    counters: ledgerCountersValidator,
    /** The fold that wrote the cache. A different one in the code means a replay from the log. */
    foldVersion: v.number(),
    updatedAt: v.number(),
  }).index("by_user_project", ["userId", "projectId"]),

  /** The append-only log, one row per op. Only `outcome`, a cache, is ever rewritten (on a replay). */
  handoffOps: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    seq: v.number(),
    /** The op type as sent. A type the fold does not know yet is kept and replayed once it does. */
    type: v.string(),
    /** The op as canonical JSON text, so an op of an unknown type can hold any keys. */
    payload: v.string(),
    /** Position of the op inside its call. */
    index: v.number(),
    revision: v.number(),
    baseRevision: v.number(),
    branch: v.string(),
    /** `agent` or `human`. The server sets `human`, never the writer; slice 3 writes only `agent`. */
    origin: v.string(),
    actor: v.optional(ledgerActorValidator),
    /** The capture the server verified as project-owned, active, and pinned as a decision, for an approval. */
    verifiedCaptureRef: v.optional(v.string()),
    repo: v.optional(repoSnapshotValidator),
    at: v.optional(v.number()),
    idempotencyKey: v.string(),
    /** A hash of the call's body; the same key with another hash is refused. */
    contentHash: v.string(),
    outcome: v.optional(ledgerOutcomeValidator),
  })
    .index("by_user_project_seq", ["userId", "projectId", "seq"])
    .index("by_user_project_idempotency", ["userId", "projectId", "idempotencyKey"]),

  /** Cache: every decision and constraint ever recorded, retired ones included. */
  ledgerItems: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    /** `d-7` or `c-3`. Per project, in log order, never reused. */
    displayId: v.string(),
    kind: v.string(),
    text: v.string(),
    reason: v.optional(v.string()),
    status: v.string(),
    origin: v.string(),
    sourceRefs: v.array(v.string()),
    supersedes: v.optional(v.string()),
    supersededBy: v.array(v.string()),
    retiredReason: v.optional(v.string()),
    approvedVia: v.optional(v.string()),
    disputedWith: v.array(v.string()),
    /** The branch it was recorded on. */
    branch: v.string(),
    seq: v.number(),
    revision: v.number(),
  })
    .index("by_user_project", ["userId", "projectId"])
    .index("by_user_project_seq", ["userId", "projectId", "seq"])
    .index("by_user_project_display", ["userId", "projectId", "displayId"]),

  /** Cache: one per project and branch. */
  workstreams: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    branch: v.string(),
    /** The goal when exactly one stands. */
    goal: v.optional(v.string()),
    /** Every goal that stands (slice 4a). More than one means writers disagreed and none has settled it. Rows written by fold version 1 have none until the next replay. */
    goals: v.optional(v.array(ledgerNextActionValidator)),
    /** More than one means writers disagreed and none has settled it. */
    nextActions: v.array(ledgerNextActionValidator),
    tasks: ledgerTasksValidator,
    blockers: ledgerBlockersValidator,
    /** Newest per command. */
    evidence: ledgerEvidenceListValidator,
    /** Moved here by a changed goal: hidden from the note, kept in the log. */
    stale: ledgerStaleValidator,
    repo: v.optional(repoSnapshotValidator),
    lastSeq: v.number(),
    /** The workstream's revision: the revision of the last call that touched it. */
    lastRevision: v.number(),
    lastSealAt: v.optional(v.number()),
    closed: v.optional(v.boolean()),
    lastClose: v.optional(v.object({ revision: v.number(), at: v.number() })),
  })
    .index("by_user_project_branch", ["userId", "projectId", "branch"])
    .index("by_user_project_lastClose", ["userId", "projectId", "lastClose.revision"])
    .index("by_user_project_closed_lastRevision", ["userId", "projectId", "closed", "lastRevision"])
    .index("by_user_project_lastRevision", ["userId", "projectId", "lastRevision"]),

  /** Cache: open disputes only. How one ended is in the log. */
  ledgerDisputes: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    /** `x:` plus the subject, so a dispute has one stable name. */
    disputeId: v.string(),
    subject: v.string(),
    cause: v.string(),
    claims: v.array(ledgerDisputeClaimValidator),
  })
    .index("by_user_project", ["userId", "projectId"])
    .index("by_user_project_dispute", ["userId", "projectId", "disputeId"]),

  /**
   * What the fold needs to continue, as rows (slice 4a): a `meta` row and parts of at most 600,000
   * bytes each, 6,000,000 in all. The cache tables above hold what a reader sees, not the claims on
   * each item or the dropped tasks the fold needs, so a call continues from these and reads only the
   * log after them. shared/ledgerCheckpoint.ts has the layout and the size bound. Only internal
   * functions touch it; a missing or damaged checkpoint means a replay from the log.
   */
  ledgerCheckpoints: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    /** `meta`, or a part: `d:0`, `c:0`, `t:0`, `b:0`, `w:<branch>`. */
    key: v.string(),
    /** The part as JSON text. */
    payload: v.string(),
  }).index("by_user_project_key", ["userId", "projectId", "key"]),

  /**
   * A sixth table, beyond the five in the design: one row per v1 revision the ledger folded in
   * shadow mode or by a backfill, holding the ledger's v1 window compared with the snapshot that was
   * saved. A person reads it with `npx convex run`, and none of the five can hold one row per
   * revision. `result` is `clean`, `differs`, or `failed`. A failed revision is retried by the next
   * sync, and its row is rewritten with the attempt count. Only the latest 200 revisions of a project
   * are kept (slice 4a): a sync that writes checks deletes up to 25 older rows of that project.
   */
  ledgerShadowChecks: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    /** The v1 revision compared. */
    revision: v.number(),
    handoffId: v.optional(v.id("handoffs")),
    result: v.string(),
    /** Differences nobody chose, then how many there were in all. */
    diffs: v.array(v.string()),
    diffCount: v.number(),
    /** Differences the design chose (a constraint kept after a snapshot left it out, an approval that could not be verified). */
    expected: v.array(v.string()),
    expectedCount: v.number(),
    /** Why a failed revision could not be folded. */
    error: v.optional(v.string()),
    attempts: v.number(),
    /** Ops this revision added to the log. */
    opCount: v.number(),
    checkedAt: v.number(),
  }).index("by_user_project_revision", ["userId", "projectId", "revision"]),

  agentEvents: defineTable({
    userId: v.string(),
    projectId: v.optional(v.id("objects")),
    source: v.string(),
    kind: v.union(
      v.literal("handoff"),
      v.literal("build_log"),
      v.literal("question"),
      v.literal("suggestion"),
      v.literal("artifact"),
      v.literal("next_action")
    ),
    title: v.string(),
    body: v.string(),
    suggestedActions: v.optional(v.array(v.string())),
    repo: v.optional(v.string()),
    branch: v.optional(v.string()),
    commitSha: v.optional(v.string()),
    artifactUrl: v.optional(v.string()),
    status: v.union(
      v.literal("new"),
      v.literal("reviewed"),
      v.literal("accepted"),
      v.literal("dismissed")
    ),
    createdAt: v.number(),
    reviewedAt: v.optional(v.number()),
    externalKey: v.optional(v.string()),
    autoResolved: v.optional(v.boolean()),
  })
    .index("by_user", ["userId"])
    .index("by_user_project", ["userId", "projectId"])
    .index("by_user_status", ["userId", "status"])
    .index("by_user_createdAt", ["userId", "createdAt"])
    .index("by_user_project_externalKey", ["userId", "projectId", "externalKey"]),

  actions: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    title: v.string(),
    status: v.union(
      v.literal("suggested"),
      v.literal("accepted"),
      v.literal("completed"),
      v.literal("dismissed")
    ),
    sourceType: v.union(
      v.literal("project_memory"),
      v.literal("agent_event"),
      v.literal("manual"),
      v.literal("github")
    ),
    sourceId: v.optional(v.string()),
    rationale: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_project", ["userId", "projectId"])
    .index("by_user_status", ["userId", "status"]),

  githubTokens: defineTable({
    userId: v.string(),
    accessToken: v.string(),
    refreshToken: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  }).index("by_user", ["userId"]),

  apiKeys: defineTable({
    userId: v.string(),
    /** @deprecated Legacy full-key fingerprint (hk_…); use prefix + remainderBcrypt for new keys */
    key: v.optional(v.string()),
    name: v.string(),
    createdAt: v.number(),
    lastUsed: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    /** First 8 characters of the plaintext key (display + lookup) */
    prefix: v.optional(v.string()),
    /** SHA-256 of the whole plaintext key */
    keyHash: v.optional(v.string()),
    /** @deprecated bcrypt of the remainder (after prefix); read once to fill `keyHash`, see lib/apiKeyRehash.ts */
    remainderBcrypt: v.optional(v.string()),
    /** Old salt-less hash of the full key — accepted until rotated (see LEGACY_HASH_SUNSET_MS) */
    legacyFullKeyHash: v.optional(v.string()),
    needsRotation: v.optional(v.boolean()),
  })
    .index("by_user", ["userId"])
    .index("by_key", ["key"])
    .index("by_prefix", ["prefix"])
    .index("by_key_hash", ["keyHash"])
    .index("by_legacy_full", ["legacyFullKeyHash"]),

  /**
   * One-click connect for the Hypher CLI (RFC 8628 device flow). The CLI polls
   * with a device code it never shows (stored hashed); the builder approves the
   * short user code while signed in. A named API key is issued once, on the poll
   * after approval. Codes expire in 10 minutes and work once.
   */
  cliDeviceGrants: defineTable({
    userCode: v.string(),
    deviceCodeHash: v.string(),
    purpose: v.union(v.literal("connect"), v.literal("link"), v.literal("approve"), v.literal("retire")),
    machineName: v.string(),
    repository: v.optional(v.string()),
    requestedByUserId: v.optional(v.string()),
    requestedAt: v.number(),
    expiresAt: v.number(),
    requestIp: v.optional(v.string()),
    requestUserAgent: v.optional(v.string()),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("denied"), v.literal("consumed")),
    userId: v.optional(v.string()),
    approvedAt: v.optional(v.number()),
    projectId: v.optional(v.id("objects")),
    projectName: v.optional(v.string()),
    itemId: v.optional(v.string()),
    itemText: v.optional(v.string()),
    branch: v.optional(v.string()),
    reason: v.optional(v.string()),
    resultRevision: v.optional(v.number()),
    resultCode: v.optional(v.string()),
    lastPolledAt: v.optional(v.number()),
    apiKeyId: v.optional(v.id("apiKeys")),
  })
    .index("by_user_code", ["userCode"])
    .index("by_device_code_hash", ["deviceCodeHash"])
    .index("by_expiresAt", ["expiresAt"]),

  captureTokens: defineTable({
    userId: v.string(),
    tokenIdHash: v.string(),
    tokenHash: v.string(),
    scopes: v.array(v.union(v.literal("capture:create"), v.literal("projects:list"))),
    projectId: v.optional(v.union(v.string(), v.null())),
    allowedOrigin: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    sourceApiKeyId: v.optional(v.id("apiKeys")),
    mintedByUserId: v.optional(v.string()),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.string()),
    revokedReason: v.optional(v.string()),
  })
    .index("by_token_id_hash", ["tokenIdHash"])
    .index("by_user", ["userId"]),

  oauthConsentTransactions: defineTable({
    userId: v.string(),
    clientId: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.string(),
    resource: v.string(),
    scope: v.string(),
    state: v.optional(v.string()),
    csrfTokenHash: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    approvedAt: v.optional(v.number()),
    codeIssuedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_expiresAt", ["expiresAt"]),

  oauthAuthorizationCodes: defineTable({
    codeHash: v.string(),
    userId: v.string(),
    clientId: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.string(),
    resource: v.string(),
    scope: v.string(),
    consentedAt: v.number(),
    createdAt: v.number(),
    expiresAt: v.number(),
    consumedAt: v.optional(v.number()),
  })
    .index("by_codeHash", ["codeHash"])
    .index("by_expiresAt", ["expiresAt"]),

  oauthAccessTokens: defineTable({
    tokenHash: v.string(),
    userId: v.string(),
    clientId: v.string(),
    resource: v.string(),
    scope: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_user", ["userId"])
    .index("by_expiresAt", ["expiresAt"]),

  tags: defineTable({
    userId: v.string(),
    name: v.string(),
    objectIds: v.array(v.string()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_name", ["userId", "name"]),

  /** Public read-only canvas snapshots; token hash stored, never the raw secret */
  canvasShares: defineTable({
    userId: v.string(),
    projectId: v.string(),
    /** Opaque URL segment (not secret); secret is separate query param */
    publicSlug: v.string(),
    tokenHash: v.string(),
    label: v.optional(v.string()),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_publicSlug", ["publicSlug"])
    .index("by_user_project", ["userId", "projectId"]),

  activity: defineTable({
    userId: v.optional(v.string()),
    action: v.string(),
    objectId: v.string(),
    objectKind: v.string(),
    objectName: v.string(),
    targetId: v.optional(v.string()),
    targetKind: v.optional(v.string()),
    targetName: v.optional(v.string()),
    timestamp: v.number(),
    // Phase 5.3: project-level activity tracking
    projectId: v.optional(v.string()),
    activityType: v.optional(v.string()),
    summary: v.optional(v.string()),
  })
    .index("by_timestamp", ["timestamp"])
    .index("by_user_project", ["userId", "projectId"])
    .index("by_project", ["projectId"])
    .index("by_user_time", ["userId", "timestamp"]),

  // Adaptive workspace: global + per-project layout preferences
  workspacePrefs: defineTable({
    userId: v.string(),
    projectId: v.optional(v.string()),
    globalDefaultMode: v.optional(
      v.union(v.literal("pulse"), v.literal("canvas"), v.literal("list"))
    ),
    pinnedMode: v.optional(
      v.union(v.literal("pulse"), v.literal("canvas"), v.literal("list"))
    ),
    lastManualMode: v.optional(
      v.union(v.literal("pulse"), v.literal("canvas"), v.literal("list"))
    ),
    lastManualAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_project", ["userId", "projectId"]),

  // Spec #07: daily digest email preferences
  digestPrefs: defineTable({
    userId: v.string(),
    enabled: v.boolean(),
    localHour: v.number(),     // 0–23, default 8
    timezone: v.string(),      // IANA e.g. "America/Los_Angeles"
    lastSentAt: v.optional(v.number()),
  }).index("by_user", ["userId"]),

  // Spec #07: per-send reply tokens for inbound email capture
  digestReplyTokens: defineTable({
    token: v.string(),
    userId: v.string(),
    createdAt: v.number(),
    consumedAt: v.optional(v.number()),
  }).index("by_token", ["token"]),
});
