import type { HandoffProposalV1 } from "../../shared/structuredHandoff";
import type { LedgerBrief } from "./ledgerBrief";

/**
 * Puts what `ledgerBriefFor` found on the latest structured row of a Builder Brief's handoffs, as
 * `ledgerNote` (the budgeted note) or `ledgerProblem` (the ledger is on and cannot be read now). With
 * nothing to add, which is every project whose mode is not `on`, the rows come back untouched.
 */
export function withLedgerBrief<Row extends { id: string; proposal?: HandoffProposalV1 }>(
  rows: Row[],
  latestId: string,
  brief: LedgerBrief | { problem: string } | null
): Array<Row | (Row & { ledgerNote: string } | Row & { ledgerProblem: string })> {
  if (!brief) return rows;
  // Keep the empty close receipt for an exact branch lookup. Project-wide tools need the
  // latest active job at the same revision. Neither view changes the saved history.
  return rows.filter(row => row.id === latestId || !("note" in brief) || !row.proposal || !brief.closed.has(row.proposal.repo.branch))
    .map(row => {
      if (row.id !== latestId) return row;
      if ("problem" in brief) return { ...row, ledgerProblem: brief.problem };
      const closed = row.proposal && brief.closed.has(row.proposal.repo.branch);
      return {
        ...row,
        ledgerNote: brief.note,
        ...(closed && brief.fallback ? { ledgerFallback: brief.fallback } : {}),
        ...(brief.closures.length ? { ledgerClosures: brief.closures } : {}),
      };
    });
}
