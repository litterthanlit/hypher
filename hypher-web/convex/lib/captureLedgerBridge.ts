/**
 * Bridges human-created web captures (explicitly pinned decisions, decision captures, and
 * human-prefixed constraints/decisions/blockers) into a project's decision ledger when the
 * project is in ledger mode `on` (or starts on it via `HYPHER_NEW_PROJECT_LEDGER_MODE=on`).
 *
 * Trust & lifecycle invariants:
 * - NEVER triggers on `tags` (AI auto-tagging writes tags via `patchTags` and must not mint
 *   `origin: "human"` ledger items), and never bridges `agent_output` / `source: "agent"` captures.
 * - Maintains a link via `sourceRefs: [capture.id]`. Captures that say the same share one item:
 *   - Editing a decision capture supersedes its active ledger item (`decision.supersede`) instead
 *     of adding a duplicate beside it.
 *   - Editing a constraint capture retires the old constraint and adds the updated one.
 *   - Archiving, excluding, unpinning, or deleting a capture retires its active ledger item, unless another one says it.
 */
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { LEDGER_MAX_TEXT, type LedgerOp } from "../../shared/ledgerOps";
import { ledgerModeOf } from "../../shared/ledgerStore";
import {
  expandConstraintLines,
  looksLikeConstraint,
  splitSentences,
  uniqueConstraintLines,
} from "../../shared/projectMemoryGenerate";
import { stockReason, type StockReason } from "../../shared/rejectedIdeas";
import { findSecretInValue } from "../../shared/secretScan";
import {
  isUnobservedRepoSnapshot,
  sha256Hex,
  snapshotWithoutLogin,
  UNOBSERVED_GIT_REF,
  type RepoSnapshot,
} from "../../shared/structuredHandoff";
import { captureStandsInProject, mayBeAgentWritten } from "./captureChecks";
import { emptyLedgerRow, newProjectsStartOnLedger } from "./ledgerDefaults";
import { appendAndStore, loadLedgerRow } from "./ledgerEngine";

export type BridgeableCapture = {
  id: string;
  kind?: string;
  content?: string;
  name?: string;
  source?: string;
  captureType?: string;
  pinnedAsDecision?: boolean;
  tags?: string[];
  captureStatus?: string;
  stale?: boolean;
  excludeFromPackets?: boolean;
};

type CaptureLedgerIntent =
  | { kind: "constraints"; texts: string[] }
  | { kind: "decision"; text: string; pinned: boolean }
  | { kind: "blocker"; text: string };

export function clipText(raw: string, max = LEDGER_MAX_TEXT): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Determine the human ledger intent of a capture, or `null` if it is not a
 * human-marked decision/constraint/blocker (AI tags never trigger human ledger items).
 */
function extractCaptureLedgerIntent(capture: BridgeableCapture): CaptureLedgerIntent | null {
  if (capture.kind === "project") return null;
  if (capture.stale || capture.captureStatus === "archived" || capture.excludeFromPackets) return null;
  if (capture.captureType === "agent_output" || capture.source === "agent") return null;
  // Sorting a note is not vouching for it. Pinning it as a decision is.
  if (mayBeAgentWritten(capture) && !capture.pinnedAsDecision) return null;

  const raw = (capture.content ?? capture.name ?? "").trim();
  if (!raw) return null;
  if (findSecretInValue(raw)) return null;

  const constraintPrefix = /^constraint:\s*/i;
  const decisionPrefix = /^decision:\s*/i;
  const blockerPrefix = /^blocker:\s*/i;

  const explicitHumanConstraint =
    (capture.source === "pulse-quick-capture" || capture.source === "hypher-cold-start") &&
    Boolean(capture.tags?.includes("constraint"));

  if (!capture.pinnedAsDecision && (constraintPrefix.test(raw) || explicitHumanConstraint)) {
    const text = clipText(raw.replace(constraintPrefix, ""));
    return text ? { kind: "constraints", texts: [text] } : null;
  }

  if (capture.pinnedAsDecision === true || capture.captureType === "decision" || decisionPrefix.test(raw)) {
    const text = clipText(raw.replace(decisionPrefix, ""));
    return text ? { kind: "decision", text, pinned: capture.pinnedAsDecision === true } : null;
  }

  if (blockerPrefix.test(raw)) {
    const text = clipText(raw.replace(blockerPrefix, ""));
    return text ? { kind: "blocker", text } : null;
  }

  // Ordinary messy human capture: bridge extracted do-not-do / constraint sentences as
  // human-sourced constraints (never decisions or approvals) so the first agent sees them.
  const natural = uniqueConstraintLines(
    expandConstraintLines(splitSentences(raw).filter(looksLikeConstraint)),
    8,
  )
    .map((line) => clipText(line))
    .filter(Boolean);
  if (natural.length > 0) {
    return { kind: "constraints", texts: natural };
  }

  return null;
}

/** A line of a note or a handoff without its label, to compare it with another. */
export const guidanceKey = (line: string) => clipText(line.replace(/^(constraint|decision|goal|next|blocker):\s*/i, "")).toLowerCase();

/** What a note says: the whole of it, and each sentence and rule in it. */
export function captureGuidanceKeys(raw: string): string[] {
  const lines = splitSentences(raw);
  return [raw, ...lines, ...expandConstraintLines(lines)].filter((line) => line.trim()).map(guidanceKey);
}

/**
 * Derive initial human-origin ledger ops from one project capture (when no existing linked
 * ledger item is present). Returns `[]` when the capture has no explicit human ledger intent.
 */
export function extractLedgerOpsForCapture(capture: BridgeableCapture, offset = 0): LedgerOp[] {
  const intent = extractCaptureLedgerIntent(capture);
  if (!intent) return [];
  if (intent.kind === "constraints") {
    return intent.texts.map((text) => ({
      type: "constraint.add" as const,
      text,
      sourceRefs: [capture.id],
    }));
  }
  if (intent.kind === "decision") {
    const ops: LedgerOp[] = [
      {
        type: "decision.add",
        text: intent.text,
        reason: "Recorded by builder in Hypher",
        sourceRefs: [capture.id],
      },
    ];
    if (intent.pinned) {
      ops.push({ type: "decision.approve", id: `$${offset}`, captureRef: capture.id });
    }
    return ops;
  }
  return [{ type: "blocker.add", text: intent.text }];
}

/**
 * The latest repository snapshot known for a project: from the newest saved structured handoff
 * that observed a real Git checkout, or an explicit unobserved snapshot (no fabricated branch or
 * commit SHA) when only web captures/cold-start exist so far.
 */
export async function latestRepoForProject(
  ctx: Pick<MutationCtx, "db">,
  userId: string,
  projectId: Id<"objects">,
  project: Pick<Doc<"objects">, "githubRepo">,
  preferredBranch?: string
): Promise<RepoSnapshot> {
  // A named branch has a commit of its own. Another branch's commit under its name would send the next
  // agent looking for work that is not there.
  const branch = preferredBranch?.trim();
  if (branch) {
    const own = await ctx.db
      .query("workstreams")
      .withIndex("by_user_project_branch", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("branch", branch))
      .first();
    if (own?.repo && !isUnobservedRepoSnapshot(own.repo)) return { ...snapshotWithoutLogin(own.repo), branch };
  }
  const newest = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .first();
  let savedRepo = (newest?.proposal as { repo?: RepoSnapshot } | undefined)?.repo;
  // A close also writes a handoff. Web input after it must not restart that job.
  if (savedRepo && !isUnobservedRepoSnapshot(savedRepo)) {
    const savedBranch = savedRepo.branch;
    const job = await ctx.db.query("workstreams")
      .withIndex("by_user_project_branch", q => q.eq("userId", userId).eq("projectId", projectId).eq("branch", savedBranch))
      .first();
    if (job?.closed) {
      const active = await ctx.db.query("workstreams")
        .withIndex("by_user_project_closed_lastRevision", q => q.eq("userId", userId).eq("projectId", projectId).eq("closed", undefined))
        .order("desc").first();
      savedRepo = active?.repo;
    }
  }
  if (
    savedRepo
    && typeof savedRepo.branch === "string"
    && typeof savedRepo.commit === "string"
    && !isUnobservedRepoSnapshot(savedRepo)
  ) {
    const repository = snapshotWithoutLogin(savedRepo).repository;
    return {
      ...(repository ? { repository } : project.githubRepo ? { repository: project.githubRepo } : {}),
      branch: preferredBranch?.trim() || savedRepo.branch,
      commit: savedRepo.commit,
      dirty: Boolean(savedRepo.dirty),
      ...(savedRepo.dirtyFingerprint ? { dirtyFingerprint: savedRepo.dirtyFingerprint } : {}),
    };
  }
  return {
    ...(project.githubRepo ? { repository: project.githubRepo } : {}),
    branch: UNOBSERVED_GIT_REF,
    commit: UNOBSERVED_GIT_REF,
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

/** Find all active (non-retired) ledger decisions or constraints linked to `captureId`. */
async function findActiveItemsForCapture(
  ctx: Pick<MutationCtx, "db">,
  userId: string,
  projectId: Id<"objects">,
  captureId: string,
  match: "source" | "approval" | "either" = "source"
): Promise<Doc<"ledgerItems">[]> {
  const items = await ctx.db
    .query("ledgerItems")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .collect();
  return items.filter(
    (item) =>
      item.status !== "retired" &&
      (item.kind === "decision" || item.kind === "constraint") &&
      ((match !== "source" && item.approvedVia === captureId) ||
        (match !== "approval" && item.sourceRefs.includes(captureId)))
  );
}

/** Whether a note says an item's words, as a whole or in one of its sentences. A pinned note is one decision, and says only that. */
function saysIt(
  note: Pick<BridgeableCapture, "content" | "name" | "pinnedAsDecision">,
  item: Pick<Doc<"ledgerItems">, "kind" | "text">
): boolean {
  const raw = note.content ?? note.name ?? "";
  const words = guidanceKey(item.text);
  return note.pinnedAsDecision ? item.kind === "decision" && guidanceKey(raw) === words : captureGuidanceKeys(raw).includes(words);
}

/**
 * Whether another note keeps an item that this one gives up. Merged items keep historical refs, so that note must
 * stand in the project, and say the item's words where this one said them. An agent can cite both for words of its own.
 */
async function keptByAnother(
  ctx: Pick<MutationCtx, "db">,
  userId: string,
  projectId: Id<"objects">,
  item: Doc<"ledgerItems">,
  leaving: { id: string; words: string }
): Promise<boolean> {
  const quoted = saysIt({ content: leaving.words }, item);
  for (const ref of item.sourceRefs) {
    if (ref === leaving.id) continue;
    const other = await ctx.db.get(ref as Id<"objects">).catch(() => null);
    if (captureStandsInProject(other, userId, projectId) && (!quoted || saysIt(other, item))) return true;
  }
  return false;
}

/**
 * Bridge a project-assigned web capture into the project's decision ledger as `origin: "human"`.
 * Maintains a link via `sourceRefs: [capture.id]`: edits supersede/replace existing items, and
 * archiving/excluding/deleting retires them. Safe to call on every capture save/assign/pin.
 */
export async function bridgeCaptureToLedger(
  ctx: MutationCtx,
  input: {
    userId: string;
    projectId: string | null | undefined;
    capture: BridgeableCapture;
    /** What the capture said before this change. Unknown, every item of the person's that cites it counts as its words. */
    before?: string;
    isNew?: boolean;
    unpin?: boolean;
    now: number;
  }
): Promise<{ bridged: boolean; revision?: number }> {
  if (!input.projectId) return { bridged: false };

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
  if (input.capture.stale || input.capture.excludeFromPackets || input.capture.captureStatus === "archived") {
    if (input.isNew) return { bridged: false };
    const result = await retireCaptureInLedger(ctx, {
      userId: input.userId, projectId, captureId: input.capture.id, before: input.before, now: input.now,
      reason: input.capture.stale ? "Marked stale by builder" :
        input.capture.excludeFromPackets ? "Excluded from handoffs by builder" : "Archived by builder in Hypher",
    });
    return { bridged: result.retired, revision: result.revision };
  }
  const unpin = input.unpin === true;
  const intent = unpin ? null : extractCaptureLedgerIntent(input.capture);

  // A freshly allocated object ID cannot have earlier ledger links to reconcile.
  if (input.isNew && !intent) return { bridged: false };

  // If the capture has no ledger intent, only check an already-on ledger for linked items to retire.
  const ledger = intent
    ? await ensureHumanLedgerOn(ctx, input.userId, projectId, input.now)
    : await loadLedgerRow(ctx, input.userId, projectId);
  if (!ledger || ledgerModeOf(ledger) !== "on") return { bridged: false };

  const linked = input.isNew
    ? []
    : await findActiveItemsForCapture(ctx, input.userId, projectId, input.capture.id, unpin ? "approval" : "source");
  // An agent can cite this note for words of its own, also in a rule the person then promotes. The note does not change those.
  // The first save reads more out of a note than this bridge does (`ledgerStartFor`). Such an item changes only when its
  // words leave the note, as they do when a pin makes it one decision.
  const before = input.before ?? input.capture.content ?? input.capture.name ?? "";
  const given = intent?.kind === "constraints" ? intent.texts : intent?.kind === "decision" ? [intent.text] : [];
  const gives = (item: Doc<"ledgerItems">) => given.includes(item.text) && (item.kind === "constraint") === (intent?.kind === "constraints");
  const said = (item: Doc<"ledgerItems">) => saysIt({ content: before }, item);
  let existingItems = unpin ? linked : linked.filter((item) => given.includes(item.text)
    || (item.origin === "human" ? input.before === undefined || said(item) : said(item) && !saysIt(input.capture, item)));
  // New words for one decision, or for the one this pin approved, replace it. Anything else this note gives up stays while
  // another note says it.
  const reworded = before.trim() !== (input.capture.content ?? input.capture.name ?? "").trim();
  const oneDecision = intent?.kind === "decision" && existingItems.length === 1;
  const replaced = (item: Doc<"ledgerItems">) => reworded && item.kind === "decision" && (oneDecision || item.approvedVia === input.capture.id);
  if (!unpin) {
    const leaving = { id: input.capture.id, words: before };
    const kept = await Promise.all(existingItems.map((item) =>
      !gives(item) && !replaced(item) && keptByAnother(ctx, input.userId, projectId, item, leaving)));
    existingItems = existingItems.filter((_, at) => !kept[at]);
  }
  const existingItem = existingItems[0] ?? null;
  const ops: LedgerOp[] = [];

  // A Pulse approval can have its own backing capture, separate from the
  // original sources. Only revoke decisions approved by this exact pin.
  if (unpin) {
    for (const item of existingItems) {
      if (item.kind === "decision" && item.approvedVia === input.capture.id) {
        ops.push({ type: "decision.unapprove", id: item.displayId });
      }
    }
  } else if (!intent) {
    if (existingItems.length === 0) return { bridged: false };
    const reason = stockReason("Removed from ledger by builder");
    for (const item of existingItems) {
      ops.push(
        item.kind === "constraint"
          ? { type: "constraint.retire", id: item.displayId, reason }
          : { type: "decision.retire", id: item.displayId, reason }
      );
    }
  } else if (existingItems.length > 0) {
    if (intent.kind === "decision" && existingItem?.kind === "decision" && existingItems.length === 1) {
      if (existingItem.text === intent.text) {
        if (intent.pinned && existingItem.status !== "approved") {
          ops.push({ type: "decision.approve", id: existingItem.displayId, captureRef: input.capture.id });
        } else {
          return { bridged: true, revision: ledger.revision };
        }
      } else {
        // The pin no longer says the old words. Approved still, they would come back when it is taken off.
        if (existingItem.approvedVia === input.capture.id) ops.push({ type: "decision.unapprove", id: existingItem.displayId });
        ops.push({
          type: "decision.supersede",
          id: existingItem.displayId,
          text: intent.text,
          reason: stockReason("Updated by builder in Hypher"),
          sourceRefs: [input.capture.id],
        });
        if (intent.pinned) {
          ops.push({ type: "decision.approve", id: `$${ops.length - 1}`, captureRef: input.capture.id });
        }
      }
    } else if (intent.kind === "constraints") {
      const wanted = new Set(intent.texts);
      const current = new Set(existingItems.filter((item) => item.kind === "constraint").map((item) => item.text));
      const gone = existingItems.filter((item) => item.kind !== "constraint" || !wanted.has(item.text));
      if (!gone.length && [...wanted].every((text) => current.has(text))) {
        return { bridged: true, revision: ledger.revision };
      }
      for (const item of gone) {
        ops.push(
          item.kind === "constraint"
            ? { type: "constraint.retire", id: item.displayId, reason: stockReason("Updated by builder in Hypher") }
            : { type: "decision.retire", id: item.displayId, reason: stockReason("Changed by builder in Hypher") }
        );
      }
      for (const text of intent.texts) {
        if (!current.has(text)) {
          ops.push({ type: "constraint.add", text, sourceRefs: [input.capture.id] });
        }
      }
    } else {
      // Capture changed kind (e.g. decision -> constraint, or decision -> blocker): retire old items first.
      for (const item of existingItems) {
        ops.push(
          item.kind === "constraint"
            ? { type: "constraint.retire", id: item.displayId, reason: stockReason("Changed by builder in Hypher") }
            : { type: "decision.retire", id: item.displayId, reason: stockReason("Changed by builder in Hypher") }
        );
      }
      ops.push(...extractLedgerOpsForCapture(input.capture, ops.length));
    }
  } else {
    ops.push(...extractLedgerOpsForCapture(input.capture, ops.length));
  }

  if (ops.length === 0) return { bridged: false };

  const digest = sha256Hex(JSON.stringify({ ops, base: ledger.revision })).slice(0, 16);
  const idempotencyKey = `web-capture:${input.capture.id}:${ledger.revision}:${digest}`;
  const repo = await latestRepoForProject(ctx, input.userId, projectId, project);
  const revokedEntries = existingItems
    .filter((item) =>
      item.kind === "decision"
      && item.approvedVia
      && ops.some((op) => (op.type === "decision.retire" || op.type === "decision.unapprove") && op.id === item.displayId)
    )
    .map((item) => [item.displayId, item.approvedVia!] as const);
  const revokedApprovals = revokedEntries.length ? Object.fromEntries(revokedEntries) : undefined;
  const stored = await appendAndStore(ctx, {
    userId: input.userId,
    projectId,
    origin: "human",
    revokedApprovals,
    actor: { agent: "human", client: "hypher-web" },
    call: {
      baseRevision: ledger.revision,
      idempotencyKey,
      repo,
      ops,
    },
    now: input.now,
  });

  // Roll back the capture patch too if the ledger could not remove its approval.
  if (unpin && (!stored.result.ok || stored.result.outcomes.some((outcome) => outcome.status !== "applied"))) {
    throw new Error("Could not revoke the decision approval. Refresh Pulse and try again.");
  }
  // A supersession can start disputed until the following approval settles it.
  // Check that approval itself, including the already-approved no-op case.
  const approvalIndex = ops.findIndex(op => op.type === "decision.approve");
  const approval = stored.result.ok && stored.result.outcomes[approvalIndex];
  if (approvalIndex >= 0 && (!approval || (approval.status !== "applied" && approval.status !== "noop"))) {
    throw new Error("Could not approve this decision. Refresh Pulse and try again.");
  }
  if (!stored.result.ok) return { bridged: false };
  return { bridged: true, revision: stored.result.revision };
}

export async function invalidateColdStart(ctx: MutationCtx, userId: string, projectId: Id<"objects">) {
  const memory = await ctx.db.query("projectMemories")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .first();
  if (memory && !memory.rebuildColdStart) await ctx.db.patch(memory._id, { rebuildColdStart: true });
}

/** Remove support from a capture leaving this project through reassignment or deletion. */
export async function retireCaptureInLedger(
  ctx: MutationCtx,
  input: {
    userId: string;
    projectId: string | null | undefined;
    captureId: string;
    /** What the capture said, when the edit that withdraws it gives it other words too. */
    before?: string;
    reason?: StockReason;
    now: number;
  }
): Promise<{ retired: boolean; revision?: number }> {
  if (!input.projectId) return { retired: false };
  let project: Doc<"objects"> | null = null;
  try {
    project = await ctx.db.get(input.projectId as Id<"objects">);
  } catch {
    return { retired: false };
  }
  if (!project || project.userId !== input.userId || project.kind !== "project") {
    return { retired: false };
  }
  // Once removed, this capture is invisible to the cold-start filter, but
  // the aggregate can still quote it. Invalidate it in either ledger mode.
  await invalidateColdStart(ctx, input.userId, project._id);

  const ledger = await loadLedgerRow(ctx, input.userId, project._id);
  if (!ledger || ledgerModeOf(ledger) !== "on") return { retired: false };
  const existingItems = await findActiveItemsForCapture(ctx, input.userId, project._id, input.captureId, "either");
  if (existingItems.length === 0) return { retired: false };

  const reason = stockReason(input.reason ?? "Deleted by builder in Hypher");
  const ops: LedgerOp[] = [];
  const capture = await ctx.db.get(input.captureId as Id<"objects">).catch(() => null);
  const leaving = { id: input.captureId, words: input.before ?? capture?.content ?? capture?.name ?? "" };
  for (const item of existingItems) {
    // An approval may have its own pin.
    const supported = !item.sourceRefs.includes(input.captureId) || await keptByAnother(ctx, input.userId, project._id, item, leaving);
    if (supported || (item.approvedVia && item.approvedVia !== input.captureId)) {
      if (item.kind === "decision" && item.approvedVia === input.captureId) {
        ops.push({ type: "decision.unapprove", id: item.displayId });
      }
      continue;
    }
    ops.push(item.kind === "constraint"
      ? { type: "constraint.retire", id: item.displayId, reason }
      : { type: "decision.retire", id: item.displayId, reason });
  }
  if (!ops.length) return { retired: false };
  const repo = await latestRepoForProject(ctx, input.userId, project._id, project);
  const digest = sha256Hex(JSON.stringify({ ops, base: ledger.revision })).slice(0, 16);
  const revokedEntries = existingItems
    .filter((item) => item.kind === "decision" && item.approvedVia === input.captureId)
    .map((item) => [item.displayId, item.approvedVia!] as const);
  const revokedApprovals = revokedEntries.length ? Object.fromEntries(revokedEntries) : undefined;
  const stored = await appendAndStore(ctx, {
    userId: input.userId,
    projectId: project._id,
    origin: "human",
    revokedApprovals,
    actor: { agent: "human", client: "hypher-web" },
    call: {
      baseRevision: ledger.revision,
      idempotencyKey: `web-capture-delete:${input.captureId}:${ledger.revision}:${digest}`,
      repo,
      ops,
    },
    now: input.now,
  });
  if (!stored.result.ok || stored.result.outcomes.some((outcome) => outcome.status !== "applied")) {
    throw new Error("Could not remove the capture from the project ledger. Refresh Pulse and try again.");
  }
  return { retired: true, revision: stored.result.revision };
}
