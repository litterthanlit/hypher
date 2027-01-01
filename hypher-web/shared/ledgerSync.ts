/**
 * Folding one saved v1 revision into the ledger (M2 slice 3), as a pure step: the same code for the
 * shadow follow-up after a save, for the backfill of rows that were saved before the ledger existed,
 * and (slice 4b) for a v1 save in mode `on`. Pure TypeScript with no database, network, Node, Convex,
 * or Next.js.
 *
 * In shadow mode and in the backfill every v1 save was made against the head (`expectedBaseRevision`
 * had to equal the head), so the base the caller was shown is the previous row, and revision R
 * rebases from R - 1. In mode `on` a stale save may merge: the caller passes the revision it was
 * shown and the view it was shown, and the step rebases from there.
 */
import { planLedgerCall } from "./ledgerCall";
import { foldLedgerFrom, type LedgerCheckpoint, type LedgerOutcomeRecord, type LedgerState } from "./ledgerFold";
import { LEDGER_MAX_SOURCE_REFS, ledgerCallContentHash, parseLedgerOp, type LedgerCall, type LedgerLogEntry, type LedgerOp } from "./ledgerOps";
import { compareShadow, type ShadowComparison } from "./ledgerShadow";
import { agentContext } from "./ledgerStore";
import { activeItems, workstreamOf } from "./ledgerFold";
import { buildV1Window, planV1Save, type LedgerWindow } from "./ledgerV1";
import type { HandoffProposalV1, RepoSnapshot } from "./structuredHandoff";

const MAX_ACTOR = 200;

/** What a v1 row has to say about itself: the revision, who saved it and when, and the snapshot. */
export type V1Row = { revision: number; source: string; savedAt: number; proposal: HandoffProposalV1 };

type V1StepOk = {
  ok: true;
  /** The log entries this revision adds; none when the save changed nothing the ledger keeps. */
  entries: LedgerLogEntry[];
  /** The state after folding them, and what happened to each op. */
  state: LedgerState;
  /** The checkpoint to fold the next revision from. */
  checkpoint: LedgerCheckpoint;
  outcomes: LedgerOutcomeRecord[];
  call: { idempotencyKey: string; contentHash: string } | null;
  comparison: ShadowComparison;
  /** The v1 window of the saver's branch after this revision: what a v1 row of this revision holds in mode `on`. */
  window: LedgerWindow;
};

export type V1StepFailure = {
  ok: false;
  /** `plan`: the diff refused the save. `ops`: an op it made does not pass the ledger's checks. `fold`: the fold itself failed. */
  kind: "plan" | "ops" | "fold";
  error: string;
};

export type V1StepResult = V1StepOk | V1StepFailure;

/** What a v1 save in mode `on` needs of a refusal: the answer the caller gets. `stale-revision` is the 409 a stale save gets today. */
export type V1SaveStepResult =
  | V1StepOk
  | (V1StepFailure & { status?: 400 | 409; code?: "invalid" | "stale-revision"; headRevision?: number });

/** The idempotency key of the ledger call that stands for v1 revision R. */
export function v1CallKey(revision: number): string {
  return `v1-${revision}`;
}

/** The key of what the person wrote on the web before an agent saved. The first agent's save stores it, and it is nobody's save. */
export const WEB_NOTES_KEY = "web-notes";

/**
 * The files the newest save of a branch was made at. A save is a call with a `seal`, or a v1 save, which carries no
 * `seal` when the goal and the next action stayed the same. Recording a check alone is not a save.
 */
export function lastSaveOf(
  newestFirst: ReadonlyArray<{ type: string; branch: string; revision: number; idempotencyKey: string; repo?: RepoSnapshot }>,
  branch: string
): RepoSnapshot | undefined {
  return newestFirst.find((op) => op.branch === branch && op.idempotencyKey !== WEB_NOTES_KEY && (op.type === "seal" || op.idempotencyKey === v1CallKey(op.revision)))?.repo;
}

/**
 * The view the caller was shown, as the diff needs it. Decisions and constraints belong to the project,
 * so they are the previous snapshot's. Goal, next action, tasks, blockers, and evidence belong to a
 * branch: when the previous snapshot was saved on the same branch it is the base as it stands; when it
 * was saved on another one (or there is none), the caller's own branch was shown what the ledger holds
 * for it, which is what the diff must compare with. Otherwise a snapshot on a new branch would read as
 * a conflict with a next action it never saw, and its carried lines would never reach its workstream.
 *
 * "What the ledger holds for it" is the ledger as it is now, which is what the caller was shown only if
 * its branch has not been written since the base revision. For a save older than the head (mode `on`)
 * that is checked with the workstream's last revision. When the branch was written since, the view the
 * caller had cannot be rebuilt from a row of another branch, and the save is answered as a stale one.
 */
function baseView(
  state: LedgerState,
  prev: HandoffProposalV1 | null,
  repo: RepoSnapshot,
  revisions: { base: number; head: number }
): { ok: true; view: HandoffProposalV1 } | { ok: false; error: string } {
  const own = buildV1Window({ state, repo }).proposal;
  if (!prev) return { ok: true, view: own };
  if (prev.repo.branch === repo.branch) return { ok: true, view: prev };
  const ws = workstreamOf(state, repo.branch);
  if (revisions.base < revisions.head && ws && ws.lastRevision > revisions.base) {
    return { ok: false, error: `${repo.branch} was written after revision ${revisions.base}, and the revision you were shown is another branch's` };
  }
  return {
    ok: true,
    view: {
      ...prev,
      goal: own.goal,
      nextAction: own.nextAction,
      completed: own.completed,
      unverified: own.unverified,
      blockers: own.blockers,
      ...(own.evidence ? { evidence: own.evidence } : { evidence: undefined }),
      repo,
    },
  };
}

/** The captures an approved decision of this snapshot cites: the only ones whose pin is worth checking. */
export function approvalCaptureIds(snapshot: HandoffProposalV1): string[] {
  const ids = new Set<string>();
  for (const decision of snapshot.decisions) {
    if (decision.status !== "approved") continue;
    for (const ref of decision.sourceRefs ?? []) {
      const source = snapshot.sources.find((item) => item.ref === ref);
      if (source?.kind === "capture" && source.sourceId) ids.add(source.sourceId);
    }
  }
  return [...ids];
}

/**
 * The snapshot as the ledger can take it. A decision stays approved only when it cites a capture the
 * caller verified (project-owned, active, pinned as a decision); that capture is moved first, because
 * the diff approves through the first capture a decision cites. Any other approved decision is
 * recorded as an agent report, and its text is returned so the comparison can say so.
 */
export function prepareV1Snapshot(
  snapshot: HandoffProposalV1,
  verified: ReadonlySet<string>
): { snapshot: HandoffProposalV1; downgraded: Set<string> } {
  const downgraded = new Set<string>();
  const decisions = snapshot.decisions.map((decision) => {
    if (decision.status !== "approved") return decision;
    const refs = decision.sourceRefs ?? [];
    const first = refs.find((ref) => {
      const source = snapshot.sources.find((item) => item.ref === ref);
      return source?.kind === "capture" && Boolean(source.sourceId) && verified.has(source.sourceId as string);
    });
    if (first) return { ...decision, sourceRefs: [first, ...refs.filter((ref) => ref !== first)] };
    downgraded.add(decision.decision.trim().toLowerCase());
    const { status: _status, ...reported } = decision;
    return reported;
  });
  return { snapshot: { ...snapshot, decisions }, downgraded };
}

/** The captures that say a rule or a decision. A v1 row names only the pin of an approved decision, and none for a rule. */
export type SourcesOf = (kind: "decision" | "constraint", text: string) => string[];

/**
 * Fold revision `row.revision`. `state` is the ledger as of the previous revision and `checkpoint` is
 * the fold that gave it (null for an empty ledger), so only this revision's ops are folded; a caller
 * with a small ledger may pass the whole `log` instead. `prev` is the previous revision's snapshot
 * (null for the first). Returns the entries to append, the state after them, the checkpoint to continue
 * from, and the comparison of the ledger's window with the snapshot. Nothing is stored here.
 *
 * The ops are checked one by one with the ledger's own op check and not as a call, because a first
 * save with every list full makes up to 57 ops and a call is limited to 50. That limit is for what
 * agents send; these ops are made by the server from a snapshot it already accepted.
 */
export function stepV1Save(input: {
  /** The whole log so far. Ignored when `checkpoint` is given. */
  log?: readonly LedgerLogEntry[];
  checkpoint?: LedgerCheckpoint | null;
  state: LedgerState;
  prev: HandoffProposalV1 | null;
  row: V1Row;
  /** Captures verified as project-owned, active, and pinned as a decision. */
  verifiedCaptures: ReadonlySet<string>;
  /**
   * The revision the caller was shown, when it is older than the one before this row (a stale save in
   * mode `on`). `prev` is then the view it was shown. Default: the revision before this row.
   */
  baseRevision?: number;
  /** The row was saved while the ledger was not `on`, so a constraint it left out is gone (see `planV1Save`). */
  snapshotIsWhole?: boolean;
  sourcesOf?: SourcesOf;
}): V1SaveStepResult {
  const { state, row } = input;
  const headRevision = row.revision - 1;
  const baseRevision = input.baseRevision ?? headRevision;
  const prepared = prepareV1Snapshot(row.proposal, input.verifiedCaptures);
  const base = baseView(state, input.prev, row.proposal.repo, { base: baseRevision, head: headRevision });
  if (!base.ok) {
    return {
      ok: false,
      kind: "plan",
      status: 409,
      code: "stale-revision",
      headRevision,
      error: `Stale handoff revision. Expected base ${baseRevision}, current revision is ${headRevision}. This save changes what newer revisions changed: ${base.error}.`,
    };
  }
  const plan = planV1Save({
    base: { proposal: base.view },
    baseRevision,
    headRevision,
    snapshot: prepared.snapshot,
    state,
    snapshotIsWhole: input.snapshotIsWhole,
  });
  if (!plan.ok) return { ok: false, kind: "plan", error: plan.error, status: plan.status, code: plan.code, headRevision: plan.headRevision };

  const ops: LedgerOp[] = [];
  for (let index = 0; index < plan.ops.length; index += 1) {
    const parsed = parseLedgerOp(plan.ops[index], `ops[${index}]`);
    if (!parsed.ok) return { ok: false, kind: "ops", error: parsed.error };
    if (parsed.value.kind !== "known") return { ok: false, kind: "ops", error: `ops[${index}] is not an op this ledger knows` };
    const { op } = parsed.value;
    if (input.sourcesOf && (op.type === "decision.add" || op.type === "constraint.add")) {
      const said = input.sourcesOf(op.type === "decision.add" ? "decision" : "constraint", op.text);
      const sourceRefs = [...new Set([...(op.sourceRefs ?? []), ...said])].slice(0, LEDGER_MAX_SOURCE_REFS);
      if (sourceRefs.length) op.sourceRefs = sourceRefs;
    }
    ops.push(op);
  }

  let entries: LedgerLogEntry[] = [];
  let call: { idempotencyKey: string; contentHash: string } | null = null;
  if (ops.length) {
    const ledgerCall: LedgerCall = {
      baseRevision,
      idempotencyKey: v1CallKey(row.revision),
      repo: row.proposal.repo,
      ops,
    };
    const planned = planLedgerCall({
      headRevision,
      lastSeq: state.opSeq,
      existingKey: null,
      call: ledgerCall,
      context: agentContext(input.verifiedCaptures),
      actor: { agent: row.source.slice(0, MAX_ACTOR) },
      at: row.savedAt,
      tasks: state.workstreams.find((ws) => ws.branch === row.proposal.repo.branch)?.tasks,
    });
    if (!planned.ok) return { ok: false, kind: "ops", error: planned.error };
    entries = planned.replay ? [] : planned.entries;
    call = { idempotencyKey: planned.idempotencyKey, contentHash: ledgerCallContentHash(ledgerCall) };
  }

  const whole = input.checkpoint === undefined;
  let next = state;
  let checkpoint: LedgerCheckpoint;
  let outcomes: LedgerOutcomeRecord[] = [];
  try {
    if (!entries.length && input.checkpoint) {
      checkpoint = input.checkpoint;
    } else {
      // From a checkpoint only these entries are folded. From a whole log, every one is, and the
      // earlier outcomes come back with the new ones.
      const folded = foldLedgerFrom(whole ? null : (input.checkpoint as null), whole ? [...(input.log ?? []), ...entries] : entries);
      checkpoint = folded.checkpoint;
      if (entries.length) {
        next = folded.state;
        outcomes = whole ? folded.state.outcomes.slice(input.log?.length ?? 0) : folded.state.outcomes;
      }
    }
  } catch (error) {
    return { ok: false, kind: "fold", error: error instanceof Error ? error.message : String(error) };
  }
  const window = buildV1Window({ state: next, repo: row.proposal.repo });
  const heldRefs = new Map(activeItems(next, "decision").map((item) => [item.text.trim().toLowerCase(), item.sourceRefs]));
  return {
    ok: true,
    entries,
    state: next,
    checkpoint,
    outcomes,
    call,
    comparison: compareShadow({ snapshot: row.proposal, window: window.proposal, downgraded: prepared.downgraded, heldRefs }),
    window,
  };
}

/**
 * `stepV1Save` as the shadow follow-up and the backfill use it. They only see rows saved while the
 * ledger was `off` or in `shadow`, so each snapshot is whole. A refusal is its kind and its error.
 */
export function stepV1Row(input: Omit<Parameters<typeof stepV1Save>[0], "snapshotIsWhole">): V1StepResult {
  const result = stepV1Save({ ...input, snapshotIsWhole: true });
  return result.ok ? result : { ok: false, kind: result.kind, error: result.error };
}
