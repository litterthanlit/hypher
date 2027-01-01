import { query, mutation, internalMutation, internalQuery } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { requireBetaAccess } from "./lib/auth";
import { bridgeCaptureToLedger, invalidateColdStart, retireCaptureInLedger } from "./lib/captureLedgerBridge";
import { ingestDumpIntoMemory } from "./lib/projectMemoryWrite";
import { findSecretInValue } from "../shared/secretScan";

const _internal = internal as any;

function assertNoObjectSecret(fields: {
  content?: string;
  name?: string;
  description?: string;
  blockers?: string;
}) {
  const secret = findSecretInValue(fields);
  if (secret) {
    throw new Error(`${secret.field} looks like ${secret.shape}. Remove it; Hypher never stores secrets.`);
  }
}

const objectFields = {
  kind: v.union(v.literal("project"), v.literal("note"), v.literal("artifact")),
  createdAt: v.number(),
  modifiedAt: v.number(),
  name: v.optional(v.string()),
  description: v.optional(v.string()),
  status: v.optional(v.string()),
  priority: v.optional(v.number()),
  blockers: v.optional(v.string()),
  lastActivity: v.optional(v.number()),
  githubRepo: v.optional(v.string()),
  githubLastSync: v.optional(v.number()),
  content: v.optional(v.string()),
  maturity: v.optional(v.string()),
  type: v.optional(v.string()),
  fileReference: v.optional(v.string()),
  thumbnailDataUrl: v.optional(v.string()),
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
  convertedToTask: v.optional(v.boolean()),
  stale: v.optional(v.boolean()),
  lastSurfacedAt: v.optional(v.number()),
  reviewedAt: v.optional(v.number()),
  canvasPosition: v.optional(v.object({ x: v.number(), y: v.number() })),
  canvasColor: v.optional(v.string()),
  canvasSize: v.optional(v.object({ w: v.number(), h: v.number() })),
};

function stripUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined)
  ) as Partial<T>;
}

/**
 * A decision a person newly pins, or moves into another project, waits for the next agent save there.
 * Until then `deliverForUser` adds it to the note. An omitted pin keeps the current one.
 */
function pinChange(
  existing: { pinnedAsDecision?: boolean } | null,
  pinned: boolean | undefined,
  moved = false
): { pinAwaitingSave?: boolean } {
  const was = existing?.pinnedAsDecision === true;
  const is = pinned ?? was;
  if (is && (!was || moved)) return { pinAwaitingSave: true };
  return was && !is ? { pinAwaitingSave: false } : {};
}

async function ingestAssignedDump(
  ctx: MutationCtx,
  args: {
    userId: string;
    projectId: string | null | undefined;
    content?: string;
    name?: string;
    now: number;
  }
) {
  if (!args.projectId) return;
  const content = (args.content ?? args.name ?? "").trim();
  if (!content) return;
  await ingestDumpIntoMemory(ctx, {
    userId: args.userId,
    projectId: args.projectId as Id<"objects">,
    content,
    now: args.now,
  });
}

// The web app sends these rows back to `put`, which refuses fields only the server sets.
function toClientObject(doc: any) {
  const { _id, _creationTime, userId, pinAwaitingSave, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

export function selectInboxObjects(rows: any[], userId: string) {
  return rows
    .filter((row) => (
      row.userId === userId &&
      row.kind !== "project" &&
      !row.projectId &&
      row.captureStatus !== "archived"
    ))
    .map(toClientObject);
}

export function selectObjectsForProject(rows: any[], userId: string, projectId: string) {
  return rows
    .filter((row) => (
      row.userId === userId &&
      row.kind !== "project" &&
      row.projectId === projectId &&
      row.captureStatus !== "archived"
    ))
    .map(toClientObject);
}

export function selectRecentObjects(rows: any[], userId: string, limit = 8) {
  return rows
    .filter((row) => row.userId === userId && row.kind !== "project")
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit)
    .map(toClientObject);
}

export const list = query({
  handler: async (ctx) => {
    const userId = await requireBetaAccess(ctx);
    return await ctx.db
      .query("objects")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
  },
});

export const listInbox = query({
  handler: async (ctx) => {
    const userId = await requireBetaAccess(ctx);
    const rows = await ctx.db
      .query("objects")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    return selectInboxObjects(rows, userId);
  },
});

export const listForProject = query({
  args: { projectId: v.id("objects") },
  handler: async (ctx, { projectId }) => {
    const userId = await requireBetaAccess(ctx);
    const rows = await ctx.db
      .query("objects")
      .withIndex("by_projectId", (q) => q.eq("projectId", String(projectId)))
      .collect();
    return selectObjectsForProject(rows, userId, String(projectId));
  },
});

export const listRecent = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const userId = await requireBetaAccess(ctx);
    const rows = await ctx.db
      .query("objects")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    return selectRecentObjects(rows, userId, limit ?? 8);
  },
});

export const listByProject = query({
  args: { projectId: v.string() },
  handler: async (ctx, { projectId }) => {
    const userId = await requireBetaAccess(ctx);
    const rows = await ctx.db
      .query("objects")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .collect();
    return rows.filter((o) => o.userId === userId);
  },
});

export const get = query({
  args: { id: v.id("objects") },
  handler: async (ctx, { id }) => {
    const userId = await requireBetaAccess(ctx);
    const doc = await ctx.db.get(id);
    if (!doc || doc.userId !== userId) return null;
    return doc;
  },
});

/** Resolve an object by id when it belongs to the current user (for capture / HTTP). */
export const getIfOwner = query({
  args: { id: v.id("objects") },
  handler: async (ctx, { id }) => {
    const userId = await requireBetaAccess(ctx);
    const doc = await ctx.db.get(id);
    if (!doc || doc.userId !== userId) return null;
    return doc;
  },
});

async function prepareCaptureMove(
  ctx: MutationCtx,
  userId: string,
  capture: { _id: Id<"objects">; projectId?: string | null },
  destination: string | null | undefined,
  now: number,
) {
  if (destination != null) {
    const project = await ctx.db.get(destination as Id<"objects">);
    if (!project || project.userId !== userId || project.kind !== "project") {
      throw new Error("Invalid project");
    }
  }
  if (capture.projectId && capture.projectId !== destination) {
    await retireCaptureInLedger(ctx, {
      userId,
      projectId: capture.projectId,
      captureId: String(capture._id),
      now,
      reason: "Moved out of project by builder",
    });
  }
}

export const put = mutation({
  args: {
    id: v.optional(v.id("objects")),
    ...objectFields,
  },
  handler: async (ctx, args) => {
    const userId = await requireBetaAccess(ctx);
    const { id, ...data } = args;
    assertNoObjectSecret({
      content: data.content,
      name: data.name,
      description: data.description,
      blockers: data.blockers,
    });
    if (id) {
      const existing = await ctx.db.get(id);
      if (!existing || existing.userId !== userId) {
        throw new Error("Unauthorized");
      }
      const now = data.modifiedAt ?? Date.now();
      // An omitted project keeps the assignment. Explicit null returns it to the inbox.
      const targetProjectId = data.projectId === undefined ? existing.projectId : data.projectId;
      const moved = data.kind !== "project" && targetProjectId !== existing.projectId;
      if (moved) {
        await prepareCaptureMove(ctx, userId, existing, targetProjectId, now);
        // A stale confirmation would still qualify the capture as a source in the old project.
        if (existing.projectId && (data.confirmedProjectId ?? existing.confirmedProjectId) === existing.projectId) {
          data.confirmedProjectId = null;
        }
      }
      if (!moved && data.kind !== "project" && targetProjectId &&
          (data.content ?? data.name) !== undefined &&
          (data.content ?? existing.content ?? data.name ?? existing.name) !== (existing.content ?? existing.name)) {
        await invalidateColdStart(ctx, userId, targetProjectId as Id<"objects">);
      }
      await ctx.db.patch(id, { ...data, ...pinChange(existing, data.pinnedAsDecision, moved) });
      if (moved && targetProjectId) {
        await ingestAssignedDump(ctx, {
          userId,
          projectId: data.projectId,
          content: data.content ?? existing.content,
          name: data.name ?? existing.name,
          now,
        });
      }
      if (data.kind !== "project" && targetProjectId) {
        await bridgeCaptureToLedger(ctx, {
          userId,
          projectId: targetProjectId,
          unpin: existing.pinnedAsDecision === true && data.pinnedAsDecision === false,
          capture: {
            id: String(id),
            kind: data.kind,
            content: data.content ?? existing.content,
            name: data.name ?? existing.name,
            source: data.source ?? existing.source,
            captureType: data.captureType ?? existing.captureType,
            pinnedAsDecision: data.pinnedAsDecision ?? existing.pinnedAsDecision,
            tags: data.tags ?? existing.tags,
            captureStatus: data.captureStatus ?? existing.captureStatus,
            stale: data.stale ?? existing.stale,
            excludeFromPackets: data.excludeFromPackets ?? existing.excludeFromPackets,
          },
          before: existing.content ?? existing.name,
          now,
        });
      }
      return id;
    }
    const insertedId = await ctx.db.insert("objects", { ...data, ...pinChange(null, data.pinnedAsDecision), userId });
    if (data.kind !== "project" && data.projectId) {
      const now = data.modifiedAt ?? data.createdAt ?? Date.now();
      await ingestAssignedDump(ctx, {
        userId,
        projectId: data.projectId,
        content: data.content,
        name: data.name,
        now,
      });
      await bridgeCaptureToLedger(ctx, {
        userId,
        isNew: true,
        projectId: data.projectId,
        capture: {
          id: String(insertedId),
          kind: data.kind,
          content: data.content,
          name: data.name,
          source: data.source,
          captureType: data.captureType,
          pinnedAsDecision: data.pinnedAsDecision,
          tags: data.tags,
          captureStatus: data.captureStatus,
          stale: data.stale,
          excludeFromPackets: data.excludeFromPackets,
        },
        now,
      });
    }
    return insertedId;
  },
});

export const touchLastActivity = mutation({
  args: { id: v.id("objects"), timestamp: v.number() },
  handler: async (ctx, { id, timestamp }) => {
    const userId = await requireBetaAccess(ctx);
    const existing = await ctx.db.get(id);
    if (!existing || existing.userId !== userId) {
      throw new Error("Unauthorized");
    }
    await ctx.db.patch(id, { lastActivity: timestamp });
  },
});

export const assignToProject = mutation({
  args: { id: v.id("objects"), projectId: v.id("objects"), timestamp: v.number() },
  handler: async (ctx, { id, projectId, timestamp }) => {
    const userId = await requireBetaAccess(ctx);
    const existing = await ctx.db.get(id);
    if (!existing || existing.userId !== userId || existing.kind === "project") {
      throw new Error("Unauthorized");
    }
    await prepareCaptureMove(ctx, userId, existing, projectId, timestamp);
    await ctx.db.patch(id, {
      projectId: projectId as string,
      confirmedProjectId: projectId as string,
      captureStatus: "sorted",
      reviewedAt: timestamp,
      modifiedAt: timestamp,
      ...pinChange(existing, undefined, existing.projectId !== projectId),
    });
    await ingestAssignedDump(ctx, {
      userId,
      projectId: String(projectId),
      content: existing.content,
      name: existing.name,
      now: timestamp,
    });
    await bridgeCaptureToLedger(ctx, {
      userId,
      projectId: String(projectId),
      capture: {
        id: String(id),
        kind: existing.kind,
        content: existing.content,
        name: existing.name,
        source: existing.source,
        captureType: existing.captureType,
        pinnedAsDecision: existing.pinnedAsDecision,
        tags: existing.tags,
        captureStatus: "sorted",
        stale: existing.stale,
        excludeFromPackets: existing.excludeFromPackets,
      },
      now: timestamp,
    });
  },
});

export const markReviewed = mutation({
  args: { id: v.id("objects"), timestamp: v.number() },
  handler: async (ctx, { id, timestamp }) => {
    const userId = await requireBetaAccess(ctx);
    const existing = await ctx.db.get(id);
    if (!existing || existing.userId !== userId || existing.kind === "project") {
      throw new Error("Unauthorized");
    }
    await ctx.db.patch(id, {
      captureStatus: existing.captureStatus ?? "unsorted",
      reviewedAt: timestamp,
      modifiedAt: timestamp,
    });
  },
});

export const patchTags = mutation({
  args: { id: v.id("objects"), tags: v.array(v.string()), timestamp: v.number() },
  handler: async (ctx, { id, tags, timestamp }) => {
    const userId = await requireBetaAccess(ctx);
    const existing = await ctx.db.get(id);
    if (!existing || existing.userId !== userId) {
      throw new Error("Unauthorized");
    }
    // Never bridge on tag patches: AI auto-tagging writes tags here and must not create human ledger items.
    await ctx.db.patch(id, {
      tags,
      modifiedAt: timestamp,
    });
  },
});

export const patchCaptureMetadata = mutation({
  args: {
    id: v.id("objects"),
    timestamp: v.number(),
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
    source: v.optional(v.string()),
    suggestedProjectId: v.optional(v.union(v.string(), v.null())),
    confirmedProjectId: v.optional(v.union(v.string(), v.null())),
    confidence: v.optional(v.number()),
    captureStatus: v.optional(v.union(v.literal("unsorted"), v.literal("sorted"), v.literal("archived"))),
    linkedHandoffId: v.optional(v.string()),
    excludeFromPackets: v.optional(v.boolean()),
    pinnedAsDecision: v.optional(v.boolean()),
    convertedToTask: v.optional(v.boolean()),
    stale: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireBetaAccess(ctx);
    const { id, timestamp, ...patch } = args;
    const existing = await ctx.db.get(id);
    if (!existing || existing.userId !== userId || existing.kind === "project") {
      throw new Error("Unauthorized");
    }
    await ctx.db.patch(id, stripUndefined({
      ...patch,
      ...pinChange(existing, patch.pinnedAsDecision),
      modifiedAt: timestamp,
    }));
    const targetProjectId = existing.projectId;
    if (targetProjectId) {
      await bridgeCaptureToLedger(ctx, {
        userId,
        projectId: targetProjectId,
        unpin: patch.pinnedAsDecision === false,
        capture: {
          id: String(id),
          kind: existing.kind,
          content: existing.content,
          name: existing.name,
          source: patch.source ?? existing.source,
          captureType: patch.captureType ?? existing.captureType,
          pinnedAsDecision: patch.pinnedAsDecision ?? existing.pinnedAsDecision,
          tags: existing.tags,
          captureStatus: patch.captureStatus ?? existing.captureStatus,
          stale: patch.stale ?? existing.stale,
          excludeFromPackets: patch.excludeFromPackets ?? existing.excludeFromPackets,
        },
        before: existing.content ?? existing.name,
        now: timestamp,
      });
    }
  },
});

export const PROJECT_DELETE_BATCH_SIZE = 200;

/**
 * Delete at most `batchSize` user-scoped rows derived from a project in one transaction so large
 * projects never hit Convex's per-transaction read/write limits. Child objects' connections are
 * deleted before each child object is removed so no connection is orphaned across batch boundaries.
 */
export async function cascadeDeleteProjectStep(
  ctx: MutationCtx,
  userId: string,
  projectId: Id<"objects">,
  batchSize = PROJECT_DELETE_BATCH_SIZE
): Promise<{ deleted: number; done: boolean }> {
  const projectKey = String(projectId);
  let remaining = Math.max(1, batchSize);
  let deleted = 0;

  const deleteConnectionsForKey = async (key: string): Promise<boolean> => {
    const outgoing = await ctx.db
      .query("connections")
      .withIndex("by_source", (q) => q.eq("sourceId", key))
      .take(remaining);
    const seen = new Set<string>();
    for (const conn of outgoing) {
      if (remaining <= 0) return false;
      if (conn.userId !== userId) continue;
      seen.add(String(conn._id));
      await ctx.db.delete(conn._id);
      deleted += 1;
      remaining -= 1;
    }
    if (remaining <= 0) return false;

    const incoming = await ctx.db
      .query("connections")
      .withIndex("by_target", (q) => q.eq("targetId", key))
      .take(remaining);
    for (const conn of incoming) {
      if (remaining <= 0) return false;
      if (conn.userId !== userId || seen.has(String(conn._id))) continue;
      await ctx.db.delete(conn._id);
      deleted += 1;
      remaining -= 1;
    }
    return remaining > 0;
  };

  const deleteFrom = async (queryFn: (limit: number) => Promise<Array<{ _id: any }>>): Promise<void> => {
    if (remaining <= 0) return;
    const rows = await queryFn(remaining);
    for (const row of rows) {
      if (remaining <= 0) break;
      await ctx.db.delete(row._id);
      deleted += 1;
      remaining -= 1;
    }
  };

  // 1. Connections referencing the project itself
  await deleteConnectionsForKey(projectKey);

  // 2. Child captures belonging to this user and project (delete their connections first)
  if (remaining > 0) {
    const children = (
      await ctx.db
        .query("objects")
        .withIndex("by_projectId", (q) => q.eq("projectId", projectKey))
        .take(remaining)
    ).filter((row) => row.userId === userId && row._id !== projectId);

    for (const child of children) {
      if (remaining <= 0) break;
      const finishedConns = await deleteConnectionsForKey(String(child._id));
      if (!finishedConns || remaining <= 0) break;
      await ctx.db.delete(child._id);
      deleted += 1;
      remaining -= 1;
    }
  }

  // 3. Project-scoped tables (each bounded by the remaining transaction budget)
  await deleteFrom((n) =>
    ctx.db
      .query("councilControls")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("projectMemories")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("handoffs")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("handoffDeliveries")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("handoffCheckpoints")
      .withIndex("by_user_project_branch", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("agentEvents")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("actions")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("projectLedger")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("handoffOps")
      .withIndex("by_user_project_seq", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("ledgerItems")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("workstreams")
      .withIndex("by_user_project_branch", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("ledgerDisputes")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("ledgerCheckpoints")
      .withIndex("by_user_project_key", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("ledgerShadowChecks")
      .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("canvasShares")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectKey))
      .take(n)
  );
  await deleteFrom((n) =>
    ctx.db
      .query("workspacePrefs")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectKey))
      .take(n)
  );

  return { deleted, done: remaining > 0 };
}

/** Background worker that drains all derived rows for a deleted project in bounded batches. */
export const cascadeDeleteProjectBatch = internalMutation({
  args: {
    userId: v.string(),
    projectId: v.id("objects"),
  },
  handler: async (ctx, { userId, projectId }): Promise<{ deleted: number; done: boolean }> => {
    const step = await cascadeDeleteProjectStep(ctx, userId, projectId, PROJECT_DELETE_BATCH_SIZE);
    if (!step.done && ctx.scheduler) {
      await ctx.scheduler.runAfter(0, _internal.objects.cascadeDeleteProjectBatch, {
        userId,
        projectId,
      });
    }
    return step;
  },
});

export const remove = mutation({
  args: { id: v.id("objects") },
  handler: async (ctx, { id }) => {
    const userId = await requireBetaAccess(ctx);
    const existing = await ctx.db.get(id);
    if (!existing || existing.userId !== userId) {
      throw new Error("Unauthorized");
    }
    if (existing.kind === "project") {
      await ctx.db.delete(id);
      if (ctx.scheduler) {
        await ctx.scheduler.runAfter(0, _internal.objects.cascadeDeleteProjectBatch, {
          userId,
          projectId: id,
        });
      } else {
        await cascadeDeleteProjectStep(ctx, userId, id);
      }
      return;
    }
    if (existing.projectId) {
      await retireCaptureInLedger(ctx, {
        userId,
        projectId: existing.projectId,
        captureId: String(id),
        now: Date.now(),
      });
    }
    await ctx.db.delete(id);
  },
});

/** HTTP routes: scoped by API key owner */
export const putForApiUser = internalMutation({
  args: {
    userId: v.string(),
    ...objectFields,
  },
  handler: async (ctx, args) => {
    const { userId, ...data } = args;
    assertNoObjectSecret({
      content: data.content,
      name: data.name,
      description: data.description,
      blockers: data.blockers,
    });
    const insertedId = await ctx.db.insert("objects", { ...data, userId });
    if (data.kind !== "project" && data.projectId) {
      const now = data.modifiedAt ?? data.createdAt ?? Date.now();
      await ingestAssignedDump(ctx, {
        userId,
        projectId: data.projectId,
        content: data.content,
        name: data.name,
        now,
      });
    }
    return insertedId;
  },
});

export const listForApiUser = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    return await ctx.db
      .query("objects")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
  },
});

export const getProjectForUser = internalQuery({
  args: { projectId: v.id("objects"), userId: v.string() },
  handler: async (ctx, { projectId, userId }) => {
    const doc = await ctx.db.get(projectId);
    if (!doc || doc.userId !== userId || doc.kind !== "project") return null;
    return {
      name: doc.name ?? "Project",
      githubRepo: doc.githubRepo,
      blockers: doc.blockers,
    };
  },
});

export const patchGithubFields = internalMutation({
  args: {
    projectId: v.id("objects"),
    userId: v.string(),
    githubRepo: v.string(),
    githubLastSync: v.optional(v.number()),
  },
  handler: async (ctx, { projectId, userId, githubRepo, githubLastSync }) => {
    const doc = await ctx.db.get(projectId);
    if (!doc || doc.userId !== userId || doc.kind !== "project") {
      throw new Error("Unauthorized");
    }
    await ctx.db.patch(projectId, {
      githubRepo,
      modifiedAt: Date.now(),
      ...(githubLastSync !== undefined ? { githubLastSync } : {}),
    });
  },
});

export const applyGithubSyncToProject = internalMutation({
  args: {
    projectId: v.id("objects"),
    userId: v.string(),
    githubLastSync: v.number(),
    lastActivity: v.optional(v.number()),
    syncBlockers: v.array(v.string()),
  },
  handler: async (ctx, { projectId, userId, githubLastSync, lastActivity, syncBlockers }) => {
    const doc = await ctx.db.get(projectId);
    if (!doc || doc.userId !== userId || doc.kind !== "project") {
      throw new Error("Unauthorized");
    }
    const patch: Record<string, unknown> = {
      githubLastSync,
      modifiedAt: Date.now(),
    };
    if (lastActivity) patch.lastActivity = lastActivity;
    if (syncBlockers.length > 0) {
      const manualBlockers = (doc.blockers ?? "").replace(/\[GitHub\][\s\S]*$/, "").trim();
      const ghSection = `[GitHub] ${syncBlockers.join("; ")}`;
      patch.blockers = manualBlockers ? `${manualBlockers}\n${ghSection}` : ghSection;
    }
    await ctx.db.patch(projectId, patch);
  },
});
