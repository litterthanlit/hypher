/**
 * A project on the in-memory Convex (shared/ledgerFakeConvex.ts) with the real handlers behind it, for
 * the ledger tests that go through saves, resumes, and the mode (slice 4b). Not imported by any Convex
 * or app code, so it is never bundled. Every call is a whole mutation: it commits or it rolls back.
 */
import { appendCall, backfillProject, rebuildProject, setMode, shadowFollowUp, status } from "../convex/ledger";
import { readForUser } from "../convex/ledgerApi";
import { acknowledgeForUser, commitForUser, deliverForUser } from "../convex/structuredHandoffs";
import { FakeConvex } from "./ledgerFakeConvex";
import { foldLedger } from "./ledgerFold";
import { entryOfRow, type OpRow } from "./ledgerStore";
import type { HandoffProposalV1, RepoSnapshot } from "./structuredHandoff";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

export const handlers = {
  commit: handlerOf(commitForUser),
  deliver: handlerOf(deliverForUser),
  acknowledge: handlerOf(acknowledgeForUser),
  append: handlerOf(appendCall),
  mode: handlerOf(setMode),
  followUp: handlerOf(shadowFollowUp),
  backfill: handlerOf(backfillProject),
  rebuild: handlerOf(rebuildProject),
  status: handlerOf(status),
  read: handlerOf(readForUser),
};
const scheduled = { "ledger:shadowFollowUp": handlers.followUp, "ledger:backfillProject": handlers.backfill };

export const REPO = "litterthanlit/hypher";
export const repoAt = (branch = "main", commit = "abc123"): RepoSnapshot => ({ repository: REPO, branch, commit, dirty: false });
export const repo = repoAt();

export function proposal(overrides: Partial<HandoffProposalV1> = {}): HandoffProposalV1 {
  return {
    schemaVersion: 1,
    goal: "Ship guest checkout",
    constraints: [],
    decisions: [{ decision: "Keep guest checkout", reason: "User said so" }],
    completed: [],
    unverified: ["Tests not run"],
    blockers: [],
    nextAction: "Finish checkout",
    sources: [{ ref: "codex-session", kind: "agent_report" }],
    repo,
    ...overrides,
  };
}

export type SaveOptions = {
  source?: string;
  /** The revision the caller was shown. Omitted: a zero-argument save, based on the caller's last receipt. */
  base?: number | null;
  key?: string | null;
  now?: number;
  title?: string;
  body?: string;
  repo?: string;
  /** Saved by the CLI, whose hooks saw the checks run. */
  allowHookEvidence?: boolean;
};

export async function world() {
  const fake = new FakeConvex();
  const projectId = await fake.seed("objects", { userId: "u1", kind: "project", createdAt: 1, modifiedAt: 1, name: "Hypher", githubRepo: REPO });
  let clock = 1_000;
  const tick = () => (clock += 1);
  return {
    fake,
    projectId,
    /** A v1 save through the real `commitForUser`. */
    save(next: HandoffProposalV1, options: SaveOptions = {}) {
      const args: Record<string, unknown> = {
        userId: "u1",
        projectId,
        proposal: next,
        source: options.source ?? "codex",
        title: options.title ?? "Handoff",
        body: options.body ?? "Agent reported state",
        repo: options.repo ?? REPO,
        now: options.now ?? tick(),
      };
      if (options.base !== null && options.base !== undefined) args.expectedBaseRevision = options.base;
      if (options.key !== null && options.key !== undefined) args.idempotencyKey = options.key;
      if (options.allowHookEvidence) args.allowHookEvidence = true;
      return fake.run(handlers.commit, args);
    },
    /** A resume through the real `deliverForUser`. */
    resume(options: { destination?: string; currentRepo?: RepoSnapshot; result?: "prepared" | "failed"; reason?: string; now?: number } = {}) {
      return fake.run(handlers.deliver, {
        userId: "u1",
        projectId,
        destinationProjectId: projectId,
        destination: options.destination ?? "claude-code",
        currentRepo: options.currentRepo ?? repo,
        result: options.result ?? "prepared",
        ...(options.reason ? { reason: options.reason } : {}),
        now: options.now ?? tick(),
      });
    },
    acknowledge(receiptId: string, revision: number, destination = "claude-code") {
      return fake.run(handlers.acknowledge, { userId: "u1", projectId, receiptId, revision, destination, now: tick() });
    },
    setMode: (value: "off" | "shadow" | "on") => fake.run(handlers.mode, { userId: "u1", projectId, mode: value, now: 50 }),
    /** The internal v2 append, the way a v2 writer's call reaches the ledger. */
    append: (call: unknown, extra: Record<string, unknown> = {}) => fake.run(handlers.append, { userId: "u1", projectId, call, now: 500, ...extra }),
    backfill: (extra: Record<string, unknown> = {}) => fake.run(handlers.backfill, { userId: "u1", projectId, now: 900, ...extra }),
    rebuild: () => fake.run(handlers.rebuild, { userId: "u1", projectId, now: 950 }),
    drain: () => fake.drain(scheduled),
    status: () => fake.run(handlers.status, { userId: "u1", projectId, checks: 50 }),
    ledgerRow: () => fake.rows("projectLedger")[0],
    handoffs: () => fake.rows("handoffs").sort((a, b) => (a.revision ?? 0) - (b.revision ?? 0)),
    checks: () => fake.rows("ledgerShadowChecks").sort((a, b) => a.revision - b.revision),
    /** The ledger as the log folds it, read back from the stored op rows. */
    state() {
      const entries = fake.rows("handoffOps").sort((a, b) => a.seq - b.seq).map((row) => {
        const read = entryOfRow(row as unknown as OpRow);
        if (!read.ok) throw new Error(read.error);
        return read.entry;
      });
      return foldLedger(entries);
    },
  };
}

export type World = Awaited<ReturnType<typeof world>>;
