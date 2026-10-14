/**
 * The decision ledger's functions (M2 slices 3 and 4a). All of them are internal: no public query,
 * mutation, route, or MCP tool reads or writes the ledger yet, and a person runs them with
 * `npx convex run` (see the paragraph in docs/agent-handoff.md). Storage is in lib/ledgerEngine.ts;
 * this file decides what runs, catches what may fail, and schedules.
 *
 * `mode` is `off`, `shadow`, or `on`. A missing row is `off`. Until slice 4b `on` is `shadow`.
 */
import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { checkpointSummary, LEDGER_CHECKPOINT_MAX_BYTES } from "../shared/ledgerCheckpoint";
import { LEDGER_FOLD_VERSION } from "../shared/ledgerFold";
import { ledgerModeOf, LEDGER_MAX_LOG_ENTRIES, LEDGER_SHADOW_CHECKS_KEPT } from "../shared/ledgerStore";
import { ledgerActorValidator } from "./lib/ledgerValidators";
import {
  applyPlan,
  loadLedgerRow,
  ownedProject,
  planAppend,
  planSync,
  recordFailure,
  type AppendResult,
  type SyncResult,
} from "./lib/ledgerEngine";

const modeValidator = v.union(v.literal("off"), v.literal("shadow"), v.literal("on"));

/**
 * Set a project's mode. Creating the row does not fold anything: the first follow-up after a save
 * (or a backfill) catches the ledger up from the saved revisions. Switching a project to `off` stops
 * new follow-ups; one already scheduled sees `off` when it runs and does nothing.
 */
export const setMode = internalMutation({
  args: { userId: v.string(), projectId: v.id("objects"), mode: modeValidator, now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ ok: boolean; mode?: string; previous?: string; error?: string }> => {
    if (!(await ownedProject(ctx, args.userId, args.projectId))) return { ok: false, error: "project-not-found" };
    const now = args.now ?? Date.now();
    const ledger = await loadLedgerRow(ctx, args.userId, args.projectId);
    if (ledger) {
      await ctx.db.patch(ledger._id, { mode: args.mode, updatedAt: now });
    } else {
      await ctx.db.insert("projectLedger", {
        userId: args.userId,
        projectId: args.projectId,
        mode: args.mode,
        revision: 0,
        opSeq: 0,
        counters: { d: 1, c: 1, t: 1, b: 1 },
        foldVersion: LEDGER_FOLD_VERSION,
        updatedAt: now,
      });
    }
    return { ok: true, mode: args.mode, previous: ledgerModeOf(ledger) };
  },
});

/**
 * Append one call to the log and fold it, in one transaction. The call is the v2 shape
 * (`baseRevision`, an optional `idempotencyKey`, `repo`, `ops`), checked here; the server decides each
 * op's origin (always `agent` in slice 3) and whether a `decision.approve` names a capture that is
 * project-owned, active, and pinned as a decision. An identical retry returns the original revision
 * and appends nothing; the same key with another body is refused. Do not call it on a project whose
 * ledger follows v1 saves: those calls take their revision from the saved handoff.
 */
export const appendCall = internalMutation({
  args: {
    userId: v.string(),
    projectId: v.id("objects"),
    call: v.any(),
    actor: v.optional(ledgerActorValidator),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<AppendResult> => {
    const planned = await planAppend(ctx, {
      userId: args.userId,
      projectId: args.projectId,
      call: args.call,
      actor: args.actor,
      now: args.now ?? Date.now(),
    });
    if (planned.kind === "write") await applyPlan(ctx, planned.plan);
    return planned.result;
  },
});

type SyncArgs = { userId: string; projectId: Id<"objects">; maxRows?: number; now: number };

/**
 * Fold saved v1 revisions into the ledger, then say what happened. Planning only reads, so a failure
 * there is caught and recorded as the only write; once writing starts, nothing is caught, and a
 * failed write rolls the whole mutation back.
 */
async function runSync(ctx: MutationCtx, args: SyncArgs): Promise<SyncResult> {
  let planned: Awaited<ReturnType<typeof planSync>>;
  try {
    planned = await planSync(ctx, args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const ledger = await loadLedgerRow(ctx, args.userId, args.projectId);
    const revision = (ledger?.revision ?? 0) + 1;
    await recordFailure(ctx, { userId: args.userId, projectId: args.projectId, revision, error: message, now: args.now });
    console.warn(`Ledger could not fold revision ${revision}: ${message}`);
    return { ok: false, folded: 0, fromRevision: revision - 1, toRevision: revision - 1, clean: 0, differs: 0, more: false, stuck: { revision, error: message } };
  }
  if (planned.kind === "done") return planned.result;
  const writes = await applyPlan(ctx, planned.plan);
  if (planned.result.stuck) console.warn(`Ledger could not fold revision ${planned.result.stuck.revision}: ${planned.result.stuck.error}`);
  return { ...planned.result, writes };
}

/**
 * Runs after a v1 save in a project whose mode is `shadow` or `on` (scheduled by `commitForUser`, which
 * never waits for it). Folds every saved revision after the ledger's, in order, and records the
 * comparison of the ledger's v1 window with each snapshot. If more revisions wait than one
 * transaction folds, it schedules itself again. It never throws for a ledger problem: the problem is
 * recorded in `ledgerShadowChecks` and the v1 save is not touched.
 */
export const shadowFollowUp = internalMutation({
  args: { userId: v.string(), projectId: v.id("objects"), revision: v.number(), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<SyncResult | { ok: true; skipped: "off" }> => {
    const ledger = await loadLedgerRow(ctx, args.userId, args.projectId);
    if (ledgerModeOf(ledger) === "off") return { ok: true, skipped: "off" };
    const result = await runSync(ctx, { userId: args.userId, projectId: args.projectId, now: args.now ?? Date.now() });
    if (result.more) await ctx.scheduler.runAfter(0, internal.ledger.shadowFollowUp, { userId: args.userId, projectId: args.projectId, revision: args.revision });
    return result;
  },
});

/**
 * Fold one project's saved handoffs into the ledger, oldest first, reading them leniently. Safe to run
 * twice: the ledger remembers the last revision it folded, so a second run finds nothing to do. It
 * works in batches and schedules itself until the project is caught up or a revision cannot be folded
 * (the result says which). It does not change the project's mode, and a project with no ledger row
 * gets one in mode `off`.
 */
export const backfillProject = internalMutation({
  args: { userId: v.string(), projectId: v.id("objects"), maxRows: v.optional(v.number()), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<SyncResult> => {
    const result = await runSync(ctx, { userId: args.userId, projectId: args.projectId, maxRows: args.maxRows, now: args.now ?? Date.now() });
    if (result.more) await ctx.scheduler.runAfter(0, internal.ledger.backfillProject, { userId: args.userId, projectId: args.projectId, maxRows: args.maxRows });
    return result;
  },
});

/**
 * Where a project stands: its mode, how far the ledger has folded against the newest saved revision,
 * the counts of the comparison (over the latest `checksKept` revisions, the rest are pruned), the
 * checkpoint (`current` when the next call continues from it and replays nothing), and the latest
 * checks (newest first) with what differed.
 */
export const status = internalQuery({
  args: { userId: v.string(), projectId: v.id("objects"), checks: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const ledger = await loadLedgerRow(ctx, args.userId, args.projectId);
    const head = await ctx.db
      .query("handoffs")
      .withIndex("by_user_project_revision", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId))
      .order("desc")
      .first();
    const checks = await ctx.db
      .query("ledgerShadowChecks")
      .withIndex("by_user_project_revision", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId))
      .order("desc")
      .take(500);
    const count = (result: string) => checks.filter((check) => check.result === result).length;
    const shown = Math.max(0, Math.min(Math.floor(args.checks ?? 10), 50));
    const metaRow = await ctx.db
      .query("ledgerCheckpoints")
      .withIndex("by_user_project_key", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId).eq("key", "meta"))
      .first();
    const meta = metaRow ? checkpointSummary(metaRow.payload) : null;
    return {
      mode: ledgerModeOf(ledger),
      hasRow: Boolean(ledger),
      revision: ledger?.revision ?? 0,
      opSeq: ledger?.opSeq ?? 0,
      foldVersion: ledger?.foldVersion ?? null,
      codeFoldVersion: LEDGER_FOLD_VERSION,
      /** The longest log a replay folds in one transaction; a call that continues from the checkpoint has no such limit. */
      logLimit: LEDGER_MAX_LOG_ENTRIES,
      checksKept: LEDGER_SHADOW_CHECKS_KEPT,
      checkpoint: {
        present: Boolean(meta),
        current: Boolean(meta && ledger && meta.foldVersion === LEDGER_FOLD_VERSION && meta.opSeq === ledger.opSeq),
        opSeq: meta?.opSeq ?? null,
        foldVersion: meta?.foldVersion ?? null,
        parts: meta?.parts ?? 0,
        bytes: meta?.bytes ?? 0,
        limitBytes: LEDGER_CHECKPOINT_MAX_BYTES,
      },
      headRevision: head?.revision ?? 0,
      behindBy: Math.max(0, (head?.revision ?? 0) - (ledger?.revision ?? 0)),
      checked: checks.length,
      clean: count("clean"),
      differs: count("differs"),
      failed: count("failed"),
      latest: checks.slice(0, shown).map((check) => ({
        revision: check.revision,
        result: check.result,
        diffCount: check.diffCount,
        diffs: check.diffs,
        expectedCount: check.expectedCount,
        expected: check.expected,
        error: check.error ?? null,
        attempts: check.attempts,
        opCount: check.opCount,
        checkedAt: check.checkedAt,
      })),
    };
  },
});
