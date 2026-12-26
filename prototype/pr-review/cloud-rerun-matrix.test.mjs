import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check, onFix, original, replay, review } from './cloud-fixture.mjs';

const parent = { ...onFix, kind: 'ci', ref: 'P', state: 'passed' };
const parentFailure = { ...parent, state: 'failed', executed: true, sequence: 1 };
const parentRetry = { ...parent, sequence: 2 };
const parents = {
  standalone: [],
  passed: [parent],
  failed: [{ ...parent, state: 'failed' }],
  pending: [{ ...parent, state: 'pending' }],
  cancelled: [{ ...parent, state: 'cancelled' }],
  missing: [],
  stale: [{ ...parent, pin: original }],
  skipped: [{ ...parent, executed: false }],
  unordered: [
    { ...parent, state: 'failed' },
    { ...parent, sequence: 1 },
  ],
  unresolved: [{ ...parentFailure, finding: 'F2' }, parentRetry],
  unidentified: [parentFailure, parentRetry],
  nested: [
    { ...parent, runRef: 'GP' },
    { ...parent, ref: 'GP' },
  ],
  disputed: [
    { ...parent, sequence: 1, executed: true },
    { ...parent, sequence: 1, executed: false },
  ],
  collision: [parent, { ...onFix, kind: 'comment', actor: review.implementer, ref: 'P' }],
};

const job = { ...onFix, kind: 'ci', ref: 'J' };
const pass = { ...job, state: 'passed', executed: true, finding: 'F1' };
const failure = { ...pass, state: 'failed' };
const failed = { ...failure, sequence: 1 };
const retry = { ...pass, sequence: 2 };
const skipped = { ...retry, executed: false };
const other = { ...retry, finding: 'F2' };
const children = {
  clean: [retry],
  recovered: [failed, retry],
  conflictingExecution: [failed, retry, skipped],
  conflictingFinding: [failed, retry, other],
  cancelled: [
    failed,
    retry,
    { ...job, state: 'cancelled', sequence: 2 },
    { ...skipped, sequence: 3 },
  ],
  skipped: [failed, skipped],
  differentFinding: [failed, other],
  unnumberedPass: [failed, pass],
  unnumberedFailure: [failure, retry],
};

function stable(events, context) {
  const result = replay(events);
  assert.deepEqual(replay(events.toReversed()), result, context);
  assert.deepEqual(replay([...events, ...events]), result, context);
  return result;
}

test('378 CI cases — 14 parent workflows × 9 job histories × 3 verdict modes', () => {
  const mismatches = [];
  let checked = 0;
  for (const [workflow, roots] of Object.entries(parents)) {
    const trusted = workflow === 'standalone' || workflow === 'passed';
    for (const [history, rows] of Object.entries(children)) {
      const context = workflow + ' / ' + history;
      const jobs = workflow === 'standalone' ? rows : rows.map((r) => ({ ...r, runRef: 'P' }));
      const events = [...roots, ...jobs];
      const summary = stable(events, context);
      const citation = stable([...events, { ...check, ref: 'J' }], context);
      const comment = stable([...events, check], context);
      checked += 3;

      // A direct citation needs a trustworthy job. An independent comment
      // needs only the absence of an outstanding failure for this finding.
      const canPass = trusted && (history === 'clean' || history === 'recovered');
      const canConfirm = history === 'clean' || (trusted && history === 'recovered');
      if ((summary.ci === 'passed') !== canPass) mismatches.push(context + ' summary');
      if ((citation.blocked === null && citation.verified === 1) !== canPass)
        mismatches.push(context + ' citation');
      if ((comment.blocked === null && comment.verified === 1) !== canConfirm)
        mismatches.push(context + ' comment');
    }
  }
  assert.equal(checked, 378);
  assert.equal(mismatches.length, 0, mismatches.slice(0, 5).join('\n'));
});
