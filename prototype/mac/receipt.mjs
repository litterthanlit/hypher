const pendingStatuses = ['requested', 'reviewing', 'waiting', 'claimed', 'rechecking'];

export function receipt(row, revision, now = Date.now()) {
  const pending = pendingStatuses.includes(row.status);
  const expired = pending && now >= row.expires;
  const progress = pending && !expired && row.status !== 'waiting';
  const labels = {
    requested: 'Review requested',
    reviewing: 'Review in progress',
    waiting: 'Waiting for manual fix',
    claimed: 'Recheck claimed',
    rechecking: 'Recheck in progress',
    reviewed: 'Review assessed',
    checked: 'Recheck assessed',
    paused: 'Paused',
    cancelled: 'Cancelled',
  };
  const findings = row.evidence?.findings || [];
  const count = findings.length;
  let status = labels[row.status] || 'Unknown status';
  if (row.status === 'reviewed')
    status =
      count === 0
        ? 'No findings in scope'
        : count + ' finding' + (count === 1 ? '' : 's') + ' to check';
  if (row.status === 'checked') {
    status = ['fixed', 'open', 'unclear']
      .map(
        (state) => row.recheck.issues.filter((issue) => issue.state === state).length + ' ' + state,
      )
      .join(' · ');
  }
  const sample = row.candidate ? row.candidateCI : row.ci;
  if (sample && sample.state !== 'passed') status += ' · checks ' + sample.state;
  if (expired) status += ' · expired';
  if (revision === 'stale') status = 'Historical · stale · ' + status;
  if (revision === 'unknown' && !progress && row.status !== 'cancelled')
    status = 'Unverified · ' + status;
  const remaining = pending && !expired && !row.candidate ? Math.max(0, row.turnBudget - 1) : 0;
  let notice = null;
  let action = 'Wait for the review';
  if (row.status === 'cancelled') action = 'Review stopped. Check Codex for any submitted work.';
  else if (
    expired ||
    row.status === 'paused' ||
    revision === 'stale' ||
    (!progress && revision !== 'current')
  ) {
    notice = 'blocked';
    action =
      revision === 'stale'
        ? 'The PR changed. Start a new review.'
        : 'Check the evidence and PR before continuing.';
  } else if (row.status === 'waiting') {
    action = 'Share the findings manually, then push a fix or stop.';
    notice = 'decision';
  } else if (!progress) {
    notice = 'result';
    action = 'Inspect the evidence and decide what to share.';
  }
  const detail = [
    ...(row.scope ? [row.scope] : []),
    ...(row.recheckScope ? ['Recheck scope · ' + row.recheckScope] : []),
    'Reviewer · read-only Codex' + (row.watch ? ' · ' + row.watch.model : ''),
    'Expires · ' + new Date(row.expires).toISOString(),
    `Request: ${row.brief?.request || 'Unknown'}`,
    `Constraints: ${row.brief?.constraints || 'Unknown'}`,
    `Implementer: ${row.brief?.implementer || 'Unknown'}`,
    `Original revision${row.candidate ? ' (historical)' : ''}: ${row.pin.head}`,
  ];
  if (row.candidate) detail.push(`Candidate revision: ${row.candidate.head}`);
  if (!row.ci) detail.push('GitHub checks · unknown');
  const ci = (label, sample) => {
    if (sample == null) return;
    // CI is a local sample; it does not establish that the reviewer ran tests.
    detail.push(
      label +
        ' GitHub checks · ' +
        sample.state +
        ' · ' +
        (sample.passed ?? 0) +
        ' passed, ' +
        (sample.failed ?? 0) +
        ' failed, ' +
        (sample.unresolved ?? 0) +
        ' unresolved',
    );
  };
  ci('Original', row.ci);
  ci('Candidate', row.candidateCI);
  if (!findings.length)
    detail.push(row.evidence ? 'Findings: none reported' : 'Findings: not yet assessed');
  for (const finding of findings) {
    detail.push(
      `${finding.id}: ${finding.severity}, requirement ${finding.requirement} · ${finding.path}:${finding.line} (${finding.side}). ${finding.behavior} Reproduce: ${finding.reproduce}`,
    );
    const issue = row.recheck?.issues?.find((item) => item.id === finding.id);
    detail.push(
      issue
        ? `Recheck ${issue.id}: ${issue.state}${issue.line ? ` at ${issue.path}:${issue.line}` : ''}. ${issue.reason}`
        : `Recheck ${finding.id}: not yet assessed`,
    );
  }
  if (row.evidence?.limitation) detail.push(`Review limitation: ${row.evidence.limitation}`);
  if (row.recheck?.limitation) detail.push(`Recheck limitation: ${row.recheck.limitation}`);
  if (row.reason) detail.push(`Status reason: ${row.reason}`);
  detail.push('Static review only. Test execution unknown. Merge and release unknown.');
  detail.push('Delivery: manual handoff only. Receipt unknown.');
  return {
    id: row.id,
    pr: `${row.pin.repo} #${row.pin.number}`,
    head: row.candidate?.head || row.pin.head,
    status,
    owner: row.owner || 'Unknown',
    activity: new Date(row.lastEvent).toISOString(),
    remaining: remaining + ' future turn' + (remaining === 1 ? '' : 's'),
    action,
    delivery: 'Manual handoff only. Receipt unknown',
    detail: detail.join('\n'),
    notice,
    pending,
  };
}
