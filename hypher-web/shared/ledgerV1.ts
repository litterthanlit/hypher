/**
 * The v1 compatibility view of the decision ledger (M2 slice 2): the window an installed CLI is shown,
 * and how a v1 snapshot it saves becomes ops. Pure TypeScript with no database, network, or Node.
 * Nothing calls this yet.
 *
 * An installed CLI refuses more than eight of anything, so the window holds at most eight decisions
 * and eight constraints, and items outside it are untouched when an old caller re-saves. A v1 snapshot
 * is diffed against the view the caller was shown (the base), never against the current state, so what
 * the caller was not shown is never at risk and what newer revisions changed is not overwritten.
 */
import type { HandoffDecision, HandoffEvidence, HandoffProposalV1, HandoffSource, RepoSnapshot } from "./structuredHandoff";
import {
  activeItems,
  findItem,
  isClosed,
  isContested,
  latestWorkstream,
  workstreamOf,
  type ItemKind,
  type LedgerItem,
  type LedgerState,
  type LedgerWorkstream,
} from "./ledgerFold";
import { LEDGER_MAX_GOAL, LEDGER_MAX_SOURCE_REFS, LEDGER_MAX_TEXT, type LedgerOp } from "./ledgerOps";

/** What `MAX_ITEMS` allows a v1 reader (`structuredHandoff`): the window never holds more. */
export const V1_WINDOW_MAX = 8;
export const NO_GOAL_YET = "No goal recorded on this branch yet.";
export const NO_ACTIVE_WORK = "No active work. Start a new goal only from the user's current request.";
export const NO_NEXT_ACTION_YET = "No next action recorded on this branch yet; ask the user what to do next.";
/** A handoff needs one decision; a ledger with none shows this, and the diff never treats it as one. */
export const NO_DECISION_YET = "No decision recorded in the ledger yet.";
const NO_DECISION_REASON = "Placeholder: a handoff needs at least one decision.";
const LEDGER_SOURCE = { ref: "hypher-ledger", label: "Hypher decision ledger", kind: "agent_report" } as const;

/** The IDs behind a window, parallel to its lists, so a later diff knows which item each line was. */
export type WindowIndex = {
  constraints: string[];
  decisions: string[];
  completed: string[];
  unverified: string[];
  blockers: string[];
};

export type LedgerWindow = { proposal: HandoffProposalV1; index: WindowIndex };

function lower(text: string): string {
  return text.toLowerCase();
}

function newestFirst<T extends { seq: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => b.seq - a.seq);
}

/** One next action as the v1 field shows it; several that nobody has settled are shown together. */
export function windowNextAction(ws: LedgerWorkstream | undefined, state?: LedgerState): string {
  if (isClosed(ws) || (!ws && state?.workstreams.length && !latestWorkstream(state))) return NO_ACTIVE_WORK;
  const claims = ws?.nextActions ?? [];
  if (claims.length === 0) return NO_NEXT_ACTION_YET;
  if (claims.length === 1) return claims[0].text;
  return listedNextActions(claims, "next actions. Ask only about conflicts or priorities the user must decide.");
}

function listedNextActions(claims: LedgerWorkstream["nextActions"], guidance: string): string {
  const joined = `${claims.length} ${guidance} ${claims
    .map((claim, index) => `${index + 1}) ${claim.text}`)
    .join(" ")}`;
  return joined.length > LEDGER_MAX_TEXT ? `${joined.slice(0, LEDGER_MAX_TEXT - 1)}…` : joined;
}

/** The goal as the v1 field shows it; several that nobody has settled are shown together, as next actions are. */
export function windowGoal(ws: LedgerWorkstream | undefined): string {
  const claims = ws?.goals ?? [];
  if (claims.length === 0) return NO_GOAL_YET;
  if (claims.length === 1) return claims[0].text;
  const joined = `${claims.length} goals were recorded and not settled; ask the user which applies: ${claims
    .map((claim, index) => `${index + 1}) ${claim.text}`)
    .join(" ")}`;
  return joined.length > LEDGER_MAX_GOAL ? `${joined.slice(0, LEDGER_MAX_GOAL - 1)}…` : joined;
}

/** An agent's proposal held back by precedence: it is in the dispute, not a decision to carry. */
function isHeldCandidate(item: LedgerItem): boolean {
  return item.status === "disputed" && item.supersedes === null;
}

/**
 * The v1 snapshot view of one branch plus the ledger: at most eight decisions and eight constraints,
 * human-sourced constraints and approved or disputed decisions first, then newest. It parses with the
 * strict `parseHandoffProposal`. `repo` is the writer's repository snapshot.
 */
export function buildV1Window(input: { state: LedgerState; repo: RepoSnapshot }): LedgerWindow {
  const { state, repo } = input;
  const ws = workstreamOf(state, repo.branch);

  const constraints = activeItems(state, "constraint")
    .sort((a, b) => Number(b.origin === "human") - Number(a.origin === "human") || b.seq - a.seq)
    .slice(0, V1_WINDOW_MAX);
  const decisions = activeItems(state, "decision")
    .filter((item) => !isHeldCandidate(item))
    .sort((a, b) => Number(isFirst(state, b)) - Number(isFirst(state, a)) || b.seq - a.seq)
    .slice(0, V1_WINDOW_MAX);

  // Sources are rebuilt from what the items cite. An approving capture is a stored source; the rest
  // are agent reports. A handoff needs one source, so an empty set gets the ledger's own.
  const approving = new Set(decisions.flatMap((item) => (item.approvedVia ? [item.approvedVia] : [])));
  const refs: string[] = [];
  for (const ref of approving) if (!refs.includes(ref)) refs.push(ref);
  for (const item of decisions) for (const ref of item.sourceRefs) if (!refs.includes(ref)) refs.push(ref);
  const shown = refs.slice(0, LEDGER_MAX_SOURCE_REFS);
  const sources: HandoffSource[] = shown.map((ref) =>
    approving.has(ref) ? { ref, kind: "capture", sourceId: ref } : { ref, kind: "agent_report" }
  );
  if (sources.length === 0) sources.push({ ...LEDGER_SOURCE });

  const proposalDecisions: HandoffDecision[] = decisions.map((item) => {
    const cited = [...(item.approvedVia ? [item.approvedVia] : []), ...item.sourceRefs]
      .filter((ref, index, all) => shown.includes(ref) && all.indexOf(ref) === index);
    const replaced = item.supersedes ? findItem(state, item.supersedes) : undefined;
    return {
      decision: item.text,
      reason: item.reason ?? "",
      ...(item.status === "approved" ? { status: "approved" as const } : {}),
      ...(cited.length ? { sourceRefs: cited } : {}),
      ...(replaced ? { supersedes: replaced.text } : {}),
    };
  });
  if (proposalDecisions.length === 0) proposalDecisions.push({ decision: NO_DECISION_YET, reason: NO_DECISION_REASON });

  const tasks = ws?.tasks ?? [];
  const done = newestFirst(tasks.filter((task) => task.status === "done")).slice(0, V1_WINDOW_MAX);
  const unverified = newestFirst(tasks.filter((task) => task.status !== "done")).slice(0, V1_WINDOW_MAX);
  const blockers = newestFirst(ws?.blockers ?? []).slice(0, V1_WINDOW_MAX);
  const evidence: HandoffEvidence[] = (ws?.evidence ?? []).slice(0, V1_WINDOW_MAX).map((item) => ({
    command: item.command,
    exitCode: item.exitCode,
    tree: item.tree,
    capturedBy: item.capturedBy,
    capturedAt: item.capturedAt,
  }));

  const proposal: HandoffProposalV1 = {
    schemaVersion: 1,
    goal: windowGoal(ws),
    constraints: constraints.map((item) => item.text),
    decisions: proposalDecisions,
    completed: done.map((task) => task.text),
    unverified: unverified.map((task) => task.text),
    blockers: blockers.map((blocker) => blocker.text),
    nextAction: windowNextAction(ws, state),
    sources,
    repo,
    ...(evidence.length ? { evidence } : {}),
  };
  return {
    proposal,
    index: {
      constraints: constraints.map((item) => item.id),
      decisions: decisions.length ? decisions.map((item) => item.id) : [""],
      completed: done.map((task) => task.id),
      unverified: unverified.map((task) => task.id),
      blockers: blockers.map((blocker) => blocker.id),
    },
  };
}

function isFirst(state: LedgerState, item: LedgerItem): boolean {
  return item.status === "approved" || isContested(state, item);
}

function findByText(state: LedgerState, kind: ItemKind, text: string): LedgerItem | undefined {
  const matches = state.items.filter((item) => item.kind === kind && lower(item.text) === lower(text));
  return matches.find((item) => item.status !== "retired") ?? matches[matches.length - 1];
}

/**
 * The IDs behind a base view that did not keep them, found by text in the current state. Used when
 * the stored base row has no index; a line that matches nothing gets "" and is never touched.
 */
export function indexFromState(proposal: HandoffProposalV1, state: LedgerState): WindowIndex {
  const ws = workstreamOf(state, proposal.repo.branch);
  const task = (text: string) => ws?.tasks.find((item) => lower(item.text) === lower(text))?.id ?? "";
  return {
    constraints: proposal.constraints.map((text) => findByText(state, "constraint", text)?.id ?? ""),
    decisions: proposal.decisions.map((item) => findByText(state, "decision", item.decision)?.id ?? ""),
    completed: proposal.completed.map(task),
    unverified: proposal.unverified.map(task),
    blockers: proposal.blockers.map((text) => ws?.blockers.find((item) => lower(item.text) === lower(text))?.id ?? ""),
  };
}

export type V1SaveResult =
  | {
      ok: true;
      /** The ops of the save. `$n` in a `decision.approve` refers to the op at index n of this list. */
      ops: LedgerOp[];
      /** The base was older than the head and the save merged cleanly onto the newer state. */
      rebased: boolean;
    }
  | {
      ok: false;
      status: 400 | 409;
      /** `stale-revision` is the same 409 a stale v1 save gets today. */
      code: "invalid" | "stale-revision";
      error: string;
      headRevision: number;
      conflicts?: string[];
    };

/** The ledger form of a snapshot decision's sources: stored sources by their ID, agent reports by label. */
function ledgerRefs(snapshot: HandoffProposalV1, decision: HandoffDecision): string[] | undefined {
  const refs: string[] = [];
  for (const ref of decision.sourceRefs ?? []) {
    const source = snapshot.sources.find((item) => item.ref === ref);
    const value = source && (source.kind === "capture" || source.kind === "agent_event") && source.sourceId ? source.sourceId : ref;
    if (!refs.includes(value)) refs.push(value);
  }
  return refs.length ? refs.slice(0, LEDGER_MAX_SOURCE_REFS) : undefined;
}

function captureOf(snapshot: HandoffProposalV1, decision: HandoffDecision): string | null {
  for (const ref of decision.sourceRefs ?? []) {
    const source = snapshot.sources.find((item) => item.ref === ref);
    if (source?.kind === "capture" && source.sourceId) return source.sourceId;
  }
  return null;
}

const taskList = (status: string): "completed" | "unverified" => (status === "done" ? "completed" : "unverified");

/**
 * Turn a v1 snapshot into ops. Three sides: the base view (what the caller was shown), the snapshot,
 * and the current state. The snapshot is diffed against the base; the ops name items by ID, so
 * applying them rebases the save onto the current state.
 *
 * - A decision new in the snapshot is `decision.add`, or `decision.supersede` when `supersedes` names
 *   a base decision. A base decision that vanishes with no supersession is refused, as today. A carried
 *   decision whose reason changed in place is `decision.amend`.
 * - A constraint missing from the snapshot is kept: a v1 snapshot cannot say "retire". When the
 *   missing one is human-sourced, the omission is sent as a `constraint.retire`, so the fold files
 *   the dispute and the constraint stays.
 * - With `snapshotIsWhole` the newest snapshot is all an agent is shown, so a constraint it left out is
 *   gone and every such omission is a `constraint.retire`. A source a carried decision newly cites is a
 *   `decision.add` of the same words, which the fold merges: sources only ever go up.
 * - Tasks, unverified work, and blockers the caller saw and removed are removed; ones others added
 *   since stay. Lines outside the window were never shown and are never touched.
 * - Goal and next action apply to the writer's branch. A changed goal moves the branch's old lists
 *   out of the note, so the lists the snapshot holds are said again after the seal.
 * - Evidence the base did not hold is recorded; evidence only accumulates.
 * - A save older than the head that merges cleanly succeeds. One that touches what newer revisions
 *   changed gets the same 409 a stale save gets today, as a result value.
 */
export function planV1Save(input: {
  base: { proposal: HandoffProposalV1; index?: WindowIndex };
  baseRevision: number;
  headRevision: number;
  snapshot: HandoffProposalV1;
  state: LedgerState;
  /** The snapshot replaced the one before it, as it does while the ledger is `off` or in `shadow`. */
  snapshotIsWhole?: boolean;
}): V1SaveResult {
  const { base, snapshot, state, baseRevision, headRevision } = input;
  const invalid = (error: string): V1SaveResult => ({ ok: false, status: 400, code: "invalid", error, headRevision });
  if (baseRevision > headRevision) {
    return invalid(`baseRevision ${baseRevision} is above the current revision ${headRevision}.`);
  }
  const ws = workstreamOf(state, snapshot.repo.branch);
  const index = base.index ?? indexFromState(base.proposal, state);
  const ops: LedgerOp[] = [];
  const conflicts: string[] = [];

  // Decisions.
  const isPlaceholder = (item: HandoffDecision) => item.decision === NO_DECISION_YET;
  const baseDecisions = base.proposal.decisions
    .map((decision, at) => ({ decision, id: index.decisions[at] ?? "" }))
    .filter((entry) => !isPlaceholder(entry.decision));
  const baseDecisionByText = new Map(baseDecisions.map((entry) => [lower(entry.decision.decision), entry]));
  const snapshotDecisions = snapshot.decisions.filter((item) => !isPlaceholder(item));
  const snapshotKeys = new Set(snapshotDecisions.map((item) => lower(item.decision)));
  const replaced = new Set<string>();
  for (const decision of snapshotDecisions) {
    const known = baseDecisionByText.get(lower(decision.decision));
    if (known) {
      if (decision.status === "approved" && known.decision.status !== "approved" && known.id) {
        const captureRef = captureOf(snapshot, decision);
        if (!captureRef) return invalid(`Approved decision requires a linked, project-owned pinned decision capture: ${decision.decision}`);
        ops.push({ type: "decision.approve", id: known.id, captureRef });
      }
      // A reason edited in place. Only an active decision with a reason the ledger accepts gets an op; the
      // comparison with the window names anything else. A reason that someone else changed since the
      // caller saw it is a conflict, as a changed goal is.
      const current = known.id ? findItem(state, known.id) : undefined;
      if (current && current.status !== "retired" && decision.reason !== known.decision.reason) {
        if (current.reason !== null && current.reason !== known.decision.reason && current.reason !== decision.reason) {
          conflicts.push(`the reason of ${current.id} was changed since you saw it`);
        } else if (current.reason !== decision.reason && decision.reason.trim() && decision.reason.length <= LEDGER_MAX_TEXT) {
          ops.push({ type: "decision.amend", id: current.id, reason: decision.reason });
        }
      }
      if (input.snapshotIsWhole && current && current.status !== "retired" && current.reason) {
        const cited = new Set([...current.sourceRefs, current.approvedVia]);
        const added = (ledgerRefs(snapshot, decision) ?? []).filter((ref) => !cited.has(ref));
        if (added.length) ops.push({ type: "decision.add", text: current.text, reason: current.reason, sourceRefs: added });
      }
      continue;
    }
    if (decision.supersedes) {
      const key = lower(decision.supersedes);
      const old = baseDecisionByText.get(key);
      if (!old || !old.id || replaced.has(key) || snapshotKeys.has(key)) {
        return invalid(`Invalid decision supersession: ${decision.supersedes}`);
      }
      replaced.add(key);
      const current = findItem(state, old.id);
      if (!current || current.status === "retired") {
        conflicts.push(`${old.id} was retired or replaced since you saw it`);
        continue;
      }
      ops.push({ type: "decision.supersede", id: old.id, text: decision.decision, reason: decision.reason, ...optionalRefs(snapshot, decision) });
    } else {
      ops.push({ type: "decision.add", text: decision.decision, reason: decision.reason, ...optionalRefs(snapshot, decision) });
    }
    if (decision.status === "approved") {
      const captureRef = captureOf(snapshot, decision);
      if (!captureRef) return invalid(`Approved decision requires a linked, project-owned pinned decision capture: ${decision.decision}`);
      ops.push({ type: "decision.approve", id: `$${ops.length - 1}`, captureRef });
    }
  }
  for (const entry of baseDecisions) {
    const key = lower(entry.decision.decision);
    if (snapshotKeys.has(key) || replaced.has(key)) continue;
    const current = entry.id ? findItem(state, entry.id) : undefined;
    if (current && current.status !== "retired") {
      return invalid(`Decision cannot disappear without sourced supersession: ${entry.decision.decision}`);
    }
  }

  // Constraints. In mode `on` an omission is not a retirement, except that a human-sourced one files a dispute.
  const baseConstraints = base.proposal.constraints.map((text, at) => ({ text, id: index.constraints[at] ?? "" }));
  const baseConstraintKeys = new Set(baseConstraints.map((entry) => lower(entry.text)));
  const snapshotConstraintKeys = new Set(snapshot.constraints.map(lower));
  for (const text of snapshot.constraints) {
    if (!baseConstraintKeys.has(lower(text))) ops.push({ type: "constraint.add", text });
  }
  for (const entry of baseConstraints) {
    if (snapshotConstraintKeys.has(lower(entry.text))) continue;
    const current = entry.id ? findItem(state, entry.id) : undefined;
    if (!current || current.status === "retired") continue;
    if (current.origin === "human") {
      ops.push({ type: "constraint.retire", id: current.id, reason: "Left out of a v1 snapshot; an agent cannot relax a human-sourced constraint." });
    } else if (input.snapshotIsWhole) {
      ops.push({ type: "constraint.retire", id: current.id, reason: "Left out of a later save while the ledger was not on." });
    }
  }

  // Goal and next action, on the writer's branch.
  const goalChanged = snapshot.goal !== base.proposal.goal;
  const nextChanged = snapshot.nextAction !== base.proposal.nextAction;
  if (goalChanged) {
    const current = ws && ws.goals.length > 0 ? windowGoal(ws) : null;
    if (current !== null && current !== base.proposal.goal && current !== snapshot.goal) {
      conflicts.push("the goal was changed since you saw it");
    }
  }
  if (nextChanged) {
    const shownNow = windowNextAction(ws, state);
    if (shownNow !== base.proposal.nextAction && shownNow !== snapshot.nextAction) {
      // Older v1 snapshots stored the question alongside the list. A copy change alone
      // must not strand those readers. Refuse this exception after another write here.
      const sameLegacyList = ws && ws.nextActions.length > 1 && ws.lastRevision <= baseRevision
        && base.proposal.nextAction === listedNextActions(ws.nextActions, "next actions were recorded and not settled; ask the user which comes first:");
      if (!sameLegacyList) conflicts.push("the next action was changed since you saw it");
    }
  }
  if (goalChanged || nextChanged) {
    // A seal always carries a next action. When the caller changed only the goal, keep the one that
    // stands now rather than put the caller's older copy over a newer one.
    const nextAction = nextChanged ? snapshot.nextAction : ws?.nextActions.length === 1 ? ws.nextActions[0].text : snapshot.nextAction;
    ops.push({ type: "seal", ...(goalChanged ? { goal: snapshot.goal } : {}), nextAction });
  }

  // The writer's workstream. Completed is done; unverified is unverified or open.
  const tasksById = new Map((ws?.tasks ?? []).map((task) => [task.id, task]));
  const baseTasks = new Map<string, { text: string; id: string; list: "completed" | "unverified" }>();
  base.proposal.unverified.forEach((text, at) => baseTasks.set(lower(text), { text, id: index.unverified[at] ?? "", list: "unverified" }));
  base.proposal.completed.forEach((text, at) => baseTasks.set(lower(text), { text, id: index.completed[at] ?? "", list: "completed" }));
  const wanted = new Map<string, { text: string; status: "done" | "unverified" }>();
  for (const text of snapshot.unverified) wanted.set(lower(text), { text, status: "unverified" });
  for (const text of snapshot.completed) wanted.set(lower(text), { text, status: "done" });
  const evidenceKey = (item: HandoffEvidence) => [item.command, item.tree, item.exitCode, item.capturedAt, item.capturedBy].join("\u0000");
  const evidenceOp = (item: HandoffEvidence): LedgerOp => ({
    type: "evidence.record",
    command: item.command,
    exitCode: item.exitCode,
    tree: item.tree,
    capturedAt: item.capturedAt,
    ...(item.capturedBy === "hook" ? { capturedBy: "hook" as const } : {}),
  });
  const reported = (snapshot.evidence ?? []).filter((item) => item.capturedBy === "agent" || item.capturedBy === "hook");
  if (goalChanged) {
    // A new goal moves the old lists out of the note. What the snapshot lists is what stands under the
    // new goal, so it is said again after the seal, and the removals are moot.
    for (const want of wanted.values()) {
      const shown = baseTasks.get(lower(want.text));
      const current = shown?.id ? tasksById.get(shown.id) : undefined;
      const stillOpen = want.status === "unverified" && shown?.list === "unverified" && current?.status === "open";
      ops.push({ type: "task.upsert", text: want.text, status: stillOpen ? "open" : want.status });
    }
    for (const text of snapshot.blockers) ops.push({ type: "blocker.add", text });
    for (const item of reported) ops.push(evidenceOp(item));
  } else {
    for (const [key, want] of wanted) {
      const shown = baseTasks.get(key);
      if (!shown) {
        ops.push({ type: "task.upsert", text: want.text, status: want.status });
        continue;
      }
      const list = want.status === "done" ? "completed" : "unverified";
      if (shown.list === list) continue;
      const current = shown.id ? tasksById.get(shown.id) : undefined;
      // Already moved the same way by someone else: nothing to say. Otherwise it is still where the caller saw it.
      if (!current) ops.push({ type: "task.upsert", text: want.text, status: want.status });
      else if (taskList(current.status) !== list) ops.push({ type: "task.upsert", id: current.id, text: want.text, status: want.status });
    }
    for (const [key, shown] of baseTasks) {
      if (wanted.has(key)) continue;
      const current = shown.id ? tasksById.get(shown.id) : undefined;
      if (!current) continue;
      if (taskList(current.status) !== shown.list) conflicts.push(`"${shown.text}" was moved since you saw it`);
      else ops.push({ type: "task.drop", id: current.id });
    }
    const blockersById = new Map((ws?.blockers ?? []).map((blocker) => [blocker.id, blocker]));
    const baseBlockers = base.proposal.blockers.map((text, at) => ({ text, id: index.blockers[at] ?? "" }));
    const baseBlockerKeys = new Set(baseBlockers.map((entry) => lower(entry.text)));
    const snapshotBlockerKeys = new Set(snapshot.blockers.map(lower));
    for (const text of snapshot.blockers) {
      if (!baseBlockerKeys.has(lower(text))) ops.push({ type: "blocker.add", text });
    }
    for (const entry of baseBlockers) {
      if (snapshotBlockerKeys.has(lower(entry.text))) continue;
      if (entry.id && blockersById.has(entry.id)) ops.push({ type: "blocker.resolve", id: entry.id });
    }
    // Evidence only accumulates: a check the base did not hold is a new record; one left out is not a removal.
    const shownEvidence = new Set((base.proposal.evidence ?? []).map(evidenceKey));
    for (const item of reported) if (!shownEvidence.has(evidenceKey(item))) ops.push(evidenceOp(item));
  }

  if (conflicts.length) {
    return {
      ok: false,
      status: 409,
      code: "stale-revision",
      error: `Stale handoff revision. Expected base ${baseRevision}, current revision is ${headRevision}. This save changes what newer revisions changed: ${conflicts.join("; ")}.`,
      headRevision,
      conflicts,
    };
  }
  return { ok: true, ops, rebased: baseRevision < headRevision };
}

function optionalRefs(snapshot: HandoffProposalV1, decision: HandoffDecision): { sourceRefs?: string[] } {
  const refs = ledgerRefs(snapshot, decision);
  return refs ? { sourceRefs: refs } : {};
}
