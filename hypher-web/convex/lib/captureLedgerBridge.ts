/**
 * Bridges human-created web captures (explicitly pinned decisions, decision captures, and
 * human-prefixed constraints/decisions/blockers) into a project's decision ledger when the
 * project is in ledger mode `on` (or starts on it via `HYPHER_NEW_PROJECT_LEDGER_MODE=on`).
 *
 * Trust & lifecycle invariants:
 * - NEVER triggers on `tags` (AI auto-tagging writes tags via `patchTags` and must not mint
 *   `origin: "human"` ledger items), and never bridges `agent_output` / `source: "agent"` captures.
 * - Maintains a link via `sourceRefs: [capture.id]`. Captures that say the same share one item.
 * - A change to a capture moves only the items in its words (`saidIn`), whoever recorded them, and only when it takes
 *   those words out or gives new ones. Sorting, tagging, or saving it again takes nothing back:
 *   - Editing a decision capture supersedes its active ledger item (`decision.supersede`) instead
 *     of adding a duplicate beside it.
 *   - Editing a constraint capture retires the old constraint and adds the updated one.
 *   - Archiving, excluding, or deleting a capture retires its active ledger items, unless another one says them.
 *   - Unpinning one ends the approval its pin gave, and nothing else.
 *   - What the person retired or replaced stays so while the capture says the same.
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
  wordsKey,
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

type CaptureText = Omit<BridgeableCapture, "id">;
type ItemKind = "constraint" | "decision";
type CaptureLedgerIntent = { kind: ItemKind | "blocker"; texts: string[]; pinned: boolean };
type LedgerItemRow = Doc<"ledgerItems">;

export function clipText(raw: string, max = LEDGER_MAX_TEXT): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

const LABELS = { constraint: /^constraint:\s*/i, decision: /^decision:\s*/i, blocker: /^blocker:\s*/i };
const wordsOf = (capture: CaptureText) => (capture.content ?? capture.name ?? "").trim();

/** What the person marked a capture as, with a pin, a label, the chip they wrote it under, or its type. It is that one item then. */
function markOf(capture: CaptureText): CaptureLedgerIntent["kind"] | null {
  const raw = wordsOf(capture);
  const chip = (capture.source === "pulse-quick-capture" || capture.source === "hypher-cold-start") && capture.tags?.includes("constraint");
  if (capture.pinnedAsDecision) return "decision";
  if (chip || LABELS.constraint.test(raw)) return "constraint";
  if (capture.captureType === "decision" || LABELS.decision.test(raw)) return "decision";
  return LABELS.blocker.test(raw) ? "blocker" : null;
}

/**
 * Determine the human ledger intent of a capture, or `null` if it is not a
 * human-marked decision/constraint/blocker (AI tags never trigger human ledger items).
 */
function extractCaptureLedgerIntent(capture: CaptureText): CaptureLedgerIntent | null {
  if (capture.kind === "project") return null;
  if (capture.stale || capture.captureStatus === "archived" || capture.excludeFromPackets) return null;
  if (capture.captureType === "agent_output" || capture.source === "agent") return null;
  // Sorting a note is not vouching for it. Pinning it as a decision is.
  if (mayBeAgentWritten(capture) && !capture.pinnedAsDecision) return null;

  const raw = wordsOf(capture);
  if (!raw) return null;
  if (findSecretInValue(raw)) return null;

  // Ordinary messy human capture: bridge extracted do-not-do / constraint sentences as
  // human-sourced constraints (never decisions or approvals) so the first agent sees them.
  const mark = markOf(capture);
  const texts = (mark
    ? [raw.replace(LABELS[mark], "")]
    : uniqueConstraintLines(expandConstraintLines(splitSentences(raw).filter(looksLikeConstraint)), 8)
  ).map((text) => clipText(text)).filter(Boolean);
  return texts.length ? { kind: mark ?? "constraint", texts, pinned: capture.pinnedAsDecision === true } : null;
}

const unlabelled = (line: string) => line.replace(/^(constraint|decision|goal|next|blocker):\s*/i, "");

/** A line of a note or a handoff without its label, to compare it with another. */
export const guidanceKey = (line: string) => clipText(unlabelled(line)).toLowerCase();

/** What a note says: the whole of it, and each sentence and rule in it. */
const linesOf = (raw: string) => {
  const lines = splitSentences(raw);
  return [raw, ...lines, ...expandConstraintLines(lines)].filter((line) => line.trim());
};
export const captureGuidanceKeys = (raw: string): string[] => linesOf(raw).map(guidanceKey);

/** An item by its words, which are the same as they are when a pin approves a decision (`saysTheSame`), so a quote without the final full stop has them. */
export const itemKey = ({ kind, text }: { kind: string; text: string }) =>
  `${kind}:${wordsKey(kind === "constraint" ? text.replace(LABELS.constraint, "") : text)}`;

const keysOf = (kinds: string[], texts: string[]) =>
  new Set(texts.flatMap((text) => [text, clipText(text)]).flatMap((text) => kinds.map((kind) => itemKey({ kind, text }))));

/** Every item that could quote a capture: the whole of it and each line, as a rule or as a decision. */
const quotesOf = (capture: CaptureText) =>
  keysOf(["constraint", "decision"], linesOf(wordsOf(capture)).flatMap((line) => [line, unlabelled(line)]));

/** The rules and decisions a capture says. One with a mark is one item, and says only that. */
export function saidIn(capture: CaptureText): Set<string> {
  const mark = markOf(capture);
  return mark ? keysOf([mark], [wordsOf(capture).replace(LABELS[mark], "")]) : quotesOf(capture);
}

/** What the ledger takes of a capture by itself. */
const givenBy = (intent: CaptureLedgerIntent | null) => new Set(intent?.texts.map((text) => itemKey({ kind: intent.kind, text })));

/**
 * What a capture still says of what it said before a change. Without its label, chip or type it is no longer that rule or decision, only what
 * the ledger takes of it now. Without its pin it loses no more than the approval, unless the same words are a rule again.
 */
function stillSaid(before: CaptureText, after: CaptureText): Set<string> {
  const said = saidIn(after);
  if (markOf(after)) return said;
  const given = givenBy(extractCaptureLedgerIntent(after));
  if (markOf({ ...before, pinnedAsDecision: false })) return given;
  if (before.pinnedAsDecision) for (const rule of given) said.delete(rule.replace("constraint:", "decision:"));
  return said;
}

/** The items a change takes out of a capture: in its words before and not after, or no longer said the way it is marked. */
function leftBy(before: CaptureText, after: CaptureText): (item: LedgerItemRow) => boolean {
  const [had, has, said, still] = [quotesOf(before), quotesOf(after), saidIn(before), stillSaid(before, after)];
  return (item) => {
    const key = itemKey(item);
    return (had.has(key) && !has.has(key)) || (said.has(key) && !still.has(key));
  };
}

/** Records an item as the person's. An active one with this text, also an agent's, becomes theirs. */
function addOp(kind: CaptureLedgerIntent["kind"], text: string, captureId: string): LedgerOp {
  if (kind === "blocker") return { type: "blocker.add", text };
  if (kind === "constraint") return { type: "constraint.add", text, sourceRefs: [captureId] };
  return { type: "decision.add", text, reason: "Recorded by builder in Hypher", sourceRefs: [captureId] };
}

/**
 * Derive initial human-origin ledger ops from one project capture (when no existing linked
 * ledger item is present). Returns `[]` when the capture has no explicit human ledger intent.
 */
export function extractLedgerOpsForCapture(capture: BridgeableCapture): LedgerOp[] {
  const intent = extractCaptureLedgerIntent(capture);
  if (!intent) return [];
  const ops = intent.texts.map((text) => addOp(intent.kind, text, capture.id));
  return intent.pinned ? [...ops, { type: "decision.approve", id: "$0", captureRef: capture.id }] : ops;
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

/** Every ledger decision or constraint that cites `captureId` or was approved by its pin, and which of them are in force. */
async function findItemsForCapture(
  ctx: Pick<MutationCtx, "db">,
  userId: string,
  projectId: Id<"objects">,
  captureId: string
): Promise<{ linked: LedgerItemRow[]; ended: LedgerItemRow[] }> {
  const rows = await ctx.db
    .query("ledgerItems")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc")
    .collect();
  const items = rows.filter(
    (item) =>
      (item.kind === "decision" || item.kind === "constraint") &&
      (item.approvedVia === captureId || item.sourceRefs.includes(captureId))
  );
  return { linked: items.filter((item) => item.status !== "retired"), ended: items.filter((item) => item.status === "retired") };
}

/** A capture that stands in the project, and what it says. */
type Source = { id: string; pinned: boolean; says: Set<string> };

/**
 * The other captures each of these items cites. Merged items keep historical refs, so only those that stand in the project count.
 * Each is read once, because one long note can give hundreds of items.
 */
async function otherSources(
  ctx: Pick<MutationCtx, "db">,
  userId: string,
  projectId: Id<"objects">,
  items: LedgerItemRow[],
  captureId: string
): Promise<(item: LedgerItemRow) => Source[]> {
  const sources = new Map<string, Source>();
  for (const ref of new Set(items.flatMap((item) => item.sourceRefs))) {
    if (ref === captureId) continue;
    const capture = await ctx.db.get(ref as Id<"objects">).catch(() => null);
    if (!captureStandsInProject(capture, userId, projectId)) continue;
    sources.set(ref, { id: ref, pinned: capture.pinnedAsDecision === true, says: saidIn(capture) });
  }
  return (item) => item.sourceRefs.flatMap((ref) => sources.get(ref) ?? []);
}

/**
 * Whether an item stays when a capture with these `quotes` gives it up: it only had its approval from there, another pin approved it, or
 * one of the others has its words too. An agent can cite several captures for words of its own. Those stay as long as any of them.
 */
function staysWithout(captureId: string, quotes: Set<string>, item: LedgerItemRow, others: Source[]): boolean {
  if (!item.sourceRefs.includes(captureId) || (item.approvedVia && item.approvedVia !== captureId)) return true;
  const key = itemKey(item);
  return others.some((other) => !quotes.has(key) || other.says.has(key));
}

/** Ends the approval of a pin that no longer stands behind a decision. Another pin on the same words takes over. */
function withoutApproval(item: LedgerItemRow, others: Source[]): LedgerOp[] {
  const pin = others.find((other) => other.pinned && other.says.has(itemKey(item)));
  return [
    { type: "decision.unapprove", id: item.displayId },
    ...(pin ? [{ type: "decision.approve" as const, id: item.displayId, captureRef: pin.id }] : []),
  ];
}

/** A replaced decision can come back when its replacement goes. It must not come back on the approval of a pin that is gone. */
const withoutOldApproval = (captureId: string, ended: LedgerItemRow[]): LedgerOp[] =>
  ended.filter((item) => item.supersededBy.length && item.approvedVia === captureId).map((item) => ({ type: "decision.unapprove", id: item.displayId }));

const retireOp = (item: LedgerItemRow, reason: string): LedgerOp =>
  item.kind === "constraint" ? { type: "constraint.retire", id: item.displayId, reason } : { type: "decision.retire", id: item.displayId, reason };

/** What a pin approved, so that taking it off or rewording it can end that. */
const approvedBy = (captureId: string, items: LedgerItemRow[]) =>
  Object.fromEntries(items.filter((item) => item.approvedVia === captureId).map((item) => [item.displayId, captureId]));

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
    /** The capture as it was before this change. Without it nothing is taken back. */
    before?: Doc<"objects">;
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
  const { capture } = input;
  if (capture.stale || capture.excludeFromPackets || capture.captureStatus === "archived") {
    if (input.isNew) return { bridged: false };
    const result = await retireCaptureInLedger(ctx, {
      userId: input.userId, projectId, captureId: capture.id, before: input.before, now: input.now,
      reason: capture.stale ? "Marked stale by builder" :
        capture.excludeFromPackets ? "Excluded from handoffs by builder" : "Archived by builder in Hypher",
    });
    return { bridged: result.retired, revision: result.revision };
  }
  const unpin = input.unpin === true;
  const intent = extractCaptureLedgerIntent(capture);

  // A freshly allocated object ID cannot have earlier ledger links to reconcile.
  if (input.isNew && !intent) return { bridged: false };

  // If the capture has no ledger intent, or only lost its pin, just check an already-on ledger for linked items.
  const ledger = intent && !unpin
    ? await ensureHumanLedgerOn(ctx, input.userId, projectId, input.now)
    : await loadLedgerRow(ctx, input.userId, projectId);
  if (!ledger || ledgerModeOf(ledger) !== "on") return { bridged: false };

  const { linked, ended } = input.isNew ? { linked: [], ended: [] } : await findItemsForCapture(ctx, input.userId, projectId, capture.id);
  // A capture that was excluded, or in another project, said nothing here.
  const before = captureStandsInProject(input.before, input.userId, projectId) ? input.before : null;
  const leaves = before ? leftBy(before, capture) : () => false;
  const left = new Set(linked.filter(leaves));

  // New words for a decision capture replace its decision, also where another capture has the old ones.
  const replaced = before && markOf(before) === "decision" && intent?.kind === "decision" ? saidIn(before) : new Set<string>();

  const ops = withoutOldApproval(capture.id, ended.filter((item) => unpin || leaves(item)));
  const gone: LedgerItemRow[] = [];
  const losing = linked.filter((item) => left.has(item) || (unpin && item.approvedVia === capture.id));
  const others = await otherSources(ctx, input.userId, projectId, losing, capture.id);
  const quotes = before ? quotesOf(before) : new Set<string>();
  for (const item of losing) {
    if (left.has(item) && (replaced.has(itemKey(item)) || !staysWithout(capture.id, quotes, item, others(item)))) gone.push(item);
    else if (item.approvedVia === capture.id) ops.push(...withoutApproval(item, others(item)));
  }

  // What the ledger took of the capture before this change. A new pin says it anew.
  const given = givenBy(before && (before.pinnedAsDecision || !capture.pinnedAsDecision) ? extractCaptureLedgerIntent(before) : null);
  const hasEnded = new Set(ended.map(itemKey));
  // An agent can add the words of a decision again without its full stop. The approved one counts, or else the person's.
  const firstOf = (items: LedgerItemRow[]): LedgerItemRow | undefined =>
    items.find((item) => item.approvedVia) ?? items.find((item) => item.origin === "human") ?? items[0];
  const match = (key: string) => firstOf(linked.filter((item) => itemKey(item) === key));
  const goneDecisions = gone.filter((item) => item.kind === "decision");
  const successor = intent?.kind === "decision" && !match(itemKey({ kind: "decision", text: intent.texts[0] }))
    ? firstOf(goneDecisions.filter((item) => replaced.has(itemKey(item)) || goneDecisions.length === 1))
    : undefined;

  for (const text of intent?.texts ?? []) {
    const key = itemKey({ kind: intent!.kind, text });
    const item = match(key);
    if (!item && given.has(key) && (unpin || hasEnded.has(key))) continue;
    let id = item?.displayId;
    if (successor) {
      // The pin no longer says the old words. Approved still, they would come back when it is taken off.
      if (successor.approvedVia === capture.id) ops.push({ type: "decision.unapprove", id: successor.displayId });
      ops.push({
        type: "decision.supersede",
        id: successor.displayId,
        text,
        reason: stockReason("Updated by builder in Hypher"),
        sourceRefs: [capture.id],
      });
    } else if (!item || (item.origin === "agent" && !intent!.pinned && !given.has(key))) {
      // An agent's item that the person now says themselves becomes theirs.
      ops.push(addOp(intent!.kind, item?.text ?? text, capture.id));
    }
    id ??= `$${ops.length - 1}`;
    if (intent!.pinned && !item?.approvedVia) ops.push({ type: "decision.approve", id, captureRef: capture.id });
  }
  for (const item of gone) {
    if (item === successor) continue;
    ops.push(retireOp(item, stockReason(
      !intent ? "Removed from ledger by builder" : item.kind === intent.kind ? "Updated by builder in Hypher" : "Changed by builder in Hypher"
    )));
  }

  if (ops.length === 0) return intent ? { bridged: true, revision: ledger.revision } : { bridged: false };

  const digest = sha256Hex(JSON.stringify({ ops, base: ledger.revision })).slice(0, 16);
  const idempotencyKey = `web-capture:${capture.id}:${ledger.revision}:${digest}`;
  const repo = await latestRepoForProject(ctx, input.userId, projectId, project);
  const stored = await appendAndStore(ctx, {
    userId: input.userId,
    projectId,
    origin: "human",
    revokedApprovals: approvedBy(capture.id, [...linked, ...ended]),
    actor: { agent: "human", client: "hypher-web" },
    call: {
      baseRevision: ledger.revision,
      idempotencyKey,
      repo,
      ops,
    },
    now: input.now,
  });

  // Roll back the capture patch too if the ledger kept an approval this takes away, or refused one it gives.
  // A supersession can start disputed until the following approval settles it, so check that approval itself.
  const outcomes = stored.result.ok ? stored.result.outcomes : [];
  const missed = (type: LedgerOp["type"], ...fine: string[]) => ops.some((op, at) => op.type === type && !fine.includes(outcomes[at]?.status));
  if (missed("decision.unapprove", "applied")) {
    throw new Error("Could not revoke the decision approval. Refresh Pulse and try again.");
  }
  if (missed("decision.approve", "applied", "noop")) {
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
    /** The capture as it was before the edit that withdraws it, which can give it other words too. */
    before?: Doc<"objects">;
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
  const { linked, ended } = await findItemsForCapture(ctx, input.userId, project._id, input.captureId);

  const reason = stockReason(input.reason ?? "Deleted by builder in Hypher");
  const quotes = quotesOf(input.before ?? await ctx.db.get(input.captureId as Id<"objects">).catch(() => null) ?? {});
  const others = await otherSources(ctx, input.userId, project._id, linked, input.captureId);
  const ops = [...withoutOldApproval(input.captureId, ended), ...linked.flatMap((item) => {
    if (!staysWithout(input.captureId, quotes, item, others(item))) return retireOp(item, reason);
    return item.approvedVia === input.captureId ? withoutApproval(item, others(item)) : [];
  })];
  if (!ops.length) return { retired: false };
  const repo = await latestRepoForProject(ctx, input.userId, project._id, project);
  const digest = sha256Hex(JSON.stringify({ ops, base: ledger.revision })).slice(0, 16);
  const stored = await appendAndStore(ctx, {
    userId: input.userId,
    projectId: project._id,
    origin: "human",
    revokedApprovals: approvedBy(input.captureId, [...linked, ...ended]),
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
