/**
 * Biometric-gated human presence tokens (`hyh_<64 hex>`) for terminal `hypher approve`,
 * `hypher retire`, `hypher dont`, and `hypher seed`.
 *
 * Security invariant: an agent with shell access holds `hyp_...`, NEVER `hyh_...` (which lives
 * exclusively inside macOS Keychain with `kSecAccessControlBiometryCurrentSet` requiring a physical
 * Touch ID press). `validateHumanToken` strictly requires a live `hyh_` token and rejects `hyp_` keys.
 */
import { action, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { hasBetaAccess } from "./lib/auth";
import { ratelimitConvex } from "./lib/rateLimit";
import { appendAndStore, loadLedgerRow } from "./lib/ledgerEngine";
import { emptyLedgerRow } from "./lib/ledgerDefaults";
import { executeHumanItemAction } from "./ledgerHuman";
import { ingestDumpIntoMemory } from "./lib/projectMemoryWrite";
import { normalizeGitHubRepo } from "../shared/githubRepo";
import { ledgerModeOf } from "../shared/ledgerStore";
import { LEDGER_MAX_TEXT, type LedgerOp } from "../shared/ledgerOps";
import { findSecretInValue } from "../shared/secretScan";
import { sha256Hex } from "../shared/structuredHandoff";

const HUMAN_TOKEN_RE = /^hyh_[0-9a-f]{64}$/;
const HUMAN_RATE_LIMIT = { requests: 60, window: "10m" as const };

export function generateHumanToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `hyh_${hex}`;
}

export async function insertHumanToken(
  ctx: MutationCtx,
  input: { userId: string; machineName: string; apiKeyId?: Id<"apiKeys">; now: number }
): Promise<string> {
  const plain = generateHumanToken();
  const tokenHash = sha256Hex(plain);
  await ctx.db.insert("cliHumanTokens", {
    userId: input.userId,
    tokenHash,
    machineName: input.machineName,
    ...(input.apiKeyId ? { apiKeyId: input.apiKeyId } : {}),
    createdAt: input.now,
  });
  return plain;
}

export async function revokeHumanTokensForApiKey(
  ctx: MutationCtx,
  userId: string,
  apiKeyId: Id<"apiKeys">,
  now: number
): Promise<void> {
  const rows = await ctx.db
    .query("cliHumanTokens")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of rows) {
    if (row.apiKeyId === apiKeyId && row.revokedAt === undefined) {
      await ctx.db.patch(row._id, { revokedAt: now });
    }
  }
}

export const revokeHumanTokensForUser = internalMutation({
  args: { userId: v.string(), now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const at = args.now ?? Date.now();
    const rows = await ctx.db
      .query("cliHumanTokens")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    let count = 0;
    for (const row of rows) {
      if (row.revokedAt === undefined) {
        await ctx.db.patch(row._id, { revokedAt: at });
        count += 1;
      }
    }
    return { revoked: count };
  },
});

async function validateHumanToken(
  ctx: QueryCtx,
  token: string
): Promise<{ userId: string; rowId: Id<"cliHumanTokens"> } | null> {
  const trimmed = typeof token === "string" ? token.trim() : "";
  if (!HUMAN_TOKEN_RE.test(trimmed)) return null;
  const tokenHash = sha256Hex(trimmed);
  const row = await ctx.db
    .query("cliHumanTokens")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .first();
  if (!row || row.revokedAt !== undefined) return null;
  if (row.apiKeyId) {
    const key = await ctx.db.get(row.apiKeyId);
    if (!key || key.revokedAt !== undefined) return null;
  }
  if (!(await hasBetaAccess(ctx, row.userId))) return null;
  return { userId: row.userId, rowId: row._id };
}

async function resolveProjectForUser(
  ctx: MutationCtx,
  userId: string,
  projectId?: string,
  repository?: string
): Promise<Doc<"objects"> | null> {
  if (projectId) {
    try {
      const doc = await ctx.db.get(projectId as Id<"objects">);
      if (doc && doc.userId === userId && doc.kind === "project") return doc;
    } catch {
      // Fall through to repository match.
    }
  }
  const wanted = repository ? normalizeGitHubRepo(repository)?.toLowerCase() : null;
  if (!wanted) return null;
  const rows = await ctx.db
    .query("objects")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  return (
    rows.find(
      (r) => r.kind === "project" && r.githubRepo && normalizeGitHubRepo(r.githubRepo)?.toLowerCase() === wanted
    ) ?? null
  );
}

async function ensureLedgerForHumanConstraint(
  ctx: MutationCtx,
  userId: string,
  projectId: Id<"objects">,
  now: number
) {
  const existing = await loadLedgerRow(ctx, userId, projectId);
  if (existing && ledgerModeOf(existing) === "on") return existing;
  const newestHandoff = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .first();
  if (!existing && (!newestHandoff || typeof newestHandoff.revision !== "number")) {
    const id = await ctx.db.insert(
      "projectLedger",
      emptyLedgerRow({ userId, projectId, mode: "on", now })
    );
    return await ctx.db.get(id);
  }
  return null;
}

export const executeForHumanToken = internalMutation({
  args: {
    humanToken: v.string(),
    action: v.union(v.literal("approve"), v.literal("retire"), v.literal("dont"), v.literal("seed")),
    projectId: v.optional(v.string()),
    repository: v.optional(v.string()),
    branch: v.optional(v.string()),
    itemId: v.optional(v.string()),
    reason: v.optional(v.string()),
    text: v.optional(v.string()),
    rules: v.optional(v.array(v.string())),
    now: v.number(),
  },
  handler: async (ctx, args): Promise<Record<string, unknown> & { ok: boolean; status: number }> => {
    const valid = await validateHumanToken(ctx, args.humanToken);
    if (!valid) {
      return { ok: false, status: 401, code: "unauthorized", error: "Invalid or revoked human presence token." };
    }
    await ctx.db.patch(valid.rowId, { lastUsedAt: args.now });

    const project = await resolveProjectForUser(ctx, valid.userId, args.projectId, args.repository);
    if (!project) {
      return {
        ok: false,
        status: 400,
        code: "unmatched",
        error: `No Hypher project is linked to ${args.repository ?? "this repository"}. Run \`hypher link\`.`,
      };
    }

    if (args.action === "approve" || args.action === "retire") {
      const cleanId = args.itemId?.trim() ?? "";
      if (!/^[dc]-\d+$/.test(cleanId)) {
        return { ok: false, status: 400, code: "invalid", error: `Invalid item ID "${cleanId}".` };
      }
      if (args.reason && findSecretInValue(args.reason)) {
        return { ok: false, status: 400, code: "secret", error: "Reason looks like a secret. Remove it; Hypher never stores secrets." };
      }
      const res = await executeHumanItemAction(ctx, {
        userId: valid.userId,
        projectId: project._id,
        itemId: cleanId,
        action: args.action,
        reason: args.reason,
        branch: args.branch,
        client: "hypher-cli-touchid",
        now: args.now,
      });
      return { ...res, projectName: project.name ?? "Project" };
    }

    const rawTexts =
      args.action === "dont"
        ? [args.text?.trim() ?? ""].filter(Boolean)
        : (args.rules ?? []).map((r) => r.trim()).filter(Boolean).slice(0, 20);
    if (rawTexts.length === 0) {
      return { ok: false, status: 400, code: "invalid", error: "Constraint text is required." };
    }
    const secret = findSecretInValue({ rules: rawTexts });
    if (secret) {
      return {
        ok: false,
        status: 400,
        code: "secret",
        error: `${secret.field} looks like ${secret.shape}. Remove it; Hypher never stores secrets.`,
      };
    }

    const clipped = rawTexts.map((t) => (t.length > LEDGER_MAX_TEXT ? `${t.slice(0, LEDGER_MAX_TEXT - 1)}…` : t));
    for (const line of clipped) {
      await ctx.db.insert("objects", {
        userId: valid.userId,
        kind: "note",
        projectId: String(project._id),
        content: line,
        captureType: "thought",
        captureStatus: "sorted",
        tags: ["constraint"],
        source: "hypher-cli-touchid",
        createdAt: args.now,
        modifiedAt: args.now,
      });
    }
    await ingestDumpIntoMemory(ctx, {
      userId: valid.userId,
      projectId: project._id,
      content: clipped.map((c) => `Constraint: ${c}`).join("\n"),
      now: args.now,
    });

    const ledger = await ensureLedgerForHumanConstraint(ctx, valid.userId, project._id, args.now);
    if (!ledger) {
      return {
        ok: true,
        status: 200,
        code: "captured",
        origin: "human",
        addedCount: clipped.length,
        projectName: project.name ?? "Project",
      };
    }

    const ops: LedgerOp[] = clipped.map((text) => ({ type: "constraint.add", text }));
    const branch = args.branch?.trim() || "main";
    const repo = {
      ...(project.githubRepo ? { repository: project.githubRepo } : {}),
      branch,
      commit: "0000000000000000000000000000000000000000",
      dirty: false,
    };
    const digest = sha256Hex(JSON.stringify({ ops, rev: ledger.revision, now: args.now })).slice(0, 16);
    const stored = await appendAndStore(ctx, {
      userId: valid.userId,
      projectId: project._id,
      origin: "human",
      actor: { agent: "human", client: "hypher-cli-touchid" },
      call: {
        baseRevision: ledger.revision,
        idempotencyKey: `human-cli:${args.action}:${ledger.revision}:${digest}`,
        repo,
        ops,
      },
      now: args.now,
    });
    if (!stored.result.ok) {
      return { ok: false, status: stored.result.status, code: stored.result.code, error: stored.result.error };
    }
    const firstOutcome = stored.result.outcomes.find((o) => "id" in o && Boolean(o.id));
    const firstId = firstOutcome && "id" in firstOutcome ? firstOutcome.id : undefined;
    return {
      ok: true,
      status: 200,
      code: "recorded",
      origin: "human",
      revision: stored.result.revision,
      ...(firstId ? { itemId: firstId } : {}),
      addedCount: clipped.length,
      projectName: project.name ?? "Project",
    };
  },
});

export const executeFromHumanRequest = action({
  args: {
    humanToken: v.string(),
    action: v.union(v.literal("approve"), v.literal("retire"), v.literal("dont"), v.literal("seed")),
    projectId: v.optional(v.string()),
    repository: v.optional(v.string()),
    branch: v.optional(v.string()),
    itemId: v.optional(v.string()),
    reason: v.optional(v.string()),
    text: v.optional(v.string()),
    rules: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args): Promise<Record<string, unknown> & { ok: boolean; status: number }> => {
    const probeKey = args.humanToken.slice(0, 12) || "missing";
    const allowed = await ratelimitConvex(`cli-human:${probeKey}`, "cli-human", HUMAN_RATE_LIMIT);
    if (!allowed) {
      return { ok: false, status: 429, code: "rate_limited", error: "Too many requests. Wait a moment." };
    }
    return await ctx.runMutation(internal.cliHuman.executeForHumanToken, {
      ...args,
      now: Date.now(),
    });
  },
});
