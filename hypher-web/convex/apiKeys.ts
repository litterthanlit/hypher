import {
  query,
  mutation,
  internalQuery,
  internalMutation,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { hasBetaAccess, requireBetaAccess } from "./lib/auth";
import type { Id } from "./_generated/dataModel";
import { sha256Hex } from "../shared/structuredHandoff";

/**
 * 30-day sunset for legacy salt-less hashes (manual enforcement).
 *
 * TODO: After sunset, remove legacy validation branches in `validate` and drop the
 * `by_legacy_full` schema index (only used for that fallback).
 */
export const LEGACY_HASH_SUNSET_MS = 30 * 24 * 60 * 60 * 1000;

const PREFIX_LEN = 8;
const PROBE_PREFIX_LEN = 10;

/** Legacy fingerprint of the full plaintext key (pre-bcrypt migration). */
function legacyHashFullKey(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    const char = key.charCodeAt(i);
    hash = ((hash << 5) - hash + char) | 0;
  }
  return `hk_${Math.abs(hash).toString(36)}`;
}

export function generateApiKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const entropy = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return `hyp_${entropy}`;
}

function splitKey(plain: string): { prefix: string; remainder: string } | null {
  if (plain.length <= PREFIX_LEN) return null;
  return {
    prefix: plain.slice(0, PREFIX_LEN),
    remainder: plain.slice(PREFIX_LEN),
  };
}

export function apiKeyProbeRateLimitKey(key: string | undefined | null): string {
  const trimmed = typeof key === "string" ? key.trim() : "";
  if (!trimmed) return "missing";
  if (trimmed.length < PREFIX_LEN || (!trimmed.startsWith("hyp_") && !trimmed.startsWith("hct_"))) return "malformed";
  return `prefix:${trimmed.slice(0, PROBE_PREFIX_LEN)}`;
}

/** Constant-time compare for equal-length ASCII strings (Convex V8 — no Node `crypto`). */
function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function isLegacyKeyValidationAllowed(
  row: { createdAt: number; revokedAt?: number },
  now = Date.now()
): boolean {
  if (row.revokedAt !== undefined) return false;
  return now - row.createdAt <= LEGACY_HASH_SUNSET_MS;
}

/**
 * Store a new named key for a user; the plaintext is returned once and never stored.
 * SHA-256 is enough because a key is 256 random bits. bcrypt does not fit here: Convex stops a query
 * or mutation after one second of computing, and key checks that ran one compare hit that limit in production.
 */
export async function insertApiKey(
  ctx: MutationCtx,
  userId: string,
  name: string
): Promise<{ plainKey: string; keyId: Id<"apiKeys"> }> {
  const plainKey = generateApiKey();
  const parts = splitKey(plainKey);
  if (!parts) throw new Error("Invalid generated key");

  const keyId = await ctx.db.insert("apiKeys", {
    userId,
    name,
    prefix: parts.prefix,
    keyHash: sha256Hex(plainKey),
    createdAt: Date.now(),
  });
  return { plainKey, keyId };
}

export const create = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const userId = await requireBetaAccess(ctx);
    const { plainKey } = await insertApiKey(ctx, userId, name);
    return plainKey;
  },
});

export const list = query({
  args: { includeRevoked: v.optional(v.boolean()) },
  handler: async (ctx, { includeRevoked }) => {
    const userId = await requireBetaAccess(ctx);
    const keys = await ctx.db
      .query("apiKeys")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    return keys
      .filter((k) => includeRevoked || k.revokedAt === undefined)
      .map((k) => ({
        id: k._id,
        name: k.name,
        prefix: k.prefix ?? "—",
        createdAt: k.createdAt,
        lastUsed: k.lastUsed,
        revokedAt: k.revokedAt,
        needsRotation: k.needsRotation ?? false,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const revoke = mutation({
  args: { keyId: v.id("apiKeys") },
  handler: async (ctx, { keyId }) => {
    const userId = await requireBetaAccess(ctx);
    const row = await ctx.db.get(keyId);
    if (!row || row.userId !== userId) {
      throw new Error("Unauthorized");
    }
    await ctx.db.patch(keyId, { revokedAt: Date.now() });
  },
});

export type ValidateResult = {
  userId: string;
  keyId: Id<"apiKeys">;
  rateLimitKey: string;
};

/**
 * Validate a plaintext `hyp_` API key against the current + legacy hash schemes.
 * Pure query-context reads so it can be reused by both `validate` (internalQuery)
 * and the MCP read-context query. Returns null for unknown, revoked, sunsetted,
 * or non-beta keys, and for bcrypt keys `validateAfterRehash` has not seen yet.
 */
export async function validateApiKey(
  ctx: QueryCtx,
  key: string
): Promise<ValidateResult | null> {
  const parts = splitKey(key);
  if (parts) {
    const row = await ctx.db
      .query("apiKeys")
      .withIndex("by_key_hash", (q) => q.eq("keyHash", sha256Hex(key)))
      .first();
    if (row) {
      if (row.revokedAt !== undefined) return null;
      if (!(await hasBetaAccess(ctx, row.userId))) return null;
      return { userId: row.userId, keyId: row._id, rateLimitKey: parts.prefix };
    }
  }

  const legacyFp = legacyHashFullKey(key);

  const byLegacyIndex = await ctx.db
    .query("apiKeys")
    .withIndex("by_legacy_full", (q) => q.eq("legacyFullKeyHash", legacyFp))
    .first();
  if (
    byLegacyIndex &&
    byLegacyIndex.revokedAt === undefined &&
    byLegacyIndex.legacyFullKeyHash !== undefined &&
    isLegacyKeyValidationAllowed(byLegacyIndex) &&
    timingSafeEqualStr(legacyFp, byLegacyIndex.legacyFullKeyHash)
  ) {
    if (!(await hasBetaAccess(ctx, byLegacyIndex.userId))) return null;
    return {
      userId: byLegacyIndex.userId,
      keyId: byLegacyIndex._id,
      rateLimitKey:
        byLegacyIndex.prefix ?? legacyFp.slice(0, PREFIX_LEN),
    };
  }

  const byOldKey = await ctx.db
    .query("apiKeys")
    .withIndex("by_key", (q) => q.eq("key", legacyFp))
    .first();
  if (
    byOldKey &&
    byOldKey.revokedAt === undefined &&
    byOldKey.key !== undefined &&
    isLegacyKeyValidationAllowed(byOldKey) &&
    timingSafeEqualStr(legacyFp, byOldKey.key)
  ) {
    if (!(await hasBetaAccess(ctx, byOldKey.userId))) return null;
    return {
      userId: byOldKey.userId,
      keyId: byOldKey._id,
      rateLimitKey: byOldKey.prefix ?? legacyFp.slice(0, PREFIX_LEN),
    };
  }

  return null;
}

export const validate = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }): Promise<ValidateResult | null> => {
    return await validateApiKey(ctx, key);
  },
});

/** Active keys stored with bcrypt only that share this key's prefix, or null when there are none, which is the usual case. */
export const bcryptCandidates = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }): Promise<{ remainder: string; candidates: { keyId: Id<"apiKeys">; remainderBcrypt: string }[] } | null> => {
    const parts = splitKey(key);
    // bcrypt repeats its input after a zero byte, so `key\0key...` would match and store the wrong hash.
    if (!parts || key.includes("\0")) return null;
    const rows = await ctx.db
      .query("apiKeys")
      .withIndex("by_prefix", (q) => q.eq("prefix", parts.prefix))
      .collect();
    const candidates = rows.flatMap((row) =>
      row.remainderBcrypt && !row.keyHash && row.revokedAt === undefined
        ? [{ keyId: row._id, remainderBcrypt: row.remainderBcrypt }]
        : []
    );
    return candidates.length > 0 ? { remainder: parts.remainder, candidates } : null;
  },
});

/** Call only after bcrypt matched this key to this row. */
export const storeKeyHash = internalMutation({
  args: { keyId: v.id("apiKeys"), key: v.string() },
  handler: async (ctx, { keyId, key }) => {
    await ctx.db.patch(keyId, { keyHash: sha256Hex(key) });
  },
});

export const touch = internalMutation({
  args: { keyId: v.id("apiKeys") },
  handler: async (ctx, { keyId }) => {
    const row = await ctx.db.get(keyId);
    if (row && row.revokedAt === undefined) {
      await ctx.db.patch(keyId, { lastUsed: Date.now() });
    }
  },
});

/**
 * One-shot migration: cannot rehash without plaintext — mark rotation + legacy hash path.
 * Idempotent: rows already having `legacyFullKeyHash` or `remainderBcrypt` are skipped.
 */
export const migrateApiKeyHashes = internalMutation({
  handler: async (ctx) => {
    const rows = await ctx.db.query("apiKeys").collect();
    let updated = 0;
    for (const row of rows) {
      if (row.remainderBcrypt || row.legacyFullKeyHash) continue;
      const oldFingerprint = row.key;
      if (!oldFingerprint) continue;
      await ctx.db.patch(row._id, {
        legacyFullKeyHash: oldFingerprint,
        needsRotation: true,
        key: undefined,
      });
      updated++;
    }
    return {
      updated,
      /** Fingerprint format for legacy full-key hash (still accepted until sunset). */
      legacyHash: legacyHashFullKey("hyp_sample"),
    };
  },
});
