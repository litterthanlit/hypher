/**
 * Puts what `ledgerBriefFor` found on the latest structured row of a Builder Brief's handoffs, as
 * `ledgerNote` (the budgeted note) or `ledgerProblem` (the ledger is on and cannot be read now). With
 * nothing to add, which is every project whose mode is not `on`, the rows come back untouched.
 */
export function withLedgerBrief<Row extends { id: string }>(
  rows: Row[],
  latestId: string,
  brief: { note: string } | { problem: string } | null
): Array<Row | (Row & { ledgerNote: string } | Row & { ledgerProblem: string })> {
  if (!brief) return rows;
  return rows.map((row) => {
    if (row.id !== latestId) return row;
    return "note" in brief ? { ...row, ledgerNote: brief.note } : { ...row, ledgerProblem: brief.problem };
  });
}
