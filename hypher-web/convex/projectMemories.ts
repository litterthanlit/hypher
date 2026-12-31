import { query, mutation, internalMutation, internalQuery } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { v } from "convex/values";
import { requireBetaAccess } from "./lib/auth";
import { applyReceiptForEvent, persistSilentMemory, snapshotFromDoc } from "./lib/projectMemoryWrite";
import { PACKET_AGENT_EVENT_FETCH_LIMIT, prioritizeAgentEventsForPacket } from "../shared/projectMemoryGenerate";

const nextActionValidator = v.object({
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
});

const acceptedCrystallizedSuggestionValidator = v.object({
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
});

async function requireProject(ctx: QueryCtx | MutationCtx, userId: string, projectId: Id<"objects">) {
  const project = await ctx.db.get(projectId);
  if (!project || project.userId !== userId || project.kind !== "project") {
    throw new Error("Invalid project");
  }
  return project;
}

function mapMemory(doc: any) {
  const { _id, _creationTime, userId, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

export function selectProjectMemory(rows: any[], userId: string, projectId: string) {
  const memory = rows.find((row) => row.userId === userId && String(row.projectId) === projectId);
  return memory ? mapMemory(memory) : null;
}

function stripUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined)
  ) as Partial<T>;
}

export const listForDashboard = query({
  handler: async (ctx) => {
    const userId = await requireBetaAccess(ctx);
    const rows = await ctx.db
      .query("projectMemories")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    return rows.map(mapMemory);
  },
});

export const getForProject = query({
  args: { projectId: v.id("objects") },
  handler: async (ctx, { projectId }) => {
    const userId = await requireBetaAccess(ctx);
    await requireProject(ctx, userId, projectId);
    const row = await ctx.db
      .query("projectMemories")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .unique();
    return row ? mapMemory(row) : null;
  },
});

async function recentProjectItems(ctx: QueryCtx, userId: string, projectId: Id<"objects">) {
  const rows = ctx.db.query("objects")
    .withIndex("by_user_project_modified", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc");
  const items: Doc<"objects">[] = [];
  for await (const row of rows) {
    if (row.kind === "project") continue;
    items.push(row);
    if (items.length === 24) break;
  }
  return items;
}

export const generationInput = query({
  args: { projectId: v.id("objects") },
  handler: async (ctx, { projectId }) => {
    const userId = await requireBetaAccess(ctx);
    const project = await requireProject(ctx, userId, projectId);

    const latestStructured = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .order("desc")
      .first();
    const citedCaptureIds = new Set(
      (latestStructured?.proposal?.sources ?? [])
        .filter((source) => source.kind === "capture")
        .map((source) => source.sourceId)
        .filter((sourceId): sourceId is string => Boolean(sourceId))
        .slice(0, 8)
    );

    const usualItems = await recentProjectItems(ctx, userId, projectId);
    for (const item of usualItems) citedCaptureIds.delete(item._id);
    const citations = await Promise.all([...citedCaptureIds].map(async (sourceId) => {
      const id = ctx.db.normalizeId("objects", sourceId);
      return id ? ctx.db.get(id) : null;
    }));
    const citedItems = citations
      .filter((obj): obj is Doc<"objects"> =>
        obj !== null && obj.userId === userId && obj.projectId === projectId && obj.kind !== "project"
      )
      .sort((a, b) => b.modifiedAt - a.modifiedAt);
    const items = [...usualItems, ...citedItems]
      .map((obj) => {
        const { _id, _creationTime, userId: _userId, ...rest } = obj;
        return { ...rest, id: _id };
      });

    const activities = await ctx.db
      .query("activity")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .order("desc")
      .take(24);

    const scopedActivities = activities
      .map((entry) => {
        const { _id, _creationTime, userId: _userId, ...rest } = entry;
        return { ...rest, id: _id };
      });

    const { _id, _creationTime, userId: _userId, ...projectRest } = project;
    return {
      project: { ...projectRest, id: _id },
      items,
      activities: scopedActivities,
      githubSummary: project.githubRepo
        ? [
            `Repository: ${project.githubRepo}`,
            project.githubLastSync ? `Last synced: ${new Date(project.githubLastSync).toISOString()}` : "Never synced",
            project.blockers?.includes("[GitHub]") ? project.blockers : "",
          ].filter(Boolean).join("\n")
        : undefined,
    };
  },
});

export const upsertGenerated = mutation({
  args: {
    projectId: v.id("objects"),
    summary: v.string(),
    currentGoal: v.optional(v.string()),
    currentDirection: v.string(),
    recentChanges: v.array(v.string()),
    importantDecisions: v.optional(v.array(v.string())),
    constraints: v.optional(v.array(v.string())),
    openQuestions: v.array(v.string()),
    activeTasks: v.optional(v.array(v.string())),
    blockers: v.optional(v.array(v.string())),
    staleAssumptions: v.optional(v.array(v.string())),
    nextActions: v.array(nextActionValidator),
    generatedAt: v.number(),
    sourceUpdatedAt: v.number(),
    lastUpdatedAt: v.optional(v.number()),
    model: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireBetaAccess(ctx);
    await requireProject(ctx, userId, args.projectId);

    const existing = await ctx.db
      .query("projectMemories")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", args.projectId))
      .unique();

    const data = {
      projectId: args.projectId,
      summary: args.summary,
      currentDirection: args.currentDirection,
      recentChanges: args.recentChanges,
      openQuestions: args.openQuestions,
      nextActions: args.nextActions,
      generatedAt: args.generatedAt,
      sourceUpdatedAt: args.sourceUpdatedAt,
      lastUpdatedAt: args.lastUpdatedAt ?? args.generatedAt,
      model: args.model,
      ...(args.currentGoal !== undefined ? { currentGoal: args.currentGoal } : {}),
      ...(args.importantDecisions !== undefined ? { importantDecisions: args.importantDecisions } : {}),
      ...(args.constraints !== undefined ? { constraints: args.constraints } : {}),
      ...(args.activeTasks !== undefined ? { activeTasks: args.activeTasks } : {}),
      ...(args.blockers !== undefined ? { blockers: args.blockers } : {}),
      ...(args.staleAssumptions !== undefined ? { staleAssumptions: args.staleAssumptions } : {}),
    };

    if (existing) {
      await ctx.db.patch(existing._id, data);
      return mapMemory({ ...existing, ...data });
    }

    const id = await ctx.db.insert("projectMemories", { ...data, userId });
    const inserted = await ctx.db.get(id);
    return inserted ? mapMemory(inserted) : null;
  },
});

/** Idempotently mark a memory model string as manually edited without stacking `+manual`. */
export function appendManualModelSuffix(model: string): string {
  if (model === "manual" || model.endsWith("+manual")) return model;
  return `${model}+manual`;
}

export const updateManual = mutation({
  args: {
    projectId: v.id("objects"),
    summary: v.optional(v.string()),
    currentGoal: v.optional(v.string()),
    currentDirection: v.optional(v.string()),
    importantDecisions: v.optional(v.array(v.string())),
    constraints: v.optional(v.array(v.string())),
    openQuestions: v.optional(v.array(v.string())),
    activeTasks: v.optional(v.array(v.string())),
    blockers: v.optional(v.array(v.string())),
    staleAssumptions: v.optional(v.array(v.string())),
    acceptanceCriteria: v.optional(v.array(v.string())),
    agentWarnings: v.optional(v.array(v.string())),
    handoffNotes: v.optional(v.array(v.string())),
    acceptedCrystallizedSuggestions: v.optional(v.array(acceptedCrystallizedSuggestionValidator)),
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireBetaAccess(ctx);
    await requireProject(ctx, userId, args.projectId);

    const memory = await ctx.db
      .query("projectMemories")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", args.projectId))
      .unique();

    if (!memory) throw new Error("Memory not found");

    const { projectId, updatedAt, ...patch } = args;
    await ctx.db.patch(memory._id, stripUndefined({
      ...patch,
      lastUpdatedAt: updatedAt,
      generatedAt: updatedAt,
      model: appendManualModelSuffix(memory.model),
    }));
    const updated = await ctx.db.get(memory._id);
    return updated ? mapMemory(updated) : null;
  },
});

export const updateNextActionStatus = mutation({
  args: {
    projectId: v.id("objects"),
    actionId: v.string(),
    status: v.union(v.literal("accepted"), v.literal("dismissed")),
    updatedAt: v.number(),
  },
  handler: async (ctx, { projectId, actionId, status, updatedAt }) => {
    const userId = await requireBetaAccess(ctx);
    await requireProject(ctx, userId, projectId);

    const memory = await ctx.db
      .query("projectMemories")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .unique();

    if (!memory) throw new Error("Memory not found");

    const nextActions = memory.nextActions.map((action) => (
      action.id === actionId ? { ...action, status, updatedAt } : action
    ));

    await ctx.db.patch(memory._id, { nextActions });
    return mapMemory({ ...memory, nextActions });
  },
});

export const applyReceipt = internalMutation({
  args: {
    userId: v.string(),
    projectId: v.id("objects"),
    eventId: v.string(),
    kind: v.string(),
    source: v.string(),
    title: v.string(),
    body: v.string(),
    suggestedActions: v.optional(v.array(v.string())),
    now: v.number(),
  },
  returns: v.object({ applied: v.boolean() }),
  handler: async (ctx, args) => {
    const applied = await applyReceiptForEvent(ctx, args);
    return { applied };
  },
});

function branchClosures(ctx: Pick<QueryCtx, "db">, userId: string, projectId: Id<"objects">) {
  return ctx.db.query("workstreams")
    .withIndex("by_user_project_lastClose", q =>
      q.eq("userId", userId).eq("projectId", projectId).gt("lastClose.revision", 0))
    .order("desc");
}

export const generationInputForUser = internalQuery({
  args: { userId: v.string(), projectId: v.id("objects") },
  handler: async (ctx, { userId, projectId }) => {
    const project = await ctx.db.get(projectId);
    if (!project || project.userId !== userId || project.kind !== "project") {
      return null;
    }

    const objects = await recentProjectItems(ctx, userId, projectId);
    const items = objects
      .map((obj) => ({
        id: String(obj._id),
        kind: obj.kind,
        name: obj.name ?? "",
        content: obj.content ?? obj.name ?? "",
        modifiedAt: obj.modifiedAt ?? 0,
      }));

    const eventRows = await ctx.db
      .query("agentEvents")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .collect();
    const closures = await branchClosures(ctx, userId, projectId).collect();
    const byBranch = new Map(closures.map(ws => [ws.branch, ws]));
    const liveEvents = eventRows.filter(event => {
      const ws = event.branch ? byBranch.get(event.branch) : undefined;
      return !ws?.closed && (!ws?.lastClose || event.createdAt > ws.lastClose.at);
    });
    const events = prioritizeAgentEventsForPacket(liveEvents, PACKET_AGENT_EVENT_FETCH_LIMIT)
      .map((event) => ({
        id: String(event._id),
        kind: event.kind,
        source: event.source,
        title: event.title,
        body: event.body,
        suggestedActions: event.suggestedActions,
        createdAt: event.createdAt,
      }));

    const memoryRow = await ctx.db
      .query("projectMemories")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .unique();
    const memory = snapshotFromDoc(memoryRow);
    if (memory) memory.acceptedCrystallizedSuggestions = memory.acceptedCrystallizedSuggestions.filter(item => !item.status || item.status === "active");

    return {
      project: {
        id: String(project._id),
        name: project.name ?? "Project",
        description: project.description ?? "",
        status: project.status,
        blockers: project.blockers,
      },
      items,
      events,
      memory,
      lastCloseRevision: closures[0]?.lastClose?.revision,
    };
  },
});

export const upsertGeneratedForUser = internalMutation({
  args: {
    userId: v.string(),
    projectId: v.id("objects"),
    lastCloseRevision: v.optional(v.number()),
    snapshot: v.object({
      summary: v.string(),
      currentGoal: v.optional(v.string()),
      currentDirection: v.string(),
      recentChanges: v.array(v.string()),
      importantDecisions: v.array(v.string()),
      constraints: v.array(v.string()),
      openQuestions: v.array(v.string()),
      activeTasks: v.array(v.string()),
      blockers: v.array(v.string()),
      staleAssumptions: v.optional(v.array(v.string())),
      handoffNotes: v.array(v.string()),
      nextActions: v.array(nextActionValidator),
    }),
    generatedAt: v.number(),
    model: v.string(),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db.get(args.projectId);
    if (!project || project.userId !== args.userId || project.kind !== "project") {
      throw new Error("Invalid project");
    }
    // A generation may have read the old job before the owner closed it, then finished later.
    const latest = await branchClosures(ctx, args.userId, args.projectId).first();
    if (args.lastCloseRevision !== latest?.lastClose?.revision) return false;
    const existingDoc = await ctx.db
      .query("projectMemories")
      .withIndex("by_user_project", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId))
      .unique();
    const existing = snapshotFromDoc(existingDoc);
    await persistSilentMemory(ctx, {
      userId: args.userId,
      projectId: args.projectId,
      now: args.generatedAt,
      model: args.model,
      snapshot: {
        ...args.snapshot,
        staleAssumptions: args.snapshot.staleAssumptions ?? existing?.staleAssumptions ?? [],
        acceptedCrystallizedSuggestions: existing?.acceptedCrystallizedSuggestions ?? [],
      },
    });
    return true;
  },
});
