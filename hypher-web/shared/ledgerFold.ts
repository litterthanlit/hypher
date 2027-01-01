/**
 * The fold of the decision ledger (M2 slice 2): a pure function from the ordered op log to state.
 * The log is truth; everything here is a cache that can be replayed. Pure TypeScript with no database,
 * network, Node, Convex, or Next.js. Nothing calls this yet.
 *
 * Standing, from section E: approved (3), then human-sourced (2), then agent report (1). An op may
 * change an item of equal or lower standing. A lower-standing op against a higher item changes
 * nothing; it files a dispute. A model never reaches `approved` except through `decision.approve`
 * with a capture the caller verified, and the fold never upgrades an agent op to human.
 *
 * Retiring and replacing an item are claims on it, kept as a set, and an item's status is read off
 * that set. That is what makes two agents racing on one item reach the same state in either arrival
 * order. Only the IDs two new items get may swap, because IDs are handed out in log order and never
 * reused.
 *
 * The fold can stop and continue (slice 4a): `foldLedgerFrom` takes a checkpoint, which is everything
 * the fold carries between two ops, and the ops after it, and gives exactly the state that folding the
 * whole log gives. The checkpoint holds the claims and the internal fields the cache rows leave out.
 */
import { isUnobservedRepoSnapshot, UNOBSERVED_GIT_REF, type RepoSnapshot } from "./structuredHandoff";
import {
  callRefIndex,
  parseLedgerOp,
  type LedgerLogEntry,
  type LedgerOp,
  type LedgerOrigin,
  type TaskStatus,
} from "./ledgerOps";

/**
 * Bump when the fold changes meaning. A fixed fold is replayed from the log, never patched.
 * 2 (slice 4a): `decision.amend`; concurrent goal changes on a branch are held side by side, as next
 * actions are; an add of a text that a call its writer had not seen retired merges into that item.
 * 3: a proposal that better words replaced still stands for them on the item it was made for, so
 * approving the later words retires that item, and the open question names the later words; a check is
 * dated no later than the server heard of it; a task finished meanwhile is not reopened by a writer
 * that had not seen it finished.
 *
 * A changed fold can number a log's items otherwise than before: here, a text stated again after its item
 * was retired is a new item, where version 2 still had the old one. Later ops name items by number, so
 * a project goes on from its checkpoint (`upgradeCheckpoint`) and its old log is not folded again.
 */
export const LEDGER_FOLD_VERSION = 3;
/** The oldest fold whose checkpoints hold the same records as this one's, so this fold can go on from them. */
export const LEDGER_CHECKPOINT_READABLE_SINCE = 2;

export type ItemKind = "decision" | "constraint";
export type ItemStatus = "reported" | "approved" | "disputed" | "retired";

export type LedgerItem = {
  /** `d-7` or `c-3`. Per project, in log order, never reused. */
  id: string;
  kind: ItemKind;
  text: string;
  /** Decisions only. */
  reason: string | null;
  status: ItemStatus;
  origin: LedgerOrigin;
  sourceRefs: string[];
  /** The item this one replaced, when that replacement stands. */
  supersedes: string | null;
  supersededBy: string[];
  retiredReason: string | null;
  /** Who retired it, and the revision of that call. Null while it is active, and when another decision took its place. */
  retirement: { origin: LedgerOrigin; revision: number } | null;
  /** The verified capture that approved it. */
  approvedVia: string | null;
  /** Competing items in the same dispute: sibling replacements, or the item a held candidate would replace. */
  disputedWith: string[];
  /** The branch it was recorded on. */
  branch: string;
  seq: number;
  revision: number;
  /** The revision at which the user recorded it, or made an agent's words their own. Null for an agent report. */
  standingSince: number | null;
  /** The revision at which they stopped: it ended, or they took their approval back. Null while they do, and if they never did. */
  stoodUntil: number | null;
};

export type DisputeClaim = {
  kind: "retire" | "supersede" | "amend";
  origin: LedgerOrigin;
  reason: string;
  /** The replacement item, for a supersede. */
  itemId: string | null;
  text: string | null;
  seq: number;
  by?: string;
};

/**
 * Only open disputes are kept; how one ended is in the log. `precedence`: a lower-standing op was held
 * back and the item did not change. `contested`: claims of equal standing disagree about a retired item.
 */
export type LedgerDispute = {
  /** `x:` plus the subject, so a dispute has one stable name. */
  id: string;
  subject: string;
  cause: "precedence" | "contested";
  claims: DisputeClaim[];
};

export type LedgerTask = { id: string; text: string; status: TaskStatus; seq: number };
export type LedgerBlocker = { id: string; text: string; seq: number };
export type LedgerEvidence = { command: string; exitCode: number; tree: string; capturedBy: "agent" | "hook"; capturedAt: number; seq: number };

/** One writer's next action. Several claims on a branch mean writers disagreed and none has settled it. */
export type NextActionClaim = { text: string; revision: number; seq: number; origin: LedgerOrigin; by?: string };
/** One writer's goal, held the way next actions are. */
export type GoalClaim = NextActionClaim;

export type LedgerWorkstream = {
  branch: string;
  /** Kept after reuse too, so writers from the previous job cannot revive it. */
  lastClose?: { revision: number; at: number };
  /** The goal when exactly one stands; null for none, and for several nobody has settled (see `goals`). */
  goal: string | null;
  /** In a fixed order that does not depend on arrival: by text. */
  goals: GoalClaim[];
  /** In a fixed order that does not depend on arrival: by text. */
  nextActions: NextActionClaim[];
  tasks: LedgerTask[];
  blockers: LedgerBlocker[];
  /** Newest per command. */
  evidence: LedgerEvidence[];
  /** Moved here by a changed goal: hidden from the note, kept in the log. */
  stale: { tasks: LedgerTask[]; blockers: LedgerBlocker[]; evidence: LedgerEvidence[] };
  repo: RepoSnapshot | null;
  lastSeq: number;
  lastRevision: number;
  lastSealAt: number | null;
};

/** What happened to one op when it was folded. */
export type OpOutcome =
  | { status: "applied"; id?: string; note?: string }
  | { status: "merged"; id: string; note?: string }
  | { status: "noop"; id?: string; note: string }
  | { status: "disputed"; subject: string; id?: string }
  | { status: "refused"; reason: string }
  | { status: "unsupported" };

export type LedgerOutcomeRecord = { seq: number; revision: number; index: number; type: string; outcome: OpOutcome };

export type LedgerState = {
  foldVersion: number;
  /** The last seq folded, and the highest revision seen in the log. */
  opSeq: number;
  revision: number;
  /** The next number for each kind. */
  counters: { d: number; c: number; t: number; b: number };
  /** Every item ever recorded, retired ones included, in log order. */
  items: LedgerItem[];
  disputes: LedgerDispute[];
  /** Sorted by branch. */
  workstreams: LedgerWorkstream[];
  outcomes: LedgerOutcomeRecord[];
};

type Claim = {
  kind: "retire" | "supersede";
  seq: number;
  /** The revision of the call that made it, to tell a claim a writer saw from one made meanwhile. */
  revision: number;
  origin: LedgerOrigin;
  opStanding: number;
  reason: string;
  replacementId: string | null;
  by?: string;
};

/**
 * A reason change, kept as a claim the way a retirement is: whether it stands is read off the item's
 * standing, now and when the standing rises later (an approval, a person's add of the same text). At
 * most one per standing: the latest, or, of two made without seeing each other, the smaller reason.
 * Of the changes that stand, the one of the highest standing is the reason, so a person's change is not
 * overwritten by an agent's, and the order two racing writers arrive in never shows.
 */
type AmendRec = { standing: number; origin: LedgerOrigin; reason: string; seq: number; revision: number; by?: string };

type ItemRec = {
  id: string;
  kind: ItemKind;
  text: string;
  /** What the reason is now: `baseReason`, or the latest reason change that stands. */
  reason: string | null;
  /** The reason the item was recorded with. */
  baseReason: string | null;
  origin: LedgerOrigin;
  sourceRefs: Set<string>;
  approvedVia: string | null;
  branch: string;
  seq: number;
  revision: number;
  /**
   * The revision at which the user made an agent's item their own. Left out when that was the call that recorded it.
   * A checkpoint from before this was kept has none.
   */
  standingSince?: number;
  /** The revision at which an item the user stood behind ended, or they took their approval back. Kept when it comes back. */
  stoodUntil?: number;
  /** The item this one was proposed to replace, whether or not the claim stands. */
  claimOn: string | null;
  claims: Claim[];
  amends: AmendRec[];
  // Read off the claims by `settle`.
  ownRetired: boolean;
  ownRetiredReason: string | null;
  supersededBy: string[];
  supersedes: string | null;
  roleLost: boolean;
  lostReason: string | null;
  roleDisputed: boolean;
  disputedWith: string[];
  status: ItemStatus;
};

/** `revision` is that of the call that last wrote it, so a changed goal can move out what its writer could see. */
type TaskRec = LedgerTask & { branch: string; state: "active" | "stale" | "dropped"; revision: number };
type BlockerRec = LedgerBlocker & { branch: string; state: "active" | "stale" | "resolved"; revision: number };
type EvidenceRec = LedgerEvidence & { revision: number };
type WsRec = {
  branch: string;
  lastClose?: LedgerWorkstream["lastClose"];
  goals: GoalClaim[];
  /**
   * The goals that stood after each goal change, as indexes into `goalTexts` (sorted), for the writer
   * of a later seal to find what it was shown: the last entry at or below the revision it rebased from.
   * An entry is added only when the set changes.
   */
  goalLog: Array<{ revision: number; goals: number[] }>;
  goalTexts: string[];
  nextActions: NextActionClaim[];
  evidence: Map<string, EvidenceRec>;
  staleEvidence: EvidenceRec[];
  repo: RepoSnapshot | null;
  lastSeq: number;
  lastRevision: number;
  lastSealAt: number | null;
};

type Builder = {
  items: Map<string, ItemRec>;
  tasks: Map<string, TaskRec>;
  blockers: Map<string, BlockerRec>;
  workstreams: Map<string, WsRec>;
  counters: { d: number; c: number; t: number; b: number };
  /**
   * For `$n` references: op index to the item that op created or merged into, for the revision of the
   * latest call that made one. A reference never reaches another call, so older ones are not kept.
   */
  callRefs: { revision: number; refs: Map<number, string> };
  outcomes: LedgerOutcomeRecord[];
  opSeq: number;
  revision: number;
};

function originStanding(origin: LedgerOrigin): number {
  return origin === "human" ? 2 : 1;
}

function itemStanding(rec: ItemRec): number {
  return rec.approvedVia ? 3 : originStanding(rec.origin);
}

/** Whether the user stands behind an item: they wrote it or approved it. */
function isTheirs(rec: ItemRec): boolean {
  return itemStanding(rec) > originStanding("agent");
}

/**
 * What speaks for a claim now: its replacement or, when better words replaced that one, those words, and so
 * on. Approving them answers the first question too: otherwise the item they were all written for would
 * stay approved beside them. Null when the replacement was retired with nothing in its place.
 */
function claimHead(b: Builder, claim: Claim): ItemRec | null {
  let head = claim.kind === "supersede" && claim.replacementId ? b.items.get(claim.replacementId) ?? null : null;
  while (head?.ownRetired) {
    const next = head.supersededBy.map((id) => b.items.get(id)).filter((rec): rec is ItemRec => Boolean(rec && !rec.roleLost));
    // More than one means they are contested, which is a question about the item they replace.
    head = next.length === 1 ? next[0] : null;
  }
  return head;
}

function claimStanding(b: Builder, claim: Claim): number {
  if (claim.kind === "retire" || !claim.replacementId) return claim.opStanding;
  const replacement = b.items.get(claim.replacementId);
  const head = claimHead(b, claim);
  return Math.max(claim.opStanding, replacement ? itemStanding(replacement) : 0, head ? itemStanding(head) : 0);
}

function idNumber(id: string): number {
  return Number(id.slice(id.indexOf("-") + 1));
}

function byIdNumber(a: string, b: string): number {
  return idNumber(a) - idNumber(b);
}

function lower(text: string): string {
  return text.toLowerCase();
}

/** A replacement that its own claims retired, with no words in its place, does not compete for the item it replaced. */
function isDead(b: Builder, claim: Claim): boolean {
  return claim.kind === "supersede" && Boolean(claim.replacementId) && claimHead(b, claim) === null;
}

function classify(b: Builder, subject: ItemRec) {
  const own = itemStanding(subject);
  const effective: Claim[] = [];
  const held: Claim[] = [];
  for (const claim of subject.claims) (claimStanding(b, claim) >= own ? effective : held).push(claim);
  const live = effective.filter((claim) => !isDead(b, claim));
  const top = live.reduce((max, claim) => Math.max(max, claimStanding(b, claim)), 0);
  const winners = live.filter((claim) => claimStanding(b, claim) === top);
  const contested = winners.length >= 2 && winners.some((claim) => claim.kind === "supersede");
  return { effective, held, live, winners, contested };
}

function refreshStatus(rec: ItemRec): void {
  rec.status = rec.ownRetired || rec.roleLost ? "retired" : rec.approvedVia ? "approved" : rec.roleDisputed ? "disputed" : "reported";
}

function replacementText(b: Builder, claim: Claim): string {
  return lower(claim.replacementId ? b.items.get(claim.replacementId)?.text ?? "" : "");
}

/** Of the claims that retired an item, the one it is retired by: a retirement before a replacement, of several replacements the first by text. */
function decidingClaim(b: Builder, { effective, live, winners }: ReturnType<typeof classify>): Claim | undefined {
  const pool = live.length ? winners : effective;
  const retire = pool.find((claim) => claim.kind === "retire");
  // Code-unit order, not a locale's, so every runtime picks the same reason.
  const replace = pool.filter((claim) => claim.kind === "supersede").sort((x, y) => (replacementText(b, x) < replacementText(b, y) ? -1 : replacementText(b, x) > replacementText(b, y) ? 1 : 0))[0];
  return retire ?? replace;
}

/** The standing a reason change needs to count: the item's, or that of the highest change made so far if that is higher. */
function reasonStanding(rec: ItemRec): number {
  return rec.amends.reduce((bar, amend) => Math.max(bar, amend.standing), itemStanding(rec));
}

/** The reason an item has: the change of the highest standing, if it stands against the item, else the one it was recorded with. */
function settleReason(rec: ItemRec): void {
  const bar = reasonStanding(rec);
  rec.reason = rec.amends.find((amend) => amend.standing === bar)?.reason ?? rec.baseReason;
}

/** Read the status of an item and of the replacements proposed for it off its set of claims. Settle those replacements first. */
function settle(b: Builder, subject: ItemRec): void {
  settleReason(subject);
  const claims = classify(b, subject);
  const { effective, live, winners, contested } = claims;
  subject.ownRetired = effective.length > 0;
  subject.ownRetiredReason = decidingClaim(b, claims)?.reason ?? null;
  subject.supersededBy = effective.filter((claim) => claim.kind === "supersede" && claim.replacementId).map((claim) => claim.replacementId as string).sort(byIdNumber);
  const heads = new Map(subject.claims.map((claim) => [claim, claimHead(b, claim)]));
  const siblings = contested ? winners.filter((claim) => claim.kind === "supersede").map((claim) => heads.get(claim)?.id ?? (claim.replacementId as string)) : [];
  for (const claim of subject.claims) {
    if (claim.kind !== "supersede" || !claim.replacementId) continue;
    const replacement = b.items.get(claim.replacementId);
    if (!replacement) continue;
    const stands = effective.includes(claim);
    replacement.supersedes = stands ? subject.id : null;
    replacement.roleLost = stands ? live.includes(claim) && !winners.includes(claim) : effective.length > 0;
    replacement.lostReason = replacement.roleLost ? `Another claim on ${subject.id} took precedence.` : null;
    replacement.roleDisputed = stands ? winners.includes(claim) && contested : effective.length === 0;
    replacement.disputedWith = stands
      ? siblings.filter((id) => id !== replacement.id).sort(byIdNumber)
      : effective.length === 0 ? [subject.id] : [];
    refreshStatus(replacement);
    // The words that took the replacement's place share its fate: lost with it, or in question with it.
    const head = heads.get(claim);
    if (!head || head === replacement) continue;
    if (replacement.roleLost) {
      head.roleLost = true;
      head.lostReason = replacement.lostReason;
    } else if (replacement.roleDisputed) {
      head.roleDisputed = true;
      head.disputedWith = [...new Set([...head.disputedWith, ...replacement.disputedWith])].filter((id) => id !== head.id).sort(byIdNumber);
    }
    refreshStatus(head);
  }
  refreshStatus(subject);
}

/**
 * Settle everything proposed, step by step, for the item that `id` was first proposed to replace. Each item is
 * read once and after its replacements: their state decides its own, and what it last decided about them must
 * not decide it again.
 */
function settleUp(b: Builder, id: string): void {
  let top = b.items.get(id);
  if (!top) return;
  const above = new Set<ItemRec>();
  while (!above.has(top)) {
    above.add(top);
    top = (top.claimOn && b.items.get(top.claimOn)) || top;
  }
  const tree = new Set([top]);
  for (const item of tree) {
    for (const claim of item.claims) {
      const replacement = claim.replacementId ? b.items.get(claim.replacementId) : undefined;
      if (replacement) tree.add(replacement);
    }
  }
  // Noted as it happens. A replacement ends a decision at the user's yes, not at the call that proposed it.
  const stood = [...tree].filter((item) => isTheirs(item) && item.status !== "retired");
  for (const item of [...tree].reverse()) settle(b, item);
  for (const item of stood) if (item.status === "retired") item.stoodUntil = b.revision;
}

function newItem(
  b: Builder,
  kind: ItemKind,
  entry: LedgerLogEntry,
  origin: LedgerOrigin,
  text: string,
  reason: string | null,
  refs: readonly string[] | undefined,
  claimOn: string | null
): ItemRec {
  const prefix = kind === "decision" ? "d" : "c";
  const id = `${prefix}-${b.counters[prefix]}`;
  b.counters[prefix] += 1;
  const rec: ItemRec = {
    id, kind, text, reason, baseReason: reason, origin,
    sourceRefs: new Set(refs ?? []),
    approvedVia: null,
    branch: entry.branch,
    seq: entry.seq,
    revision: entry.revision,
    claimOn,
    claims: [],
    amends: [],
    ownRetired: false,
    ownRetiredReason: null,
    supersededBy: [],
    supersedes: null,
    roleLost: false,
    lostReason: null,
    roleDisputed: false,
    disputedWith: [],
    status: "reported",
  };
  b.items.set(id, rec);
  return rec;
}

function activeByText(b: Builder, kind: ItemKind, text: string): ItemRec | undefined {
  const key = lower(text);
  for (const rec of b.items.values()) {
    if (rec.kind === kind && rec.status !== "retired" && lower(rec.text) === key) return rec;
  }
  return undefined;
}

/** The same text again: the item keeps its first wording and reason; origin and sources only ever go up. */
function mergeInto(b: Builder, rec: ItemRec, entry: LedgerLogEntry, origin: LedgerOrigin, refs: readonly string[] | undefined): void {
  let raised = false;
  if (origin === "human" && rec.origin !== "human") {
    if (!rec.approvedVia) rec.standingSince = entry.revision;
    rec.origin = "human";
    raised = true;
  }
  for (const ref of refs ?? []) rec.sourceRefs.add(ref);
  if (raised) settleUp(b, rec.id);
}

function rememberRef(b: Builder, entry: LedgerLogEntry, id: string): void {
  if (b.callRefs.revision !== entry.revision) b.callRefs = { revision: entry.revision, refs: new Map() };
  b.callRefs.refs.set(entry.index, id);
}

function refused(reason: string): OpOutcome {
  return { status: "refused", reason };
}

function resolveItem(b: Builder, entry: LedgerLogEntry, id: string, kind: ItemKind): ItemRec | string {
  let resolved = id;
  const index = callRefIndex(id);
  if (index !== null) {
    const found = index < entry.index && b.callRefs.revision === entry.revision ? b.callRefs.refs.get(index) : undefined;
    if (!found) return `${id} does not refer to an earlier op of this call`;
    resolved = found;
  }
  const rec = b.items.get(resolved);
  if (!rec || rec.kind !== kind) return `${resolved} is not a known ${kind}`;
  return rec;
}

function claimStands(b: Builder, subject: ItemRec, claim: Claim): boolean {
  return claimStanding(b, claim) >= itemStanding(subject);
}

/** Made by a call after the revision this writer rebased from, and not by the writer's own call. */
export function isUnseen(entry: Pick<LedgerLogEntry, "baseRevision" | "revision">, revision: number): boolean {
  return revision > entry.baseRevision && revision !== entry.revision;
}

/** Retired, and only by claims that this writer had not seen: from where it stands the item is still active. */
function retiredUnseen(b: Builder, rec: ItemRec, entry: LedgerLogEntry): boolean {
  if (rec.status !== "retired" || !rec.ownRetired) return false;
  const standing = rec.claims.filter((claim) => claimStands(b, rec, claim));
  return standing.length > 0 && standing.every((claim) => isUnseen(entry, claim.revision));
}

/**
 * The item an add of this text joins: an active one, else one retired meanwhile by a call the writer
 * had not seen. Without the second, a human add of text an agent already added, raced against an agent
 * retire of it, would make a new item in one arrival order and raise the item (so the retire is held)
 * in the other.
 */
function findForAdd(b: Builder, kind: ItemKind, text: string, entry: LedgerLogEntry): ItemRec | undefined {
  const key = lower(text);
  let unseen: ItemRec | undefined;
  for (const rec of b.items.values()) {
    if (rec.kind !== kind || lower(rec.text) !== key) continue;
    if (rec.status !== "retired") return rec;
    if (!unseen && retiredUnseen(b, rec, entry)) unseen = rec;
  }
  return unseen;
}

/** Of two reason changes at one standing made without seeing each other, the one that stays: the smaller reason, then the smaller name. */
function amendFirst(a: AmendRec, b: AmendRec): boolean {
  return a.reason !== b.reason ? a.reason < b.reason : (a.by ?? "") < (b.by ?? "");
}

/**
 * True when `claim` is one of several top claims on `subject` that disagree with each other (two of the same
 * standing, at least one of them a replacement). Read after the claim is in and the subject is settled.
 */
function claimContested(b: Builder, subject: ItemRec, claim: Claim): boolean {
  const { winners, contested } = classify(b, subject);
  return contested && winners.includes(claim);
}

/**
 * What a retirement or a replacement answers once it is in. `applied` when it stands and nothing now disagrees
 * with it. `disputed` when it is held back by a claim of higher standing, and also when it stands but another
 * claim of the same standing disagrees: the second of two writers who replace the same decision, or retire
 * what the other replaced, is told, so it can ask the user. The first of them stood alone when it wrote and
 * is still `applied`. `noop` when a higher standing had already ended the item and nobody is asked about this
 * claim: the new words are not in force. This reads the answer off the state only; no claim, status, or
 * dispute depends on it.
 */
function claimOutcome(b: Builder, subject: ItemRec, claim: Claim, id: string): OpOutcome {
  const contested = claimContested(b, subject, claim);
  if (claim.kind === "supersede" && !contested && b.items.get(id)?.roleLost) {
    return { status: "noop", id, note: `${subject.id} was already retired by a change that outranks yours, so ${id} is not in force. If it still applies, record it as a decision of its own.` };
  }
  if (claimStands(b, subject, claim) && !contested) return { status: "applied", id };
  return claim.kind === "supersede" ? { status: "disputed", subject: subject.id, id } : { status: "disputed", subject: subject.id };
}

function addRetireClaim(b: Builder, subject: ItemRec, entry: LedgerLogEntry, origin: LedgerOrigin, reason: string): OpOutcome {
  // Standing 3 is only reached by a server-verified human retirement referencing the exact capture
  // that approved the decision (e.g. archiving/unpinning/deleting that capture or retiring it from
  // a signed-in human action). Plain human retire without verifiedCaptureRef remains standing 2.
  const standing =
    subject.kind === "decision" &&
    origin === "human" &&
    subject.approvedVia &&
    entry.verifiedCaptureRef === subject.approvedVia
      ? 3
      : originStanding(origin);
  if (subject.claims.some((claim) => claim.kind === "retire" && claim.opStanding === standing)) {
    return { status: "noop", id: subject.id, note: `${subject.id} already has this retirement on record.` };
  }
  const claim: Claim = { kind: "retire", seq: entry.seq, revision: entry.revision, origin, opStanding: standing, reason, replacementId: null, by: entry.actor?.agent };
  subject.claims.push(claim);
  settleUp(b, subject.id);
  return claimOutcome(b, subject, claim, subject.id);
}

function applyItemOp(b: Builder, entry: LedgerLogEntry, origin: LedgerOrigin, op: LedgerOp): OpOutcome {
  switch (op.type) {
    case "decision.add":
    case "constraint.add": {
      const kind: ItemKind = op.type === "decision.add" ? "decision" : "constraint";
      const match = findForAdd(b, kind, op.text, entry);
      if (match) {
        const wasRetired = match.status === "retired";
        mergeInto(b, match, entry, origin, op.sourceRefs);
        rememberRef(b, entry, match.id);
        if (!wasRetired) return { status: "merged", id: match.id };
        return {
          status: "merged",
          id: match.id,
          note: match.status === "retired"
            ? `${match.id} was retired by a call you had not seen; that retirement stands.`
            : `${match.id} was retired by a call you had not seen; your add outranks that retirement, which is now a dispute.`,
        };
      }
      const rec = newItem(b, kind, entry, origin, op.text, op.type === "decision.add" ? op.reason : null, op.sourceRefs, null);
      rememberRef(b, entry, rec.id);
      return { status: "applied", id: rec.id };
    }
    case "decision.supersede": {
      const subject = resolveItem(b, entry, op.id, "decision");
      if (typeof subject === "string") return refused(subject);
      if (lower(subject.text) === lower(op.text)) return refused(`The replacement says the same as ${subject.id}.`);
      const match = activeByText(b, "decision", op.text);
      if (match) {
        mergeInto(b, match, entry, origin, op.sourceRefs);
        rememberRef(b, entry, match.id);
        // Someone already recorded the replacement. If it was proposed for this item the claim exists;
        // otherwise the item is retired in its favour. That retirement is this op's own claim: when it is
        // held back, or now disagrees with a replacement someone else proposed, the writer is told.
        if (match.claimOn !== subject.id) {
          const retirement = addRetireClaim(b, subject, entry, origin, op.reason);
          if (retirement.status === "disputed") return { status: "disputed", subject: subject.id, id: match.id };
        }
        return { status: "merged", id: match.id };
      }
      const replacement = newItem(b, "decision", entry, origin, op.text, op.reason, op.sourceRefs, subject.id);
      rememberRef(b, entry, replacement.id);
      const claim: Claim = {
        kind: "supersede", seq: entry.seq, revision: entry.revision, origin, opStanding: originStanding(origin),
        reason: op.reason, replacementId: replacement.id, by: entry.actor?.agent,
      };
      subject.claims.push(claim);
      settleUp(b, subject.id);
      return claimOutcome(b, subject, claim, replacement.id);
    }
    case "decision.retire":
    case "constraint.retire": {
      const subject = resolveItem(b, entry, op.id, op.type === "decision.retire" ? "decision" : "constraint");
      if (typeof subject === "string") return refused(subject);
      return addRetireClaim(b, subject, entry, origin, op.reason);
    }
    case "decision.amend": {
      const subject = resolveItem(b, entry, op.id, "decision");
      if (typeof subject === "string") return refused(subject);
      // A decision retired meanwhile, by a call this writer had not seen, still takes the change: it is
      // what the reason is if that retirement is held, and it keeps the state the same in either order.
      const unseen = subject.status === "retired" && retiredUnseen(b, subject, entry);
      if (subject.status === "retired" && !unseen) return refused(`${subject.id} is retired; only an active decision's reason can change.`);
      const standing = originStanding(origin);
      const incoming: AmendRec = { standing, origin, reason: op.reason, seq: entry.seq, revision: entry.revision, by: entry.actor?.agent };
      const at = subject.amends.findIndex((amend) => amend.standing === standing);
      if (at < 0) subject.amends.push(incoming);
      else if (!isUnseen(entry, subject.amends[at].revision) || amendFirst(incoming, subject.amends[at])) subject.amends[at] = incoming;
      subject.amends.sort((x, y) => x.standing - y.standing);
      const before = subject.reason;
      settleReason(subject);
      if (unseen) return { status: "noop", id: subject.id, note: `${subject.id} was retired by a call you had not seen.` };
      if (standing < reasonStanding(subject)) return { status: "disputed", subject: subject.id, id: subject.id };
      if (subject.reason === op.reason) return subject.reason === before ? { status: "noop", id: subject.id, note: `${subject.id} already has this reason.` } : { status: "applied", id: subject.id };
      return { status: "noop", id: subject.id, note: `A change to the reason of ${subject.id} made at the same time stands instead of yours.` };
    }
    case "decision.unapprove": {
      const subject = resolveItem(b, entry, op.id, "decision");
      if (typeof subject === "string") return refused(subject);
      if (origin !== "human" || !subject.approvedVia || subject.approvedVia !== entry.verifiedCaptureRef) {
        return refused("Only a human removing the approving pin can revoke this approval.");
      }
      subject.approvedVia = null;
      // One that had ended before this keeps that date.
      if (!isTheirs(subject)) subject.stoodUntil = (subject.status === "retired" && subject.stoodUntil) || entry.revision;
      settleUp(b, subject.id);
      return { status: "applied", id: subject.id };
    }
    case "decision.approve": {
      const subject = resolveItem(b, entry, op.id, "decision");
      if (typeof subject === "string") return refused(subject);
      if (!entry.verifiedCaptureRef || entry.verifiedCaptureRef !== op.captureRef) {
        return refused("The capture is not verified as a project-owned, active capture pinned as a decision in the same words.");
      }
      if (subject.approvedVia) return { status: "noop", id: subject.id, note: `${subject.id} is already approved.` };
      subject.approvedVia = op.captureRef;
      settleUp(b, subject.id);
      if (subject.status === "retired") {
        subject.approvedVia = null;
        settleUp(b, subject.id);
        return refused(`${subject.id} is retired and stays retired: a claim of equal or higher standing replaced it.`);
      }
      if (subject.origin !== "human" && subject.revision !== entry.revision) subject.standingSince = entry.revision;
      return { status: "applied", id: subject.id };
    }
    case "dispute.dismiss": {
      if (origin !== "human") {
        return refused("Only a human can dismiss a disputed proposal.");
      }
      const kind: ItemKind = op.id.startsWith("c-") ? "constraint" : "decision";
      const subject = resolveItem(b, entry, op.id, kind);
      if (typeof subject === "string") return refused(subject);
      const own = itemStanding(subject);
      const beforeClaims = subject.claims.length;
      subject.claims = subject.claims.filter(
        (claim) => claim.kind === "supersede" || claimStanding(b, claim) >= own
      );
      const bar = reasonStanding(subject);
      const beforeAmends = subject.amends.length;
      subject.amends = subject.amends.filter(
        (amend) => amend.standing >= bar || amend.reason === subject.reason
      );
      if (subject.claims.length === beforeClaims && subject.amends.length === beforeAmends) {
        return { status: "noop", id: subject.id, note: `${subject.id} has no held proposal to dismiss.` };
      }
      settleUp(b, subject.id);
      return { status: "applied", id: subject.id };
    }
    default:
      return refused("not an item op");
  }
}

/** How far ahead of the server a writer's clock may be, as for a checkpoint (`parseCheckpoint`). */
const CLOCK_SLACK_MS = 5 * 60_000;

function compareEvidence(a: LedgerEvidence, b: LedgerEvidence): number {
  return a.capturedAt - b.capturedAt || (a.tree < b.tree ? -1 : a.tree > b.tree ? 1 : 0) || a.exitCode - b.exitCode;
}

/** The fixed order of several next actions or goals: by text, so arrival order never shows. */
function byNextActionText(a: NextActionClaim, b: NextActionClaim): number {
  return lower(a.text) < lower(b.text) ? -1 : lower(a.text) > lower(b.text) ? 1 : a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
}

function ensureWorkstream(b: Builder, entry: LedgerLogEntry): WsRec {
  let ws = b.workstreams.get(entry.branch);
  if (!ws) {
    ws = { branch: entry.branch, goals: [], goalLog: [], goalTexts: [], nextActions: [], evidence: new Map(), staleEvidence: [], repo: null, lastSeq: 0, lastRevision: 0, lastSealAt: null };
    b.workstreams.set(entry.branch, ws);
  }
  ws.lastSeq = entry.seq;
  ws.lastRevision = entry.revision;
  if (entry.repo) ws.repo = entry.repo;
  return ws;
}

/**
 * A changed goal moves the old tasks, blockers, and evidence out of the note: those its writer could see,
 * which are the ones written at or below the revision it rebased from and the ones in its own call. What
 * another writer added meanwhile is not something this writer saw, so it stays, and the result does not
 * depend on which of two racing writers arrives first.
 */
function markStale(b: Builder, ws: WsRec, entry: LedgerLogEntry): void {
  const seen = (revision: number) => !isUnseen(entry, revision);
  for (const task of b.tasks.values()) if (task.branch === ws.branch && task.state === "active" && seen(task.revision)) task.state = "stale";
  for (const blocker of b.blockers.values()) if (blocker.branch === ws.branch && blocker.state === "active" && seen(blocker.revision)) blocker.state = "stale";
  const kept = new Map<string, EvidenceRec>();
  for (const [command, item] of ws.evidence) {
    if (seen(item.revision)) ws.staleEvidence.push(item);
    else kept.set(command, item);
  }
  ws.evidence = kept;
}

/** The goals a writer was shown: the set after the last goal change at or below its base, and what its own call set before. */
function goalsShown(ws: WsRec, entry: LedgerLogEntry): Set<string> {
  let shown: number[] = [];
  for (const item of ws.goalLog) if (item.revision <= entry.baseRevision) shown = item.goals;
  const texts = new Set(shown.map((at) => ws.goalTexts[at]));
  for (const claim of ws.goals) if (claim.revision === entry.revision) texts.add(claim.text);
  return texts;
}

/** Remember the goals that stand now, unless they are the set already remembered. */
function logGoals(ws: WsRec, revision: number): void {
  const goals = ws.goals.map((claim) => {
    let at = ws.goalTexts.indexOf(claim.text);
    if (at < 0) {
      ws.goalTexts.push(claim.text);
      at = ws.goalTexts.length - 1;
    }
    return at;
  }).sort((x, y) => x - y);
  const last = ws.goalLog[ws.goalLog.length - 1];
  if (last && last.revision === revision) last.goals = goals;
  else if (!last || last.goals.join(",") !== goals.join(",")) ws.goalLog.push({ revision, goals });
}

function activeTaskByText(b: Builder, branch: string, text: string): TaskRec | undefined {
  for (const task of b.tasks.values()) {
    if (task.branch === branch && task.state === "active" && lower(task.text) === lower(text)) return task;
  }
  return undefined;
}

/** A writer that had not seen a task finished does not reopen it. In the other order, the finish lands last and wins too. */
function undoesUnseenDone(task: TaskRec, status: TaskStatus, entry: LedgerLogEntry): boolean {
  return task.state === "active" && task.status === "done" && status !== "done" && isUnseen(entry, task.revision);
}

function finishWork(b: Builder, ws: WsRec, entry: LedgerLogEntry) {
  markStale(b, ws, entry);
  ws.goals = [];
  ws.nextActions = [];
  ws.lastSealAt = null;
  ws.lastClose = { revision: entry.revision, at: entry.at ?? 0 };
  logGoals(ws, entry.revision);
}

function applyWorkstreamOp(b: Builder, entry: LedgerLogEntry, op: LedgerOp): OpOutcome {
  switch (op.type) {
    case "workstream.close": {
      const prior = b.workstreams.get(entry.branch);
      if (entry.origin !== "human" || !prior || prior.lastRevision > entry.baseRevision) {
        return refused("Closing a branch requires the owner's current view.");
      }
      // Initial web context gets the project started. It must not become the next job again
      // when the owner finishes the last real branch. A later web goal can start afresh.
      const initial = b.workstreams.get(UNOBSERVED_GIT_REF);
      if (initial && isUnobservedRepoSnapshot(initial.repo) && initial.lastRevision < prior.lastRevision &&
          ![...b.workstreams.values()].some(ws => ws !== prior && ws !== initial && !isClosed(ws))) {
        finishWork(b, initial, entry);
      }
      finishWork(b, ensureWorkstream(b, entry), entry);
      return { status: "applied" };
    }
    case "task.upsert": {
      if (op.id) {
        const task = b.tasks.get(op.id);
        if (!task) return refused(`${op.id} is not a known task`);
        if (task.branch !== entry.branch) return refused(`${op.id} belongs to branch ${task.branch}`);
        if (task.state === "dropped") return refused(`${op.id} was dropped`);
        ensureWorkstream(b, entry);
        if (undoesUnseenDone(task, op.status, entry)) return { status: "noop", id: task.id, note: `${task.id} was marked done by a call you had not seen; it stays done.` };
        task.text = op.text;
        task.status = op.status;
        task.state = "active";
        task.seq = entry.seq;
        task.revision = entry.revision;
        return { status: "applied", id: task.id };
      }
      ensureWorkstream(b, entry);
      const same = activeTaskByText(b, entry.branch, op.text);
      if (same) {
        if (undoesUnseenDone(same, op.status, entry)) return { status: "noop", id: same.id, note: `${same.id} was marked done by a call you had not seen; it stays done.` };
        same.status = op.status;
        same.seq = entry.seq;
        same.revision = entry.revision;
        return { status: "merged", id: same.id };
      }
      const id = `t-${b.counters.t}`;
      b.counters.t += 1;
      b.tasks.set(id, { id, text: op.text, status: op.status, seq: entry.seq, branch: entry.branch, state: "active", revision: entry.revision });
      return { status: "applied", id };
    }
    case "task.drop": {
      const task = b.tasks.get(op.id);
      if (!task) return refused(`${op.id} is not a known task`);
      if (task.branch !== entry.branch) return refused(`${op.id} belongs to branch ${task.branch}`);
      if (task.state === "dropped") return { status: "noop", id: task.id, note: `${task.id} was already dropped.` };
      ensureWorkstream(b, entry);
      task.state = "dropped";
      return { status: "applied", id: task.id };
    }
    case "blocker.add": {
      ensureWorkstream(b, entry);
      for (const blocker of b.blockers.values()) {
        if (blocker.branch === entry.branch && blocker.state === "active" && lower(blocker.text) === lower(op.text)) {
          return { status: "merged", id: blocker.id };
        }
      }
      const id = `b-${b.counters.b}`;
      b.counters.b += 1;
      b.blockers.set(id, { id, text: op.text, seq: entry.seq, branch: entry.branch, state: "active", revision: entry.revision });
      return { status: "applied", id };
    }
    case "blocker.resolve": {
      const blocker = b.blockers.get(op.id);
      if (!blocker) return refused(`${op.id} is not a known blocker`);
      if (blocker.branch !== entry.branch) return refused(`${op.id} belongs to branch ${blocker.branch}`);
      if (blocker.state === "resolved") return { status: "noop", id: blocker.id, note: `${blocker.id} was already resolved.` };
      ensureWorkstream(b, entry);
      blocker.state = "resolved";
      return { status: "applied", id: blocker.id };
    }
    case "evidence.record": {
      const ws = ensureWorkstream(b, entry);
      const incoming: EvidenceRec = {
        command: op.command,
        exitCode: op.exitCode,
        tree: op.tree,
        capturedBy: op.capturedBy === "hook" ? "hook" : "agent",
        // A check cannot have run after the server heard of it. A clock far ahead would otherwise keep
        // an old result in front of every later one until real time caught up.
        capturedAt: entry.at !== undefined && op.capturedAt > entry.at + CLOCK_SLACK_MS ? entry.at : op.capturedAt,
        seq: entry.seq,
        revision: entry.revision,
      };
      const current = ws.evidence.get(op.command);
      if (current && compareEvidence(incoming, current) <= 0) {
        return { status: "noop", note: "A newer or identical record for this command is already kept." };
      }
      ws.evidence.set(op.command, incoming);
      return { status: "applied" };
    }
    case "seal": {
      const ws = ensureWorkstream(b, entry);
      const origin: LedgerOrigin = entry.origin === "human" ? "human" : "agent";
      if (op.goal !== undefined) {
        // Goals are held as next actions are. A writer settles the goals it was shown and its own
        // earlier ones in the same call; goals written after its base are concurrent: they stay.
        const concurrent = ws.goals.filter((item) => isUnseen(entry, item.revision));
        // A change is a goal in force from this writer's view that none of what it was shown says again.
        const shown = goalsShown(ws, entry);
        if (shown.size > 0 && !shown.has(op.goal)) markStale(b, ws, entry);
        const goalClaim: GoalClaim = { text: op.goal, revision: entry.revision, seq: entry.seq, origin, by: entry.actor?.agent };
        ws.goals = [...concurrent.filter((item) => item.text !== op.goal), goalClaim].sort(byNextActionText);
        logGoals(ws, entry.revision);
      }
      // A writer settles the next actions it was shown (revision at or below its base) and its own
      // earlier ones in the same call. Next actions written after its base are concurrent: they stay.
      const kept = ws.nextActions.filter((claim) => isUnseen(entry, claim.revision));
      const claim: NextActionClaim = { text: op.nextAction, revision: entry.revision, seq: entry.seq, origin, by: entry.actor?.agent };
      const withoutSame = kept.filter((item) => lower(item.text) !== lower(op.nextAction));
      ws.nextActions = [...withoutSame, claim].sort(byNextActionText);
      ws.lastSealAt = entry.at ?? null;
      return ws.nextActions.length > 1
        ? { status: "applied", note: "Concurrent next actions stand side by side until a later seal settles them." }
        : { status: "applied" };
    }
    default:
      return refused("not a workstream op");
  }
}

function applyEntry(b: Builder, entry: LedgerLogEntry): OpOutcome {
  const parsed = parseLedgerOp(entry.op);
  if (!parsed.ok) return refused(`malformed op in the log: ${parsed.error}`);
  if (parsed.value.kind === "unsupported") return { status: "unsupported" };
  const op = parsed.value.op;
  // The fold takes `human` only from the caller's field, exactly, and never infers it.
  const origin: LedgerOrigin = entry.origin === "human" ? "human" : "agent";
  switch (op.type) {
    case "decision.add":
    case "decision.supersede":
    case "decision.retire":
    case "decision.amend":
    case "decision.approve":
    case "decision.unapprove":
    case "constraint.add":
    case "constraint.retire":
    case "dispute.dismiss":
      return applyItemOp(b, entry, origin, op);
    default:
      return applyWorkstreamOp(b, { ...entry, origin }, op);
  }
}

function toDisputeClaim(b: Builder, claim: Claim): DisputeClaim {
  // The question is about the words as they are now, with the reason and the author of those words.
  const head = claimHead(b, claim);
  const now = (head?.claimOn ? b.items.get(head.claimOn)?.claims.find((other) => other.replacementId === head.id) : undefined) ?? claim;
  return {
    kind: now.kind,
    origin: now.origin,
    reason: now.reason,
    itemId: now.replacementId,
    text: (now.replacementId ? b.items.get(now.replacementId)?.text : undefined) ?? null,
    seq: now.seq,
    ...(now.by ? { by: now.by } : {}),
  };
}

function claimOrder(a: DisputeClaim, b: DisputeClaim): number {
  const key = (claim: DisputeClaim) => `${claim.kind}\u0000${lower(claim.text ?? "")}\u0000${lower(claim.reason)}\u0000${claim.origin}`;
  return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
}

/**
 * A held replacement a person or a standing claim retired has its answer, so it is no longer a question for
 * the user. One that only gave way to better words is still open while those words are.
 */
function isAnswered(b: Builder, claim: Claim): boolean {
  const seen = new Set<string>();
  const settled = (id: string): boolean => {
    const rec = b.items.get(id);
    if (!rec || seen.has(id)) return true;
    seen.add(id);
    return rec.ownRetired && rec.supersededBy.every(settled);
  };
  return claim.kind === "supersede" && claim.replacementId !== null && settled(claim.replacementId);
}

function snapshot(b: Builder): LedgerState {
  const items: LedgerItem[] = [];
  const disputes: LedgerDispute[] = [];
  for (const rec of b.items.values()) {
    const classified = classify(b, rec);
    const retiredBy = decidingClaim(b, classified);
    const since = isTheirs(rec) ? rec.standingSince ?? rec.revision : null;
    let until = rec.stoodUntil ?? null;
    // One that ended before this was kept is dated by what ended it. A yes from an older page can come later than that.
    if (since !== null) until = rec.status === "retired" ? Math.max(since, until ?? retiredBy?.revision ?? 0) : null;
    items.push({
      id: rec.id,
      kind: rec.kind,
      text: rec.text,
      reason: rec.reason,
      status: rec.status,
      origin: rec.origin,
      sourceRefs: [...rec.sourceRefs].sort(),
      supersedes: rec.supersedes,
      supersededBy: [...rec.supersededBy],
      retiredReason: rec.ownRetired ? rec.ownRetiredReason : rec.roleLost ? rec.lostReason : null,
      retirement: retiredBy?.kind === "retire" ? { origin: retiredBy.origin, revision: retiredBy.revision } : null,
      approvedVia: rec.approvedVia,
      disputedWith: [...rec.disputedWith],
      branch: rec.branch,
      seq: rec.seq,
      revision: rec.revision,
      standingSince: since,
      stoodUntil: until,
    });
    // A reason change held back by a higher-standing item is a claim on it too, while the item is active
    // and the proposal says something else than it does now.
    const bar = reasonStanding(rec);
    const amends = rec.status === "retired" ? [] : rec.amends.filter((amend) => amend.standing < bar && amend.reason !== rec.reason);
    if (rec.claims.length === 0 && amends.length === 0) continue;
    const { effective, held, winners, contested } = classified;
    const open = held.filter((claim) => !isAnswered(b, claim));
    const claims = (contested ? winners : effective.length === 0 ? open : []).map((claim) => toDisputeClaim(b, claim));
    for (const amend of amends) {
      claims.push({ kind: "amend", origin: amend.origin, reason: amend.reason, itemId: null, text: null, seq: amend.seq, ...(amend.by ? { by: amend.by } : {}) });
    }
    if (claims.length) {
      disputes.push({
        id: `x:${rec.id}`,
        subject: rec.id,
        cause: contested ? "contested" : "precedence",
        claims: claims.sort(claimOrder),
      });
    }
  }
  const workstreams: LedgerWorkstream[] = [...b.workstreams.values()]
    .sort((x, y) => (x.branch < y.branch ? -1 : x.branch > y.branch ? 1 : 0))
    .map((ws) => {
      const tasksOf = (state: TaskRec["state"]) =>
        [...b.tasks.values()].filter((task) => task.branch === ws.branch && task.state === state)
          .map(({ id, text, status, seq }) => ({ id, text, status, seq }));
      const blockersOf = (state: BlockerRec["state"]) =>
        [...b.blockers.values()].filter((blocker) => blocker.branch === ws.branch && blocker.state === state)
          .map(({ id, text, seq }) => ({ id, text, seq }));
      const newestFirst = (list: EvidenceRec[]): LedgerEvidence[] =>
        [...list].sort((x, y) => compareEvidence(y, x) || (x.command < y.command ? -1 : 1))
          .map(({ command, exitCode, tree, capturedBy, capturedAt, seq }) => ({ command, exitCode, tree, capturedBy, capturedAt, seq }));
      return {
        branch: ws.branch,
        ...(ws.lastClose ? { lastClose: ws.lastClose } : {}),
        goal: ws.goals.length === 1 ? ws.goals[0].text : null,
        goals: ws.goals.map((claim) => ({ ...claim })),
        nextActions: ws.nextActions.map((claim) => ({ ...claim })),
        tasks: tasksOf("active"),
        blockers: blockersOf("active"),
        evidence: newestFirst([...ws.evidence.values()]),
        stale: { tasks: tasksOf("stale"), blockers: blockersOf("stale"), evidence: newestFirst(ws.staleEvidence) },
        repo: ws.repo,
        lastSeq: ws.lastSeq,
        lastRevision: ws.lastRevision,
        lastSealAt: ws.lastSealAt,
      };
    });
  return {
    foldVersion: LEDGER_FOLD_VERSION,
    opSeq: b.opSeq,
    revision: b.revision,
    counters: { ...b.counters },
    items,
    disputes,
    workstreams,
    outcomes: b.outcomes,
  };
}

// ---- Checkpoint ------------------------------------------------------------------------------

export type CheckpointItem = Omit<ItemRec, "sourceRefs"> & { sourceRefs: string[] };
export type CheckpointTask = TaskRec;
export type CheckpointBlocker = BlockerRec;
export type CheckpointWorkstream = Omit<WsRec, "evidence"> & { evidence: EvidenceRec[] };

/**
 * Everything the fold carries from one op to the next, as plain JSON: not only what `LedgerState`
 * shows, but the claims on each item, the held reason changes, dropped and resolved tasks and
 * blockers (so their IDs stay refused), stale lists, and the `$n` references of the call in progress.
 * Lists are in a fixed order (items, tasks, and blockers in the order they were created, workstreams
 * by branch), so two checkpoints of the same log are equal.
 */
export type LedgerCheckpoint = {
  foldVersion: number;
  /** The last seq folded. */
  opSeq: number;
  revision: number;
  counters: { d: number; c: number; t: number; b: number };
  items: CheckpointItem[];
  tasks: CheckpointTask[];
  blockers: CheckpointBlocker[];
  workstreams: CheckpointWorkstream[];
  callRefs: { revision: number; refs: Array<[number, string]> };
};

export type LedgerFold = {
  state: LedgerState;
  checkpoint: LedgerCheckpoint;
};

function newBuilder(): Builder {
  return {
    items: new Map(),
    tasks: new Map(),
    blockers: new Map(),
    workstreams: new Map(),
    counters: { d: 1, c: 1, t: 1, b: 1 },
    callRefs: { revision: 0, refs: new Map() },
    outcomes: [],
    opSeq: 0,
    revision: 0,
  };
}

/** A builder holding copies of a checkpoint, so folding on from it never changes the checkpoint. */
function builderFrom(cp: LedgerCheckpoint | null): Builder {
  const b = newBuilder();
  if (!cp) return b;
  for (const item of cp.items) {
    b.items.set(item.id, {
      ...item,
      sourceRefs: new Set(item.sourceRefs),
      claims: item.claims.map((claim) => ({ ...claim })),
      amends: item.amends.map((amend) => ({ ...amend })),
      supersededBy: [...item.supersededBy],
      disputedWith: [...item.disputedWith],
    });
  }
  for (const task of cp.tasks) b.tasks.set(task.id, { ...task });
  for (const blocker of cp.blockers) b.blockers.set(blocker.id, { ...blocker });
  for (const ws of cp.workstreams) {
    b.workstreams.set(ws.branch, {
      ...ws,
      goals: ws.goals.map((claim) => ({ ...claim })),
      goalLog: ws.goalLog.map((item) => ({ revision: item.revision, goals: [...item.goals] })),
      goalTexts: [...ws.goalTexts],
      nextActions: ws.nextActions.map((claim) => ({ ...claim })),
      evidence: new Map(ws.evidence.map((item) => [item.command, { ...item }])),
      staleEvidence: ws.staleEvidence.map((item) => ({ ...item })),
    });
  }
  b.counters = { ...cp.counters };
  b.callRefs = { revision: cp.callRefs.revision, refs: new Map(cp.callRefs.refs) };
  b.opSeq = cp.opSeq;
  b.revision = cp.revision;
  return b;
}

function checkpointOf(b: Builder): LedgerCheckpoint {
  return {
    foldVersion: LEDGER_FOLD_VERSION,
    opSeq: b.opSeq,
    revision: b.revision,
    counters: { ...b.counters },
    items: [...b.items.values()].map((rec) => ({
      ...rec,
      sourceRefs: [...rec.sourceRefs],
      claims: rec.claims.map((claim) => ({ ...claim })),
      amends: rec.amends.map((amend) => ({ ...amend })),
      supersededBy: [...rec.supersededBy],
      disputedWith: [...rec.disputedWith],
    })),
    tasks: [...b.tasks.values()].map((task) => ({ ...task })),
    blockers: [...b.blockers.values()].map((blocker) => ({ ...blocker })),
    workstreams: [...b.workstreams.values()]
      .sort((x, y) => (x.branch < y.branch ? -1 : x.branch > y.branch ? 1 : 0))
      .map((ws) => ({
        ...ws,
        goals: ws.goals.map((claim) => ({ ...claim })),
        goalLog: ws.goalLog.map((item) => ({ revision: item.revision, goals: [...item.goals] })),
        goalTexts: [...ws.goalTexts],
        nextActions: ws.nextActions.map((claim) => ({ ...claim })),
        evidence: [...ws.evidence.values()].map((item) => ({ ...item })),
        staleEvidence: ws.staleEvidence.map((item) => ({ ...item })),
      })),
    callRefs: { revision: b.callRefs.revision, refs: [...b.callRefs.refs.entries()] },
  };
}

function apply(b: Builder, log: readonly LedgerLogEntry[]): void {
  for (const entry of log) {
    b.revision = Math.max(b.revision, entry.revision);
    const outcome = applyEntry(b, entry);
    b.outcomes.push({
      seq: entry.seq,
      revision: entry.revision,
      index: entry.index,
      type: typeof entry.op?.type === "string" ? entry.op.type : "",
      outcome,
    });
    b.opSeq = entry.seq;
  }
}

function assertKnown(foldVersion: number): void {
  if (foldVersion !== LEDGER_FOLD_VERSION) {
    throw new RangeError(`Ledger fold version ${foldVersion} is not known to this code (it folds version ${LEDGER_FOLD_VERSION}).`);
  }
}

/**
 * Fold the ordered log into state. Pure: the same log always gives the same state, the log is not
 * changed, and it never throws on a log it can read (a malformed or unknown op has an outcome and no
 * effect). Only a fold version this code does not know is refused, because replaying it would be a guess.
 */
export function foldLedger(log: readonly LedgerLogEntry[], foldVersion: number = LEDGER_FOLD_VERSION): LedgerState {
  assertKnown(foldVersion);
  const b = newBuilder();
  apply(b, log);
  return snapshot(b);
}

/**
 * Continue a fold: the state after `entries` on top of a checkpoint (null for the empty ledger), and the
 * checkpoint to continue from next time. For any split of a log, folding the first part, then
 * continuing with the rest, gives exactly the state and checkpoint that folding all of it gives, except
 * that `state.outcomes` holds only the outcomes of the entries passed here. The checkpoint is not
 * changed. A checkpoint of another fold version is refused, because continuing from it would be a guess.
 */
export function foldLedgerFrom(from: LedgerCheckpoint | null, entries: readonly LedgerLogEntry[]): LedgerFold {
  if (from) assertKnown(from.foldVersion);
  const b = builderFrom(from);
  apply(b, entries);
  return { state: snapshot(b), checkpoint: checkpointOf(b) };
}

/**
 * A checkpoint an older fold left, as this fold goes on from it: the same records under the same numbers,
 * with every item's status read again off its claims by this fold's rules. Null when its records differ.
 */
export function upgradeCheckpoint(cp: LedgerCheckpoint): LedgerCheckpoint | null {
  if (cp.foldVersion < LEDGER_CHECKPOINT_READABLE_SINCE || cp.foldVersion > LEDGER_FOLD_VERSION) return null;
  const b = builderFrom(cp);
  for (const item of b.items.values()) if (item.claims.length && !item.claimOn) settleUp(b, item.id);
  return checkpointOf(b);
}

/** The state a checkpoint stands for, with no outcomes. */
export function stateOfCheckpoint(cp: LedgerCheckpoint | null): LedgerState {
  if (cp) assertKnown(cp.foldVersion);
  return snapshot(builderFrom(cp));
}

/** Active items of a kind: everything not retired, in log order. */
export function activeItems(state: LedgerState, kind: ItemKind): LedgerItem[] {
  return state.items.filter((item) => item.kind === kind && item.status !== "retired");
}

export function findItem(state: LedgerState, id: string): LedgerItem | undefined {
  return state.items.find((item) => item.id === id);
}

export function workstreamOf(state: LedgerState, branch: string): LedgerWorkstream | undefined {
  return state.workstreams.find((ws) => ws.branch === branch);
}

export function isClosed(ws: Pick<LedgerWorkstream, "lastClose" | "goals" | "repo" | "lastRevision"> | undefined): boolean {
  if (!ws?.lastClose || ws.goals.length) return false;
  // The owner's next action or blocker can start fresh web context without a goal.
  // Named branches still require an explicit goal and the close revision remains a stale-write guard.
  return !(ws.repo && isUnobservedRepoSnapshot(ws.repo) && ws.lastRevision > ws.lastClose.revision);
}

/** Which kind of work a branch with none of its own is shown first; `latestWorkstream` says why. */
export function workstreamRank(ws: { branch: string; repo?: { commit: string; branch: string } | null }): number {
  return ws.repo && isUnobservedRepoSnapshot(ws.repo) ? 0 : ws.branch === "HEAD" ? 1 : 2;
}

/**
 * The workstream with the latest activity, for a branch that has none yet (the ledger plus this one, labeled).
 * A named branch comes before work saved with no branch checked out (`HEAD`), which every detached
 * checkout shares, and either comes before what was only written on the web.
 */
export function latestWorkstream(state: LedgerState): LedgerWorkstream | undefined {
  let latest: LedgerWorkstream | undefined;
  for (const ws of state.workstreams) {
    if (isClosed(ws)) continue;
    const over = latest ? workstreamRank(ws) - workstreamRank(latest) : 1;
    if (over > 0 || (over === 0 && latest && ws.lastSeq > latest.lastSeq)) latest = ws;
  }
  return latest;
}

/** An item that an open dispute is about, or that is a claim in one. */
export function isContested(state: LedgerState, item: LedgerItem): boolean {
  return item.status === "disputed" || state.disputes.some((dispute) => dispute.subject === item.id);
}
