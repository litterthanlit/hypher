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
 */
import type { RepoSnapshot } from "./structuredHandoff";
import {
  callRefIndex,
  parseLedgerOp,
  type LedgerLogEntry,
  type LedgerOp,
  type LedgerOrigin,
  type TaskStatus,
} from "./ledgerOps";

/** Bump when the fold changes meaning. A fixed fold is replayed from the log, never patched. */
export const LEDGER_FOLD_VERSION = 1;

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
  /** The verified capture that approved it. */
  approvedVia: string | null;
  /** Competing items in the same dispute: sibling replacements, or the item a held candidate would replace. */
  disputedWith: string[];
  /** The branch it was recorded on. */
  branch: string;
  seq: number;
  revision: number;
};

export type DisputeClaim = {
  kind: "retire" | "supersede";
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
export type LedgerEvidence = { command: string; exitCode: number; tree: string; capturedBy: "agent"; capturedAt: number; seq: number };

/** One writer's next action. Several claims on a branch mean writers disagreed and none has settled it. */
export type NextActionClaim = { text: string; revision: number; seq: number; origin: LedgerOrigin; by?: string };

export type LedgerWorkstream = {
  branch: string;
  goal: string | null;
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
  origin: LedgerOrigin;
  opStanding: number;
  reason: string;
  replacementId: string | null;
  by?: string;
};

type ItemRec = {
  id: string;
  kind: ItemKind;
  text: string;
  reason: string | null;
  origin: LedgerOrigin;
  sourceRefs: Set<string>;
  approvedVia: string | null;
  branch: string;
  seq: number;
  revision: number;
  /** The item this one was proposed to replace, whether or not the claim stands. */
  claimOn: string | null;
  claims: Claim[];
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

type TaskRec = LedgerTask & { branch: string; state: "active" | "stale" | "dropped" };
type BlockerRec = LedgerBlocker & { branch: string; state: "active" | "stale" | "resolved" };
type WsRec = {
  branch: string;
  goal: string | null;
  nextActions: NextActionClaim[];
  evidence: Map<string, LedgerEvidence>;
  staleEvidence: LedgerEvidence[];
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
  /** Per call revision: op index to the item that op created or merged into, for `$n` references. */
  callRefs: Map<number, Map<number, string>>;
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

function claimStanding(b: Builder, claim: Claim): number {
  if (claim.kind === "retire" || !claim.replacementId) return claim.opStanding;
  const replacement = b.items.get(claim.replacementId);
  return Math.max(claim.opStanding, replacement ? itemStanding(replacement) : 0);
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

/** A replacement that its own claims already retired does not compete for the item it replaced. */
function isDead(b: Builder, claim: Claim): boolean {
  if (claim.kind !== "supersede" || !claim.replacementId) return false;
  return b.items.get(claim.replacementId)?.ownRetired ?? false;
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

/** Read the status of an item and of the replacements proposed for it off its set of claims. */
function settle(b: Builder, subject: ItemRec): void {
  const { effective, live, winners, contested } = classify(b, subject);
  subject.ownRetired = effective.length > 0;
  const pool = live.length ? winners : effective;
  const retire = pool.find((claim) => claim.kind === "retire");
  // Code-unit order, not a locale's, so every runtime picks the same reason.
  const replace = pool.filter((claim) => claim.kind === "supersede").sort((x, y) => (replacementText(b, x) < replacementText(b, y) ? -1 : replacementText(b, x) > replacementText(b, y) ? 1 : 0))[0];
  subject.ownRetiredReason = (retire ?? replace)?.reason ?? null;
  subject.supersededBy = effective.filter((claim) => claim.kind === "supersede" && claim.replacementId).map((claim) => claim.replacementId as string).sort(byIdNumber);
  const siblings = contested ? winners.filter((claim) => claim.kind === "supersede").map((claim) => claim.replacementId as string) : [];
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
  }
  refreshStatus(subject);
}

/** Settle an item, then the item it was proposed to replace, and so on up: a replacement's state decides its parent's. */
function settleUp(b: Builder, id: string): void {
  const seen = new Set<string>();
  let rec = b.items.get(id);
  while (rec && !seen.has(rec.id)) {
    seen.add(rec.id);
    settle(b, rec);
    rec = rec.claimOn ? b.items.get(rec.claimOn) : undefined;
  }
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
    id, kind, text, reason, origin,
    sourceRefs: new Set(refs ?? []),
    approvedVia: null,
    branch: entry.branch,
    seq: entry.seq,
    revision: entry.revision,
    claimOn,
    claims: [],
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
function mergeInto(b: Builder, rec: ItemRec, origin: LedgerOrigin, refs: readonly string[] | undefined): void {
  let raised = false;
  if (origin === "human" && rec.origin !== "human") {
    rec.origin = "human";
    raised = true;
  }
  for (const ref of refs ?? []) rec.sourceRefs.add(ref);
  if (raised) settleUp(b, rec.id);
}

function rememberRef(b: Builder, entry: LedgerLogEntry, id: string): void {
  let calls = b.callRefs.get(entry.revision);
  if (!calls) {
    calls = new Map();
    b.callRefs.set(entry.revision, calls);
  }
  calls.set(entry.index, id);
}

function refused(reason: string): OpOutcome {
  return { status: "refused", reason };
}

function resolveItem(b: Builder, entry: LedgerLogEntry, id: string, kind: ItemKind): ItemRec | string {
  let resolved = id;
  const index = callRefIndex(id);
  if (index !== null) {
    const found = index < entry.index ? b.callRefs.get(entry.revision)?.get(index) : undefined;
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

function addRetireClaim(b: Builder, subject: ItemRec, entry: LedgerLogEntry, origin: LedgerOrigin, reason: string): OpOutcome {
  const standing = originStanding(origin);
  if (subject.claims.some((claim) => claim.kind === "retire" && claim.opStanding === standing)) {
    return { status: "noop", id: subject.id, note: `${subject.id} already has this retirement on record.` };
  }
  const claim: Claim = { kind: "retire", seq: entry.seq, origin, opStanding: standing, reason, replacementId: null, by: entry.actor?.agent };
  subject.claims.push(claim);
  settleUp(b, subject.id);
  return claimStands(b, subject, claim) ? { status: "applied", id: subject.id } : { status: "disputed", subject: subject.id };
}

function applyItemOp(b: Builder, entry: LedgerLogEntry, origin: LedgerOrigin, op: LedgerOp): OpOutcome {
  switch (op.type) {
    case "decision.add":
    case "constraint.add": {
      const kind: ItemKind = op.type === "decision.add" ? "decision" : "constraint";
      const match = activeByText(b, kind, op.text);
      if (match) {
        mergeInto(b, match, origin, op.sourceRefs);
        rememberRef(b, entry, match.id);
        return { status: "merged", id: match.id };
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
        mergeInto(b, match, origin, op.sourceRefs);
        rememberRef(b, entry, match.id);
        // Someone already recorded the replacement. If it was proposed for this item the claim exists;
        // otherwise the item is retired in its favour.
        if (match.claimOn !== subject.id) addRetireClaim(b, subject, entry, origin, op.reason);
        return { status: "merged", id: match.id };
      }
      const replacement = newItem(b, "decision", entry, origin, op.text, op.reason, op.sourceRefs, subject.id);
      rememberRef(b, entry, replacement.id);
      const claim: Claim = {
        kind: "supersede", seq: entry.seq, origin, opStanding: originStanding(origin),
        reason: op.reason, replacementId: replacement.id, by: entry.actor?.agent,
      };
      subject.claims.push(claim);
      settleUp(b, subject.id);
      return claimStands(b, subject, claim)
        ? { status: "applied", id: replacement.id }
        : { status: "disputed", subject: subject.id, id: replacement.id };
    }
    case "decision.retire":
    case "constraint.retire": {
      const subject = resolveItem(b, entry, op.id, op.type === "decision.retire" ? "decision" : "constraint");
      if (typeof subject === "string") return refused(subject);
      return addRetireClaim(b, subject, entry, origin, op.reason);
    }
    case "decision.approve": {
      const subject = resolveItem(b, entry, op.id, "decision");
      if (typeof subject === "string") return refused(subject);
      if (!entry.verifiedCaptureRef || entry.verifiedCaptureRef !== op.captureRef) {
        return refused("The capture is not verified as a project-owned, active capture pinned as a decision.");
      }
      if (subject.approvedVia) return { status: "noop", id: subject.id, note: `${subject.id} is already approved.` };
      subject.approvedVia = op.captureRef;
      settleUp(b, subject.id);
      if (subject.status === "retired") {
        subject.approvedVia = null;
        settleUp(b, subject.id);
        return refused(`${subject.id} is retired and stays retired: a claim of equal or higher standing replaced it.`);
      }
      return { status: "applied", id: subject.id };
    }
    default:
      return refused("not an item op");
  }
}

function compareEvidence(a: LedgerEvidence, b: LedgerEvidence): number {
  return a.capturedAt - b.capturedAt || (a.tree < b.tree ? -1 : a.tree > b.tree ? 1 : 0) || a.exitCode - b.exitCode;
}

/** The fixed order of several next actions: by text, so arrival order never shows. */
function byNextActionText(a: NextActionClaim, b: NextActionClaim): number {
  return lower(a.text) < lower(b.text) ? -1 : lower(a.text) > lower(b.text) ? 1 : a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
}

function ensureWorkstream(b: Builder, entry: LedgerLogEntry): WsRec {
  let ws = b.workstreams.get(entry.branch);
  if (!ws) {
    ws = { branch: entry.branch, goal: null, nextActions: [], evidence: new Map(), staleEvidence: [], repo: null, lastSeq: 0, lastRevision: 0, lastSealAt: null };
    b.workstreams.set(entry.branch, ws);
  }
  ws.lastSeq = entry.seq;
  ws.lastRevision = entry.revision;
  if (entry.repo) ws.repo = entry.repo;
  return ws;
}

/** A changed goal moves the old tasks, blockers, and evidence out of the note. */
function markStale(b: Builder, ws: WsRec): void {
  for (const task of b.tasks.values()) if (task.branch === ws.branch && task.state === "active") task.state = "stale";
  for (const blocker of b.blockers.values()) if (blocker.branch === ws.branch && blocker.state === "active") blocker.state = "stale";
  ws.staleEvidence.push(...ws.evidence.values());
  ws.evidence = new Map();
}

function activeTaskByText(b: Builder, branch: string, text: string): TaskRec | undefined {
  for (const task of b.tasks.values()) {
    if (task.branch === branch && task.state === "active" && lower(task.text) === lower(text)) return task;
  }
  return undefined;
}

function applyWorkstreamOp(b: Builder, entry: LedgerLogEntry, op: LedgerOp): OpOutcome {
  switch (op.type) {
    case "task.upsert": {
      if (op.id) {
        const task = b.tasks.get(op.id);
        if (!task) return refused(`${op.id} is not a known task`);
        if (task.branch !== entry.branch) return refused(`${op.id} belongs to branch ${task.branch}`);
        if (task.state === "dropped") return refused(`${op.id} was dropped`);
        ensureWorkstream(b, entry);
        task.text = op.text;
        task.status = op.status;
        task.state = "active";
        task.seq = entry.seq;
        return { status: "applied", id: task.id };
      }
      ensureWorkstream(b, entry);
      const same = activeTaskByText(b, entry.branch, op.text);
      if (same) {
        same.status = op.status;
        same.seq = entry.seq;
        return { status: "merged", id: same.id };
      }
      const id = `t-${b.counters.t}`;
      b.counters.t += 1;
      b.tasks.set(id, { id, text: op.text, status: op.status, seq: entry.seq, branch: entry.branch, state: "active" });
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
      b.blockers.set(id, { id, text: op.text, seq: entry.seq, branch: entry.branch, state: "active" });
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
      const incoming: LedgerEvidence = { command: op.command, exitCode: op.exitCode, tree: op.tree, capturedBy: "agent", capturedAt: op.capturedAt, seq: entry.seq };
      const current = ws.evidence.get(op.command);
      if (current && compareEvidence(incoming, current) <= 0) {
        return { status: "noop", note: "A newer or identical record for this command is already kept." };
      }
      ws.evidence.set(op.command, incoming);
      return { status: "applied" };
    }
    case "seal": {
      const ws = ensureWorkstream(b, entry);
      if (op.goal !== undefined) {
        if (ws.goal !== null && ws.goal !== op.goal) markStale(b, ws);
        ws.goal = op.goal;
      }
      // A writer settles the next actions it was shown (revision at or below its base) and its own
      // earlier ones in the same call. Next actions written after its base are concurrent: they stay.
      const kept = ws.nextActions.filter((claim) => claim.revision > entry.baseRevision && claim.revision !== entry.revision);
      const claim: NextActionClaim = { text: op.nextAction, revision: entry.revision, seq: entry.seq, origin: entry.origin === "human" ? "human" : "agent", by: entry.actor?.agent };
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
    case "decision.approve":
    case "constraint.add":
    case "constraint.retire":
      return applyItemOp(b, entry, origin, op);
    default:
      return applyWorkstreamOp(b, { ...entry, origin }, op);
  }
}

function toDisputeClaim(b: Builder, claim: Claim): DisputeClaim {
  const replacement = claim.replacementId ? b.items.get(claim.replacementId) : undefined;
  return {
    kind: claim.kind,
    origin: claim.origin,
    reason: claim.reason,
    itemId: claim.replacementId,
    text: replacement?.text ?? null,
    seq: claim.seq,
    ...(claim.by ? { by: claim.by } : {}),
  };
}

function claimOrder(a: DisputeClaim, b: DisputeClaim): number {
  const key = (claim: DisputeClaim) => `${claim.kind}\u0000${lower(claim.text ?? "")}\u0000${lower(claim.reason)}\u0000${claim.origin}`;
  return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
}

function snapshot(b: Builder): LedgerState {
  const items: LedgerItem[] = [];
  const disputes: LedgerDispute[] = [];
  for (const rec of b.items.values()) {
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
      approvedVia: rec.approvedVia,
      disputedWith: [...rec.disputedWith],
      branch: rec.branch,
      seq: rec.seq,
      revision: rec.revision,
    });
    if (rec.claims.length === 0) continue;
    const { effective, held, winners, contested } = classify(b, rec);
    const claims = contested ? winners : held.length > 0 && effective.length === 0 ? held : [];
    if (claims.length) {
      disputes.push({
        id: `x:${rec.id}`,
        subject: rec.id,
        cause: contested ? "contested" : "precedence",
        claims: claims.map((claim) => toDisputeClaim(b, claim)).sort(claimOrder),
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
      const newestFirst = (list: LedgerEvidence[]) => [...list].sort((x, y) => compareEvidence(y, x) || (x.command < y.command ? -1 : 1));
      return {
        branch: ws.branch,
        goal: ws.goal,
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

/**
 * Fold the ordered log into state. Pure: the same log always gives the same state, the log is not
 * changed, and it never throws on a log it can read (a malformed or unknown op has an outcome and no
 * effect). Only a fold version this code does not know is refused, because replaying it would be a guess.
 */
export function foldLedger(log: readonly LedgerLogEntry[], foldVersion: number = LEDGER_FOLD_VERSION): LedgerState {
  if (foldVersion !== LEDGER_FOLD_VERSION) {
    throw new RangeError(`Ledger fold version ${foldVersion} is not known to this code (it folds version ${LEDGER_FOLD_VERSION}).`);
  }
  const b: Builder = {
    items: new Map(),
    tasks: new Map(),
    blockers: new Map(),
    workstreams: new Map(),
    counters: { d: 1, c: 1, t: 1, b: 1 },
    callRefs: new Map(),
    outcomes: [],
    opSeq: 0,
    revision: 0,
  };
  for (const entry of log) {
    const outcome = applyEntry(b, entry);
    b.outcomes.push({
      seq: entry.seq,
      revision: entry.revision,
      index: entry.index,
      type: typeof entry.op?.type === "string" ? entry.op.type : "",
      outcome,
    });
    b.opSeq = entry.seq;
    b.revision = Math.max(b.revision, entry.revision);
  }
  return snapshot(b);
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

/** The workstream with the latest activity, for a branch that has none yet (the ledger plus this one, labeled). */
export function latestWorkstream(state: LedgerState): LedgerWorkstream | undefined {
  let latest: LedgerWorkstream | undefined;
  for (const ws of state.workstreams) if (!latest || ws.lastSeq > latest.lastSeq) latest = ws;
  return latest;
}

/** An item that an open dispute is about, or that is a claim in one. */
export function isContested(state: LedgerState, item: LedgerItem): boolean {
  return item.status === "disputed" || state.disputes.some((dispute) => dispute.subject === item.id);
}
