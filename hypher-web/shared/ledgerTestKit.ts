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
export const decisionAmend = (id: string, reason = "A clearer reason.") => ({ type: "decision.amend", id, reason });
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
        retiredBy: item.retirement?.origin ?? null,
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
      goals: ws.goals.map((claim) => claim.text),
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

// ---- Seeded logs ------------------------------------------------------------------------------

/** A small seeded generator (mulberry32), so a failing log names its seed and replays. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DECISIONS = ["Use Postgres", "Use Redis", "Use SQLite", "Ship under MIT", "Ship under GPL", "Require accounts", "Keep guest checkout", "Host on Vercel"];
const CONSTRAINTS = ["No new payment provider", "Keep the CLI offline", "Never upload code", "Tests must pass"];
const GOALS = ["Ship guest checkout", "Ship v2", "Plan the release", "Fix the CI"];
const TASKS = ["Fix rounding", "Port the API", "Write the spec", "Add docs", "Wire the flag"];
const NEXT = ["Fix rounding in totals.ts", "Open the PR", "Review the spec", "Run the tests"];
const BRANCHES = ["main", "feat/x", "feat/y"];
const COMMANDS = ["npm test", "npm run lint"];
const TREES = ["a".repeat(40), "b".repeat(40), "c".repeat(40)];
const CAPTURES = ["cap_1", "cap_2"];

/**
 * A realistic log built the way the server builds one: whole calls through the real parser and plan,
 * from several branches, agents and people, some of them rebased from an older revision so that calls
 * race. It mixes adds, supersede chains, retirements, reason changes, approvals (with `$n`), constraints,
 * tasks, blockers, evidence, goal changes, ops of a type nobody knows, and ops that name nothing.
 * Every call is checked by the real parser and plan; a refused one is left out.
 */
export function randomLedger(seed: number, calls = 30): LedgerSim {
  const random = seeded(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const chance = (p: number) => random() < p;
  const sim = new LedgerSim();
  let clock = 1_000;
  for (let call = 0; call < calls; call += 1) {
    const state = sim.state();
    const branch = pick(BRANCHES);
    const ws = state.workstreams.find((item) => item.branch === branch);
    const decisions = state.items.filter((item) => item.kind === "decision");
    const constraints = state.items.filter((item) => item.kind === "constraint");
    const decisionId = () => (decisions.length && !chance(0.06) ? pick(decisions).id : "d-99");
    const ops: unknown[] = [];
    const count = 1 + Math.floor(random() * 5);
    for (let at = 0; at < count; at += 1) {
      const roll = random();
      const text = (pool: readonly string[]) => (chance(0.2) ? pick(pool).toUpperCase() : pick(pool));
      if (roll < 0.14) ops.push(decisionAdd(text(DECISIONS), pick(["Because it was agreed.", "Because it is simpler.", "Because the pilot needs it."])));
      else if (roll < 0.22) ops.push(decisionSupersede(decisionId(), text(DECISIONS), pick(["It changed.", "Cheaper.", "Safer."])));
      else if (roll < 0.28) ops.push(decisionRetire(decisionId(), pick(["No longer true.", "Out of scope."])));
      else if (roll < 0.33) ops.push(decisionAmend(decisionId(), pick(["A clearer reason.", "Because of the audit.", "Because the pilot needs it."])));
      else if (roll < 0.38) ops.push(decisionApprove(decisionId(), pick(CAPTURES)));
      else if (roll < 0.42) {
        const added = ops.length - 1;
        if (added >= 0 && (ops[added] as { type: string }).type === "decision.add") ops.push(decisionApprove(`$${added}`, pick(CAPTURES)));
        else ops.push(constraintAdd(text(CONSTRAINTS)));
      } else if (roll < 0.48) ops.push(constraintAdd(text(CONSTRAINTS)));
      else if (roll < 0.52) ops.push(constraintRetire(constraints.length && !chance(0.1) ? pick(constraints).id : "c-99"));
      else if (roll < 0.6) {
        const own = ws?.tasks.length && chance(0.4) ? pick(ws.tasks).id : undefined;
        ops.push({ type: "task.upsert", ...(own ? { id: own } : {}), text: pick(TASKS), status: pick(["open", "unverified", "done"]) });
      } else if (roll < 0.64) ops.push({ type: "task.drop", id: ws?.tasks.length && !chance(0.2) ? pick(ws.tasks).id : "t-99" });
      else if (roll < 0.69) ops.push({ type: "blocker.add", text: pick(["CI is red", "Waiting on review", "Staging is down"]) });
      else if (roll < 0.72) ops.push({ type: "blocker.resolve", id: ws?.blockers.length && !chance(0.2) ? pick(ws.blockers).id : "b-99" });
      else if (roll < 0.78) {
        clock += 1 + Math.floor(random() * 50);
        ops.push({ type: "evidence.record", command: pick(COMMANDS), exitCode: pick([0, 1]), tree: pick(TREES), capturedAt: clock });
      } else if (roll < 0.94) ops.push(seal(pick(NEXT), chance(0.6) ? pick(GOALS) : undefined));
      else ops.push({ type: "idea.defer", text: "Maybe a canvas", note: pick(["a", "b"]) });
    }
    const head = sim.head;
    const origin: LedgerOrigin = chance(0.15) ? "human" : "agent";
    sim.call(ops, {
      branch,
      base: chance(0.55) ? head : Math.max(0, head - Math.floor(random() * 5)),
      actor: { agent: pick(["codex", "claude"]) },
      at: clock,
      // The server verifies a capture before it lets an approval through; here every capture in the pool is pinned.
      context: (op) => ({ origin, ...(op.type === "decision.approve" && typeof op.captureRef === "string" ? { verifiedCaptureRef: op.captureRef } : {}) }),
    });
  }
  return sim;
}
