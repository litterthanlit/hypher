import type { QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { latestWorkstream } from "../../shared/ledgerFold";
import { renderLedgerNote } from "../../shared/ledgerNote";
import { LEDGER_READ_HINT, LEDGER_TOOLS_LINE } from "../../shared/ledgerApi";
import { ledgerModeOf } from "../../shared/ledgerStore";
import { loadLedgerRow, planLedgerRead } from "./ledgerEngine";

/**
 * What the Builder Brief says about a project's decision ledger (M2 slice 5).
 *
 * - `null` for every project whose mode is not `on`: the Brief is built as it always was.
 * - `{ note }` for a project in `on`: the budgeted ledger note (constraints first, open disputes,
 *   approved decisions, then reported decisions newest first, with "N more" lines that name the read
 *   route), in place of the last saved window's packet. Pulse can select a branch. Project-wide
 *   callers default to the most recently active workstream.
 * - `{ problem }` when the ledger is on and cannot be read now. The Brief says so and keeps the window's
 *   packet, labeled as a window, instead of passing it off as the whole ledger.
 */
export async function ledgerBriefFor(
  ctx: Pick<QueryCtx, "db">,
  userId: string,
  projectId: Id<"objects">,
  now: number,
  selectedBranch?: string
): Promise<{ note: string } | { problem: string } | null> {
  const ledger = await loadLedgerRow(ctx, userId, projectId);
  if (!ledger || ledgerModeOf(ledger) !== "on") return null;
  const plan = await planLedgerRead(ctx, { userId, projectId, ledger });
  if (plan.kind === "refused") return { problem: plan.reason ?? plan.error };
  const branch = plan.state.workstreams.find(ws => ws.branch === selectedBranch)?.branch
    ?? latestWorkstream(plan.state)?.branch ?? plan.head.branch;
  return {
    note: renderLedgerNote({
      state: plan.state,
      branch,
      revision: plan.revision,
      now,
      from: plan.head.source,
      savedAt: plan.head.savedAt,
      readHint: LEDGER_READ_HINT,
      ledgerTools: LEDGER_TOOLS_LINE,
    }),
  };
}
