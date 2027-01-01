/**
 * Baton checkpoints: the latest per project and branch, written by the CLI's
 * outbox with its API key and read back at session start. Additive: nothing
 * else reads this table, and a checkpoint never rewrites the note.
 */
import { action, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { runAsApiKeyUser, touchOnOk } from "./lib/authenticatedAction";
import { projectForRepository } from "../shared/githubRepo";
import { afterCheckpoint, checksOf, isNewerCheckpoint, parseCheckpoint, type HandoffCheckpoint } from "../shared/handoffCheckpoint";
import { lastSeenAt, leaveTrail } from "../shared/otherWork";

const CHECKPOINT_LIMIT = { bucket: "handoff-checkpoint", requests: 240, window: "1h" };

type CheckpointWire = {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  checkpoint?: HandoffCheckpoint | null;
};

const checkpointEvidenceValidator = v.object({
  command: v.string(),
  exitCode: v.number(),
  tree: v.string(),
  capturedBy: v.union(v.literal("agent"), v.literal("hook")),
  capturedAt: v.number(),
});

const checkpointValidator = v.object({
  repository: v.string(),
  branch: v.string(),
  commit: v.string(),
  treeHash: v.string(),
  dirty: v.boolean(),
  changedFiles: v.array(v.string()),
  source: v.string(),
  event: v.string(),
  capturedAt: v.number(),
  evidence: v.optional(v.array(checkpointEvidenceValidator)),
});

export const recordForUser = internalMutation({
  args: { userId: v.string(), projectId: v.id("objects"), checkpoint: checkpointValidator, now: v.number() },
  handler: async (ctx, args): Promise<{ stored: boolean }> => {
    const current = await ctx.db
      .query("handoffCheckpoints")
      .withIndex("by_user_project_branch", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId).eq("branch", args.checkpoint.branch))
      .first();
    const recent = leaveTrail(current, args.checkpoint, args.now);
    // An older checkpoint that arrives late (a retry) never replaces a newer one.
    if (current && !isNewerCheckpoint(args.checkpoint, { capturedAt: lastSeenAt(current) })) {
      const { _id, _creationTime, ...kept } = current;
      await ctx.db.replace(_id, { ...kept, recent });
      return { stored: false };
    }
    const row = (checkpoint: HandoffCheckpoint) => ({ userId: args.userId, projectId: args.projectId, ...checkpoint, receivedAt: args.now, recent });
    if (current) {
      const { _id, _creationTime, ...before } = current;
      await ctx.db.replace(_id, row(afterCheckpoint(before, args.checkpoint)));
    } else await ctx.db.insert("handoffCheckpoints", row(args.checkpoint));
    return { stored: true };
  },
});

export const latestForUser = internalQuery({
  args: { userId: v.string(), projectId: v.id("objects"), branch: v.string() },
  handler: async (ctx, args): Promise<(HandoffCheckpoint & { receivedAt: number }) | null> => {
    const row = await ctx.db
      .query("handoffCheckpoints")
      .withIndex("by_user_project_branch", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId).eq("branch", args.branch))
      .first();
    if (!row) return null;
    // Installed clients can ask for a checkpoint separately after a resume.
    const ws = await ctx.db.query("workstreams")
      .withIndex("by_user_project_branch", q => q.eq("userId", args.userId).eq("projectId", args.projectId).eq("branch", args.branch))
      .first();
    if (ws?.closed) return null;
    const evidence = checksOf(row);
    return {
      repository: row.repository, branch: row.branch, commit: row.commit, treeHash: row.treeHash, dirty: row.dirty,
      changedFiles: row.changedFiles, source: row.source, event: row.event, capturedAt: row.capturedAt, receivedAt: row.receivedAt,
      ...(evidence.length ? { evidence } : {}),
    };
  },
});

async function linkedProjectId(ctx: { runQuery: (...args: any[]) => Promise<any> }, userId: string, repository: string) {
  const projects = await ctx.runQuery(internal.agentEvents.listProjectsForApiUser, { userId }) as Array<{ id: string; githubRepo?: string }>;
  return projectForRepository(projects, repository)?.id ?? null;
}

export const recordFromApiRequest = action({
  args: { apiKey: v.string(), checkpoint: v.any() },
  handler: async (ctx, args): Promise<CheckpointWire> => await runAsApiKeyUser(
    ctx,
    { apiKey: args.apiKey, rateLimit: CHECKPOINT_LIMIT, touchWhen: touchOnOk },
    async (userId): Promise<CheckpointWire> => {
      const parsed = parseCheckpoint(args.checkpoint, Date.now());
      if (!parsed.ok) return { ok: false, status: 400, code: "invalid", error: parsed.error };
      const projectId = await linkedProjectId(ctx, userId, parsed.value.repository);
      if (!projectId) return { ok: false, status: 400, code: "unmatched", error: `No Hypher project is linked to ${parsed.value.repository}.` };
      const { stored } = await ctx.runMutation(internal.handoffCheckpoints.recordForUser, {
        userId, projectId: projectId as Id<"objects">, checkpoint: parsed.value, now: Date.now(),
      }) as { stored: boolean };
      // `older` is still ok: a newer checkpoint is kept, so there is nothing for the caller to send again.
      return { ok: true, status: 200, code: stored ? "recorded" : "older" };
    }
  ),
});

export const latestFromApiRequest = action({
  args: { apiKey: v.string(), repository: v.string(), branch: v.string() },
  handler: async (ctx, args): Promise<CheckpointWire> => await runAsApiKeyUser(
    ctx,
    { apiKey: args.apiKey, rateLimit: CHECKPOINT_LIMIT, touchWhen: touchOnOk },
    async (userId): Promise<CheckpointWire> => {
      const projectId = await linkedProjectId(ctx, userId, args.repository);
      if (!projectId) return { ok: false, status: 400, code: "unmatched", error: `No Hypher project is linked to ${args.repository}.` };
      const checkpoint = await ctx.runQuery(internal.handoffCheckpoints.latestForUser, {
        userId, projectId: projectId as Id<"objects">, branch: args.branch.slice(0, 200),
      });
      return { ok: true, status: 200, checkpoint };
    }
  ),
});
