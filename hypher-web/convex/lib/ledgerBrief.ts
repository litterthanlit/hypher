import type { QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { renderLedgerNote, type BranchSave } from "../../shared/ledgerNote";
import { LEDGER_READ_HINT, LEDGER_TOOLS_LINE } from "../../shared/ledgerApi";
import { ledgerModeOf } from "../../shared/ledgerStore";
import { isClosed, workstreamOf } from "../../shared/ledgerFold";
import { buildV1Window } from "../../shared/ledgerV1";
import { snapshotWithoutLogin, UNOBSERVED_GIT_REF, type HandoffProposalV1 } from "../../shared/structuredHandoff";
import { ledgerStartFor } from "../structuredHandoffs";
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
): Promise<LedgerBrief | { problem: string } | null> {
  const ledger = await loadLedgerRow(ctx, userId, projectId);
  if (!ledger || ledgerModeOf(ledger) !== "on") return null;
  const project = await ctx.db.get(projectId);
  const start = project && await ledgerStartFor(ctx, userId, project, ledger);
  const plan = await planLedgerRead(ctx, { userId, projectId, ledger, start, branch: selectedBranch, activeOnly: true });
  if (plan.kind === "refused") return { problem: plan.reason ?? plan.error };
  const closed = new Set(plan.state.workstreams.filter(isClosed).map(ws => ws.branch));
  const repo = snapshotWithoutLogin(workstreamOf(plan.state, plan.branch)?.repo ?? {
    repository: plan.state.workstreams[0]?.repo?.repository,
    branch: UNOBSERVED_GIT_REF, commit: UNOBSERVED_GIT_REF, dirty: false,
  });
  return {
    closed,
    closures: plan.state.workstreams.flatMap(ws => ws.lastClose ? [{ branch: ws.branch, ...ws.lastClose, closed: isClosed(ws) }] : []),
    ...(closed.size ? { fallback: buildV1Window({ state: plan.state, repo }).proposal } : {}),
    branch: plan.branch,
    branchSave: plan.branchSave,
    note: renderLedgerNote({
      state: plan.state,
      branch: plan.branch,
      revision: plan.revision,
      now,
      branchSave: plan.branchSave,
      readHint: LEDGER_READ_HINT,
      ledgerTools: LEDGER_TOOLS_LINE,
    }),
  };
}

export type LedgerBrief = {
  note: string;
  branch: string;
  branchSave: BranchSave | null;
  closed: Set<string>;
  closures: Array<{ branch: string; at: number; revision: number; closed: boolean }>;
  fallback?: HandoffProposalV1;
};
