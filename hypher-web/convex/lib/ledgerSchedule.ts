import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { followsV1Saves, ledgerModeOf } from "../../shared/ledgerStore";

/**
 * After an accepted v1 save, schedule the ledger's follow-up when the project's mode is `shadow` or
 * `on`. Called last in `commitForUser`, and built so the save cannot notice it:
 *
 * - Mode `off`, or no ledger row, costs one indexed read and schedules nothing.
 * - The follow-up is a separate mutation scheduled with `runAfter(0, …)`. The save does not wait for
 *   it, and a failure in it (recorded in `ledgerShadowChecks`) is a failure of that mutation only.
 * - Anything this function throws is caught and logged: the save never fails because the ledger
 *   could not be reached or scheduled.
 *
 * The arguments are small (no snapshot): the follow-up reads the saved rows itself.
 */
export async function scheduleLedgerFollowUp(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  input: { userId: string; projectId: Id<"objects">; revision: number }
): Promise<void> {
  try {
    const ledger = await ctx.db
      .query("projectLedger")
      .withIndex("by_user_project", (q) => q.eq("userId", input.userId).eq("projectId", input.projectId))
      .first();
    if (!followsV1Saves(ledgerModeOf(ledger))) return;
    await ctx.scheduler.runAfter(0, internal.ledger.shadowFollowUp, {
      userId: input.userId,
      projectId: input.projectId,
      revision: input.revision,
    });
  } catch (error) {
    console.error("The ledger follow-up was not scheduled; the save is unaffected.", error instanceof Error ? error.message : String(error));
  }
}
