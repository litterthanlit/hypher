/**
 * The decision ledger's functions (M2 slices 3 to 4b). All of them are internal, and a person runs
 * them with `npx convex run` (see the paragraph in docs/agent-handoff.md). What an agent calls is
 * `record_ops` and the read route, which are the public actions of convex/ledgerApi.ts (slice 5); they
 * reach the same storage. Storage is in lib/ledgerEngine.ts; this file decides what runs, catches what
 * may fail, and schedules.
 *
 * `mode` is `off`, `shadow`, or `on`. A missing row is `off`. In `shadow` a v1 save is also folded and
 * compared after it commits. In `on` (slice 4b) the ledger is the truth: `commitForUser` folds the save
 * in its own transaction and `deliverForUser` serves the ledger's window; see structuredHandoffs.ts.
 */
import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { checkpointSummary, LEDGER_CHECKPOINT_MAX_BYTES } from "../shared/ledgerCheckpoint";
import { LEDGER_FOLD_VERSION } from "../shared/ledgerFold";
import { ledgerModeOf, LEDGER_MAX_LOG_ENTRIES, LEDGER_SHADOW_CHECKS_KEPT } from "../shared/ledgerStore";
import { emptyLedgerRow } from "./lib/ledgerDefaults";
import { ledgerActorValidator } from "./lib/ledgerValidators";
import {
  appendAndStore,
  applyPlan,
  clearDerivedLedger,
  loadLedgerRow,
  ownedProject,
  planSync,
  reasonsNotToSwitchOn,
  recordFailure,
  type AppendResult,
  type SyncResult,
} from "./lib/ledgerEngine";

const modeValidator = v.union(v.literal("off"), v.literal("shadow"), v.literal("on"));

/** What a v1 reader finds in the saved rows after a project leaves mode `on`. The rows written in `on` are windows. */
const LEFT_ON =
  "Rows saved while the mode was on hold the ledger's window of the writer's branch: at most 8 decisions and 8 constraints, and the workstream of that branch only. "
  + "A v1 reader (and every installed CLI) reads exactly that, and it parses. The ledger still holds everything else (decisions and constraints past the window, other branches' next actions and tasks) and none of it is in the rows. "
  + "In shadow the ledger keeps following saves from the last row; in off it stops, and saves follow the last row alone. To go to on again the ledger must be caught up and clean: set shadow, save, read status.";
const WENT_ON =
  "Saves for this project now go through the ledger: a v1 save is diffed against the saved row it was based on, merged onto the ledger in the same transaction, and stored as the window of the writer's branch. "
  + "A stale save that merges cleanly succeeds, a constraint left out of a snapshot is kept, a resume serves the caller's branch, and a save the ledger cannot take is refused with nothing written.";

/**
 * In mode `on` the ledger carries pinned decisions, so saves do not clear their `pinAwaitingSave` mark.
 * On leaving, a pin whose ledger decision was replaced or retired stops waiting, or the next resume
 * would bring it back as approved. A pin the ledger still holds keeps waiting until a save states it.
 */
async function settlePinsLeavingOn(ctx: MutationCtx, userId: string, projectId: Id<"objects">): Promise<void> {
  const waiting = await ctx.db
    .query("objects")
    .withIndex("by_project_pin_awaiting", (q) => q.eq("projectId", String(projectId)).eq("pinAwaitingSave", true))
    .collect();
  if (!waiting.length) return;
  const items = await ctx.db
    .query("ledgerItems")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .collect();
  for (const row of waiting) {
    if (row.userId !== userId) continue;
    const linked = items.filter((item) =>
      item.kind === "decision" && (item.approvedVia === String(row._id) || item.sourceRefs.includes(String(row._id))));
    if (linked.length && linked.every((item) => item.status !== "approved")) await ctx.db.patch(row._id, { pinAwaitingSave: false });
  }
}

/**
 * Set a project's mode. Creating the row does not fold anything: the first follow-up after a save
 * (or a backfill) catches the ledger up from the saved revisions. Switching a project to `off` stops
 * new follow-ups; one already scheduled sees `off` when it runs and does nothing.
 *
 * Switching to `on` is refused, with every reason in the answer, unless the ledger is at the revision
 * of the newest saved handoff (behind, and ahead, are both refused), the newest shadow checks are
 * clean and none failed, the ledger can take a call now, it holds the approval of every decision a person
 * pinned, and it would bring back no constraint a later save dropped. Switching to `shadow` or `off` always
 * works, and says what a v1 reader sees in the rows saved while the mode was `on`.
 */
export const setMode = internalMutation({
  args: { userId: v.string(), projectId: v.id("objects"), mode: modeValidator, now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ ok: boolean; mode?: string; previous?: string; error?: string; reasons?: string[]; note?: string }> => {
    if (!(await ownedProject(ctx, args.userId, args.projectId))) return { ok: false, error: "project-not-found" };
    const now = args.now ?? Date.now();
    const ledger = await loadLedgerRow(ctx, args.userId, args.projectId);
    const previous = ledgerModeOf(ledger);
    if (args.mode === "on" && previous !== "on") {
      const reasons = await reasonsNotToSwitchOn(ctx, args.userId, args.projectId, ledger);
      if (reasons.length) {
        return { ok: false, mode: previous, previous, error: `Not switched to on, and nothing changed. ${reasons.join(" ")}`, reasons };
      }
    }
    if (ledger) {
      await ctx.db.patch(ledger._id, { mode: args.mode, updatedAt: now });
    } else {
      await ctx.db.insert("projectLedger", emptyLedgerRow({ userId: args.userId, projectId: args.projectId, mode: args.mode, now }));
    }
    if (previous === "on" && args.mode !== "on") await settlePinsLeavingOn(ctx, args.userId, args.projectId);
    const note = args.mode === "on" && previous !== "on" ? WENT_ON : previous === "on" && args.mode !== "on" ? LEFT_ON : undefined;
    return { ok: true, mode: args.mode, previous, ...(note ? { note } : {}) };
  },
});

/**
 * Append one call to the log and fold it, in one transaction. The call is the v2 shape
 * (`baseRevision`, an optional `idempotencyKey`, `repo`, `ops`), checked here; the server decides each
 * op's origin (always `agent` in slice 3) and whether a `decision.approve` names a capture that is
 * project-owned, active, and pinned as a decision. An identical retry returns the original revision
 * and appends nothing; the same key with another body is refused. Do not call it on a project in
 * `shadow`: its ledger follows v1 saves, whose calls take their revision from the saved handoff. In
 * `on` the project keeps one saved row per accepted call, so this writes the row too (the window of the
 * call's branch), in the same transaction, and refuses if the ledger and the saved rows are apart.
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
    // The v2 call's whole write is `appendAndStore`, shared with `record_ops` (convex/ledgerApi.ts), which adds the checks a caller needs.
    const stored = await appendAndStore(ctx, {
      userId: args.userId,
      projectId: args.projectId,
      call: args.call,
      actor: args.actor,
      now: args.now ?? Date.now(),
    });
    return stored.result;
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
 * Runs after a v1 save in a project whose mode is `shadow` (scheduled by `commitForUser`, which
 * never waits for it). Folds every saved revision after the ledger's, in order, and records the
 * comparison of the ledger's v1 window with each snapshot. If more revisions wait than one
 * transaction folds, it schedules itself again. It never throws for a ledger problem: the problem is
 * recorded in `ledgerShadowChecks` and the v1 save is not touched.
 */
export const shadowFollowUp = internalMutation({
  args: { userId: v.string(), projectId: v.id("objects"), revision: v.number(), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<SyncResult | { ok: true; skipped: "off" | "on" }> => {
    const ledger = await loadLedgerRow(ctx, args.userId, args.projectId);
    const mode = ledgerModeOf(ledger);
    if (mode === "off") return { ok: true, skipped: "off" };
    // A project switched to `on` after this was scheduled folds its own saves; the rows it holds now are windows, not snapshots.
    if (mode === "on") return { ok: true, skipped: "on" };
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
    const ledger = await loadLedgerRow(ctx, args.userId, args.projectId);
    if (ledgerModeOf(ledger) === "on") {
      // In `on` the rows after the ledger's revision cannot exist, and the rows before it are windows: folding them as snapshots would be wrong.
      const at = ledger?.revision ?? 0;
      return {
        ok: false,
        code: "mode-on",
        message: "This project is in mode on: its saves fold themselves, and its saved rows are windows, not snapshots. Set the mode to shadow first.",
        folded: 0,
        fromRevision: at,
        toRevision: at,
        clean: 0,
        differs: 0,
        more: false,
      };
    }
    const result = await runSync(ctx, { userId: args.userId, projectId: args.projectId, maxRows: args.maxRows, now: args.now ?? Date.now() });
    if (result.more) await ctx.scheduler.runAfter(0, internal.ledger.backfillProject, { userId: args.userId, projectId: args.projectId, maxRows: args.maxRows });
    return result;
  },
});

/**
 * Throw away a project's ledger and fold its saved handoffs again from the first one. For a project in
 * mode `off` whose shadow checks differ because older code folded a revision wrong: `backfillProject`
 * only folds what is new, so without this a fixed fold never reaches the revisions already folded. The
 * saved handoffs are not touched. Refused, with nothing changed, if the ledger holds anything they
 * cannot give back.
 */
export const rebuildProject = internalMutation({
  args: { userId: v.string(), projectId: v.id("objects"), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<SyncResult | { ok: false; error: string }> => {
    if (!(await ownedProject(ctx, args.userId, args.projectId))) return { ok: false, error: "project-not-found" };
    const refused = await clearDerivedLedger(ctx, args.userId, args.projectId, await loadLedgerRow(ctx, args.userId, args.projectId));
    if (refused) return { ok: false, error: `Not rebuilt, and nothing changed. ${refused}` };
    const result = await runSync(ctx, { userId: args.userId, projectId: args.projectId, now: args.now ?? Date.now() });
    if (result.more) await ctx.scheduler.runAfter(0, internal.ledger.backfillProject, { userId: args.userId, projectId: args.projectId });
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
