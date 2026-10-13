/**
 * Helpers for the ledger tests only: a tiny in-memory stand-in for the server's log (what slice 3
 * will keep in tables), and a normalizer that compares states with IDs replaced by what they name, so
 * two new IDs that swap with arrival order do not count as a difference.
 */
import { planLedgerCall, type LedgerOpContext } from "./ledgerCall";
import { foldLedger, type LedgerState, type OpOutcome } from "./ledgerFold";
import { ledgerCallKey, parseLedgerCall, type LedgerActor, type LedgerLogEntry, type LedgerOrigin, type LedgerRawOp } from "./ledgerOps";
import type { RepoSnapshot } from "./structuredHandoff";

export function repoOn(branch = "main", commit = "abc123"): RepoSnapshot {
  return { repository: "acme/app", branch, commit, dirty: false };
}

export type CallOptions = {
  /** The revision the caller was shown. Default: the head now. */
  base?: number;
  branch?: string;
  key?: string;
  origin?: LedgerOrigin;
  context?: (op: LedgerRawOp, index: number) => LedgerOpContext;
  actor?: LedgerActor;
  at?: number;
};

export type SimResult =
  | { ok: true; replay: boolean; revision: number; outcomes: OpOutcome[] }
  | { ok: false; status: number; code: string; error: string };

/** One project's log, one call at a time, the way the server will serialize it. */
export class LedgerSim {
  log: LedgerLogEntry[] = [];
  head = 0;
  keys = new Map<string, { revision: number; contentHash: string }>();

  call(ops: unknown[], options: CallOptions = {}): SimResult {
    const parsed = parseLedgerCall({
      baseRevision: options.base ?? this.head,
      ...(options.key ? { idempotencyKey: options.key } : {}),
      repo: repoOn(options.branch),
      ops,
    });
    if (!parsed.ok) return { ok: false, status: 400, code: "invalid", error: parsed.error };
    const context = options.context ?? (options.origin ? () => ({ origin: options.origin as LedgerOrigin }) : undefined);
    const plan = planLedgerCall({
      headRevision: this.head,
      lastSeq: this.log.length,
      existingKey: this.keys.get(ledgerCallKey(parsed.value)) ?? null,
      call: parsed.value,
      context,
      actor: options.actor,
      at: options.at,
    });
    if (!plan.ok) return { ok: false, status: plan.status, code: plan.code, error: plan.error };
    if (!plan.replay) {
      this.log.push(...plan.entries);
      this.head = plan.revision;
      this.keys.set(plan.idempotencyKey, { revision: plan.revision, contentHash: plan.contentHash });
    }
    const outcomes = this.state().outcomes.filter((record) => record.revision === plan.revision).map((record) => record.outcome);
    return { ok: true, replay: plan.replay, revision: plan.revision, outcomes };
  }

  /** A call that must be accepted; returns the per-op outcomes. */
  accept(ops: unknown[], options: CallOptions = {}): OpOutcome[] {
    const result = this.call(ops, options);
    if (!result.ok) throw new Error(`call refused: ${result.error}`);
    return result.outcomes;
  }

  state(): LedgerState {
    return foldLedger(this.log);
  }
}

export const decisionAdd = (text: string, reason = "Because it was agreed.", sourceRefs?: string[]) => ({
  type: "decision.add",
  text,
  reason,
  ...(sourceRefs ? { sourceRefs } : {}),
});
export const decisionSupersede = (id: string, text: string, reason = "Because it changed.") => ({ type: "decision.supersede", id, text, reason });
export const decisionRetire = (id: string, reason = "No longer true.") => ({ type: "decision.retire", id, reason });
export const decisionApprove = (id: string, captureRef: string) => ({ type: "decision.approve", id, captureRef });
export const constraintAdd = (text: string) => ({ type: "constraint.add", text });
export const constraintRetire = (id: string, reason = "No longer needed.") => ({ type: "constraint.retire", id, reason });
export const seal = (nextAction: string, goal?: string) => ({ type: "seal", nextAction, ...(goal ? { goal } : {}) });

/** A state with IDs replaced by what they name, and arrival-only details (seq, revision, counters, outcomes) left out. */
export function normalize(state: LedgerState) {
  const labels = new Map<string, string>();
  const seen = new Set<string>();
  for (const item of state.items) {
    const label = `${item.kind[0]}:${item.text.toLowerCase()}`;
    if (seen.has(label)) throw new Error(`two items share the label ${label}; give the test distinct texts`);
    seen.add(label);
    labels.set(item.id, label);
  }
  const name = (id: string) => labels.get(id) ?? id;
  const names = (ids: string[]) => ids.map(name).sort();
  const byJson = <T,>(list: T[]) => [...list].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return {
    items: [...state.items]
      .map((item) => ({
        label: name(item.id),
        status: item.status,
        origin: item.origin,
        reason: item.reason,
        sourceRefs: item.sourceRefs,
        supersedes: item.supersedes ? name(item.supersedes) : null,
        supersededBy: names(item.supersededBy),
        retiredReason: item.retiredReason,
        approvedVia: item.approvedVia,
        disputedWith: names(item.disputedWith),
      }))
      .sort((a, b) => (a.label < b.label ? -1 : 1)),
    disputes: byJson(
      state.disputes.map((dispute) => ({
        subject: name(dispute.subject),
        cause: dispute.cause,
        claims: byJson(
          dispute.claims.map((claim) => ({
            kind: claim.kind,
            origin: claim.origin,
            reason: claim.reason,
            item: claim.itemId ? name(claim.itemId) : null,
          }))
        ),
      }))
    ),
    workstreams: state.workstreams.map((ws) => ({
      branch: ws.branch,
      goal: ws.goal,
      // Kept in order on purpose: the order is fixed and must not show arrival.
      nextActions: ws.nextActions.map((claim) => claim.text),
      tasks: byJson(ws.tasks.map((task) => ({ text: task.text, status: task.status }))),
      blockers: byJson(ws.blockers.map((blocker) => blocker.text)),
      evidence: ws.evidence.map((item) => ({ command: item.command, exitCode: item.exitCode, tree: item.tree, capturedAt: item.capturedAt })),
      stale: {
        tasks: byJson(ws.stale.tasks.map((task) => task.text)),
        blockers: byJson(ws.stale.blockers.map((blocker) => blocker.text)),
        evidence: ws.stale.evidence.map((item) => item.command),
      },
    })),
  };
}

/** Run the same setup, then two calls in each arrival order, and return both final states. */
export function bothOrders(
  setup: (sim: LedgerSim) => void,
  first: { ops: unknown[]; options?: CallOptions },
  second: { ops: unknown[]; options?: CallOptions }
) {
  const run = (a: typeof first, b: typeof second) => {
    const sim = new LedgerSim();
    setup(sim);
    const base = sim.head;
    // Both callers were shown the same revision, so neither saw the other's call.
    sim.accept(a.ops, { base, ...a.options });
    sim.accept(b.ops, { base, ...b.options });
    return sim.state();
  };
  return { ab: run(first, second), ba: run(second, first) };
}
