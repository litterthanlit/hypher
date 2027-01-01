import { action, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  runAsApiKeyUser,
  runAsOAuthUser,
  runAsSessionUser,
  touchOnOk,
  touchOnOkOrFailedDelivery,
} from "./lib/authenticatedAction";
import {
  handoffProposalValidator,
  repoSnapshotValidator,
  structuredHandoffWireValidator,
} from "./lib/structuredHandoffValidators";
import { answerForKey } from "./lib/ledgerAnswer";
import { scheduleLedgerFollowUp } from "./lib/ledgerSchedule";
import { emptyLedgerRow, newProjectsStartOnLedger } from "./lib/ledgerDefaults";
import { applyPlan, loadLedgerRow, planV1Commit, planV1Resume, shownView, type LedgerStart, type V1ResumePlan } from "./lib/ledgerEngine";
import { checkpointAfterSave, lastAgentSave, sameLinkedRepo, storable, storedRepo, targetToolForSource, windowRowDoc, type StoredProposal } from "./lib/handoffRows";
import { API_CAPTURE_SOURCE, capturePinnedAsDecision, captureStandsInProject, mayBeAgentWritten } from "./lib/captureChecks";
import { extractLedgerOpsForCapture } from "./lib/captureLedgerBridge";
import { verifyProposalHookEvidence } from "./lib/hookEvidenceVerify";
import { isCheckCommand } from "../shared/checkCommand";
import type { LedgerOp } from "../shared/ledgerOps";
import { ledgerModeOf } from "../shared/ledgerStore";
import type { BranchSave } from "../shared/ledgerNote";
import { NO_DECISION_YET, NO_GOAL_YET, NO_NEXT_ACTION_YET } from "../shared/ledgerV1";
import {
  compileHeuristicMemory,
  expandConstraintLines,
  extractCurrentTask,
  isSkeletonSummary,
  looksLikeConstraint,
  looksLikeProductDecision,
  looksLikeTask,
  noSummaryFound,
  noTaskFound,
  splitSentences,
} from "../shared/projectMemoryGenerate";
import { findSecretInValue } from "../shared/secretScan";
import {
  baseRevisionForSave,
  commitStructuredHandoff,
  compareRepoSnapshot,
  defaultIdempotencyKey,
  headFromRow,
  parseHandoffProposal,
  planHandoffDelivery,
  renderHandoffPacket,
  saysTheSame,
  UNOBSERVED_GIT_REF,
  validateDecisionTransition,
  type HandoffDecision,
  type HandoffProposalV1,
  type HandoffSource,
  type StructuredHandoffHead,
} from "../shared/structuredHandoff";


const resumeArgs = {
  projectId: v.id("objects"),
  destinationProjectId: v.id("objects"),
  destination: v.string(),
  currentRepo: repoSnapshotValidator,
  result: v.union(v.literal("prepared"), v.literal("failed")),
  reason: v.optional(v.string()),
};

type Wire = {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  eventId?: string;
  handoffId?: string;
  matchedProjectId?: string | null;
  matchedProjectName?: string;
  awaitingApproval?: string[];
  needsReview?: boolean;
  revision?: number;
  headRevision?: number;
  preservedRevision?: number;
  repoMatch?: boolean;
  warning?: string;
  transfersCode?: boolean;
  checksOut?: boolean;
  proposal?: StoredProposal;
  repoSnapshot?: HandoffProposalV1["repo"];
  destination?: string;
  receiptId?: string;
  savedAt?: number;
  sourceAgent?: string;
  ledgerNote?: string;
  checkpoint?: {
    capturedAt: number;
    source: string;
    event: string;
    branch: string;
    commit: string;
    changedFiles: string[];
    evidence?: HandoffProposalV1["evidence"];
  };
  currentTree?: string;
  unshownDecisions?: string[];
};

function withoutEmpty(value: Wire): Wire {
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  return Object.fromEntries(entries) as Wire;
}

function requestFingerprint(args: {
  proposal: HandoffProposalV1;
  source: string;
  title: string;
  body: string;
  repo?: string;
  expectedBaseRevision: number;
}): string {
  return JSON.stringify(args);
}

const emptyDecision = { decision: NO_DECISION_YET, reason: "Placeholder: a handoff needs at least one decision." };

// The v1 wire requires one decision even when the last pin has been withdrawn.
function decisionBaseline(previous?: HandoffProposalV1 | null) {
  if (!previous) return null;
  const decisions = previous.decisions.filter((item) =>
    item.decision !== emptyDecision.decision || item.reason !== emptyDecision.reason ||
    item.status || item.sourceRefs || item.supersedes
  );
  return { ...previous, decisions };
}

/**
 * What a first save is checked against: the view it was shown, with the decisions of the web notes that it replaces.
 * The others are left out, because a first save that does not carry them does not drop them (`planV1Commit`).
 */
function withReplacedNotes(view: HandoffProposalV1 | null, start: LedgerStart | null, next: HandoffProposalV1): HandoffProposalV1 | null {
  const notes = start?.notes?.proposal;
  const named = new Set(next.decisions.map((item) => item.supersedes?.toLowerCase()));
  const replaced = notes?.decisions.filter((item) => named.has(item.decision.toLowerCase())) ?? [];
  return notes && replaced.length ? { ...(view ?? notes), decisions: [...(view?.decisions ?? []), ...replaced] } : view;
}

const guidanceKey = (line: string) => clipColdStart(line.replace(/^(constraint|decision|goal|next|blocker):\s*/i, "")).toLowerCase();

function captureGuidanceKeys(raw: string) {
  const lines = splitSentences(raw);
  return [raw, ...lines, ...expandConstraintLines(lines)].filter(line => line.trim()).map(guidanceKey);
}

// Stored snapshots are immutable. Use the same live view when resuming and when
// checking the next save, so withdrawing a pin never requires an agent to reapprove it.
async function currentCaptureView(
  ctx: MutationCtx, userId: string, projectId: Id<"objects">, proposal: HandoffProposalV1,
): Promise<HandoffProposalV1> {
  if (!proposal.sources.some(source => source.kind === "capture")) return proposal;
  const hidden = new Set<string>();
  const pinned = new Set<string>();
  const withdrawn = new Set<string>();
  const standing = new Set<string>();
  for (const source of proposal.sources) {
    if (source.kind !== "capture") continue;
    const capture = await ctx.db.get(source.sourceId as Id<"objects">).catch(() => null);
    const active = captureStandsInProject(capture, userId, projectId);
    if (!active) hidden.add(source.ref);
    if (active && capture.pinnedAsDecision) pinned.add(source.ref);
    // V1 lists have no per-line refs. Compare the original and expanded lines,
    // keeping a repeated constraint while another source still backs it.
    if (!capture || capture.userId !== userId) continue;
    const raw = capture.content ?? capture.name ?? "";
    const target = active ? standing : withdrawn;
    for (const key of captureGuidanceKeys(raw)) target.add(key);
  }
  const visible = (line: string) => !withdrawn.has(guidanceKey(line)) || standing.has(guidanceKey(line));
  const sources = proposal.sources.filter(source => !hidden.has(source.ref));
  const decisions: HandoffDecision[] = [];
  for (const item of proposal.decisions) {
    const refs = item.sourceRefs?.filter(ref => !hidden.has(ref));
    if (refs && !refs.length) continue;
    if (!refs && !visible(item.decision)) continue;
    const decision = { ...item };
    if (refs) decision.sourceRefs = refs;
    if (decision.status === "approved" && !refs?.some(ref => pinned.has(ref))) decision.status = "reported";
    decisions.push(decision);
  }
  return {
    ...proposal,
    sources: sources.length ? sources : [{ ref: "hypher-web-memory", kind: "agent_report" }],
    decisions: decisions.length ? decisions : [emptyDecision],
    constraints: proposal.constraints.filter(visible),
    blockers: proposal.blockers.filter(visible),
    completed: proposal.completed.filter(visible),
    unverified: proposal.unverified.filter(visible),
    goal: visible(proposal.goal) ? proposal.goal : NO_GOAL_YET,
    nextAction: visible(proposal.nextAction) ? proposal.nextAction : NO_NEXT_ACTION_YET,
  };
}

type AwaitingPin = { captureId: Id<"objects">; decision: HandoffDecision; key: string };

/** Decisions a person pinned that no save has carried yet, newest first. */
async function awaitingPins(ctx: MutationCtx, userId: string, projectId: Id<"objects">): Promise<AwaitingPin[]> {
  const rows = await ctx.db
    .query("objects")
    .withIndex("by_project_pin_awaiting", (q) => q.eq("projectId", String(projectId)).eq("pinAwaitingSave", true))
    .collect();
  return rows
    .filter((row) => capturePinnedAsDecision(row, userId, projectId))
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
    .flatMap((row) => {
      const text = clipColdStart(row.content ?? row.name);
      if (!text || findSecretInValue(text)) return [];
      return [{
        captureId: row._id,
        key: text.toLowerCase(),
        decision: { decision: text, reason: "Pinned by builder in Hypher", status: "approved" as const, sourceRefs: [String(row._id)] },
      }];
    });
}

/**
 * Add the pins no save has carried yet, so a person's decision reaches the next agent without one.
 * To make room, the oldest agent report stops being cited (its decisions stay), and a full decision
 * list gives up its oldest reported decision, never an approved one. A pin that still does not fit
 * stays waiting (eight approved decisions, or eight sources that are all the project's own) and is
 * returned in `unshown`, so the note can still say it.
 */
function withAwaitingPins(proposal: HandoffProposalV1, pins: AwaitingPin[]): { proposal: HandoffProposalV1; unshown: string[] } {
  let { decisions, sources } = proposal;
  const unshown: string[] = [];
  for (const pin of pins) {
    const ref = String(pin.captureId);
    const same = decisions.find((item) => decisionKey(item) === pin.key);
    if (same?.status === "approved") continue;
    // The person's current words stand in for other words approved by this pin alone.
    const reworded = (item: HandoffDecision) => item.status === "approved" && item.sourceRefs?.every((cited) => cited === ref);
    let nextDecisions = decisions.filter((item) => item !== same && item.decision !== emptyDecision.decision && !reworded(item));
    if (nextDecisions.length >= COLD_START_MAX_ITEMS) {
      const oldest = nextDecisions.findIndex((item) => item.status !== "approved");
      if (oldest < 0) {
        unshown.push(pin.decision.decision);
        continue;
      }
      nextDecisions = nextDecisions.filter((_, index) => index !== oldest);
    }
    let nextSources = sources;
    if (!sources.some((source) => source.ref === ref)) {
      if (sources.length >= COLD_START_MAX_ITEMS) {
        const cited = new Set(nextDecisions.flatMap((item) => item.sourceRefs ?? []));
        const spare = sources.find((source) => source.kind !== "capture" && !cited.has(source.ref))
          ?? sources.find((source) => source.kind !== "capture");
        if (!spare) {
          unshown.push(pin.decision.decision);
          continue;
        }
        nextSources = sources.filter((source) => source !== spare);
        nextDecisions = nextDecisions.map((item) => withoutSource(item, spare.ref));
      }
      nextSources = [...nextSources, { ref, kind: "capture", sourceId: ref }];
    }
    // Pinning a replaced decision again brings it back, so nothing in the note may still claim to replace it.
    nextDecisions = nextDecisions.map((item) => {
      if (item.supersedes?.toLowerCase() !== pin.key) return item;
      const { supersedes: _brought, ...rest } = item;
      return rest;
    });
    decisions = [...nextDecisions, { ...pin.decision, ...(same?.supersedes ? { supersedes: same.supersedes } : {}) }];
    sources = nextSources;
  }
  return { proposal: { ...proposal, decisions, sources }, unshown };
}

function withoutSource(item: HandoffDecision, ref: string): HandoffDecision {
  if (!item.sourceRefs?.includes(ref)) return item;
  const { sourceRefs, ...rest } = item;
  const left = sourceRefs.filter((cited) => cited !== ref);
  return left.length ? { ...rest, sourceRefs: left } : rest;
}

const decisionKey = (item: HandoffDecision) => item.decision.toLowerCase();

/** What this save replaces itself. A supersession carried over from the previous save is not a new one. */
function newlyReplaced(previous: HandoffProposalV1 | null, next: HandoffProposalV1): Set<string> {
  const carried = new Set((previous?.decisions ?? []).map((item) => `${decisionKey(item)}\n${item.supersedes?.toLowerCase()}`));
  return new Set(next.decisions.flatMap((item) =>
    item.supersedes && !carried.has(`${decisionKey(item)}\n${item.supersedes.toLowerCase()}`) ? [item.supersedes.toLowerCase()] : []
  ));
}

/**
 * What a save is checked against. A writer may not have seen a pin made while it worked, so leaving one
 * out is allowed and the pin keeps waiting. Replacing one takes the approval any approved decision needs.
 * A reported decision that made room for a pin may be left out too.
 */
function baselineWithPins(previous: HandoffProposalV1, pins: AwaitingPin[], next: HandoffProposalV1): HandoffProposalV1 {
  if (!pins.length) return previous;
  const replaced = newlyReplaced(previous, next);
  const named = pins.filter((pin) => replaced.has(pin.key));
  const namedKeys = new Set(named.map((pin) => pin.key));
  const kept = new Set([...withAwaitingPins(previous, pins).proposal.decisions, ...next.decisions].map(decisionKey));
  return {
    ...previous,
    decisions: [
      ...previous.decisions.filter((item) =>
        !namedKeys.has(decisionKey(item)) && (kept.has(decisionKey(item)) || replaced.has(decisionKey(item)))),
      ...named.map((pin) => pin.decision),
    ],
  };
}

/**
 * The rules the project owner wrote that this save leaves out. An agent may retire a rule an agent
 * reported; the owner's own goes only when they delete or exclude the note it came from. Every note in the
 * project is read, because a save need not cite the note a rule came from.
 */
async function droppedOwnerRules(
  ctx: MutationCtx, userId: string, projectId: Id<"objects">, previous: HandoffProposalV1, next: HandoffProposalV1
): Promise<string[]> {
  const kept = new Set(next.constraints.map(guidanceKey));
  const dropped = previous.constraints.filter((line) => !kept.has(guidanceKey(line)));
  const owned = new Set<string>();
  if (!dropped.length) return [];
  const captures = await ctx.db.query("objects").withIndex("by_projectId", (q) => q.eq("projectId", String(projectId))).collect();
  for (const capture of captures) {
    // A note pinned as a decision is carried, and protected, as a decision.
    if (!captureStandsInProject(capture, userId, projectId) || capture.pinnedAsDecision || mayBeAgentWritten(capture)) continue;
    const stated = new Set(captureGuidanceKeys(capture.content ?? capture.name ?? ""));
    for (const line of dropped) if (stated.has(guidanceKey(line))) owned.add(line);
  }
  return [...owned];
}

/** A pin stops waiting once a save states it as approved or replaces it. */
async function settlePins(
  ctx: MutationCtx, userId: string, projectId: Id<"objects">, pins: AwaitingPin[], previous: HandoffProposalV1 | null, saved: HandoffProposalV1
): Promise<void> {
  const replaced = newlyReplaced(previous, saved);
  const approved = saved.decisions.filter((item) => item.status === "approved");
  const settled = new Set([...replaced, ...approved.map(decisionKey)]);
  for (const pin of pins) {
    if (settled.has(pin.key)) await ctx.db.patch(pin.captureId, { pinAwaitingSave: false });
  }
  // Also cover pins from before the waiting marker and approvals with normalized
  // punctuation or spacing. Other notes merely cited alongside them stay available.
  for (const proposal of [previous, saved]) {
    if (!proposal) continue;
    const relevant = proposal === saved ? approved : proposal.decisions.filter((item) =>
      item.status === "approved" && replaced.has(decisionKey(item)));
    for (const source of proposal.sources) {
      if (source.kind !== "capture" || !source.sourceId) continue;
      const cited = relevant.filter((item) => item.sourceRefs?.includes(source.ref));
      if (!cited.length) continue;
      const capture = await ctx.db.get(source.sourceId as Id<"objects">);
      if (!captureStandsInProject(capture, userId, projectId) || !capture.pinnedAsDecision || capture.pinAwaitingSave === false) continue;
      if (cited.some((item) => saysTheSame(item.decision, capture.content ?? capture.name ?? ""))) {
        await ctx.db.patch(capture._id, { pinAwaitingSave: false });
      }
    }
  }
}

async function validateProposalSources(
  ctx: MutationCtx,
  userId: string,
  projectId: Id<"objects">,
  proposal: HandoffProposalV1
): Promise<{ error?: string; pinnedWords: Map<string, string>; settled?: Set<string> }> {
  const pinnedWords = new Map<string, string>();
  const settled = new Set<string>();
  for (const source of proposal.sources) {
    if (source.kind === "capture") {
      let capture;
      try { capture = await ctx.db.get(source.sourceId as Id<"objects">); } catch { capture = null; }
      if (!captureStandsInProject(capture, userId, projectId)) {
        return { error: `Capture source is unavailable in this project: ${source.ref}`, pinnedWords };
      }
      if (capture.pinnedAsDecision) {
        pinnedWords.set(source.ref, capture.content ?? capture.name ?? "");
        // The pin stays intact for historical backfill. Re-pinning sets pinAwaitingSave to true.
        if (capture.pinAwaitingSave === false || (capture.pinAwaitingSave !== true && capture.source === "hypher-approval")) {
          settled.add(source.ref);
        }
      }
    } else if (source.kind === "agent_event") {
      let event;
      try { event = await ctx.db.get(source.sourceId as Id<"agentEvents">); } catch { event = null; }
      if (!event || event.userId !== userId || event.projectId !== projectId || event.status === "dismissed") {
        return { error: `Agent event source is unavailable in this project: ${source.ref}`, pinnedWords };
      }
    }
  }
  return { pinnedWords, settled };
}

function invalidId(error: unknown): Wire | null {
  const message = error instanceof Error ? error.message : String(error);
  if (
    message.includes("Expected ID")
    || message.includes("ArgumentValidationError")
    || message.includes("does not match validator")
  ) {
    return { ok: false, status: 400, code: "invalid", error: "Invalid project id" };
  }
  return null;
}

type LoadedHead =
  | { kind: "none" }
  | { kind: "head"; handoffId: Id<"handoffs">; head: StructuredHandoffHead; submitted?: unknown }
  | { kind: "unreadable"; revision: number; error: string };

async function loadHead(
  ctx: MutationCtx,
  userId: string,
  projectId: Id<"objects">
): Promise<LoadedHead> {
  const row = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .first();
  // Read leniently. A head that is still unreadable is not "no handoff": resume says so, and a save
  // does not write revision 1 over it.
  const outcome = headFromRow(String(projectId), row);
  if (outcome.kind === "head" && row) return { kind: "head", handoffId: row._id, head: outcome.head, submitted: row.submitted };
  if (outcome.kind === "unreadable") return outcome;
  return { kind: "none" };
}

/** The answer when the newest stored revision cannot be read. Nothing was written. */
function unreadableHead(found: Extract<LoadedHead, { kind: "unreadable" }>, effect: string): Wire {
  return {
    ok: false,
    status: 409,
    code: "unreadable-head",
    error: `Unreadable head: the stored handoff (revision ${found.revision}) cannot be read (${found.error}). ${effect}`,
    headRevision: found.revision,
  };
}

/**
 * The project's ledger row, to learn its mode. If it cannot be read the answer is `undefined` and the
 * call goes on as it did before the ledger existed, as the shadow follow-up scheduler does: a ledger
 * that cannot be reached must not stop a project that never asked for it. (A project in mode `on`
 * whose row cannot be read would be served that way too; Convex fails a whole mutation, not one read,
 * so that is not a state it reaches.)
 */
async function readLedgerRow(
  ctx: QueryCtx | MutationCtx,
  userId: string,
  projectId: Id<"objects">
): Promise<{ row: Awaited<ReturnType<typeof loadLedgerRow>> } | undefined> {
  try {
    return { row: await loadLedgerRow(ctx, userId, projectId) };
  } catch (error) {
    console.error("The ledger row could not be read; the call goes on without the ledger.", error instanceof Error ? error.message : String(error));
    return undefined;
  }
}

/**
 * What the MCP layer records for an agent that resumed without naming itself
 * (parseHandoffResumeArgs in src/lib/mcpTools.ts).
 */
const UNNAMED_DESTINATION = "agent";

/**
 * The revision last handed to this agent for this project: its newest
 * receipt. An agent that resumed without a name has no receipt of its own, so
 * the newest unnamed receipt stands in. A receipt in the agent's own name
 * always wins, and a stale base is still refused by the caller. A branch made after the resume has no
 * receipt and nothing saved that a newer save could lose, so what was read on any branch stands.
 */
async function lastHandedRevision(
  ctx: MutationCtx,
  userId: string,
  projectId: Id<"objects">,
  destination: string,
  branch: string
): Promise<number | null> {
  const receipts = await ctx.db
    .query("handoffDeliveries")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .collect();
  // Two sessions of one agent share a name. A load that is known to be on another branch was the other session's.
  const read = receipts.filter((row) => row.result === "prepared" || row.result === "acknowledged");
  const newestIn = (rows: typeof read) => {
    const newestFor = (name: string) => rows.filter((row) => row.destination === name).sort((a, b) => b.createdAt - a.createdAt)[0];
    return newestFor(destination) ?? newestFor(UNNAMED_DESTINATION);
  };
  const here = newestIn(read.filter((row) => !row.branch || row.branch === branch));
  if (here) return here.revision;
  const saved = await ctx.db
    .query("workstreams")
    .withIndex("by_user_project_branch", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("branch", branch))
    .first();
  return saved ? null : newestIn(read)?.revision ?? null;
}

/**
 * The decisions one save put on the ledger that nobody has approved yet, for the approval link. Only
 * while the mode is `on`: a ledger in `shadow`, or switched back to `off`, keeps its items, but the
 * link would open nothing.
 */
async function decisionsAwaitingApproval(
  ctx: QueryCtx | MutationCtx,
  input: { userId: string; projectId: Id<"objects">; revision: number }
): Promise<{ awaitingApproval?: string[] }> {
  const ledger = await readLedgerRow(ctx, input.userId, input.projectId);
  if (!ledger?.row || ledgerModeOf(ledger.row) !== "on") return {};
  const items = await ctx.db
    .query("ledgerItems")
    .withIndex("by_user_project_seq", (q) => q.eq("userId", input.userId).eq("projectId", input.projectId))
    .collect();
  const ids = items
    .filter((item) => item.kind === "decision" && item.revision === input.revision && item.status !== "approved" && item.status !== "retired")
    .map((item) => item.displayId);
  return ids.length ? { awaitingApproval: ids } : {};
}

/**
 * A v1 save in a project whose ledger mode is `on` (M2 slice 4b). The checks a v1 save always makes
 * (sources, decision transition, idempotency) are made against the view the caller was shown. Then the
 * ledger takes the save in this transaction: the snapshot is diffed into ops against that view, rebased
 * onto the ledger, folded, and the new `handoffs` row holds the ledger's window of the writer's branch.
 *
 * - A save based on an older revision than the head is accepted when it merges cleanly, and is the same
 *   `stale-revision` 409 as today when it touches what newer revisions changed. A base the project has
 *   no readable row for (revision 0, or one above the head) is a stale 409 as it always was.
 * - The ledger is the truth. If it cannot take the save, the answer says so and nothing is written. The
 *   save never falls back to a plain v1 write around it.
 * - Everything is planned before the first write, and the writes are not caught: a throw while writing
 *   rolls the whole mutation back, and there is no half a save.
 */
async function commitThroughLedger(
  ctx: MutationCtx,
  input: {
    args: { userId: string; projectId: Id<"objects">; source: string; title: string; body: string; repo?: string; now: number };
    project: Doc<"objects">;
    proposal: HandoffProposalV1;
    ledger: NonNullable<Awaited<ReturnType<typeof loadLedgerRow>>>;
    loaded: Extract<LoadedHead, { kind: "head" }> | null;
    expectedBaseRevision: number;
    idempotencyKey: string;
    existingKeyRevision: number | null;
    fingerprint: string;
    sealFingerprint?: string;
  }
): Promise<Wire> {
  const { args, proposal, loaded, expectedBaseRevision } = input;
  const headRevision = loaded?.head.revision ?? 0;
  const writer = { source: args.source, branch: proposal.repo.branch, snapshot: proposal };

  // The view the caller was shown: the saved row at the revision it names.
  let shown: HandoffProposalV1 | null = null;
  let merges = false;
  if (loaded && expectedBaseRevision === headRevision) {
    shown = shownView({ sourceAgent: loaded.head.source, submitted: loaded.submitted }, loaded.head.proposal, writer);
  } else if (loaded && expectedBaseRevision >= 1 && expectedBaseRevision < headRevision) {
    const row = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project_revision", (q) =>
        q.eq("userId", args.userId).eq("projectId", args.projectId).eq("revision", expectedBaseRevision)
      )
      .first();
    const read = headFromRow(String(args.projectId), row);
    if (row && read.kind === "head") {
      shown = shownView(row, read.head.proposal, writer);
      merges = true;
    }
  }

  const sources = await validateProposalSources(ctx, args.userId, args.projectId, proposal);
  if (sources.error) return { ok: false, status: 400, code: "invalid", error: sources.error };
  const start = await ledgerStartFor(ctx, args.userId, input.project, input.ledger);
  const transitionError = validateDecisionTransition(
    withReplacedNotes(decisionBaseline(shown ?? loaded?.head.proposal), start, proposal), proposal, sources.pinnedWords
  );
  if (transitionError) return { ok: false, status: 400, code: "invalid", error: transitionError };
  // Key reuse and the head are decided as for any v1 save. A save that merges is not stale to this check.
  const planned = commitStructuredHandoff({
    projectId: String(args.projectId),
    headRevision,
    existingKeyRevision: input.existingKeyRevision,
    expectedBaseRevision: merges ? headRevision : expectedBaseRevision,
    idempotencyKey: input.idempotencyKey,
    proposal,
    source: args.source,
    savedAt: args.now,
  });
  const matched = { matchedProjectId: String(args.projectId), matchedProjectName: input.project.name ?? "Project" };
  if (!planned.ok) {
    return withoutEmpty({
      ok: false, status: planned.status, code: planned.code, error: planned.error,
      headRevision: planned.headRevision, revision: planned.revision, ...matched,
    });
  }

  const onLedger = await planV1Commit(ctx, {
    userId: args.userId,
    projectId: args.projectId,
    ledger: input.ledger,
    start,
    headRevision,
    baseRevision: expectedBaseRevision,
    shown,
    snapshot: proposal,
    source: args.source,
    now: args.now,
  });
  if (onLedger.kind === "refused") {
    return withoutEmpty({ ok: false, status: onLedger.status, code: onLedger.code, error: onLedger.error, headRevision: onLedger.headRevision, ...matched });
  }

  const handoffId = await ctx.db.insert("handoffs", windowRowDoc({
    userId: args.userId,
    projectId: args.projectId,
    now: args.now,
    window: onLedger.window,
    source: args.source,
    agentSave: true, // A v1 snapshot is a save even when the diff has no ops.
    revision: planned.head.revision,
    idempotencyKey: planned.head.idempotencyKey,
    requestFingerprint: input.fingerprint,
    ...(input.sealFingerprint ? { sealFingerprint: input.sealFingerprint } : {}),
    submitted: proposal,
  }));
  const eventId = await ctx.db.insert("agentEvents", {
    userId: args.userId,
    projectId: args.projectId,
    source: args.source,
    kind: "handoff",
    title: args.title,
    body: args.body,
    suggestedActions: [proposal.nextAction],
    branch: proposal.repo.branch,
    commitSha: proposal.repo.commit,
    status: "reviewed",
    createdAt: args.now,
    reviewedAt: args.now,
    ...storedRepo(args.repo),
  });
  await ctx.db.patch(handoffId, { eventId });
  await applyPlan(ctx, onLedger.plan);
  return {
    ...await decisionsAwaitingApproval(ctx, { userId: args.userId, projectId: args.projectId, revision: planned.head.revision }),
    ok: true,
    status: 200,
    code: "saved",
    eventId: String(eventId),
    handoffId: String(handoffId),
    ...matched,
    needsReview: false,
    revision: planned.head.revision,
    headRevision: planned.head.revision,
    transfersCode: false,
    checksOut: false,
  };
}

export const commitForUser = internalMutation({
  args: {
    userId: v.string(),
    projectId: v.id("objects"),
    /** Omitted by zero-argument saves: the caller's last handed revision is used. */
    expectedBaseRevision: v.optional(v.number()),
    /** Omitted by zero-argument saves: a hash of the base revision and the request. */
    idempotencyKey: v.optional(v.string()),
    proposal: handoffProposalValidator,
    source: v.string(),
    title: v.string(),
    body: v.string(),
    repo: v.optional(v.string()),
    allowHookEvidence: v.optional(v.boolean()),
    sealFingerprint: v.optional(v.string()),
    now: v.number(),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => {
    const project = await ctx.db.get(args.projectId);
    if (!project || project.userId !== args.userId || project.kind !== "project") {
      return { ok: false, status: 400, code: "wrong-project", error: "project-not-found" };
    }
    const parsed = parseHandoffProposal(args.proposal);
    if (!parsed.ok) {
      return { ok: false, status: 400, code: "invalid", error: parsed.error };
    }
    // The title and body are stored beside the handoff and shown to later sessions too, so they get the same scan.
    const loose = findSecretInValue({ title: args.title, body: args.body });
    if (loose) {
      return { ok: false, status: 400, code: "invalid", error: `${loose.field} looks like ${loose.shape}. Remove it; Hypher never stores secrets.` };
    }
    if (!sameLinkedRepo(project.githubRepo, parsed.value.repo.repository)
      || (args.repo && !sameLinkedRepo(project.githubRepo, args.repo))) {
      return { ok: false, status: 400, code: "wrong-project", error: "Handoff repository does not match the linked project." };
    }
    // Reject before provenance downgrade. A legacy checkpoint cannot authorize a now-disallowed command.
    if (parsed.value.evidence?.some((item) => item.capturedBy === "hook" && !isCheckCommand(item.command))) {
      return { ok: false, status: 400, code: "invalid", error: "Hook evidence must use an allowlisted check command." };
    }
    const verifiedEvidence = await verifyProposalHookEvidence(ctx, {
      userId: args.userId,
      projectId: args.projectId,
      branch: parsed.value.repo.branch,
      evidence: parsed.value.evidence,
      allowHookEvidence: args.allowHookEvidence === true,
    });
    const verifiedProposal: HandoffProposalV1 = verifiedEvidence !== undefined
      ? { ...parsed.value, evidence: verifiedEvidence }
      : parsed.value;
    const found = await loadHead(ctx, args.userId, args.projectId);
    if (found.kind === "unreadable") {
      return unreadableHead(found, "Nothing was saved, so nothing is written over it. The builder needs to look at this project's stored handoff.");
    }
    const loaded = found.kind === "head" ? found : null;
    const base = baseRevisionForSave({
      expectedBaseRevision: args.expectedBaseRevision,
      headRevision: loaded?.head.revision ?? 0,
      lastHandedRevision: args.expectedBaseRevision === undefined
        ? await lastHandedRevision(ctx, args.userId, args.projectId, args.source, parsed.value.repo.branch)
        : null,
    });
    if (!base.ok) {
      return { ok: false, status: 409, code: "stale-revision", error: base.error, headRevision: loaded?.head.revision ?? 0 };
    }
    const expectedBaseRevision = base.value;
    const request = { proposal: verifiedProposal, source: args.source, title: args.title, body: args.body, ...storedRepo(args.repo) };
    const idempotencyKey = args.idempotencyKey?.trim() || defaultIdempotencyKey(expectedBaseRevision, request);
    const fingerprint = requestFingerprint({ ...request, expectedBaseRevision });
    const existing = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project_idempotency", (q) =>
        q.eq("userId", args.userId).eq("projectId", args.projectId).eq("idempotencyKey", idempotencyKey)
      )
      .first();
    // The same seal sent twice at once: the two builds differ only in when they were stamped.
    const sameSeal = Boolean(args.sealFingerprint) && existing?.sealFingerprint === args.sealFingerprint;
    if ((existing?.requestFingerprint === fingerprint || sameSeal) && typeof existing?.revision === "number") {
      return withoutEmpty({
        ...await decisionsAwaitingApproval(ctx, { userId: args.userId, projectId: args.projectId, revision: existing.revision }),
        ok: true, status: 200, code: "already-saved",
        handoffId: String(existing._id), eventId: existing.eventId ? String(existing.eventId) : undefined,
        revision: existing.revision, headRevision: loaded?.head.revision ?? existing.revision,
        matchedProjectId: String(args.projectId), matchedProjectName: project.name ?? "Project",
        needsReview: false, transfersCode: false, checksOut: false,
      });
    }
    // The project's mode decides how the rest of the save goes. `on`: the ledger takes it (below).
    // `off` and `shadow`: as it always was, and the row read here is handed to the follow-up scheduler.
    let ledger = await readLedgerRow(ctx, args.userId, args.projectId);
    // A project's first save, with no ledger row: it starts on the ledger when this deployment says new
    // projects do. A project that already has a saved handoff is never switched here; its history would
    // have to be folded and compared first, which is the owner's step (shadow, then setMode).
    if (ledger && !ledger.row && !loaded && newProjectsStartOnLedger()) {
      await ctx.db.insert("projectLedger", emptyLedgerRow({ userId: args.userId, projectId: args.projectId, mode: "on", now: args.now }));
      ledger = await readLedgerRow(ctx, args.userId, args.projectId);
    }
    if (ledger?.row && ledgerModeOf(ledger.row) === "on") {
      return await commitThroughLedger(ctx, {
        args, project, proposal: verifiedProposal, ledger: ledger.row, loaded,
        expectedBaseRevision, fingerprint,
        ...(args.sealFingerprint ? { sealFingerprint: args.sealFingerprint } : {}),
        idempotencyKey, existingKeyRevision: typeof existing?.revision === "number" ? existing.revision : null,
      });
    }
    const sources = await validateProposalSources(ctx, args.userId, args.projectId, verifiedProposal);
    if (sources.error) return { ok: false, status: 400, code: "invalid", error: sources.error };
    const pins = await awaitingPins(ctx, args.userId, args.projectId);
    const previous = loaded && baselineWithPins(
      await currentCaptureView(ctx, args.userId, args.projectId, loaded.head.proposal), pins, verifiedProposal
    );
    const transitionError = validateDecisionTransition(decisionBaseline(previous), verifiedProposal, sources.pinnedWords, sources.settled);
    if (transitionError) return { ok: false, status: 400, code: "invalid", error: transitionError };
    const ownerRules = previous ? await droppedOwnerRules(ctx, args.userId, args.projectId, previous, verifiedProposal) : [];
    if (ownerRules.length) {
      return { ok: false, status: 400, code: "invalid", error: `The project owner wrote these rules, so a save cannot remove them: ${ownerRules.map((rule) => `"${rule}"`).join(", ")}. Keep them word for word, or ask the owner to delete them in Hypher.` };
    }
    const planned = commitStructuredHandoff({
      projectId: String(args.projectId),
      headRevision: loaded?.head.revision ?? 0,
      existingKeyRevision: typeof existing?.revision === "number" ? existing.revision : null,
      expectedBaseRevision,
      idempotencyKey,
      proposal: verifiedProposal,
      source: args.source,
      savedAt: args.now,
    });
    if (!planned.ok) {
      return withoutEmpty({
        ok: false,
        status: planned.status,
        code: planned.code,
        error: planned.error,
        headRevision: planned.headRevision,
        revision: planned.revision,
        matchedProjectId: String(args.projectId),
        matchedProjectName: project.name ?? "Project",
      });
    }

    const handoffId = await ctx.db.insert("handoffs", {
      userId: args.userId,
      projectId: args.projectId,
      generatedAt: args.now,
      targetTool: targetToolForSource(args.source),
      packetContent: renderHandoffPacket(verifiedProposal),
      sourceCaptures: verifiedProposal.sources.map((item) => item.label ? `${item.label}: ${item.ref}` : item.ref),
      requestedTask: parsed.value.nextAction,
      status: "pending",
      schemaVersion: 1,
      revision: planned.head.revision,
      idempotencyKey: planned.head.idempotencyKey,
      requestFingerprint: fingerprint,
      ...(args.sealFingerprint ? { sealFingerprint: args.sealFingerprint } : {}),
      sourceAgent: args.source,
      proposal: storable(verifiedProposal),
    });
    const eventId = await ctx.db.insert("agentEvents", {
      userId: args.userId,
      projectId: args.projectId,
      source: args.source,
      kind: "handoff",
      title: args.title,
      body: args.body,
      suggestedActions: [parsed.value.nextAction],
      branch: parsed.value.repo.branch,
      commitSha: parsed.value.repo.commit,
      status: "reviewed",
      createdAt: args.now,
      reviewedAt: args.now,
      ...storedRepo(args.repo),
    });
    await ctx.db.patch(handoffId, { eventId });
    await settlePins(ctx, args.userId, args.projectId, pins, previous, verifiedProposal);
    // Shadow mode only: the ledger folds this save in a mutation of its own, after this one commits.
    await scheduleLedgerFollowUp(ctx, { userId: args.userId, projectId: args.projectId, revision: planned.head.revision }, ledger);
    return {
      ok: true,
      status: 200,
      code: "saved",
      eventId: String(eventId),
      handoffId: String(handoffId),
      matchedProjectId: String(args.projectId),
      matchedProjectName: project.name ?? "Project",
      needsReview: false,
      revision: planned.head.revision,
      headRevision: planned.head.revision,
      transfersCode: false,
      checksOut: false,
    };
  },
});

const COLD_START_MAX_SHORT = 280;
const COLD_START_MAX_GOAL = 600;
const COLD_START_MAX_ITEMS = 8;

/** The lists of a handoff that a person's web notes fill. */
type WrittenLists = Pick<HandoffProposalV1, "constraints" | "decisions" | "unverified" | "blockers">;

function clipColdStart(raw: string | undefined | null, max = COLD_START_MAX_SHORT): string {
  const clean = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!clean) return "";
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function uniqueColdStartList(items: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const text = clipColdStart(raw, COLD_START_MAX_SHORT);
    if (!text || findSecretInValue(text)) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/**
 * A note without what the ledger holds of it, in force or retired; null when that is all of it. Shown again, those
 * words would stand beside the person's own item, and stay when they retire it. The bridge takes a labelled or pinned
 * note whole, and only the rules of any other.
 */
function withoutHeld(capture: Doc<"objects">, held: string[]): Doc<"objects"> | null {
  const raw = capture.content ?? capture.name ?? "";
  const isHeld = (words: string) => held.some((text) => saysTheSame(text, words));
  if (isHeld(raw) || isHeld(raw.replace(/^(constraint|decision|blocker):\s*/i, ""))) return null;
  // A pin approves the whole note, word for word.
  if (capture.pinnedAsDecision) return capture;
  const lines = splitSentences(raw);
  const left = lines.filter((line) => !expandConstraintLines([line]).every(isHeld));
  if (left.length === lines.length) return capture;
  return left.length ? { ...capture, content: left.join("\n") } : null;
}

/**
 * When a project has web captures or cold-start memory before its first structured agent handoff,
 * build a validated revision-0 proposal with an explicit unobserved Git baseline (never inventing
 * a branch, commit SHA, or approval). Returns null when the project has no pre-handoff context.
 *
 * `held` is given for a project on the ledger: the words of everything in it, which the proposal then leaves out.
 * `rest` is what a handoff has no room for, past the eighth of each list.
 */
async function loadColdStartMemoryProposal(
  ctx: Pick<QueryCtx, "db">,
  userId: string,
  project: Doc<"objects">,
  held?: string[]
): Promise<{ proposal: HandoffProposalV1; savedAt: number; rest: WrittenLists } | null> {
  const stored = await ctx.db
    .query("projectMemories")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", project._id))
    .first();
  if (!stored) return null;

  const projectIdStr = String(project._id);
  const projectObjects = await ctx.db
    .query("objects")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectIdStr))
    .collect();
  const captures = projectObjects.filter((doc) => doc.userId === userId && doc.kind !== "project");
  const standing = captures
    .filter((doc) =>
      captureStandsInProject(doc, userId, projectIdStr)
      && (!mayBeAgentWritten(doc) || (doc.source === API_CAPTURE_SOURCE && doc.pinnedAsDecision === true))
    )
    .sort((a, b) => (b.modifiedAt ?? b.createdAt ?? 0) - (a.modifiedAt ?? a.createdAt ?? 0));
  // A note from before the ledger began gives what the bridge takes from one written since. The memory is made of the rest.
  const taken: LedgerOp[] = [];
  const activeCaptures = !held ? standing : standing.flatMap((doc) => {
    const left = withoutHeld(doc, held);
    if (!left || left.pinnedAsDecision) return left ?? [];
    const ops = extractLedgerOpsForCapture({ ...left, id: String(left._id) });
    taken.push(...ops);
    return withoutHeld(left, ops.flatMap((op) => ("text" in op && op.text) || [])) ?? [];
  });

  // GitHub sync reports behind this mark, anew each time, and a model may have put a report in its own words. The ledger
  // would keep it once it is no longer true, so a project with reports gives only the blockers typed there.
  const [typed, reports] = (project.blockers ?? "").split("[GitHub]");
  const typedBlockers = held ? splitSentences(typed) : [];

  // The aggregate has no per-field provenance. Once any input is hidden or is in the ledger, even
  // its summary and suggested actions may quote that input. Rebuild without it.
  const savedAt = stored.lastUpdatedAt ?? stored.generatedAt ?? Date.now();
  const rebuild = stored.rebuildColdStart || Boolean(held?.length || taken.length) || captures.length !== activeCaptures.length;
  const seed = stored.coldStartSeed;
  if (rebuild && !activeCaptures.length && !taken.length && !typedBlockers.length && !seed?.goal && !seed?.nextAction) return null;
  const name = project.name ?? "Project";
  const memory = !rebuild ? stored : compileHeuristicMemory({
    projectName: name,
    ...(held ? { projectDescription: project.description } : {}),
    items: activeCaptures.map((cap) => ({ content: cap.content ?? cap.name ?? "" })),
    now: savedAt,
  });

  const stripPrefix = (raw: string | undefined | null, prefix: RegExp) => (raw ?? "").trim().replace(prefix, "");
  const explicitConstraintCaptures = activeCaptures
    .filter((cap) => (cap.source === "hypher-cold-start" || cap.source === "pulse-quick-capture") && cap.tags?.includes("constraint") && !cap.pinnedAsDecision)
    .map((cap) => cap.content ?? cap.name);
  // A memory holds a few lines of each kind and cuts the long ones. The ledger takes every line of the notes, found by
  // the same tests, and from the memory only what it adds to them.
  const lines = held ? activeCaptures.flatMap((cap) => splitSentences(cap.content ?? cap.name ?? "")) : [];
  const withMemory = (written: string[], remembered: string[] = []) => [
    ...written,
    ...remembered.filter((raw) => !written.some((line) => line.toLowerCase().startsWith(raw.replace(/\.+$/, "").toLowerCase()))),
  ];
  const constraints = uniqueColdStartList([
    ...explicitConstraintCaptures,
    ...taken.map((op) => (op.type === "constraint.add" ? op.text : null)),
    ...withMemory(expandConstraintLines(lines.filter(looksLikeConstraint)), memory.constraints).map((raw) => stripPrefix(raw, /^constraint:\s*/i)),
  ]);
  const blockers = uniqueColdStartList([
    ...taken.map((op) => (op.type === "blocker.add" ? op.text : null)),
    ...withMemory(typedBlockers, held && reports !== undefined ? [] : memory.blockers),
  ]);
  // The memory can hold a task with its label and without, and a line it made up where the notes say nothing.
  const madeUp = held ? [noTaskFound(name), noSummaryFound(name)] : [];
  const tasks = (memory.activeTasks ?? []).filter((raw) => !madeUp.includes(raw));
  const unverified = uniqueColdStartList(!held ? tasks : withMemory(
    lines.flatMap((line) => extractCurrentTask([line]) ?? (looksLikeTask(line) ? line : [])),
    tasks.map((raw) => extractCurrentTask([raw]) ?? raw),
  ));

  const decisions: HandoffDecision[] = [];
  const decisionKeys = new Set<string>();
  const sources: HandoffSource[] = [];
  const sourceRefsSeen = new Set<string>();

  for (const cap of activeCaptures) {
    if (cap.pinnedAsDecision !== true) continue;
    const text = clipColdStart(cap.content ?? cap.name, COLD_START_MAX_SHORT);
    if (!text || findSecretInValue(text)) continue;
    const key = text.toLowerCase();
    if (decisionKeys.has(key)) continue;
    decisionKeys.add(key);
    const capId = String(cap._id);
    decisions.push({
      decision: text,
      reason: "Recorded by builder in Hypher",
      status: "approved",
      sourceRefs: [capId],
    });
    if (!sourceRefsSeen.has(capId) && sources.length < COLD_START_MAX_ITEMS) {
      sourceRefsSeen.add(capId);
      sources.push({ ref: capId, kind: "capture", sourceId: capId });
    }
  }

  // A pin approves the whole note, so its sentences are no decisions of their own.
  if (held) for (const item of decisions) for (const line of splitSentences(item.decision)) decisionKeys.add(line.toLowerCase());

  for (const raw of [
    ...taken.flatMap((op) => (op.type === "decision.add" ? op.text : [])),
    ...withMemory(lines.filter(looksLikeProductDecision), memory.importantDecisions),
  ]) {
    const text = clipColdStart(stripPrefix(raw, /^decision:\s*/i), COLD_START_MAX_SHORT);
    if (!text || findSecretInValue(text)) continue;
    const key = text.toLowerCase();
    if (decisionKeys.has(key)) continue;
    decisionKeys.add(key);
    decisions.push({
      decision: text,
      reason: "Captured in Hypher project memory",
      status: "reported",
    });
  }
  const cut = <T>(list: T[]): T[] => list.splice(COLD_START_MAX_ITEMS);
  const rest: WrittenLists = { constraints: cut(constraints), decisions: cut(decisions), unverified: cut(unverified), blockers: cut(blockers) };

  const rawGoal = clipColdStart(seed?.goal ?? memory.currentGoal, COLD_START_MAX_GOAL)
    || clipColdStart(memory.currentDirection, COLD_START_MAX_GOAL)
    || (!isSkeletonSummary(memory.summary) ? clipColdStart(memory.summary, COLD_START_MAX_GOAL) : "");
  const goal = rawGoal && !madeUp.includes(rawGoal) && !findSecretInValue(rawGoal) ? rawGoal : "";

  const activeNext = (memory.nextActions ?? []).find((action) => action.status !== "dismissed" && action.title?.trim());
  const rawNext = clipColdStart(seed?.nextAction ?? activeNext?.title, COLD_START_MAX_SHORT);
  const nextAction = rawNext && !madeUp.includes(rawNext) && !findSecretInValue(rawNext) ? rawNext : "";

  const hasBuilderContext =
    constraints.length > 0
    || decisions.length > 0
    || blockers.length > 0
    || unverified.length > 0
    || Boolean(goal)
    || Boolean(nextAction);
  if (!hasBuilderContext) return null;

  // Leave room for the first session without displacing any cited approval.
  // Only keep additional captures that can affect currentCaptureView. Filling
  // spare slots with unrelated notes can block a later session's decision.
  const guidance = new Set([
    ...constraints, ...blockers, ...unverified, goal, nextAction,
    ...decisions.map(item => item.decision),
  ].filter(Boolean).map(guidanceKey));
  for (const cap of activeCaptures) {
    if (sources.length >= COLD_START_MAX_ITEMS - 1) break;
    const ref = String(cap._id);
    if (sourceRefsSeen.has(ref)) continue;
    const raw = cap.content ?? cap.name ?? "";
    if (!raw || !captureGuidanceKeys(raw).some(key => guidance.has(key))) continue;
    if (findSecretInValue(clipColdStart(raw))) continue;
    sources.push({ ref, kind: "capture", sourceId: ref });
  }
  if (sources.length === 0) {
    sources.push({ ref: "hypher-web-memory", label: "Hypher project memory", kind: "agent_report" });
  }

  const proposalDecisions: HandoffDecision[] = decisions.length > 0
    ? decisions
    : [emptyDecision];

  const parsed = parseHandoffProposal({
    schemaVersion: 1,
    goal: goal || NO_GOAL_YET,
    constraints,
    decisions: proposalDecisions,
    completed: [],
    unverified,
    blockers,
    nextAction: nextAction || NO_NEXT_ACTION_YET,
    sources,
    repo: {
      ...(project.githubRepo ? { repository: project.githubRepo } : {}),
      branch: UNOBSERVED_GIT_REF,
      commit: UNOBSERVED_GIT_REF,
      dirty: false,
    },
  });
  if (!parsed.ok) return null;
  return {
    proposal: parsed.value,
    savedAt,
    rest,
  };
}

/** The words of every rule and decision in the ledger, retired ones too. */
async function wordsInLedger(ctx: Pick<QueryCtx, "db">, userId: string, projectId: Id<"objects">): Promise<string[]> {
  const items = await ctx.db.query("ledgerItems").withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId)).collect();
  return items.map((item) => item.text);
}

/**
 * What the first agent in a project finds, when its save goes to the decision ledger: new projects start on it, or
 * it is on already. Null once an agent has saved, and for every other project. A rule or a pin of the person's can
 * begin the ledger, and holds only itself, so the rest of what they wrote still comes from their web notes, all of it.
 */
export async function ledgerStartFor(
  ctx: Pick<QueryCtx, "db">,
  userId: string,
  project: Doc<"objects">,
  ledger: Doc<"projectLedger"> | null
): Promise<LedgerStart | null> {
  if (ledger ? ledgerModeOf(ledger) !== "on" : !newProjectsStartOnLedger()) return null;
  const saved = ctx.db.query("handoffs").withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", project._id).gt("revision", 0));
  for await (const row of saved) if (row.sourceAgent !== "human") return null;
  const written = await loadColdStartMemoryProposal(ctx, userId, project, ledger ? await wordsInLedger(ctx, userId, project._id) : []);
  if (!written) return { notes: null };
  const { proposal, savedAt, rest } = written;
  const pins = rest.decisions.flatMap((item) => item.sourceRefs ?? []);
  // Oldest first: the ledger numbers them in this order, and a note shows the newest number first.
  const all = <K extends keyof WrittenLists>(list: K) => [...proposal[list], ...rest[list]].reverse() as WrittenLists[K];
  return {
    notes: {
      savedAt,
      proposal: {
        ...proposal,
        constraints: all("constraints"),
        decisions: all("decisions"),
        unverified: all("unverified"),
        blockers: all("blockers"),
        sources: [...proposal.sources, ...pins.map((id): HandoffSource => ({ ref: id, kind: "capture", sourceId: id }))],
      },
    },
  };
}

export const deliverForUser = internalMutation({
  args: {
    userId: v.string(),
    ...resumeArgs,
    now: v.number(),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => {
    const project = await ctx.db.get(args.projectId);
    if (!project || project.userId !== args.userId || project.kind !== "project") {
      return { ok: false, status: 400, code: "wrong-project", error: "project-not-found" };
    }
    if (args.destinationProjectId !== args.projectId) {
      return {
        ok: false,
        status: 400,
        code: "wrong-project",
        error: "Destination project does not match the handoff project.",
      };
    }
    if (!sameLinkedRepo(project.githubRepo, args.currentRepo.repository)) {
      return { ok: false, status: 400, code: "wrong-project", error: "Destination repository does not match the linked project." };
    }
    const found = await loadHead(ctx, args.userId, args.projectId);
    if (found.kind === "unreadable") {
      return unreadableHead(found, "No receipt was recorded. The builder needs to look at this project's stored handoff.");
    }
    const loaded = found.kind === "head" ? found : null;
    // In mode `on` the ledger is the truth, so what is served is its window of the caller's branch, not
    // the newest saved row (which is the window of whoever saved last). A failed-delivery report serves
    // nothing new and does not read the ledger. If the ledger cannot be read the answer says so, with
    // no receipt, and the stored row is not served in its place.
    let head = loaded?.head ?? null;
    let ledgerView: Extract<V1ResumePlan, { kind: "served" }> | undefined;
    let start: LedgerStart | null = null;
    let unshown: string[] = [];
    // Only a genuine Git tree hash (`tree:<40|64 hex>`) can match check evidence; never substitute a commit SHA.
    const treeMatch = /^tree:([0-9a-f]{40}|[0-9a-f]{64})$/i.exec(args.currentRepo.dirtyFingerprint?.trim() ?? "");
    const currentTree = treeMatch ? treeMatch[1].toLowerCase() : undefined;
    let checkpoint:
      | {
          capturedAt: number;
          source: string;
          event: string;
          branch: string;
          commit: string;
          changedFiles: string[];
          evidence?: HandoffProposalV1["evidence"];
        }
      | undefined;
    if (args.result === "prepared") {
      const ledger = await readLedgerRow(ctx, args.userId, args.projectId);
      if (ledger) start = await ledgerStartFor(ctx, args.userId, project, ledger.row);
      if (ledger && (start || (loaded && ledgerModeOf(ledger.row) === "on"))) {
        const served = await planV1Resume(ctx, {
          userId: args.userId,
          projectId: args.projectId,
          ledger: ledger.row,
          start,
          head: loaded?.head ?? {
            revision: 0,
            proposal: { repo: { ...(project.githubRepo ? { repository: project.githubRepo } : {}), branch: UNOBSERVED_GIT_REF, commit: UNOBSERVED_GIT_REF, dirty: false } },
          },
          branch: args.currentRepo.branch,
          agent: args.destination,
          now: args.now,
          currentTree,
        });
        if (served.kind === "refused") {
          return { ok: false, status: served.status, code: served.code, error: served.error, headRevision: served.headRevision };
        }
        if (loaded) head = { ...loaded.head, proposal: served.window };
        ledgerView = served;
      } else if (loaded) {
        const view = await currentCaptureView(ctx, args.userId, args.projectId, loaded.head.proposal);
        const withPins = withAwaitingPins(view, await awaitingPins(ctx, args.userId, args.projectId));
        head = { ...loaded.head, proposal: withPins.proposal };
        unshown = withPins.unshown;
      }
      const latestCp = await ctx.db
        .query("handoffCheckpoints")
        .withIndex("by_user_project_branch", (q) =>
          q.eq("userId", args.userId).eq("projectId", args.projectId).eq("branch", args.currentRepo.branch)
        )
        .first();
      if (latestCp && !ledgerView?.branchClosed) {
        // Compare against the last save on this branch (not another branch's later save).
        let branchSave: BranchSave | null = null;
        if (ledgerView && head) {
          // A branch can already have a decision-only save while it still borrows another branch's goal.
          branchSave = head.proposal.repo.branch === args.currentRepo.branch ? ledgerView.branchSave
            : await lastAgentSave(ctx, args.userId, args.projectId, args.currentRepo.branch, head.revision);
        } else if (loaded) {
          if (loaded.head.proposal.repo.branch === args.currentRepo.branch) {
            branchSave = { at: loaded.head.savedAt };
          } else {
            const history = await ctx.db
              .query("handoffs")
              .withIndex("by_user_project_revision", (q) =>
                q.eq("userId", args.userId).eq("projectId", args.projectId)
              )
              .order("desc")
              .collect();
            const branchRow = history.find(
              (row) => row.schemaVersion === 1 && row.proposal?.repo?.branch === args.currentRepo.branch
            );
            if (typeof branchRow?.generatedAt === "number") branchSave = { at: branchRow.generatedAt };
          }
        }
        if (checkpointAfterSave(latestCp, branchSave)) {
          checkpoint = {
            capturedAt: latestCp.capturedAt,
            source: latestCp.source,
            event: latestCp.event,
            branch: latestCp.branch,
            commit: latestCp.commit,
            changedFiles: latestCp.changedFiles,
            ...(latestCp.evidence?.length ? { evidence: latestCp.evidence } : {}),
          };
        }
      }
    }
    if (!loaded && args.result === "prepared") {
      const coldStart = start ? null : await loadColdStartMemoryProposal(ctx, args.userId, project);
      const written = start?.notes ?? coldStart;
      const proposal = ledgerView?.window ?? coldStart?.proposal;
      const unshownPins = (coldStart?.rest.decisions ?? []).filter((item) => item.status === "approved").map((item) => item.decision);
      if (proposal) {
        const comparison = compareRepoSnapshot(proposal.repo, args.currentRepo);
        return withoutEmpty({
          ok: true,
          status: 200,
          code: "prepared",
          matchedProjectId: String(args.projectId),
          matchedProjectName: project.name ?? "Project",
          revision: 0,
          destination: args.destination,
          ...(written ? { sourceAgent: "human", savedAt: written.savedAt } : {}),
          proposal,
          ledgerNote: ledgerView?.note,
          ...(unshownPins.length ? { unshownDecisions: unshownPins } : {}),
          repoSnapshot: proposal.repo,
          repoMatch: comparison.match,
          warning: comparison.warning,
          transfersCode: false,
          checksOut: false,
          ...(checkpoint ? { checkpoint } : {}),
          ...(currentTree ? { currentTree } : {}),
        });
      }
    }
    const planned = planHandoffDelivery({
      handoffProjectId: String(args.projectId),
      head,
      destinationProjectId: String(args.destinationProjectId),
      destination: args.destination,
      currentRepo: args.currentRepo,
      result: args.result,
      reason: args.reason,
      createdAt: args.now,
    });
    if (!planned.receipt || !loaded) {
      return withoutEmpty({
        ok: false,
        status: planned.ok ? 400 : planned.status,
        code: planned.ok ? "invalid" : planned.code,
        error: planned.ok ? "Handoff delivery failed." : planned.error,
        ...(checkpoint ? {
          matchedProjectId: String(args.projectId),
          matchedProjectName: project.name ?? "Project",
          checkpoint,
          currentTree,
        } : {}),
      });
    }
    const receiptId = await ctx.db.insert("handoffDeliveries", {
      userId: args.userId,
      projectId: args.projectId,
      handoffId: loaded.handoffId,
      revision: planned.receipt.revision,
      destination: planned.receipt.destination,
      result: planned.receipt.result,
      createdAt: args.now,
      // Only where the note reads it back, so every other project stores the row it always did. Other agents
      // are shown both names, so neither may hold a secret; without a branch the note skips the row.
      ...(ledgerView && !findSecretInValue({ branch: args.currentRepo.branch, destination: args.destination }) ? { branch: args.currentRepo.branch } : {}),
      ...(planned.receipt.reason ? { reason: planned.receipt.reason } : {}),
      ...(planned.receipt.repoWarning ? { repoWarning: planned.receipt.repoWarning } : {}),
    });
    return withoutEmpty({
      ok: planned.ok,
      status: planned.status,
      code: planned.code,
      error: planned.ok ? undefined : planned.error,
      handoffId: String(loaded.handoffId),
      matchedProjectId: String(args.projectId),
      matchedProjectName: project.name ?? "Project",
      revision: loaded.head.revision,
      preservedRevision: planned.ok ? undefined : planned.preservedRevision,
      repoMatch: planned.repoMatch,
      warning: planned.warning,
      transfersCode: false,
      checksOut: false,
      proposal: planned.proposal && storable(planned.proposal),
      repoSnapshot: planned.repoSnapshot,
      destination: planned.receipt.destination,
      receiptId: String(receiptId),
      savedAt: ledgerView ? ledgerView.branchSave?.at : loaded.head.savedAt,
      sourceAgent: ledgerView ? ledgerView.branchSave?.agent : loaded.head.source,
      // Only a project in mode `on` has one; the key is dropped when it is undefined, so every other answer is as it was.
      ledgerNote: planned.ok ? ledgerView?.note : undefined,
      checkpoint: planned.ok ? checkpoint : undefined,
      currentTree: planned.ok ? currentTree : undefined,
      unshownDecisions: planned.ok && unshown.length ? unshown : undefined,
    });
  },
});

export const acknowledgeForUser = internalMutation({
  args: {
    userId: v.string(),
    projectId: v.id("objects"),
    receiptId: v.id("handoffDeliveries"),
    revision: v.number(),
    destination: v.string(),
    now: v.number(),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => {
    const project = await ctx.db.get(args.projectId);
    if (!project || project.userId !== args.userId || project.kind !== "project") {
      return { ok: false, status: 400, code: "wrong-project", error: "project-not-found" };
    }
    const receipt = await ctx.db.get(args.receiptId);
    if (!receipt || receipt.userId !== args.userId || receipt.projectId !== args.projectId
      || receipt.revision !== args.revision || receipt.destination !== args.destination) {
      return { ok: false, status: 400, code: "invalid", error: "Receipt does not match this handoff." };
    }
    if (receipt.result === "acknowledged") {
      return { ok: true, status: 200, code: "already-acknowledged", revision: receipt.revision,
        receiptId: String(receipt._id), destination: receipt.destination, matchedProjectId: String(args.projectId) };
    }
    if (receipt.result !== "prepared") {
      return { ok: false, status: 409, code: "invalid", error: "Only a prepared handoff can be acknowledged." };
    }
    await ctx.db.patch(args.receiptId, { result: "acknowledged", acknowledgedAt: args.now });
    return { ok: true, status: 200, code: "acknowledged", revision: receipt.revision,
      receiptId: String(receipt._id), destination: receipt.destination, matchedProjectId: String(args.projectId) };
  },
});

export const acknowledgeLatestForUser = internalMutation({
  args: {
    userId: v.string(),
    projectId: v.optional(v.id("objects")),
    receiptId: v.id("handoffDeliveries"),
    destination: v.optional(v.string()),
    now: v.number(),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => {
    const receipt = await ctx.db.get(args.receiptId);
    if (!receipt || receipt.userId !== args.userId) {
      return {
        ok: false,
        status: 400,
        code: "no-receipt",
        error: "Matching handoff receipt not found.",
      };
    }
    const targetProjectId = args.projectId ?? receipt.projectId;
    const project = await ctx.db.get(targetProjectId);
    if (!project || project.userId !== args.userId || project.kind !== "project") {
      return { ok: false, status: 400, code: "wrong-project", error: "project-not-found" };
    }
    if (receipt.projectId !== targetProjectId) {
      return {
        ok: false,
        status: 400,
        code: "no-receipt",
        error: "Receipt does not belong to this project.",
      };
    }
    const wantedDest = args.destination?.trim() || "";
    if (wantedDest && receipt.destination !== wantedDest) {
      return {
        ok: false,
        status: 400,
        code: "no-receipt",
        error: "Receipt destination does not match.",
      };
    }
    if (receipt.result === "acknowledged") {
      return {
        ok: true,
        status: 200,
        code: "already-acknowledged",
        revision: receipt.revision,
        receiptId: String(receipt._id),
        destination: receipt.destination,
        matchedProjectId: String(targetProjectId),
      };
    }
    if (receipt.result !== "prepared") {
      return {
        ok: false,
        status: 409,
        code: "invalid",
        error: "Only a prepared handoff can be acknowledged.",
      };
    }
    await ctx.db.patch(receipt._id, { result: "acknowledged", acknowledgedAt: args.now });
    return {
      ok: true,
      status: 200,
      code: "acknowledged",
      revision: receipt.revision,
      receiptId: String(receipt._id),
      destination: receipt.destination,
      matchedProjectId: String(targetProjectId),
    };
  },
});

export const lookupSealReplayForUser = internalQuery({
  args: {
    userId: v.string(),
    projectId: v.id("objects"),
    idempotencyKey: v.string(),
    sealFingerprint: v.string(),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => {
    const project = await ctx.db.get(args.projectId);
    if (!project || project.userId !== args.userId || project.kind !== "project") {
      return { ok: false, status: 400, code: "wrong-project", error: "project-not-found" };
    }
    const existing = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project_idempotency", (q) =>
        q.eq("userId", args.userId).eq("projectId", args.projectId).eq("idempotencyKey", args.idempotencyKey)
      )
      .first();
    if (!existing) {
      return { ok: true, status: 200, code: "not-found" };
    }
    const newest = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project_revision", (q) =>
        q.eq("userId", args.userId).eq("projectId", args.projectId)
      )
      .order("desc")
      .first();
    const headRevision = typeof newest?.revision === "number"
      ? newest.revision
      : (typeof existing.revision === "number" ? existing.revision : 0);
    if (existing.sealFingerprint === args.sealFingerprint && typeof existing.revision === "number") {
      return withoutEmpty({
        ...await decisionsAwaitingApproval(ctx, { userId: args.userId, projectId: args.projectId, revision: existing.revision }),
        ok: true,
        status: 200,
        code: "already-saved",
        handoffId: String(existing._id),
        eventId: existing.eventId ? String(existing.eventId) : undefined,
        revision: existing.revision,
        headRevision: Math.max(existing.revision, headRevision),
        matchedProjectId: String(args.projectId),
        matchedProjectName: project.name ?? "Project",
        needsReview: false,
        transfersCode: false,
        checksOut: false,
        ...(await answerForKey(ctx, { userId: args.userId, projectId: args.projectId }, args.idempotencyKey)),
      });
    }
    return withoutEmpty({
      ok: false,
      status: 409,
      code: "idempotency-conflict",
      error: "Idempotency key was already used for a different handoff.",
      revision: typeof existing.revision === "number" ? existing.revision : undefined,
      headRevision,
      matchedProjectId: String(args.projectId),
      matchedProjectName: project.name ?? "Project",
    });
  },
});

async function acknowledgeForAuthenticatedUser(
  ctx: { runMutation: (...args: any[]) => Promise<Wire> },
  userId: string,
  args: { projectId: string; receiptId: string; revision: number; destination: string }
): Promise<Wire> {
  try {
    // Pick fields: callers pass credentials (apiKey, tokenHash, …) the mutation's validator rejects.
    return await ctx.runMutation(internal.structuredHandoffs.acknowledgeForUser, {
      projectId: args.projectId,
      receiptId: args.receiptId,
      revision: args.revision,
      destination: args.destination,
      userId,
      now: Date.now(),
    });
  } catch (error) {
    const invalid = invalidId(error);
    if (invalid) return invalid;
    throw error;
  }
}

async function acknowledgeLatestForAuthenticatedUser(
  ctx: { runMutation: (...args: any[]) => Promise<Wire> },
  userId: string,
  args: { projectId?: string; receiptId: string; destination?: string }
): Promise<Wire> {
  try {
    return await ctx.runMutation(internal.structuredHandoffs.acknowledgeLatestForUser, {
      ...(args.projectId ? { projectId: args.projectId } : {}),
      receiptId: args.receiptId,
      ...(args.destination ? { destination: args.destination } : {}),
      userId,
      now: Date.now(),
    });
  } catch (error) {
    const invalid = invalidId(error);
    if (invalid) return invalid;
    throw error;
  }
}

async function lookupSealReplayForAuthenticatedUser(
  ctx: { runQuery: (...args: any[]) => Promise<Wire> },
  userId: string,
  args: { projectId: string; idempotencyKey: string; sealFingerprint: string }
): Promise<Wire> {
  try {
    return await ctx.runQuery(internal.structuredHandoffs.lookupSealReplayForUser, {
      userId,
      projectId: args.projectId,
      idempotencyKey: args.idempotencyKey,
      sealFingerprint: args.sealFingerprint,
    });
  } catch (error) {
    const invalid = invalidId(error);
    if (invalid) return invalid;
    throw error;
  }
}

const STRUCTURED_HANDOFF_LIMIT = { bucket: "structured-handoff", requests: 60, window: "1h" };
const STRUCTURED_HANDOFF_OAUTH_LIMIT = { bucket: "structured-handoff-oauth", requests: 60, window: "1h" };

export const acknowledgeFromApiRequest = action({
  args: { apiKey: v.string(), projectId: v.string(), receiptId: v.string(), revision: v.number(), destination: v.string() },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsApiKeyUser(
    ctx,
    { apiKey: args.apiKey, rateLimit: STRUCTURED_HANDOFF_LIMIT, touchWhen: touchOnOk },
    (userId) => acknowledgeForAuthenticatedUser(ctx, userId, args)
  ),
});

export const acknowledgeFromOAuthRequest = action({
  args: { tokenHash: v.string(), resource: v.string(), scope: v.string(), now: v.number(), serverSecret: v.string(), projectId: v.string(), receiptId: v.string(), revision: v.number(), destination: v.string() },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsOAuthUser(
    ctx,
    { ...args, rateLimit: STRUCTURED_HANDOFF_OAUTH_LIMIT },
    (userId) => acknowledgeForAuthenticatedUser(ctx, userId, args)
  ),
});

export const acknowledgeFromSession = action({
  args: { projectId: v.string(), receiptId: v.string(), revision: v.number(), destination: v.string() },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsSessionUser(
    ctx,
    { rateLimit: STRUCTURED_HANDOFF_LIMIT },
    (userId) => acknowledgeForAuthenticatedUser(ctx, userId, args)
  ),
});

export const acknowledgeLatestFromApiRequest = action({
  args: {
    apiKey: v.string(),
    projectId: v.optional(v.string()),
    receiptId: v.string(),
    destination: v.optional(v.string()),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsApiKeyUser(
    ctx,
    { apiKey: args.apiKey, rateLimit: STRUCTURED_HANDOFF_LIMIT, touchWhen: touchOnOk },
    (userId) => acknowledgeLatestForAuthenticatedUser(ctx, userId, args)
  ),
});

export const acknowledgeLatestFromOAuthRequest = action({
  args: {
    tokenHash: v.string(),
    resource: v.string(),
    scope: v.string(),
    now: v.number(),
    serverSecret: v.string(),
    projectId: v.optional(v.string()),
    receiptId: v.string(),
    destination: v.optional(v.string()),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsOAuthUser(
    ctx,
    { ...args, rateLimit: STRUCTURED_HANDOFF_OAUTH_LIMIT },
    (userId) => acknowledgeLatestForAuthenticatedUser(ctx, userId, args)
  ),
});

export const acknowledgeLatestFromSession = action({
  args: {
    projectId: v.optional(v.string()),
    receiptId: v.string(),
    destination: v.optional(v.string()),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsSessionUser(
    ctx,
    { rateLimit: STRUCTURED_HANDOFF_LIMIT },
    (userId) => acknowledgeLatestForAuthenticatedUser(ctx, userId, args)
  ),
});

export const lookupSealReplayFromApiRequest = action({
  args: {
    apiKey: v.string(),
    projectId: v.string(),
    idempotencyKey: v.string(),
    sealFingerprint: v.string(),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsApiKeyUser(
    ctx,
    { apiKey: args.apiKey, rateLimit: STRUCTURED_HANDOFF_LIMIT, touchWhen: touchOnOk },
    (userId) => lookupSealReplayForAuthenticatedUser(ctx, userId, args)
  ),
});

export const lookupSealReplayFromOAuthRequest = action({
  args: {
    tokenHash: v.string(),
    resource: v.string(),
    scope: v.string(),
    now: v.number(),
    serverSecret: v.string(),
    projectId: v.string(),
    idempotencyKey: v.string(),
    sealFingerprint: v.string(),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsOAuthUser(
    ctx,
    { ...args, rateLimit: STRUCTURED_HANDOFF_OAUTH_LIMIT },
    (userId) => lookupSealReplayForAuthenticatedUser(ctx, userId, args)
  ),
});

export const lookupSealReplayFromSession = action({
  args: {
    projectId: v.string(),
    idempotencyKey: v.string(),
    sealFingerprint: v.string(),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsSessionUser(
    ctx,
    { rateLimit: STRUCTURED_HANDOFF_LIMIT },
    (userId) => lookupSealReplayForAuthenticatedUser(ctx, userId, args)
  ),
});

async function resumeForUser(
  ctx: { runMutation: (...args: any[]) => Promise<Wire> },
  userId: string,
  args: {
    projectId: string;
    destinationProjectId: string;
    destination: string;
    currentRepo: { branch: string; commit: string; dirty: boolean };
    result: "prepared" | "failed";
    reason?: string;
  }
): Promise<Wire> {
  try {
    return await ctx.runMutation(internal.structuredHandoffs.deliverForUser, {
      userId,
      projectId: args.projectId,
      destinationProjectId: args.destinationProjectId,
      destination: args.destination,
      currentRepo: args.currentRepo,
      result: args.result,
      reason: args.reason,
      now: Date.now(),
    });
  } catch (error) {
    const invalid = invalidId(error);
    if (invalid) return invalid;
    throw error;
  }
}

export const resumeFromApiRequest = action({
  args: {
    apiKey: v.string(),
    projectId: v.string(),
    destinationProjectId: v.string(),
    destination: v.string(),
    currentRepo: repoSnapshotValidator,
    result: v.union(v.literal("prepared"), v.literal("failed")),
    reason: v.optional(v.string()),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsApiKeyUser(
    ctx,
    { apiKey: args.apiKey, rateLimit: STRUCTURED_HANDOFF_LIMIT, touchWhen: touchOnOkOrFailedDelivery },
    (userId) => resumeForUser(ctx, userId, args)
  ),
});

export const resumeFromOAuthRequest = action({
  args: {
    tokenHash: v.string(),
    resource: v.string(),
    scope: v.string(),
    now: v.number(),
    serverSecret: v.string(),
    projectId: v.string(),
    destinationProjectId: v.string(),
    destination: v.string(),
    currentRepo: repoSnapshotValidator,
    result: v.union(v.literal("prepared"), v.literal("failed")),
    reason: v.optional(v.string()),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsOAuthUser(
    ctx,
    { ...args, rateLimit: STRUCTURED_HANDOFF_OAUTH_LIMIT },
    (userId) => resumeForUser(ctx, userId, args)
  ),
});

export const resumeFromSession = action({
  args: {
    projectId: v.string(),
    destinationProjectId: v.string(),
    destination: v.string(),
    currentRepo: repoSnapshotValidator,
    result: v.union(v.literal("prepared"), v.literal("failed")),
    reason: v.optional(v.string()),
  },
  returns: structuredHandoffWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsSessionUser(
    ctx,
    { rateLimit: STRUCTURED_HANDOFF_LIMIT },
    (userId) => resumeForUser(ctx, userId, args)
  ),
});
