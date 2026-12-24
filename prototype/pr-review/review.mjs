import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { plain, proseFor } from './prose.mjs';
import { checkScope, scopeLabel, changedLine, ReviewScopeError, Unreachable } from './pages.mjs';
export { proseFor } from './prose.mjs';
export { checkScope, currentText, snapshotText } from './pages.mjs';

export function briefFor(request, constraints, implementer) {
  return {
    version: 1,
    request: plain(request, 1200),
    constraints: plain(constraints, 1200),
    implementer: plain(implementer, 80),
  };
}

export const maxFindings = 50;
export const isAstra = (model) => /^gpt-6(?:\.\d+)?-astra$/.test(model);
export const recheckNote =
  'The recheck covers the original findings only. It did not look for new problems.';

export function unreadNote({ unread }) {
  return unread
    ? `${unread} more finding${unread === 1 ? '' : 's'} could not be read and ${unread === 1 ? 'was' : 'were'} not saved.`
    : null;
}

// The turn is already paid for. Drop only the parts that fail a check and count
// them, but never let a report with nothing readable look like a clean review.
export function assess(report, source) {
  const prose = proseFor(source);
  assert.ok(Array.isArray(report.findings));
  const read = (item, index) => {
    const { requirement, file, side, line, severity } = item;
    assert.ok([1, 2].includes(requirement) && ['important', 'nit'].includes(severity));
    assert.ok(Number.isInteger(file) && file > 0 && file <= source.files.length);
    assert.ok(['before', 'after'].includes(side));
    const selected = source.files[file - 1];
    const content = selected[side];
    assert.ok(
      content &&
        Number.isInteger(line) &&
        line > 0 &&
        line <= content.replace(/\n$/, '').split('\n').length &&
        changedLine(selected, side, line),
    );
    return {
      id: 'F' + (index + 1),
      kind: 'source',
      requirement,
      path: selected.path,
      side,
      line,
      severity,
      behavior: prose(item.behavior),
      reproduce: prose(item.reproduce),
    };
  };
  const findings = [];
  for (const item of report.findings) {
    if (findings.length === maxFindings) break;
    try {
      findings.push(read(item, findings.length));
    } catch {
      /* Counted below. */
    }
  }
  const unread = report.findings.length - findings.length;
  assert.ok(findings.length || !unread);
  let limitation;
  try {
    limitation = prose(report.limitation);
  } catch (error) {
    if (!findings.length) throw error;
    limitation = 'The limitation given by the reviewer could not be read.';
  }
  return { findings, ...(unread && { unread }), limitation };
}

// lost is set when GitHub gave no answer, which is not an answer that rules the PR out.
export function look(pin, inspect) {
  try {
    const current = inspect();
    const same = ['repo', 'number', 'head', 'base', 'baseBranch', 'headBranch'].every(
      (k) => current[k] === pin[k],
    );
    return { revision: same ? 'current' : 'stale' };
  } catch (error) {
    return { revision: 'unknown', ...(error instanceof Unreachable && { lost: error.message }) };
  }
}
export const freshness = (record, inspect) => look(record.pin, inspect).revision;

// A saved sample ages as jobs finish. Only a Watch reads GitHub checks.
export function resample(record, ci) {
  if (!record.watch || !record.evidence) return record;
  return record.candidate
    ? { ...record, candidateCI: ci(record.candidate) }
    : { ...record, ci: ci(record.pin) };
}

// Detect a changed assignment across a restart. The private local store remains
// the trust boundary. This checksum is not authorization from another machine.
export function assignment(record) {
  const {
    id,
    pin,
    ancestor,
    files,
    brief,
    watch,
    reviewer,
    actions,
    expires,
    turnBudget,
    turn,
    evidence,
    delivery,
  } = record;
  return createHash('sha256')
    .update(
      JSON.stringify([
        id,
        pin,
        ancestor,
        files,
        brief,
        watch,
        reviewer,
        actions,
        expires,
        turnBudget,
        turn,
        evidence,
        delivery,
      ]),
    )
    .digest('hex');
}

export async function start({
  pin,
  source,
  brief,
  store,
  inspect,
  review,
  watch,
  ci,
  ask,
  announce = () => {},
}) {
  const packet = checkScope(pin, source);
  if (watch?.original) assert.ok(!watch.repair && !ask);
  if (watch) assert.equal(watch.scoped === true, !!source.selection);
  const approved = briefFor(brief.request, brief.constraints, brief.implementer);
  const reviewer = { provider: 'Codex', role: 'read-only', thread: null };
  const { id, expires } = store.create({
    pin,
    ancestor: source.ancestor,
    files: source.files.map((f) => f.path),
    scope: scopeLabel(packet),
    brief: approved,
    reviewer,
    actions: [
      'static review',
      ...(watch?.original ? ['one approved request to original Neon'] : []),
      ...(watch?.repair
        ? ['one Neon proposal', 'local before/after check', 'one guarded push']
        : []),
      ...(watch ? ['one static recheck'] : []),
    ],
    expires: Date.now() + (watch ? (watch.minutes ?? 15) * 60000 : 180000),
    turnBudget: watch ? 2 : 1,
    ...(watch && { watch, claim: { operation: 'review', head: pin.head }, recheck: null }),
    owner: 'Codex',
    delivery: watch?.original ? 'original' : watch?.repair ? 'neon' : ask ? 'agent' : 'assisted',
    ...(ask && { ask }),
    receipt: false,
    received: false,
    revision: 'unknown',
    evidence: null,
  });
  announce(id);
  const active = () =>
    Date.now() < expires && ['requested', 'reviewing'].includes(store.get(id).status);
  let reason = 'PR moved or could not be verified';
  try {
    assert.ok(freshness({ pin }, inspect) === 'current' && active());
    reason = 'Reviewer unavailable, interrupted or response could not be verified';
    const checks = watch ? { ...ci(pin), since: Date.now() } : undefined;
    const result = await review({
      packet,
      id,
      source,
      brief: approved,
      active,
      watch,
      current: () => freshness({ pin }, inspect) === 'current',
      bind(thread) {
        assert.ok(active());
        store.update(id, 'requested', {
          status: 'reviewing',
          reviewer: { ...reviewer, thread: plain(thread, 80) },
          received: true,
        });
      },
    });
    reason = 'Review expired or stopped before its result could be saved.';
    assert.ok(active());
    reason =
      'The reviewer response could not be saved safely. Check formatting and source references.';
    const evidence = assess(watch ? result.report : result, source);
    reason = 'Review expired or stopped before its result could be saved.';
    assert.ok(active());
    // Freeze the blind assessment before any later comparison or delivery.
    const receipt = watch ? { turn: plain(result.turn, 80), ci: checks } : {};
    // Keep Stop available during the final network lookup. A cancelled row
    // must lose neither its cancellation nor its saved assessment to a watch.
    const saved = store.update(id, 'reviewing', { evidence, ...receipt });
    const { revision, lost } = look(pin, inspect);
    if (watch && evidence.findings.length) {
      // The Watch asks again before any recheck. An automatic push needs an answer now.
      if (revision !== 'current' && (watch.repair || watch.original || !lost))
        return store.update(id, 'reviewing', {
          revision,
          status: 'paused',
          owner: 'builder',
          reason: 'PR changed or unavailable during the first review',
        });
      return store.update(id, 'reviewing', {
        revision,
        reason: lost,
        // The repair claim can never be taken from the post-push polling state.
        status: watch.original ? 'neon-ready' : watch.repair ? 'repair-ready' : 'waiting',
        owner: watch.original ? 'builder' : 'Hypher',
        assignment: assignment(saved),
      });
    }
    // The first sample predates the review. A failure is already an answer.
    if (watch && (lost || (revision === 'current' && checks.state !== 'failed')))
      return store.update(id, 'reviewing', { revision, status: 'awaiting-ci', owner: 'Hypher' });
    return store.update(id, 'reviewing', { revision, status: 'reviewed', owner: 'builder' });
  } catch (error) {
    if (error instanceof ReviewScopeError) reason = error.message;
    const current = store.get(id);
    if (current.status === 'cancelled') return current;
    try {
      return store.update(id, current.status, { status: 'paused', owner: 'builder', reason });
    } catch {
      return store.get(id);
    }
  }
}
