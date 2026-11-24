/**
 * Terminal daily-kit captures (`hypher note`, non-biometric `hypher dont`, and `hypher seed`)
 * authenticated with the CLI's `hyp_` API key.
 *
 * Security invariant: requests authenticated only by `hyp_` NEVER write `origin: "human"` to the
 * decision ledger (`origin: "agent"` is used instead; locking to human standing uses Touch ID
 * `cliHuman` or browser `/connect` via `hypher approve`).
 */
import { action, internalMutation, type MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { validateApiKey } from "./apiKeys";
import { runAsApiKeyUser, touchOnOk } from "./lib/authenticatedAction";
import { appendAndStore, loadLedgerRow } from "./lib/ledgerEngine";
import { ingestDumpIntoMemory } from "./lib/projectMemoryWrite";
import { normalizeGitHubRepo } from "../shared/githubRepo";
import { ledgerModeOf } from "../shared/ledgerStore";
import { LEDGER_MAX_TEXT, type LedgerOp } from "../shared/ledgerOps";
import { DEFAULT_MAX_CAPTURE_CONTENT } from "../shared/capture";
import { findSecretInValue } from "../shared/secretScan";
import { sha256Hex } from "../shared/structuredHandoff";

const CLI_CAPTURE_LIMIT = { bucket: "cli-capture", requests: 120, window: "1h" };

async function findProject(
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
      // Fall through.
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

export const captureForUser = internalMutation({
  args: {
    userId: v.string(),
    kind: v.union(v.literal("note"), v.literal("constraint"), v.literal("seed")),
    projectId: v.optional(v.string()),
    repository: v.optional(v.string()),
    branch: v.optional(v.string()),
    text: v.optional(v.string()),
    rules: v.optional(v.array(v.string())),
    now: v.number(),
  },
  handler: async (ctx, args): Promise<Record<string, unknown> & { ok: boolean; status: number }> => {
    const secret = findSecretInValue({ text: args.text, rules: args.rules });
    if (secret) {
      return {
        ok: false,
        status: 400,
        code: "secret",
        error: `${secret.field} looks like ${secret.shape}. Remove it; Hypher never stores secrets.`,
      };
    }

    const project = await findProject(ctx, args.userId, args.projectId, args.repository);

    if (args.kind === "note") {
      const content = (args.text ?? "").trim();
      if (!content) return { ok: false, status: 400, code: "invalid", error: "Note text is required." };
      if (content.length > DEFAULT_MAX_CAPTURE_CONTENT) {
        return { ok: false, status: 400, code: "invalid", error: `Note exceeds ${DEFAULT_MAX_CAPTURE_CONTENT} characters.` };
      }
      const id = await ctx.db.insert("objects", {
        userId: args.userId,
        kind: "note",
        ...(project ? { projectId: String(project._id), captureStatus: "sorted" as const } : { captureStatus: "unsorted" as const }),
        content,
        captureType: "thought",
        source: "hypher-cli-note",
        createdAt: args.now,
        modifiedAt: args.now,
      });
      if (project) {
        await ingestDumpIntoMemory(ctx, {
          userId: args.userId,
          projectId: project._id,
          content,
          now: args.now,
        });
      }
      return {
        ok: true,
        status: 200,
        code: "captured",
        id: String(id),
        ...(project ? { projectId: String(project._id), projectName: project.name ?? "Project" } : {}),
      };
    }

    if (!project) {
      return {
        ok: false,
        status: 400,
        code: "unmatched",
        error: `No Hypher project is linked to ${args.repository ?? "this repository"}. Run \`hypher link\`.`,
      };
    }

    const rawList =
      args.kind === "constraint"
        ? [args.text?.trim() ?? ""].filter(Boolean)
        : (args.rules ?? []).map((r) => r.trim()).filter(Boolean).slice(0, 20);
    if (rawList.length === 0) {
      return { ok: false, status: 400, code: "invalid", error: "At least one constraint is required." };
    }

    const clipped = rawList.map((t) => (t.length > LEDGER_MAX_TEXT ? `${t.slice(0, LEDGER_MAX_TEXT - 1)}…` : t));
    for (const line of clipped) {
      await ctx.db.insert("objects", {
        userId: args.userId,
        kind: "note",
        projectId: String(project._id),
        content: line,
        captureType: "thought",
        captureStatus: "sorted",
        tags: ["constraint"],
        source: "hypher-cli-constraint",
        createdAt: args.now,
        modifiedAt: args.now,
      });
    }
    await ingestDumpIntoMemory(ctx, {
      userId: args.userId,
      projectId: project._id,
      content: clipped.map((c) => `Constraint: ${c}`).join("\n"),
      now: args.now,
    });

    const ledger = await loadLedgerRow(ctx, args.userId, project._id);
    if (!ledger || ledgerModeOf(ledger) !== "on") {
      return {
        ok: true,
        status: 200,
        code: "captured",
        origin: "agent",
        addedCount: clipped.length,
        projectId: String(project._id),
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
      userId: args.userId,
      projectId: project._id,
      origin: "agent",
      actor: { agent: "cli", client: "hypher-cli" },
      call: {
        baseRevision: ledger.revision,
        idempotencyKey: `cli-${args.kind}:${ledger.revision}:${digest}`,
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
      origin: "agent",
      revision: stored.result.revision,
      ...(firstId ? { itemId: firstId } : {}),
      addedCount: clipped.length,
      projectId: String(project._id),
      projectName: project.name ?? "Project",
    };
  },
});

export const captureForApiKey = internalMutation({
  args: {
    apiKey: v.string(),
    kind: v.union(v.literal("note"), v.literal("constraint"), v.literal("seed")),
    projectId: v.optional(v.string()),
    repository: v.optional(v.string()),
    branch: v.optional(v.string()),
    text: v.optional(v.string()),
    rules: v.optional(v.array(v.string())),
    now: v.number(),
  },
  handler: async (ctx, args): Promise<Record<string, unknown> & { ok: boolean; status: number }> => {
    const valid = await validateApiKey(ctx, args.apiKey);
    if (!valid) return { ok: false, status: 401, code: "unauthorized", error: "Invalid API key." };
    const { apiKey: _apiKey, ...rest } = args;
    return await (captureForUser as any)._handler(ctx, { userId: valid.userId, ...rest });
  },
});

export const captureFromApiRequest = action({
  args: {
    apiKey: v.string(),
    kind: v.union(v.literal("note"), v.literal("constraint"), v.literal("seed")),
    projectId: v.optional(v.string()),
    repository: v.optional(v.string()),
    branch: v.optional(v.string()),
    text: v.optional(v.string()),
    rules: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args): Promise<Record<string, unknown> & { ok: boolean; status: number }> =>
    await runAsApiKeyUser(
      ctx,
      { apiKey: args.apiKey, rateLimit: CLI_CAPTURE_LIMIT, touchWhen: touchOnOk },
      async (userId) => {
        const { apiKey: _apiKey, ...rest } = args;
        return await ctx.runMutation(internal.cliCapture.captureForUser, {
          userId,
          ...rest,
          now: Date.now(),
        });
      }
    ),
});
