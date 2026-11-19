/**
 * Bridges human-created web captures (decisions, pinned decisions, constraints, blockers) into a
 * project's decision ledger when the project is in ledger mode `on` (or starts on it via
 * `HYPHER_NEW_PROJECT_LEDGER_MODE=on`). Ops are recorded with server-verified `origin: "human"` so
 * the very next agent resume receives them in `<hypher-memory>` and cannot silently drop or override them.
 */
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { LEDGER_MAX_TEXT, type LedgerOp } from "../../shared/ledgerOps";
import { ledgerModeOf } from "../../shared/ledgerStore";
import { findSecretInValue } from "../../shared/secretScan";
import { sha256Hex, type RepoSnapshot } from "../../shared/structuredHandoff";
import { emptyLedgerRow, newProjectsStartOnLedger } from "./ledgerDefaults";
import { appendAndStore, loadLedgerRow } from "./ledgerEngine";

export type BridgeableCapture = {
  id: string;
  kind?: string;
  content?: string;
  name?: string;
  captureType?: string;
  pinnedAsDecision?: boolean;
  tags?: string[];
  captureStatus?: string;
  excludeFromPackets?: boolean;
};

function clipText(raw: string, max = LEDGER_MAX_TEXT): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function normalizedTags(tags: readonly string[] | undefined): Set<string> {
  return new Set((tags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean));
}

/**
 * Derive human-origin ledger ops from one project capture. Returns `[]` when the capture is not a
 * ledger-worthy decision, constraint, or blocker, or when it is archived, excluded, or secret-like.
 */
export function extractLedgerOpsForCapture(capture: BridgeableCapture): LedgerOp[] {
  if (capture.kind === "project") return [];
  if (capture.captureStatus === "archived" || capture.excludeFromPackets) return [];

  const raw = (capture.content ?? capture.name ?? "").trim();
  if (!raw) return [];
  if (findSecretInValue(raw)) return [];

  const tags = normalizedTags(capture.tags);
  const constraintPrefix = /^constraint:\s*/i;
  const decisionPrefix = /^decision:\s*/i;
  const blockerPrefix = /^blocker:\s*/i;

  if (tags.has("constraint") || constraintPrefix.test(raw)) {
    const text = clipText(raw.replace(constraintPrefix, ""));
    if (!text) return [];
    return [{ type: "constraint.add", text, sourceRefs: [capture.id] }];
  }

  if (capture.pinnedAsDecision === true || capture.captureType === "decision" || tags.has("decision")) {
    const text = clipText(raw.replace(decisionPrefix, ""));
    if (!text) return [];
    const ops: LedgerOp[] = [
      {
        type: "decision.add",
        text,
        reason: "Recorded by builder in Hypher",
        sourceRefs: [capture.id],
      },
    ];
    if (capture.pinnedAsDecision === true) {
      ops.push({ type: "decision.approve", id: "$0", captureRef: capture.id });
    }
    return ops;
  }

  if (tags.has("blocker") || blockerPrefix.test(raw)) {
    const text = clipText(raw.replace(blockerPrefix, ""));
    if (!text) return [];
    return [{ type: "blocker.add", text }];
  }

  return [];
}

/**
 * The latest repository snapshot known for a project: from the newest saved structured handoff when
 * one exists, or a clean placeholder snapshot anchored to the project's linked repository otherwise.
 */
export async function latestRepoForProject(
  ctx: Pick<MutationCtx, "db">,
  userId: string,
  projectId: Id<"objects">,
  project: Pick<Doc<"objects">, "githubRepo">,
  preferredBranch?: string
): Promise<RepoSnapshot> {
  const newest = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .first();
  const savedRepo = (newest?.proposal as { repo?: RepoSnapshot } | undefined)?.repo;
  if (savedRepo && typeof savedRepo.branch === "string" && typeof savedRepo.commit === "string") {
    return {
      ...(savedRepo.repository ? { repository: savedRepo.repository } : project.githubRepo ? { repository: project.githubRepo } : {}),
      branch: preferredBranch?.trim() || savedRepo.branch,
      commit: savedRepo.commit,
      dirty: Boolean(savedRepo.dirty),
      ...(savedRepo.dirtyFingerprint ? { dirtyFingerprint: savedRepo.dirtyFingerprint } : {}),
    };
  }
  return {
    ...(project.githubRepo ? { repository: project.githubRepo } : {}),
    branch: preferredBranch?.trim() || "main",
    commit: "0000000",
    dirty: false,
  };
}

/**
 * Returns the project's ledger row when the project is ready for human ledger writes (`mode === "on"`).
 * When a brand-new project has no ledger row and no prior handoffs and `HYPHER_NEW_PROJECT_LEDGER_MODE=on`,
 * initializes the empty mode-`on` ledger row so the first human dump or approval lands in the ledger.
 */
export async function ensureHumanLedgerOn(
  ctx: MutationCtx,
  userId: string,
  projectId: Id<"objects">,
  now: number
): Promise<Doc<"projectLedger"> | null> {
  let ledger = await loadLedgerRow(ctx, userId, projectId);
  if (!ledger && newProjectsStartOnLedger()) {
    const existingHandoff = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
      .first();
    if (!existingHandoff) {
      const id = await ctx.db.insert("projectLedger", emptyLedgerRow({ userId, projectId, mode: "on", now }));
      ledger = await ctx.db.get(id);
    }
  }
  if (!ledger || ledgerModeOf(ledger) !== "on") return null;
  return ledger;
}

/**
 * Bridge a project-assigned web capture into the project's decision ledger as `origin: "human"`.
 * Safe to call on every capture save/assign/pin: idempotent, skips non-ledger or secret captures,
 * and never throws so capture creation/editing always succeeds.
 */
export async function bridgeCaptureToLedger(
  ctx: MutationCtx,
  input: {
    userId: string;
    projectId: string | null | undefined;
    capture: BridgeableCapture;
    now: number;
  }
): Promise<{ bridged: boolean; revision?: number }> {
  if (!input.projectId) return { bridged: false };
  const ops = extractLedgerOpsForCapture(input.capture);
  if (ops.length === 0) return { bridged: false };

  let project: Doc<"objects"> | null = null;
  try {
    project = await ctx.db.get(input.projectId as Id<"objects">);
  } catch {
    return { bridged: false };
  }
  if (!project || project.userId !== input.userId || project.kind !== "project") {
    return { bridged: false };
  }

  const projectId = project._id;
  const ledger = await ensureHumanLedgerOn(ctx, input.userId, projectId, input.now);
  if (!ledger) return { bridged: false };

  const digest = sha256Hex(JSON.stringify(ops)).slice(0, 16);
  const idempotencyKey = `web-capture:${input.capture.id}:${digest}`;
  const existing = await ctx.db
    .query("handoffOps")
    .withIndex("by_user_project_idempotency", (q) =>
      q.eq("userId", input.userId).eq("projectId", projectId).eq("idempotencyKey", idempotencyKey)
    )
    .first();
  if (existing) return { bridged: true, revision: existing.revision };

  const repo = await latestRepoForProject(ctx, input.userId, projectId, project);
  const stored = await appendAndStore(ctx, {
    userId: input.userId,
    projectId,
    origin: "human",
    actor: { agent: "human", client: "hypher-web" },
    call: {
      baseRevision: ledger.revision,
      idempotencyKey,
      repo,
      ops,
    },
    now: input.now,
  });

  if (!stored.result.ok) return { bridged: false };
  return { bridged: true, revision: stored.result.revision };
}
