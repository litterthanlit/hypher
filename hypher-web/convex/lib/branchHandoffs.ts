import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { ledgerModeOf } from "../../shared/ledgerStore";
import { loadLedgerRow } from "./ledgerEngine";

const BRANCH_LIMIT = 20;

/**
 * The last save of each recent branch that `rows` does not already hold. With separate notes on, one busy
 * branch fills the newest rows, and a reader who asked for another branch was given the busy one's goal.
 */
export async function handoffsOfOtherBranches(
  ctx: Pick<QueryCtx, "db">,
  userId: string,
  projectId: Id<"objects">,
  rows: ReadonlyArray<Doc<"handoffs">>
): Promise<Doc<"handoffs">[]> {
  const ledger = await loadLedgerRow(ctx, userId, projectId);
  if (!ledger || ledgerModeOf(ledger) !== "on") return [];
  const held = new Set(rows.map((row) => row.proposal?.repo.branch));
  const branches = await ctx.db
    .query("workstreams")
    .withIndex("by_user_project_closed_lastRevision", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("closed", undefined))
    .order("desc")
    .take(BRANCH_LIMIT);
  const found = await Promise.all(branches.filter(({ branch }) => !held.has(branch)).map(({ lastRevision }) =>
    ctx.db
      .query("handoffs")
      .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", projectId).eq("revision", lastRevision))
      .first()));
  return found.filter((row): row is Doc<"handoffs"> => row !== null);
}
