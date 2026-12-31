"use node";

import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { v } from "convex/values";
import { splitInviteCode } from "../src/lib/beta";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action } from "./_generated/server";
import { requireAdmin, requireUserId } from "./lib/auth";
import { ratelimitConvex } from "./lib/rateLimit";

// Sixteen base32 characters, seven visible in the stored prefix. Keep
// cost-10 bcrypt for the remaining 45 bits, outside the one-second mutations.
async function generateInvite() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const group = () => Array.from(randomBytes(4), byte => alphabet[byte % alphabet.length]).join("");
  const code = `HYP-${group()}-${group()}-${group()}-${group()}`;
  const parts = splitInviteCode(code);
  if (!parts) throw new Error("Could not generate invite code");
  return { code, prefix: parts.prefix, remainderBcrypt: await bcrypt.hash(parts.remainder, 10) };
}

export const createInvite = action({
  args: { label: v.string(), maxRedemptions: v.number(), expiresAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { code, prefix, remainderBcrypt } = await generateInvite();
    const inviteId: Id<"betaInvites"> = await ctx.runMutation(internal.beta.createInvite, {
      ...args, prefix, remainderBcrypt,
    });
    return { inviteId, code, prefix };
  },
});

export const approveRequest = action({
  args: { requestId: v.id("betaRequests") },
  handler: async (ctx, { requestId }) => {
    await requireAdmin(ctx);
    const { code, prefix, remainderBcrypt } = await generateInvite();
    const inviteId: Id<"betaInvites"> = await ctx.runMutation(internal.beta.approveRequest, {
      requestId, prefix, remainderBcrypt,
    });
    return { ok: true as const, requestId, inviteId, code, prefix };
  },
});

type RedeemResult =
  | { ok: true; alreadyHadAccess: boolean }
  | { ok: false; error: "invalid-code" | "revoked" | "expired" | "exhausted" | "rate-limited" | "temporarily-unavailable" };

export const redeemInviteCode = action({
  args: { code: v.string() },
  handler: async (ctx, { code }): Promise<RedeemResult> => {
    const userId = await requireUserId(ctx);
    const parts = splitInviteCode(code);
    const candidates = await ctx.runQuery(internal.beta.inviteCandidates, { prefix: parts?.prefix ?? null });
    if (candidates === null) return { ok: true, alreadyHadAccess: true };
    if (!parts || parts.remainder.length !== 9) return { ok: false, error: "invalid-code" };

    try {
      if (!await ratelimitConvex(userId, "beta-redeem", { requests: 5, window: "1m" })) {
        return { ok: false, error: "rate-limited" };
      }
    } catch {
      console.error("Beta redemption limit unavailable");
      return { ok: false, error: "temporarily-unavailable" };
    }
    for (const candidate of candidates) {
      if (await bcrypt.compare(parts.remainder, candidate.remainderBcrypt)) {
        return await ctx.runMutation(internal.beta.redeemInviteCode, { ...candidate, prefix: parts.prefix });
      }
    }
    return { ok: false, error: "invalid-code" };
  },
});
