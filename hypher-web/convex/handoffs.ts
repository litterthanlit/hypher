import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireBetaAccess } from "./lib/auth";
import { handoffsOfOtherBranches } from "./lib/branchHandoffs";
import { ledgerBriefFor } from "./lib/ledgerBrief";
import { withLedgerBrief } from "./lib/ledgerBriefRows";

const targetTool = v.union(
  v.literal("ChatGPT"),
  v.literal("Claude"),
  v.literal("Cursor"),
  v.literal("Windsurf"),
  v.literal("Linear"),
  v.literal("GitHub"),
  v.literal("GitHub Copilot"),
  v.literal("MCP tool"),
  v.literal("Manual")
);

const handoffStatus = v.union(
  v.literal("pending"),
  v.literal("used"),
  v.literal("completed"),
  v.literal("discarded")
);

function toClientHandoff(handoff: any) {
  // `submitted` (a mode `on` row's copy of what the writer sent) is for the server's next diff, not the page.
  const { _id, _creationTime, submitted: _submitted, ...rest } = handoff;
  return { ...rest, id: String(_id) };
}

function stripUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined)
  ) as Partial<T>;
}

async function requireProject(ctx: any, projectId: any, userId: string) {
  const project = await ctx.db.get(projectId);
  if (!project || project.userId !== userId || project.kind !== "project") {
    throw new Error("Invalid project");
  }
}

export const listForProject = query({
  args: {
    projectId: v.id("objects"),
    limit: v.optional(v.number()),
    /**
     * The Builder Brief's callers (the MCP session path and the agent-context route) ask for the ledger
     * note: for a project in ledger mode `on`, the latest structured row carries it (see lib/ledgerBrief.ts).
     * The Pulse page does not ask, so its subscription never reads the ledger.
     */
    withLedgerNote: v.optional(v.boolean()),
  },
  handler: async (ctx, { projectId, limit, withLedgerNote }) => {
    const userId = await requireBetaAccess(ctx);
    await requireProject(ctx, projectId, userId);
    const rows = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .order("desc")
      .take(Math.min(Math.max(limit ?? 10, 1), 50));
    const selected = rows.sort((a, b) => b.generatedAt - a.generatedAt);
    // The latest structured revision and the one before it, however many "Copy brief" rows came
    // since, so the note can always say what changed in the latest save.
    const latestStructured = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .order("desc")
      .take(2);
    for (const row of latestStructured) {
      if (!selected.some((item) => item._id === row._id)) selected.push(row);
    }
    if (withLedgerNote) selected.push(...(await handoffsOfOtherBranches(ctx, userId, projectId, selected)));
    const handoffs = selected.map(toClientHandoff);
    if (!withLedgerNote || !latestStructured[0]) return handoffs;
    return withLedgerBrief(handoffs, String(latestStructured[0]._id), await ledgerBriefFor(ctx, userId, projectId, Date.now()));
  },
});

export const create = mutation({
  args: {
    projectId: v.id("objects"),
    generatedAt: v.number(),
    targetTool,
    packetContent: v.string(),
    sourceCaptures: v.array(v.string()),
    requestedTask: v.string(),
    status: handoffStatus,
    userNotes: v.optional(v.string()),
    returnedAgentOutput: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireBetaAccess(ctx);
    await requireProject(ctx, args.projectId, userId);
    return await ctx.db.insert("handoffs", { ...args, userId });
  },
});

export const updateStatus = mutation({
  args: {
    handoffId: v.id("handoffs"),
    status: handoffStatus,
  },
  handler: async (ctx, { handoffId, status }) => {
    const userId = await requireBetaAccess(ctx);
    const handoff = await ctx.db.get(handoffId);
    if (!handoff || handoff.userId !== userId) throw new Error("Unauthorized");
    await ctx.db.patch(handoffId, { status });
  },
});

export const updateNotes = mutation({
  args: {
    handoffId: v.id("handoffs"),
    userNotes: v.optional(v.string()),
    returnedAgentOutput: v.optional(v.string()),
  },
  handler: async (ctx, { handoffId, userNotes, returnedAgentOutput }) => {
    const userId = await requireBetaAccess(ctx);
    const handoff = await ctx.db.get(handoffId);
    if (!handoff || handoff.userId !== userId) throw new Error("Unauthorized");
    await ctx.db.patch(handoffId, stripUndefined({ userNotes, returnedAgentOutput }));
  },
});
