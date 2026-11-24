/**
 * One-click connect for the Hypher CLI (RFC 8628 device flow). Start and poll
 * run only through the Next.js routes, which hold the server secret and apply
 * the per-address rate limit; approval runs as the signed-in builder. The key
 * is created on the first poll after approval and returned exactly once.
 */
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { insertApiKey, validateApiKey } from "./apiKeys";
import { requireBetaAccess } from "./lib/auth";

const _internal = internal as any;
import { loadLedgerRow } from "./lib/ledgerEngine";
import { executeHumanItemAction } from "./ledgerHuman";
import { insertHumanToken, revokeHumanTokensForApiKey } from "./cliHuman";
import { normalizeGitHubRepo } from "../shared/githubRepo";
import { ledgerModeOf } from "../shared/ledgerStore";
import { findSecretInValue } from "../shared/secretScan";
import {
  DEVICE_ACTION_POLL_INTERVAL_S,
  DEVICE_CODE_TTL_MS,
  DEVICE_POLL_INTERVAL_S,
  NEW_PROJECT_CHOICE,
  approvalDecision,
  keyNameFor,
  normalizeNewProjectName,
  normalizeUserCode,
  pollDecision,
  type DeviceGrant,
} from "../shared/cliDevice";

export function cliDeviceServerSecret(): string | null {
  return process.env.HYPHER_CLI_DEVICE_SECRET || process.env.HYPHER_OAUTH_CONSENT_SECRET || null;
}

function requireServerSecret(serverSecret: string) {
  const expected = cliDeviceServerSecret();
  if (!expected || serverSecret !== expected) throw new Error("Unauthorized CLI device server");
}

function asGrant(row: Doc<"cliDeviceGrants">): DeviceGrant {
  return { ...row, projectId: row.projectId ? String(row.projectId) : undefined };
}

async function grantByUserCode(ctx: MutationCtx | Parameters<typeof validateApiKey>[0], userCode: string) {
  const rows = await ctx.db.query("cliDeviceGrants").withIndex("by_user_code", (q) => q.eq("userCode", userCode)).collect();
  if (rows.length === 0) return null;
  return rows.reduce((latest, row) => (row.requestedAt >= latest.requestedAt ? row : latest));
}

/** The user's project already bound to this repository, if any. */
async function linkedProject(ctx: MutationCtx | Parameters<typeof validateApiKey>[0], userId: string, repository: string | undefined) {
  const wanted = repository ? normalizeGitHubRepo(repository)?.toLowerCase() : null;
  if (!wanted) return null;
  const projects = await ctx.db.query("objects").withIndex("by_user", (q) => q.eq("userId", userId)).collect();
  return projects.find((row) => row.kind === "project" && row.githubRepo
    && normalizeGitHubRepo(row.githubRepo)?.toLowerCase() === wanted) ?? null;
}

export const start = mutation({
  args: {
    serverSecret: v.string(),
    userCode: v.string(),
    deviceCodeHash: v.string(),
    purpose: v.union(v.literal("connect"), v.literal("link"), v.literal("approve"), v.literal("retire")),
    machineName: v.string(),
    repository: v.optional(v.string()),
    projectId: v.optional(v.string()),
    itemId: v.optional(v.string()),
    branch: v.optional(v.string()),
    reason: v.optional(v.string()),
    apiKey: v.optional(v.string()),
    requestIp: v.optional(v.string()),
    requestUserAgent: v.optional(v.string()),
    now: v.number(),
  },
  handler: async (ctx, args): Promise<{ ok: true; expiresIn: number; interval: number } | { ok: false; error: string }> => {
    requireServerSecret(args.serverSecret);
    const existing = await grantByUserCode(ctx, args.userCode);
    if (existing && existing.expiresAt > args.now) return { ok: false, error: "collision" };
    let requestedByUserId: string | undefined;
    let projectId: Id<"objects"> | undefined;
    let projectName: string | undefined;
    let itemId: string | undefined;
    let itemText: string | undefined;
    let reason: string | undefined;

    if (args.purpose === "link" || args.purpose === "approve" || args.purpose === "retire") {
      const key = args.apiKey ? await validateApiKey(ctx, args.apiKey) : null;
      if (!key) return { ok: false, error: "unauthorized" };
      requestedByUserId = key.userId;
    }

    if (args.purpose === "approve" || args.purpose === "retire") {
      const cleanItemId = args.itemId?.trim() ?? "";
      if (!/^[dc]-\d+$/.test(cleanItemId)) {
        return { ok: false, error: `Invalid item ID "${cleanItemId}". Expected a decision (d-1) or constraint (c-1) ID.` };
      }
      if (args.reason && findSecretInValue(args.reason)) {
        return { ok: false, error: "Reason looks like a secret. Remove it; Hypher never stores secrets." };
      }
      let project: Doc<"objects"> | null = null;
      if (args.projectId) {
        try {
          project = await ctx.db.get(args.projectId as Id<"objects">);
        } catch {
          project = null;
        }
        if (project && (project.userId !== requestedByUserId || project.kind !== "project")) {
          project = null;
        }
      }
      if (!project && args.repository) {
        project = await linkedProject(ctx, requestedByUserId!, args.repository);
      }
      if (!project) {
        return { ok: false, error: `No Hypher project is linked to ${args.repository ?? "this repository"}. Run \`hypher link\`.` };
      }
      const ledger = await loadLedgerRow(ctx, requestedByUserId!, project._id);
      const mode = ledgerModeOf(ledger);
      if (!ledger || mode !== "on") {
        return { ok: false, error: `Decision ledger is ${mode} for this project.` };
      }
      const item = await ctx.db
        .query("ledgerItems")
        .withIndex("by_user_project_display", (q) =>
          q.eq("userId", requestedByUserId!).eq("projectId", project!._id).eq("displayId", cleanItemId)
        )
        .first();
      if (!item) {
        return { ok: false, error: `Item ${cleanItemId} was not found in this project's ledger.` };
      }
      if (args.purpose === "approve" && item.status === "retired") {
        return { ok: false, error: `${cleanItemId} is retired and cannot be approved.` };
      }
      projectId = project._id;
      projectName = project.name ?? "Project";
      itemId = cleanItemId;
      itemText = item.text;
      reason = args.reason?.trim() ? args.reason.trim().slice(0, 300) : undefined;
    }

    await ctx.db.insert("cliDeviceGrants", {
      userCode: args.userCode,
      deviceCodeHash: args.deviceCodeHash,
      purpose: args.purpose,
      machineName: args.machineName,
      ...(args.repository ? { repository: args.repository } : {}),
      ...(requestedByUserId ? { requestedByUserId } : {}),
      ...(projectId ? { projectId } : {}),
      ...(projectName ? { projectName } : {}),
      ...(itemId ? { itemId } : {}),
      ...(itemText ? { itemText } : {}),
      ...(args.branch ? { branch: args.branch.slice(0, 200) } : {}),
      ...(reason ? { reason } : {}),
      requestedAt: args.now,
      expiresAt: args.now + DEVICE_CODE_TTL_MS,
      ...(args.requestIp ? { requestIp: args.requestIp } : {}),
      ...(args.requestUserAgent ? { requestUserAgent: args.requestUserAgent.slice(0, 200) } : {}),
      status: "pending",
    });
    const interval =
      args.purpose === "approve" || args.purpose === "retire"
        ? DEVICE_ACTION_POLL_INTERVAL_S
        : DEVICE_POLL_INTERVAL_S;
    return { ok: true, expiresIn: DEVICE_CODE_TTL_MS / 1000, interval };
  },
});

type PollWire =
  | { ok: false; error: string }
  | {
      ok: true;
      status: "approved";
      apiKey?: string;
      keyId?: string;
      keyName?: string;
      humanToken?: string;
      link?: { repository?: string; projectId: string; projectName?: string };
      ledgerResult?: { action: "approve" | "retire"; itemId: string; code?: string; revision?: number; projectName?: string };
    };

export const poll = mutation({
  args: { serverSecret: v.string(), deviceCodeHash: v.string(), now: v.number() },
  handler: async (ctx, args): Promise<PollWire> => {
    requireServerSecret(args.serverSecret);
    const row = await ctx.db.query("cliDeviceGrants")
      .withIndex("by_device_code_hash", (q) => q.eq("deviceCodeHash", args.deviceCodeHash)).first();
    const outcome = pollDecision(row ? asGrant(row) : null, args.now);
    if (row) await ctx.db.patch(row._id, { lastPolledAt: args.now });
    if (outcome.kind === "error") return { ok: false, error: outcome.error };
    const grant = row!;
    const link = grant.projectId
      ? { repository: grant.repository, projectId: String(grant.projectId), projectName: grant.projectName }
      : undefined;
    if (grant.purpose === "link") {
      await ctx.db.patch(grant._id, { status: "consumed" });
      return { ok: true, status: "approved", link };
    }
    if (grant.purpose === "approve" || grant.purpose === "retire") {
      await ctx.db.patch(grant._id, { status: "consumed" });
      const humanToken = await insertHumanToken(ctx, {
        userId: grant.userId!,
        machineName: grant.machineName,
        now: args.now,
      });
      return {
        ok: true,
        status: "approved",
        humanToken,
        ledgerResult: {
          action: grant.purpose,
          itemId: grant.itemId ?? "",
          ...(grant.resultCode ? { code: grant.resultCode } : {}),
          ...(grant.resultRevision !== undefined ? { revision: grant.resultRevision } : {}),
          ...(grant.projectName ? { projectName: grant.projectName } : {}),
        },
      };
    }
    const keyName = keyNameFor(grant.machineName);
    const { plainKey, keyId } = await insertApiKey(ctx, grant.userId!, keyName);
    const humanToken = await insertHumanToken(ctx, {
      userId: grant.userId!,
      machineName: grant.machineName,
      apiKeyId: keyId,
      now: args.now,
    });
    await ctx.db.patch(grant._id, { status: "consumed", apiKeyId: keyId });
    return { ok: true, status: "approved", apiKey: plainKey, keyId: String(keyId), keyName, humanToken, link };
  },
});

/** What /connect shows the signed-in builder for a code. */
export const getForApproval = query({
  args: { userCode: v.string(), now: v.number() },
  handler: async (ctx, args) => {
    const userId = await requireBetaAccess(ctx);
    const code = normalizeUserCode(args.userCode);
    const row = code ? await grantByUserCode(ctx, code) : null;
    if (!row) return { found: false as const };
    const otherAccount = Boolean(row.requestedByUserId && row.requestedByUserId !== userId);
    const expired = args.now >= row.expiresAt;
    const unusable = expired || row.status !== "pending" || otherAccount;
    const isLedgerAction = row.purpose === "approve" || row.purpose === "retire";
    const linked = !unusable && !isLedgerAction && row.repository ? await linkedProject(ctx, userId, row.repository) : null;
    const needsProject = !unusable && !isLedgerAction && Boolean(row.repository) && !linked;
    const projects = needsProject
      ? (await ctx.db.query("objects").withIndex("by_user", (q) => q.eq("userId", userId)).collect())
        .filter((item) => item.kind === "project" && !item.githubRepo)
        .map((item) => ({ id: String(item._id), name: item.name ?? "Untitled project" }))
      : [];
    return {
      found: true as const,
      userCode: row.userCode,
      purpose: row.purpose,
      machineName: otherAccount ? "" : row.machineName,
      requestedAt: row.requestedAt,
      requestIp: otherAccount ? null : (row.requestIp ?? null),
      repository: otherAccount ? null : (row.repository ?? null),
      itemId: otherAccount ? null : (row.itemId ?? null),
      itemText: otherAccount ? null : (row.itemText ?? null),
      reason: otherAccount ? null : (row.reason ?? null),
      projectName: otherAccount ? null : (row.projectName ?? null),
      status: row.status,
      expired,
      otherAccount,
      linkedProject: linked ? { id: String(linked._id), name: linked.name ?? "Project" } : null,
      needsProject,
      projects,
    };
  },
});

export const approve = mutation({
  args: {
    userCode: v.string(),
    projectId: v.optional(v.string()),
    /** Set when the builder chose "A new project" for an unlinked repository. */
    newProjectName: v.optional(v.string()),
    now: v.number(),
  },
  handler: async (ctx, args): Promise<{ ok: true } | { ok: false; error: string }> => {
    const userId = await requireBetaAccess(ctx);
    const code = normalizeUserCode(args.userCode);
    const row = code ? await grantByUserCode(ctx, code) : null;
    const isLedgerAction = row?.purpose === "approve" || row?.purpose === "retire";
    if (isLedgerAction && row) {
      const decision = approvalDecision(asGrant(row), {
        userId,
        now: args.now,
        project: null,
        needsProject: false,
      });
      if (!decision.ok) return decision;
      if (!row.projectId || !row.itemId) {
        return { ok: false, error: "This confirmation request is incomplete." };
      }
      const applied = await executeHumanItemAction(ctx, {
        userId,
        projectId: row.projectId,
        action: row.purpose as "approve" | "retire",
        itemId: row.itemId,
        reason: row.reason,
        branch: row.branch,
        client: "hypher-cli",
        now: args.now,
      });
      if (!applied.ok) {
        return { ok: false, error: applied.error ?? "Could not apply ledger action." };
      }
      await ctx.db.patch(row._id, {
        status: "approved",
        userId,
        approvedAt: args.now,
        ...(applied.revision !== undefined ? { resultRevision: applied.revision } : {}),
        ...(applied.code ? { resultCode: applied.code } : {}),
      });
      return { ok: true };
    }

    const linked = row?.repository ? await linkedProject(ctx, userId, row.repository) : null;
    let picked: Doc<"objects"> | null = null;
    if (!linked && args.projectId) {
      try {
        picked = await ctx.db.get(args.projectId as Id<"objects">);
      } catch {
        picked = null;
      }
      if (picked && picked.kind !== "project") picked = null;
    }
    // A human typed a name for a new project on /connect. Only for an unlinked repository; never on its own.
    const creating = !linked && !picked && Boolean(row?.repository) && args.newProjectName !== undefined;
    const newName = creating ? normalizeNewProjectName(args.newProjectName) : null;
    if (creating && !newName) return { ok: false, error: "Name the new project." };
    const project = linked ?? picked;
    const decision = approvalDecision(row ? asGrant(row) : null, {
      userId,
      now: args.now,
      project: project
        ? { id: String(project._id), userId: project.userId ?? "", name: project.name }
        : newName ? { id: NEW_PROJECT_CHOICE, userId, name: newName } : null,
      needsProject: Boolean(row?.repository),
    });
    if (!decision.ok) return decision;
    const repository = row?.repository ? normalizeGitHubRepo(row.repository) ?? row.repository : undefined;
    if (picked && repository) {
      if (picked.githubRepo && normalizeGitHubRepo(picked.githubRepo)?.toLowerCase() !== repository.toLowerCase()) {
        return { ok: false, error: `That project is linked to ${picked.githubRepo}. Pick another, or change it in Settings → Integrations.` };
      }
      // A human picked the project for this repository: bind it, as Settings → Integrations would.
      await ctx.db.patch(picked._id, { githubRepo: repository });
    }
    let bound: { id: Id<"objects">; name: string } | null = project
      ? { id: project._id, name: project.name ?? "Project" }
      : null;
    if (newName && repository) {
      // The same fields the app writes when a builder creates a project, bound to this repository.
      const createdId = await ctx.db.insert("objects", {
        userId,
        kind: "project",
        name: newName,
        description: "",
        status: "active",
        githubRepo: repository,
        createdAt: args.now,
        modifiedAt: args.now,
      });
      bound = { id: createdId, name: newName };
    }
    await ctx.db.patch(row!._id, {
      status: "approved",
      userId,
      approvedAt: args.now,
      ...(bound ? { projectId: bound.id, projectName: bound.name } : {}),
    });
    return { ok: true };
  },
});

export const deny = mutation({
  args: { userCode: v.string(), now: v.number() },
  handler: async (ctx, args): Promise<{ ok: true } | { ok: false; error: string }> => {
    const userId = await requireBetaAccess(ctx);
    const code = normalizeUserCode(args.userCode);
    const row = code ? await grantByUserCode(ctx, code) : null;
    const decision = approvalDecision(row ? asGrant(row) : null, { userId, now: args.now, project: null, needsProject: false });
    if (!decision.ok) return decision;
    await ctx.db.patch(row!._id, { status: "denied", userId });
    return { ok: true };
  },
});

/** `hypher uninstall` revokes the key it holds. Only a key can revoke itself here. */
export const revokeSelf = mutation({
  args: { serverSecret: v.string(), apiKey: v.string(), now: v.number() },
  handler: async (ctx, args): Promise<{ ok: boolean }> => {
    requireServerSecret(args.serverSecret);
    const key = await validateApiKey(ctx, args.apiKey);
    if (!key) return { ok: false };
    await ctx.db.patch(key.keyId, { revokedAt: args.now });
    await revokeHumanTokensForApiKey(ctx, key.userId, key.keyId, args.now);
    return { ok: true };
  },
});

export const GRANT_PRUNE_BATCH = 200;

/** Scheduled cleanup of expired CLI device-flow grants; self-schedules until drained. */
export const pruneExpiredGrants = internalMutation({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const cutoff = args.now ?? Date.now();
    const expired = await ctx.db
      .query("cliDeviceGrants")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", cutoff))
      .take(GRANT_PRUNE_BATCH);
    for (const row of expired) {
      await ctx.db.delete(row._id);
    }
    const more = expired.length === GRANT_PRUNE_BATCH;
    if (more && ctx.scheduler) {
      await ctx.scheduler.runAfter(0, _internal.cliDevice.pruneExpiredGrants, { now: cutoff });
    }
    return { deleted: expired.length, more };
  },
});
