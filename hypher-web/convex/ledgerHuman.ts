/**
 * Server-verified human actions on the decision ledger (WS-3.2 / D2):
 * - Web session query (`getForProject`) powering Pulse Panels 02 & 03 (items, disputes, workstreams,
 *   latest truth-check verdict, and latest unsealed crash checkpoint).
 * - Web session mutations (`approveItem`, `retireItem`, `resolveDispute`, `seedColdStart`).
 * - Shared helper (`executeHumanItemAction`) invoked only from signed-in Clerk mutations
 *   (Pulse UI and RFC 8628 browser confirmation in `cliDevice.approve`).
 *
 * Security boundary: agent routes (`recordOpsForUser`, `commitThroughLedger`) never call this module
 * and never mint `origin: "human"`. Approvals always back themselves with a real, project-owned,
 * pinned decision capture so v1 readers (`validateProposalSources`) stay 100% compatible.
 */
import { action, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { requireBetaAccess } from "./lib/auth";
import { runAsApiKeyUser, runAsOAuthUser, runAsSessionUser, touchOnOk } from "./lib/authenticatedAction";
import { captureStandsInProject } from "./lib/captureChecks";
import { ensureHumanLedgerOn, latestRepoForProject } from "./lib/captureLedgerBridge";
import { checkpointAfterSave, coveredBy, lastAgentSave, sameLinkedRepo } from "./lib/handoffRows";
import { ledgerBriefFor } from "./lib/ledgerBrief";
import { appendAndStore, loadLedgerRow } from "./lib/ledgerEngine";
import { ingestDumpIntoMemory, retireDerivedWork } from "./lib/projectMemoryWrite";
import { projectForRepository } from "../shared/githubRepo";
import { checksOf } from "../shared/handoffCheckpoint";
import { LEDGER_MAX_GOAL, LEDGER_MAX_TEXT, type LedgerOp } from "../shared/ledgerOps";
import { ledgerModeOf, outcomeRow } from "../shared/ledgerStore";
import { stockReason } from "../shared/rejectedIdeas";
import { findSecretInValue } from "../shared/secretScan";
import { APPROVAL_MAX } from "../shared/decisionApproval";
import { NOT_AGENTS } from "../shared/otherWork";
import { isUnobservedRepoSnapshot, saysTheSame, sha256Hex, snapshotWithoutLogin } from "../shared/structuredHandoff";

type HumanWire = {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  revision?: number;
  itemId?: string;
  action?: string;
  matchedProjectId?: string;
  matchedProjectName?: string;
  outcomes?: Array<{ status: string; id?: string; note?: string; subject?: string; reason?: string }>;
};

const HUMAN_CLI_LIMIT = { bucket: "ledger-human-cli", requests: 60, window: "1h" };

function clip(value: string, max = LEDGER_MAX_TEXT): string {
  const clean = value.trim().replace(/\s+/g, " ");
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/**
 * The pin behind an approval. A source is pinned only when it says what was approved, never for merely being cited.
 * A mutation that returns a refusal still commits its writes, so the caller calls `undo` when nothing was approved.
 */
async function ensurePinnedCaptureForDecision(
  ctx: MutationCtx,
  userId: string,
  projectId: Id<"objects">,
  item: { displayId: string; text: string; sourceRefs: string[] },
  now: number
): Promise<{ ref: string; undo: () => Promise<void> }> {
  for (const ref of item.sourceRefs) {
    let existing: Doc<"objects"> | null = null;
    try {
      existing = await ctx.db.get(ref as Id<"objects">);
    } catch {
      existing = null;
    }
    if (captureStandsInProject(existing, userId, projectId) && saysTheSame(item.text, existing.content ?? existing.name ?? "")) {
      const { _id, pinnedAsDecision, captureType, modifiedAt } = existing;
      if (pinnedAsDecision && captureType === "decision") return { ref: String(_id), undo: async () => {} };
      await ctx.db.patch(_id, {
        pinnedAsDecision: true,
        captureType: "decision",
        modifiedAt: now,
      });
      return { ref: String(_id), undo: () => ctx.db.patch(_id, { pinnedAsDecision, captureType, modifiedAt }) };
    }
  }
  const created = await ctx.db.insert("objects", {
    userId,
    kind: "note",
    projectId: String(projectId),
    content: item.text,
    captureType: "decision",
    pinnedAsDecision: true,
    captureStatus: "sorted",
    excludeFromPackets: false,
    tags: ["decision", "approved"],
    source: "hypher-approval",
    createdAt: now,
    modifiedAt: now,
  });
  return { ref: String(created), undo: () => ctx.db.delete(created) };
}

export async function executeHumanItemAction(
  ctx: MutationCtx,
  input: {
    userId: string;
    projectId: Id<"objects">;
    /** `dismiss` drops what was asked of the item and held back, and leaves the item as it is. */
    action: "approve" | "retire" | "dismiss";
    itemId: string;
    reason?: string;
    branch?: string;
    client: "hypher-web" | "hypher-cli";
    now: number;
  }
): Promise<HumanWire> {
  const project = await ctx.db.get(input.projectId);
  if (!project || project.userId !== input.userId || project.kind !== "project") {
    return { ok: false, status: 400, code: "wrong-project", error: "Project not found." };
  }
  const matched = { matchedProjectId: String(input.projectId), matchedProjectName: project.name ?? "Project" };
  const ledger = await loadLedgerRow(ctx, input.userId, input.projectId);
  const mode = ledgerModeOf(ledger);
  if (!ledger || mode !== "on") {
    return { ok: false, status: 409, code: "ledger-not-on", error: `Decision ledger is ${mode} for this project.`, ...matched };
  }

  const itemId = input.itemId.trim();
  if (!/^[dc]-\d+$/.test(itemId)) {
    return { ok: false, status: 400, code: "invalid", error: `Invalid item ID "${itemId}". Expected a decision (d-1) or constraint (c-1) ID.`, ...matched };
  }
  if (input.reason && findSecretInValue(input.reason)) {
    return { ok: false, status: 400, code: "secret", error: "Reason looks like a secret. Remove it; Hypher never stores secrets.", ...matched };
  }

  const item = await ctx.db
    .query("ledgerItems")
    .withIndex("by_user_project_display", (q) =>
      q.eq("userId", input.userId).eq("projectId", input.projectId).eq("displayId", itemId)
    )
    .first();
  if (!item) {
    return { ok: false, status: 404, code: "not-found", error: `Item ${itemId} was not found in this project's ledger.`, ...matched };
  }

  const ops: LedgerOp[] = [];
  let undoPin = async () => {};
  if (input.action === "approve") {
    if (item.status === "retired") {
      return { ok: false, status: 409, code: "retired", error: `${itemId} is retired and cannot be approved.`, ...matched };
    }
    if (item.kind === "decision") {
      if (item.status === "approved") {
        return { ok: true, status: 200, code: "already-approved", revision: ledger.revision, itemId, action: "approve", ...matched };
      }
      const pin = await ensurePinnedCaptureForDecision(ctx, input.userId, input.projectId, item, input.now);
      undoPin = pin.undo;
      ops.push({ type: "decision.approve", id: itemId, captureRef: pin.ref });
    } else if (item.kind === "constraint") {
      if (item.origin === "human") {
        return { ok: true, status: 200, code: "already-human", revision: ledger.revision, itemId, action: "approve", ...matched };
      }
      ops.push({
        type: "constraint.add",
        text: item.text,
        ...(item.sourceRefs.length ? { sourceRefs: item.sourceRefs } : {}),
      });
    } else {
      return { ok: false, status: 400, code: "invalid", error: `Cannot approve item of kind ${item.kind}.`, ...matched };
    }
  } else if (input.action === "dismiss") {
    ops.push({ type: "dispute.dismiss", id: itemId, reason: clip(input.reason?.trim() || "Dismissed by builder") });
  } else {
    if (item.status === "retired") {
      return { ok: true, status: 200, code: "already-retired", revision: ledger.revision, itemId, action: "retire", ...matched };
    }
    const reason = clip(input.reason?.trim() || stockReason("Retired by builder"));
    if (item.kind === "decision") {
      ops.push({ type: "decision.retire", id: itemId, reason });
    } else if (item.kind === "constraint") {
      ops.push({ type: "constraint.retire", id: itemId, reason });
    } else {
      return { ok: false, status: 400, code: "invalid", error: `Cannot retire item of kind ${item.kind}.`, ...matched };
    }
  }

  const repo = await latestRepoForProject(ctx, input.userId, input.projectId, project, input.branch || item.branch);
  const digest = sha256Hex(JSON.stringify({ ops, rev: ledger.revision, now: input.now })).slice(0, 16);
  const idempotencyKey = `human-${input.action}:${itemId}:${ledger.revision}:${digest}`;
  const revokedApprovals =
    input.action === "retire" && item.kind === "decision" && item.approvedVia
      ? { [itemId]: item.approvedVia }
      : undefined;

  const stored = await appendAndStore(ctx, {
    userId: input.userId,
    projectId: input.projectId,
    origin: "human",
    revokedApprovals,
    actor: { agent: "human", client: input.client },
    call: { baseRevision: ledger.revision, idempotencyKey, repo, ops },
    now: input.now,
  });

  if (!stored.result.ok) {
    await undoPin();
    return {
      ok: false,
      status: stored.result.status,
      code: stored.result.code,
      error: stored.result.error,
      ...matched,
    };
  }

  // If a human retired an approved decision, unpin its backing capture so Builder Briefs stay in sync.
  if (revokedApprovals && item.approvedVia) {
    try {
      const cap = await ctx.db.get(item.approvedVia as Id<"objects">);
      if (cap && cap.userId === input.userId && cap.pinnedAsDecision) {
        await ctx.db.patch(cap._id, { pinnedAsDecision: false, modifiedAt: input.now });
      }
    } catch {
      // Backing capture already deleted or non-object ref.
    }
  }

  return {
    ok: true,
    status: 200,
    code: input.action === "approve" ? "approved" : input.action === "retire" ? "retired" : "dismissed",
    revision: stored.result.revision,
    itemId,
    action: input.action,
    outcomes: stored.result.outcomes.map(outcomeRow),
    ...matched,
  };
}

// ---- Web session query & mutations -----------------------------------------------------------

export const getForProject = query({
  args: { projectId: v.id("objects"), branch: v.optional(v.string()) },
  handler: async (ctx, { projectId, branch }) => {
    const userId = await requireBetaAccess(ctx);
    const project = await ctx.db.get(projectId);
    if (!project || project.userId !== userId || project.kind !== "project") return null;

    const ledger = await loadLedgerRow(ctx, userId, projectId);
    const mode = ledgerModeOf(ledger);

    const [deliveryRows, brief] = await Promise.all([
      ctx.db.query("handoffDeliveries")
        .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
        .order("desc")
        .take(10),
      mode === "on" ? ledgerBriefFor(ctx, userId, projectId, Date.now(), branch) : null,
    ]);
    const shown = brief && "note" in brief ? brief : null;
    const latestDeliveryRow = deliveryRows.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;

    let latestCheckpoint: {
      branch: string;
      commit: string;
      dirty: boolean;
      changedFilesCount: number;
      evidence: Array<{ command: string; exitCode: number; tree: string; capturedBy: string; capturedAt: number }>;
      capturedAt: number;
      receivedAt: number;
      event: string;
      source: string;
    } | null = null;
    // Before the first branch save Pulse can still show the project's newest crash checkpoint.
    const selected = branch && !shown?.closed.has(branch) ? branch : undefined;
    const checkpointBranch = mode === "on" ? selected ?? (shown?.branchSave ? shown.branch : undefined) : undefined;
    const newestInProject = () => ctx.db.query("handoffCheckpoints").withIndex("by_user_project_receivedAt", (q) =>
      q.eq("userId", userId).eq("projectId", projectId)).order("desc").first();
    let newest = checkpointBranch
      ? await ctx.db.query("handoffCheckpoints").withIndex("by_user_project_branch", (q) =>
        q.eq("userId", userId).eq("projectId", projectId).eq("branch", checkpointBranch)).first()
      : await newestInProject();
    // A crash before the first save leaves a checkpoint but no workstream tab to select.
    if (!branch && checkpointBranch && shown && (!newest || !checkpointAfterSave(newest, shown.branchSave))) {
      const other = await newestInProject();
      if (other && other.branch !== checkpointBranch) {
        const workstream = await ctx.db.query("workstreams").withIndex("by_user_project_branch", (q) =>
          q.eq("userId", userId).eq("projectId", projectId).eq("branch", other.branch)).first();
        if (!workstream) newest = other;
      }
    }
    if (newest && !shown?.closed.has(newest.branch)) {
      latestCheckpoint = {
        branch: newest.branch,
        commit: newest.commit,
        dirty: newest.dirty,
        changedFilesCount: newest.changedFiles.length,
        evidence: checksOf(newest),
        capturedAt: newest.capturedAt,
        receivedAt: newest.receivedAt,
        event: newest.event,
        source: newest.source,
      };
    }

    const latestDelivery = latestDeliveryRow
      ? {
          revision: latestDeliveryRow.revision,
          destination: latestDeliveryRow.destination,
          result: latestDeliveryRow.result,
          verdict: latestDeliveryRow.verdict ?? null,
          createdAt: latestDeliveryRow.createdAt,
          acknowledgedAt: latestDeliveryRow.acknowledgedAt ?? null,
        }
      : null;

    if (!ledger || mode !== "on") {
      // Agents are shown the newest handoff here, whichever branch it is from.
      const head = await ctx.db.query("handoffs").withIndex("by_user_project_revision", (q) =>
        q.eq("userId", userId).eq("projectId", projectId)).order("desc").first();
      const headSave = head?.proposal ? { at: head.generatedAt, covers: coveredBy(head.proposal) } : null;
      const branchSave = newest && head?.proposal && head.proposal.repo.branch !== newest.branch
        ? await lastAgentSave(ctx, userId, projectId, newest.branch, head.revision ?? 0) : headSave;
      return {
        mode,
        revision: ledger?.revision ?? 0,
        items: [],
        workstreams: [],
        disputes: [],
        latestDelivery,
        latestCheckpoint: latestCheckpoint && newest && { ...latestCheckpoint, unsealed: checkpointAfterSave(newest, branchSave, headSave) },
        renderedBrief: null,
      };
    }

    const [allItems, workstreams, disputes] = await Promise.all([
      ctx.db
        .query("ledgerItems")
        .withIndex("by_user_project_seq", (q) => q.eq("userId", userId).eq("projectId", projectId))
        .order("desc")
        .take(1500),
      ctx.db
        .query("workstreams")
        .withIndex("by_user_project_closed_lastRevision", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("closed", undefined))
        .order("desc")
        .take(50),
      ctx.db
        .query("ledgerDisputes")
        .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
        .take(50),
    ]);

    const checkpointSave = !latestCheckpoint ? null : latestCheckpoint.branch === shown?.branch
      ? shown.branchSave
      : await lastAgentSave(ctx, userId, projectId, latestCheckpoint.branch, ledger.revision);
    const sortedAllItems = [...allItems].sort((a, b) => b.seq - a.seq);
    const activeItems = sortedAllItems.filter((row) => row.status !== "retired").slice(0, 200);
    const retiredItems = sortedAllItems
      .filter((row) => row.status === "retired")
      .slice(0, Math.max(0, 200 - activeItems.length));
    const items = [...activeItems, ...retiredItems].sort((a, b) => b.seq - a.seq);

    return {
      mode: "on" as const,
      revision: ledger.revision,
      items: items.map((row) => ({
        id: row.displayId,
        kind: row.kind,
        text: row.text,
        reason: row.reason ?? null,
        status: row.status,
        origin: row.origin,
        sourceRefs: row.sourceRefs,
        supersedes: row.supersedes ?? null,
        supersededBy: row.supersededBy,
        retiredReason: row.retiredReason ?? null,
        approvedVia: row.approvedVia ?? null,
        disputedWith: row.disputedWith,
        branch: row.branch,
        revision: row.revision,
      })),
      workstreams: workstreams
        .sort((a, b) => b.lastRevision - a.lastRevision)
        .map((ws) => ({
          branch: ws.branch,
          goal: ws.goal ?? null,
          goals: ws.goals,
          nextActions: ws.nextActions,
          tasks: ws.tasks,
          blockers: ws.blockers,
          evidence: ws.evidence,
          repo: ws.repo ? snapshotWithoutLogin(ws.repo) : null,
          lastRevision: ws.lastRevision,
          lastSealAt: ws.lastSealAt ?? null,
        })),
      disputes: (() => {
        const retiredIds = new Set(sortedAllItems.filter((row) => row.status === "retired").map((row) => row.displayId));
        return disputes
          .map((d) => ({
            id: d.disputeId,
            subject: d.subject,
            cause: d.cause,
            claims: d.claims.filter((c) => !c.itemId || !retiredIds.has(c.itemId)),
          }))
          .filter((d) => d.claims.length > 0);
      })(),
      latestDelivery,
      latestCheckpoint: latestCheckpoint && newest && { ...latestCheckpoint, unsealed: checkpointAfterSave(newest, checkpointSave, shown?.branchSave) },
      renderedBrief: shown?.note ?? null,
      briefBranch: shown?.branch ?? null,
      branchSave: shown?.branchSave?.at !== undefined ? shown.branchSave : null,
    };
  },
});

/** Pulse closes only the named job at the revision the owner saw. Git and shared decisions are untouched. */
export const closeBranch = mutation({
  args: { projectId: v.id("objects"), branch: v.string(), expectedRevision: v.number() },
  handler: async (ctx, { projectId, branch, expectedRevision }): Promise<HumanWire> => {
    const userId = await requireBetaAccess(ctx);
    const project = await ctx.db.get(projectId);
    if (!project || project.userId !== userId || project.kind !== "project") {
      return { ok: false, status: 404, error: "Project not found." };
    }
    const ledger = await loadLedgerRow(ctx, userId, projectId);
    if (!ledger || ledgerModeOf(ledger) !== "on") return { ok: false, status: 409, error: "This project has no separate branch notes." };
    const ws = await ctx.db.query("workstreams")
      .withIndex("by_user_project_branch", q => q.eq("userId", userId).eq("projectId", projectId).eq("branch", branch))
      .unique();
    if (!ws?.repo || ws.repo.branch !== branch || branch === "HEAD" || isUnobservedRepoSnapshot(ws.repo) || !sameLinkedRepo(project.githubRepo, ws.repo.repository)) {
      return { ok: false, status: 400, error: "Select a saved Git branch." };
    }
    if (ws.closed) return { ok: true, status: 200, revision: ws.lastRevision };
    if (ledger.revision !== expectedRevision) return { ok: false, status: 409, error: "The brief changed. Review it before closing this branch." };
    const { result } = await appendAndStore(ctx, {
      userId, projectId, now: Date.now(), origin: "human", actor: { agent: "human", client: "hypher-web" },
      call: { baseRevision: expectedRevision, repo: snapshotWithoutLogin(ws.repo), ops: [{ type: "workstream.close" }] },
    });
    if (result.ok) await retireDerivedWork(ctx, ws);
    return result.ok ? { ok: true, status: 200, revision: result.revision } : result;
  },
});

export const approveItem = mutation({
  args: { projectId: v.id("objects"), itemId: v.string() },
  handler: async (ctx, { projectId, itemId }): Promise<HumanWire> => {
    const userId = await requireBetaAccess(ctx);
    return await executeHumanItemAction(ctx, {
      userId,
      projectId,
      action: "approve",
      itemId,
      client: "hypher-web",
      now: Date.now(),
    });
  },
});

export const retireItem = mutation({
  args: { projectId: v.id("objects"), itemId: v.string(), reason: v.optional(v.string()) },
  handler: async (ctx, { projectId, itemId, reason }): Promise<HumanWire> => {
    const userId = await requireBetaAccess(ctx);
    return await executeHumanItemAction(ctx, {
      userId,
      projectId,
      action: "retire",
      itemId,
      reason,
      client: "hypher-web",
      now: Date.now(),
    });
  },
});

/** What the person was shown. An answer to anything else is refused. */
function shownDecision(item: Doc<"ledgerItems">, replaces: Doc<"ledgerItems"> | null, rivals: Doc<"ledgerItems">[]): string {
  return sha256Hex(JSON.stringify([
    item.displayId, item.status, item.text, item.reason ?? "",
    replaces?.displayId ?? "", replaces?.status ?? "", replaces?.text ?? "", rivals.map((rival) => rival.displayId),
  ])).slice(0, 16);
}

async function ownedLedgerDecisions(ctx: Pick<QueryCtx, "db">, userId: string, rawProjectId: string, ids: string[]) {
  let project: Doc<"objects"> | null;
  try {
    project = await ctx.db.get(rawProjectId as Id<"objects">);
  } catch {
    project = null;
  }
  if (!project || project.userId !== userId || project.kind !== "project" || !ids.length || ids.length > APPROVAL_MAX) return null;
  const projectId = project._id;
  if (ledgerModeOf(await loadLedgerRow(ctx, userId, projectId)) !== "on") return null;
  const item = async (id: string) => await ctx.db
    .query("ledgerItems")
    .withIndex("by_user_project_display", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("displayId", id))
    .first();
  const disputes = await ctx.db
    .query("ledgerDisputes")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .collect();
  // Replacing a decision with words already on record is held as a retirement that names no replacement.
  // The op that asked for it does.
  const merged = new Map<number, string>();
  for (const { seq } of disputes.flatMap((row) => row.claims.filter((claim) => claim.kind === "retire" && !claim.itemId))) {
    const op = await ctx.db
      .query("handoffOps")
      .withIndex("by_user_project_seq", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("seq", seq))
      .first();
    if (op?.type === "decision.supersede" && op.outcome?.id) merged.set(seq, op.outcome.id);
  }
  const claimant = (claim: Doc<"ledgerDisputes">["claims"][number]) => claim.itemId ?? merged.get(claim.seq);
  const heldOn = (id: string) => disputes.filter((row) => row.claims.some((claim) => claimant(claim) === id));
  const items: Array<{ item: Doc<"ledgerItems">; replaces: Doc<"ledgerItems"> | null; rivals: Doc<"ledgerItems">[]; dismiss: string | null; shown: string }> = [];
  for (const id of new Set(ids)) {
    const found = await item(id);
    if (!found || found.kind !== "decision") return null;
    // A replacement still waiting for a yes is held as a dispute on the decision it would replace.
    // Better words for a waiting suggestion replace what that suggestion would have replaced.
    let replaces: Doc<"ledgerItems"> | null = null;
    let dismiss: string | null = null;
    const seen = new Set([id]);
    const claims: Doc<"ledgerDisputes">["claims"] = [];
    for (let at: Doc<"ledgerItems"> | null = found; at && (at === found || (at.status === "retired" && !at.approvedVia));) {
      const [held, other] = heldOn(at.displayId);
      // The question names the newest words, which may have taken the place of earlier suggestions for it.
      const named = held?.claims.some((claim) => claim.itemId === at!.displayId) ?? false;
      // One prompt shows one replacement. Never choose between two originals on the owner's behalf.
      if (other || (held && at.supersedes && held.subject !== at.supersedes && !named)) return null;
      for (let mid = named ? at.supersedes : undefined; mid && mid !== held!.subject && !seen.has(mid); mid = (await item(mid))?.supersedes) {
        seen.add(mid);
        if (heldOn(mid).some((row) => row.subject !== held!.subject)) return null;
      }
      claims.push(...(held?.claims ?? []));
      const asked = at.displayId;
      // Dismissing also drops a held change of reason, which is another question, so that one stays open.
      if (held?.claims.some((claim) => !claim.itemId && claimant(claim) === asked) && held.claims.every((claim) => claim.kind !== "amend")) {
        dismiss = held.subject;
      }
      const next: string | undefined = named ? held!.subject : at.supersedes ?? held?.subject;
      if (!next || seen.has(next)) break;
      seen.add(next);
      at = await item(next);
      replaces = at ?? replaces;
    }
    // Other open suggestions for the same place, in their newest words: a yes to one drops them.
    const rivals: Doc<"ledgerItems">[] = [];
    const waiting = claims.flatMap((claim) => claimant(claim) ?? []);
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      if (seen.has(next)) continue;
      seen.add(next);
      const rival = await item(next);
      if (rival?.status === "retired") waiting.push(...rival.supersededBy);
      else if (rival && !rival.approvedVia) rivals.push(rival);
    }
    items.push({ item: found, replaces, rivals, dismiss, shown: shownDecision(found, replaces, rivals) });
  }
  return { project, projectId, items };
}

/** The approval page: the decisions a link names, in the words an answer will cover. */
export const getDecisions = query({
  args: { projectId: v.string(), ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const userId = await requireBetaAccess(ctx);
    const owned = await ownedLedgerDecisions(ctx, userId, args.projectId, args.ids);
    if (!owned) return null;
    const decisions = [];
    for (const { item, replaces, rivals, shown } of owned.items) {
      const op = await ctx.db
        .query("handoffOps")
        .withIndex("by_user_project_seq", (q) => q.eq("userId", userId).eq("projectId", owned.projectId).eq("seq", item.seq))
        .first();
      decisions.push({
        id: item.displayId,
        text: item.text,
        reason: item.reason ?? null,
        status: item.status,
        suggestedBy: op?.origin === "agent" && op.actor?.agent && !NOT_AGENTS.has(op.actor.agent) ? op.actor.agent : null,
        replaces: replaces ? { text: replaces.text, approved: Boolean(replaces.approvedVia), inUse: replaces.status !== "retired" } : null,
        rivals: rivals.map((rival) => ({ id: rival.displayId, text: rival.text })),
        shown,
      });
    }
    return { projectName: owned.project.name ?? "Project", decisions };
  },
});

/** One answer from the approval page, for every decision it names or for none of them. */
export const answerDecisions = mutation({
  args: {
    projectId: v.string(),
    answer: v.union(v.literal("approve"), v.literal("reject")),
    /** Why not, in the person's words. Only a no keeps it. */
    reason: v.optional(v.string()),
    decisions: v.array(v.object({ id: v.string(), shown: v.string() })),
  },
  handler: async (ctx, args): Promise<{ ok: true } | { ok: false; code: "not-found" | "changed" | "secret" }> => {
    const userId = await requireBetaAccess(ctx);
    const owned = await ownedLedgerDecisions(ctx, userId, args.projectId, args.decisions.map((item) => item.id));
    if (!owned) return { ok: false, code: "not-found" };
    const shown = new Map(args.decisions.map((item) => [item.id, item.shown]));
    if (owned.items.some(({ item, shown: now }) => item.status === "approved" || item.status === "retired" || shown.get(item.displayId) !== now)) {
      return { ok: false, code: "changed" };
    }
    if (args.reason && findSecretInValue(args.reason)) return { ok: false, code: "secret" };
    const no = args.reason?.trim() || stockReason("The builder said no");
    const act = async (action: "approve" | "retire" | "dismiss", itemId: string, reason?: string) => {
      const done = await executeHumanItemAction(ctx, {
        userId, projectId: owned.projectId, action, itemId, ...(reason ? { reason } : {}), client: "hypher-web", now: Date.now(),
      });
      // Throwing rolls back the decisions already answered, so one press is never half applied.
      if (!done.ok || done.outcomes?.some((outcome) => outcome.status === "refused")) {
        throw new Error(done.error ?? `Could not ${action} ${itemId}.`);
      }
    };
    for (const { item, replaces, rivals, dismiss } of owned.items) {
      if (args.answer === "reject") {
        await act("retire", item.displayId, no);
        if (dismiss) await act("dismiss", dismiss, no);
      } else {
        await act("approve", item.displayId);
        // The ledger settles direct replacements and rivals. This covers the ones reached through other wordings.
        for (const dropped of [...(replaces ? [replaces] : []), ...rivals]) {
          await act("retire", dropped.displayId, stockReason("Replaced by #", item.displayId));
        }
      }
    }
    return { ok: true };
  },
});

export const resolveDispute = mutation({
  args: {
    projectId: v.id("objects"),
    subject: v.string(),
    action: v.union(
      v.literal("approve_candidate"),
      v.literal("retire_subject"),
      v.literal("retire_candidates")
    ),
    candidateId: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<HumanWire> => {
    const userId = await requireBetaAccess(ctx);
    const now = Date.now();
    const project = await ctx.db.get(args.projectId);
    if (!project || project.userId !== userId || project.kind !== "project") {
      return { ok: false, status: 400, code: "wrong-project", error: "Project not found." };
    }
    const ledger = await loadLedgerRow(ctx, userId, args.projectId);
    if (!ledger || ledgerModeOf(ledger) !== "on") {
      return { ok: false, status: 409, code: "ledger-not-on", error: "Decision ledger is not on for this project." };
    }
    if (args.reason && findSecretInValue(args.reason)) {
      return { ok: false, status: 400, code: "secret", error: "Reason looks like a secret." };
    }
    const dispute = await ctx.db
      .query("ledgerDisputes")
      .withIndex("by_user_project_dispute", (q) =>
        q.eq("userId", userId).eq("projectId", args.projectId).eq("disputeId", `x:${args.subject}`)
      )
      .first();
    if (!dispute) {
      return { ok: false, status: 404, code: "not-found", error: `No open dispute on ${args.subject}.` };
    }

    if (args.action === "approve_candidate") {
      const winnerId = args.candidateId?.trim();
      if (!winnerId) return { ok: false, status: 400, code: "invalid", error: "Select a replacement decision to approve." };
      return await executeHumanItemAction(ctx, {
        userId,
        projectId: args.projectId,
        action: "approve",
        itemId: winnerId,
        client: "hypher-web",
        now,
      });
    }

    if (args.action === "retire_subject") {
      return await executeHumanItemAction(ctx, {
        userId,
        projectId: args.projectId,
        action: "retire",
        itemId: args.subject,
        reason: args.reason || stockReason("Retired by builder to resolve dispute"),
        client: "hypher-web",
        now,
      });
    }

    // retire_candidates: retire any competing replacement items and dismiss any held non-item retire/amend claims
    const candidateIds = Array.from(new Set(dispute.claims.map((c) => c.itemId).filter((id): id is string => Boolean(id))));
    const hasNonItemClaims = dispute.claims.some((c) => !c.itemId);
    if (candidateIds.length === 0 && !hasNonItemClaims) {
      return { ok: false, status: 400, code: "invalid", error: "No competing proposals to reject." };
    }
    const reason = clip(args.reason?.trim() || stockReason("Rejected by builder in dispute on #", args.subject));
    const ops: LedgerOp[] = candidateIds.map((id) => ({ type: "decision.retire", id, reason }));
    if (hasNonItemClaims) {
      ops.push({ type: "dispute.dismiss", id: args.subject, reason });
    }
    const repo = await latestRepoForProject(ctx, userId, args.projectId, project);
    const digest = sha256Hex(JSON.stringify({ ops, rev: ledger.revision, now })).slice(0, 16);
    const stored = await appendAndStore(ctx, {
      userId,
      projectId: args.projectId,
      origin: "human",
      actor: { agent: "human", client: "hypher-web" },
      call: {
        baseRevision: ledger.revision,
        idempotencyKey: `human-resolve:${args.subject}:${ledger.revision}:${digest}`,
        repo,
        ops,
      },
      now,
    });
    if (!stored.result.ok) {
      return { ok: false, status: stored.result.status, code: stored.result.code, error: stored.result.error };
    }
    return {
      ok: true,
      status: 200,
      code: "resolved",
      revision: stored.result.revision,
      itemId: args.subject,
      action: args.action,
      outcomes: stored.result.outcomes.map(outcomeRow),
    };
  },
});

export const seedColdStart = mutation({
  args: {
    projectId: v.id("objects"),
    goal: v.optional(v.string()),
    constraint: v.optional(v.string()),
    decision: v.optional(v.string()),
    nextAction: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<HumanWire> => {
    const userId = await requireBetaAccess(ctx);
    const now = Date.now();
    const project = await ctx.db.get(args.projectId);
    if (!project || project.userId !== userId || project.kind !== "project") {
      return { ok: false, status: 400, code: "wrong-project", error: "Project not found." };
    }
    const goal = args.goal?.trim() ? clip(args.goal, LEDGER_MAX_GOAL) : "";
    const constraint = args.constraint?.trim() ? clip(args.constraint, LEDGER_MAX_TEXT) : "";
    const decision = args.decision?.trim() ? clip(args.decision, LEDGER_MAX_TEXT) : "";
    const nextAction = args.nextAction?.trim() ? clip(args.nextAction, LEDGER_MAX_TEXT) : "";
    if (!goal && !constraint && !decision && !nextAction) {
      return { ok: false, status: 400, code: "invalid", error: "Fill in at least one field to seed the brief." };
    }
    const secret = findSecretInValue({ goal, constraint, decision, nextAction });
    if (secret) {
      return { ok: false, status: 400, code: "secret", error: `${secret.field} looks like ${secret.shape}. Remove it; Hypher never stores secrets.` };
    }

    const summaryLines = [
      goal ? `Goal: ${goal}` : "",
      constraint ? `Constraint: ${constraint}` : "",
      decision ? `Decision: ${decision}` : "",
      nextAction ? `Next: ${nextAction}` : "",
    ].filter(Boolean);

    // The captures come first because the ledger cites them; the memory is warmed once the save stands.
    let decisionCaptureId: Id<"objects"> | undefined;
    if (decision) {
      decisionCaptureId = await ctx.db.insert("objects", {
        userId,
        kind: "note",
        projectId: String(args.projectId),
        content: decision,
        captureType: "decision",
        pinnedAsDecision: true,
        pinAwaitingSave: true,
        captureStatus: "sorted",
        tags: ["decision", "approved"],
        source: "hypher-cold-start",
        createdAt: now,
        modifiedAt: now,
      });
    }
    let constraintCaptureId: Id<"objects"> | undefined;
    if (constraint) {
      constraintCaptureId = await ctx.db.insert("objects", {
        userId,
        kind: "note",
        projectId: String(args.projectId),
        content: constraint,
        captureType: "thought",
        captureStatus: "sorted",
        tags: ["constraint"],
        source: "hypher-cold-start",
        createdAt: now,
        modifiedAt: now,
      });
    }
    const warmMemory = async () => {
      await ingestDumpIntoMemory(ctx, {
        userId,
        projectId: args.projectId,
        content: summaryLines.join("\n"),
        now,
      });
      const memDoc = await ctx.db
        .query("projectMemories")
        .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", args.projectId))
        .first();
      if (memDoc) {
        const nextConstraints = constraint
          ? [constraint, ...(memDoc.constraints ?? []).filter((c) => c.toLowerCase() !== constraint.toLowerCase() && c.toLowerCase() !== `constraint: ${constraint.toLowerCase()}`)]
          : memDoc.constraints;
        await ctx.db.patch(memDoc._id, {
          coldStartSeed: {
            ...memDoc.coldStartSeed,
            ...(goal ? { goal } : {}),
            ...(nextAction ? { nextAction } : {}),
          },
          ...(goal ? { currentGoal: goal } : {}),
          ...(constraint ? { constraints: nextConstraints } : {}),
        });
      }
    };

    const ledger = await ensureHumanLedgerOn(ctx, userId, args.projectId, now);
    if (!ledger) {
      await warmMemory();
      return { ok: true, status: 200, code: "seeded-memory", action: "seed_cold_start" };
    }

    const ops: LedgerOp[] = [];
    if (constraintCaptureId) {
      ops.push({ type: "constraint.add", text: constraint, sourceRefs: [String(constraintCaptureId)] });
    }
    if (decision) {
      const idx = ops.length;
      ops.push({
        type: "decision.add",
        text: decision,
        reason: "Initial decision set by builder",
        ...(decisionCaptureId ? { sourceRefs: [String(decisionCaptureId)] } : {}),
      });
      if (decisionCaptureId) {
        ops.push({ type: "decision.approve", id: `$${idx}`, captureRef: String(decisionCaptureId) });
      }
    }
    if (goal || nextAction) {
      ops.push({
        type: "seal",
        ...(goal ? { goal } : {}),
        nextAction: nextAction || "Inspect the working tree and continue from the current goal.",
      });
    }

    const repo = await latestRepoForProject(ctx, userId, args.projectId, project);
    const digest = sha256Hex(JSON.stringify({ ops, rev: ledger.revision, now })).slice(0, 16);
    const stored = await appendAndStore(ctx, {
      userId,
      projectId: args.projectId,
      origin: "human",
      actor: { agent: "human", client: "hypher-web" },
      call: {
        baseRevision: ledger.revision,
        idempotencyKey: `human-cold-start:${ledger.revision}:${digest}`,
        repo,
        ops,
      },
      now,
    });

    if (!stored.result.ok) {
      // A refusal still commits, so nothing of this seed may stay behind.
      if (decisionCaptureId) await ctx.db.delete(decisionCaptureId);
      if (constraintCaptureId) await ctx.db.delete(constraintCaptureId);
      return { ok: false, status: stored.result.status, code: stored.result.code, error: stored.result.error };
    }
    await warmMemory();
    return {
      ok: true,
      status: 200,
      code: "seeded",
      revision: stored.result.revision,
      action: "seed_cold_start",
      outcomes: stored.result.outcomes.map(outcomeRow),
    };
  },
});

// ---- Ledger search (WS-3.4: ⌘K web search + search_ledger MCP tool) --------------------------

export type LedgerSearchMatch = {
  projectId: string;
  projectName: string;
  kind: "decision" | "constraint" | "goal" | "task" | "blocker";
  id: string;
  text: string;
  reason?: string;
  status: string;
  origin: string;
  branch: string;
};

type SearchWire = {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  query?: string;
  matches?: LedgerSearchMatch[];
  transfersCode?: boolean;
  checksOut?: boolean;
};

const SEARCH_LIMIT = { bucket: "ledger-search", requests: 120, window: "1h" };
const SEARCH_OAUTH_LIMIT = { bucket: "ledger-search-oauth", requests: 120, window: "1h" };

async function runLedgerSearch(
  ctx: QueryCtx,
  input: {
    userId: string;
    query: string;
    projectId?: Id<"objects">;
    limit?: number;
    includeRetired?: boolean;
  }
): Promise<LedgerSearchMatch[]> {
  const needle = input.query.trim().toLowerCase();
  if (!needle) return [];
  const tokens = needle.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const matchesTokens = (value: string): boolean => {
    const hay = value.toLowerCase();
    return tokens.every((token) => hay.includes(token));
  };
  const cap = Math.max(1, Math.min(input.limit ?? 20, 50));
  const includeRetired = Boolean(input.includeRetired);

  let projects: Doc<"objects">[] = [];
  if (input.projectId) {
    const single = await ctx.db.get(input.projectId);
    if (single && single.userId === input.userId && single.kind === "project") {
      projects = [single];
    }
  } else {
    const all = await ctx.db
      .query("objects")
      .withIndex("by_user", (q) => q.eq("userId", input.userId))
      .collect();
    projects = all.filter((o) => o.kind === "project");
  }

  const projectBuckets: LedgerSearchMatch[][] = [];
  for (const project of projects) {
    const ledger = await loadLedgerRow(ctx, input.userId, project._id);
    if (!ledger || ledgerModeOf(ledger) !== "on") continue;

    const projectMatches: LedgerSearchMatch[] = [];
    const projectName = project.name ?? "Untitled project";
    const projectId = String(project._id);

    const items = await ctx.db
      .query("ledgerItems")
      .withIndex("by_user_project_seq", (q) => q.eq("userId", input.userId).eq("projectId", project._id))
      .order("desc")
      .take(1500);
    for (const item of items) {
      if (projectMatches.length >= cap) break;
      if (!includeRetired && item.status === "retired") continue;
      if (item.kind !== "decision" && item.kind !== "constraint") continue;
      const hay = includeRetired
        ? `${item.displayId} ${item.text} ${item.reason ?? ""} ${item.retiredReason ?? ""}`
        : `${item.displayId} ${item.text} ${item.reason ?? ""}`;
      if (!matchesTokens(hay)) continue;
      projectMatches.push({
        projectId,
        projectName,
        kind: item.kind,
        id: item.displayId,
        text: item.text,
        ...(item.reason ? { reason: item.reason } : {}),
        status: item.status,
        origin: item.origin,
        branch: item.branch,
      });
    }

    if (projectMatches.length < cap) {
      const workstreams = await ctx.db
        .query("workstreams")
        .withIndex("by_user_project_closed_lastRevision", (q) => q.eq("userId", input.userId).eq("projectId", project._id).eq("closed", undefined))
        .order("desc")
        .take(50);
      for (const ws of workstreams) {
        if (projectMatches.length >= cap) break;
        if (ws.goal && matchesTokens(ws.goal)) {
          projectMatches.push({
            projectId,
            projectName,
            kind: "goal",
            id: `goal:${ws.branch}`,
            text: ws.goal,
            status: "active",
            origin: "agent",
            branch: ws.branch,
          });
        }
        for (const task of ws.tasks) {
          if (projectMatches.length >= cap) break;
          if (!matchesTokens(`${task.id} ${task.text}`)) continue;
          projectMatches.push({
            projectId,
            projectName,
            kind: "task",
            id: task.id,
            text: task.text,
            status: task.status,
            origin: "agent",
            branch: ws.branch,
          });
        }
        for (const blocker of ws.blockers) {
          if (projectMatches.length >= cap) break;
          if (!matchesTokens(`${blocker.id} ${blocker.text}`)) continue;
          projectMatches.push({
            projectId,
            projectName,
            kind: "blocker",
            id: blocker.id,
            text: blocker.text,
            status: "open",
            origin: "agent",
            branch: ws.branch,
          });
        }
      }
    }

    if (projectMatches.length > 0) {
      projectBuckets.push(projectMatches);
    }
  }

  const matches: LedgerSearchMatch[] = [];
  for (let idx = 0; matches.length < cap; idx++) {
    let addedAny = false;
    for (const bucket of projectBuckets) {
      if (idx < bucket.length) {
        matches.push(bucket[idx]);
        addedAny = true;
        if (matches.length >= cap) break;
      }
    }
    if (!addedAny) break;
  }
  return matches;
}

export const searchLedger = query({
  args: {
    query: v.string(),
    projectId: v.optional(v.id("objects")),
    limit: v.optional(v.number()),
    includeRetired: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<LedgerSearchMatch[]> => {
    const userId = await requireBetaAccess(ctx);
    return await runLedgerSearch(ctx, { userId, ...args });
  },
});

export const searchLedgerForUser = internalQuery({
  args: {
    userId: v.string(),
    query: v.string(),
    projectId: v.optional(v.id("objects")),
    limit: v.optional(v.number()),
    includeRetired: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<LedgerSearchMatch[]> => {
    return await runLedgerSearch(ctx, args);
  },
});

async function searchForAuthenticatedUser(
  ctx: { runQuery: (...args: any[]) => Promise<any> },
  userId: string,
  input: {
    query?: unknown;
    projectId?: unknown;
    repository?: unknown;
    limit?: unknown;
    includeRetired?: unknown;
  }
): Promise<SearchWire> {
  const q = typeof input.query === "string" ? input.query.trim() : "";
  if (!q) {
    return { ok: false, status: 400, code: "invalid", error: "query is required." };
  }
  let projectId: string | undefined = typeof input.projectId === "string" && input.projectId.trim()
    ? input.projectId.trim()
    : undefined;
  const repository = typeof input.repository === "string" && input.repository.trim()
    ? input.repository.trim()
    : undefined;
  if (!projectId && repository) {
    const projects = await ctx.runQuery(internal.agentEvents.listProjectsForApiUser, { userId }) as Array<{
      id: string;
      name?: string;
      githubRepo?: string;
    }>;
    const found = projectForRepository(projects, repository);
    if (!found) {
      return {
        ok: false,
        status: 400,
        code: "unmatched",
        error: `No Hypher project is linked to ${repository}. Link it in Settings → Integrations or run \`hypher link\`.`,
      };
    }
    projectId = found.id;
  }
  const limit = typeof input.limit === "number" && Number.isFinite(input.limit) ? input.limit : 20;
  const includeRetired = input.includeRetired === true;
  try {
    const matches = await ctx.runQuery(internal.ledgerHuman.searchLedgerForUser, {
      userId,
      query: q,
      ...(projectId ? { projectId: projectId as Id<"objects"> } : {}),
      limit,
      ...(includeRetired ? { includeRetired: true } : {}),
    }) as LedgerSearchMatch[];
    return { ok: true, status: 200, code: "ok", query: q, matches, transfersCode: false, checksOut: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Expected ID") || message.includes("ArgumentValidationError")) {
      return { ok: false, status: 400, code: "invalid", error: "Invalid project id" };
    }
    throw error;
  }
}

export const searchLedgerFromApiRequest = action({
  args: {
    apiKey: v.string(),
    query: v.optional(v.string()),
    projectId: v.optional(v.string()),
    repository: v.optional(v.string()),
    limit: v.optional(v.number()),
    includeRetired: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<SearchWire> =>
    await runAsApiKeyUser(
      ctx,
      { apiKey: args.apiKey, rateLimit: SEARCH_LIMIT, touchWhen: touchOnOk },
      (userId) => searchForAuthenticatedUser(ctx, userId, args)
    ),
});

export const searchLedgerFromOAuthRequest = action({
  args: {
    tokenHash: v.string(),
    resource: v.string(),
    scope: v.string(),
    now: v.number(),
    serverSecret: v.string(),
    query: v.optional(v.string()),
    projectId: v.optional(v.string()),
    repository: v.optional(v.string()),
    limit: v.optional(v.number()),
    includeRetired: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<SearchWire> =>
    await runAsOAuthUser(
      ctx,
      { ...args, rateLimit: SEARCH_OAUTH_LIMIT },
      (userId) => searchForAuthenticatedUser(ctx, userId, args)
    ),
});

export const searchLedgerFromSession = action({
  args: {
    query: v.optional(v.string()),
    projectId: v.optional(v.string()),
    repository: v.optional(v.string()),
    limit: v.optional(v.number()),
    includeRetired: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<SearchWire> =>
    await runAsSessionUser(
      ctx,
      { rateLimit: SEARCH_LIMIT },
      (userId) => searchForAuthenticatedUser(ctx, userId, args)
    ),
});
