/**
 * Truth-check verdicts reported by the CLI on each resume receipt.
 * Counts and flags only — never file names, repository names, or agent text.
 */
import { action, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { runAsApiKeyUser, touchOnOk } from "./lib/authenticatedAction";
import { parseVerdictReport } from "../shared/handoffVerdict";

const VERDICT_LIMIT = { bucket: "handoff-verdict", requests: 240, window: "1h" };
const DEFAULT_COUNT_LIMIT = 500;
const MAX_COUNT_LIMIT = 2_000;

type VerdictWire = {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
};

const verdictReportValidator = v.object({
  kind: v.string(),
  stop: v.boolean(),
  ahead: v.optional(v.number()),
  behind: v.optional(v.number()),
  filesChanged: v.optional(v.number()),
  filesUnavailable: v.optional(v.boolean()),
  commitMissing: v.optional(v.boolean()),
  shallow: v.optional(v.boolean()),
});

export const recordForUser = internalMutation({
  args: {
    userId: v.string(),
    receiptId: v.id("handoffDeliveries"),
    report: verdictReportValidator,
    now: v.number(),
  },
  handler: async (ctx, args): Promise<VerdictWire> => {
    const receipt = await ctx.db.get(args.receiptId);
    // Identical 404 for missing and foreign receipts so nothing is learned about another user's receipts.
    if (!receipt || receipt.userId !== args.userId) {
      return { ok: false, status: 404, code: "not-found" };
    }
    if (receipt.verdict) {
      return { ok: true, status: 200, code: "already-recorded" };
    }
    await ctx.db.patch(args.receiptId, {
      verdict: { ...args.report, reportedAt: args.now },
    });
    return { ok: true, status: 200, code: "recorded" };
  },
});

export const recordFromApiRequest = action({
  args: { apiKey: v.string(), receiptId: v.string(), report: v.any() },
  handler: async (ctx, args): Promise<VerdictWire> => await runAsApiKeyUser(
    ctx,
    { apiKey: args.apiKey, rateLimit: VERDICT_LIMIT, touchWhen: touchOnOk },
    async (userId): Promise<VerdictWire> => {
      const parsed = parseVerdictReport(args.report);
      if (!parsed.ok) return { ok: false, status: 400, code: "invalid", error: parsed.error };
      try {
        return await ctx.runMutation(internal.handoffVerdicts.recordForUser, {
          userId,
          receiptId: args.receiptId as Id<"handoffDeliveries">,
          report: parsed.value,
          now: Date.now(),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/ArgumentValidationError|Invalid.*id|does not match/i.test(message)) {
          return { ok: false, status: 404, code: "not-found" };
        }
        throw error;
      }
    }
  ),
});

export const countsForUser = internalQuery({
  args: { userId: v.string(), limit: v.optional(v.number()) },
  handler: async (
    ctx,
    args,
  ): Promise<{ resumes: number; reported: number; stops: number; byKind: Record<string, number> }> => {
    const requested = args.limit ?? DEFAULT_COUNT_LIMIT;
    const take = Math.max(1, Math.min(MAX_COUNT_LIMIT, Math.floor(requested)));
    const receipts = await ctx.db
      .query("handoffDeliveries")
      .withIndex("by_user_createdAt", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(take);
    let reported = 0;
    let stops = 0;
    const byKind: Record<string, number> = {};
    for (const receipt of receipts) {
      if (!receipt.verdict) continue;
      reported += 1;
      if (receipt.verdict.stop) stops += 1;
      byKind[receipt.verdict.kind] = (byKind[receipt.verdict.kind] ?? 0) + 1;
    }
    return { resumes: receipts.length, reported, stops, byKind };
  },
});
