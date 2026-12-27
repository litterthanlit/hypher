import { replayCloudReview } from '../cloud-replay.mjs';
import { review, revision, request, answer, current } from '../cloud-fixture.mjs';

// Offline only. Identities, permission and the generic reply are modeled.
// Tests supply check records, never statements attributed to the reviewer.
export function giftReport(a, b, before, after, replies, snapshot = { ...current, pin: b }) {
  const tests = review.findings.map(({ id, label }) => ({
    id, label, before: before[id], after: after[id], ref: 'gift-' + b.head + '-' + id,
  }));
  const observations = [a, b].flatMap((pin, index) => tests.map(test => {
    const status = index === 0 ? test.before : test.after;
    return {
      kind: 'ci', review: review.id, pin, finding: test.id,
      ref: 'gift-' + pin.head + '-' + test.id,
      state: status === 'pass' ? 'passed' : status === 'fail' ? 'failed' : 'unknown',
      executed: status === 'pass' || status === 'fail',
    };
  }));
  const result = replayCloudReview({ ...review, pin: a }, [
    { ...revision, pin: b, parent: a.head },
    ...observations,
    ...(replies ?? [request, answer].map(event => ({ ...event, pin: b }))),
  ], snapshot);
  if (result.blocked) return { review: result, summary: result.blocked };

  const tested = tests.filter(t => t.before === 'fail' && t.after === 'pass').length;
  const labels = matches => tests.filter(matches).map(t => t.label).join(', ');
  const stillFailing = labels(t => t.before === 'fail' && t.after === 'fail');
  const failing = labels(t => t.before !== 'fail' && t.after === 'fail');
  const inconclusive = state => state !== 'pass' && state !== 'fail';
  const originalErrors = labels(t => inconclusive(t.before));
  const updateErrors = labels(t => inconclusive(t.after));
  const open = result.issues.filter(i => i.state === 'open').map(i => i.label).join(', ');
  return {
    tests, tested, review: result,
    summary: [
      `${tested} of 2 independently tested cases failed on the original and passed on the update.`,
      originalErrors && `Inconclusive on the original — ${originalErrors}.`,
      updateErrors && `Inconclusive on the update — ${updateErrors}.`,
      stillFailing && `Still failing — ${stillFailing}.`,
      failing && `Failing on the update — ${failing}.`,
      !stillFailing && !failing && result.ci === 'failed' && 'Another check failed.',
      `${result.verified} of 2 confirmed by the reviewer.`,
      open && `Reviewer says still open — ${open}.`,
      'Only the two gift-card cases were checked.',
    ].filter(Boolean).join(' '),
  };
}
