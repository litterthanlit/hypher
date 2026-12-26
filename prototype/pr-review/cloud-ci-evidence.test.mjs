import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cancelCheck, check, onFix, original, replay } from './cloud-fixture.mjs';

const cited = { ...check, ref: '101' };
const run = {
  ...onFix,
  kind: 'ci',
  ref: 101,
  state: 'passed',
  sequence: 2,
  executed: true,
  finding: 'F1',
};

function replayInAnyOrder(...events) {
  const result = replay(events);
  assert.deepEqual(replay(events.toReversed()), result);
  assert.deepEqual(replay([...events, ...events]), result);
  return result;
}

function rejectCitation(...events) {
  rejectBalance(...events, cited);
}

function rejectBalance(...events) {
  const result = replayInAnyOrder(...events, cancelCheck);
  assert.ok(result.blocked);
  assert.equal(result.verified, 0);
  assert.equal(result.recheck, null);
  const [disputed, preserved] = result.history.update.issues;
  assert.equal(disputed.state, 'unclear');
  assert.equal(disputed.ref, undefined);
  assert.equal(preserved.state, 'fixed');
  assert.equal(preserved.ref, cancelCheck.ref);
}

test('an unreadable CI ID on the fix blocks both clearance and a recheck proposal', () => {
  for (const ref of [undefined, null, NaN, 2 ** 53, ' bad-ref', '', {}, false]) {
    const ci = { ...run, ref };
    for (const checks of [[], [cited]]) {
      const result = replayInAnyOrder(ci, ...checks);
      assert.ok(result.blocked, String(ref));
      assert.equal(result.verified, 0);
      assert.equal(result.recheck, null);
    }
  }
});

for (const state of ['failed', 'pending', 'cancelled', 'unknown', 'skipped']) {
  test(`CI state "${state}" cannot prove a fix even when a different run passes`, () => {
    rejectCitation({ ...run, state }, { ...run, ref: '102', sequence: 3 });
  });
}

test('a green run must have executed a check for the cited finding', () => {
  for (const fields of [
    { finding: 'F2' },
    { state: undefined },
    { finding: undefined },
    { executed: false },
    { executed: 'true' },
    { executed: undefined },
  ]) {
    rejectCitation({ ...run, ...fields });
  }
});

test('conflicting results for a cited CI run at the same sequence do not establish proof', () => {
  rejectCitation(run, { ...run, ref: '101', state: 'failed' });
  rejectCitation(run, { ...run, finding: 'F2' });
  rejectCitation(run, { ...run, executed: false });
  rejectCitation({ ...run, sequence: -1 });
});

test('a later failure for the cited run supersedes a pass, regardless of arrival order', () => {
  rejectCitation(run, { ...run, sequence: 3, state: 'failed' });
});

test('a later passing check for the finding supersedes a pending run', () => {
  const pending = { ...onFix, kind: 'ci', ref: '101', state: 'pending', sequence: 1 };
  const result = replayInAnyOrder(pending, run, cited);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 1);
  assert.equal(result.ci, 'passed');
  assert.equal(result.issues[0].ref, '101');
});

test('a passing job needs a passing parent run on the same revision', () => {
  const job = { ...run, runRef: '102' };
  const parent = { ...onFix, kind: 'ci', ref: 102, state: 'passed', sequence: 1 };
  rejectCitation(job);
  rejectCitation(job, { ...parent, pin: original });
  rejectCitation(job, { ...parent, state: 'failed' });
  rejectCitation(job, { ...parent, state: 'pending' });
  rejectCitation({ ...job, runRef: 101 });
  rejectCitation({ ...job, runRef: ' bad-id' });
  rejectCitation(job, { ...parent, runRef: 101 });
  rejectCitation({ ...job, executed: false }, { ...parent, executed: true, finding: 'F1' });
  const result = replayInAnyOrder(parent, job, cited);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 1);
  assert.equal(result.issues[0].ref, '101');
});

test('an unrelated failed run stays in the summary without invalidating the cited proof', () => {
  const failed = { ...run, ref: '102', sequence: 3, state: 'failed', finding: 'F2' };
  const result = replayInAnyOrder(run, failed, cited);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 1);
  assert.equal(result.ci, 'failed');
  assert.equal(result.issues[0].ref, '101');
  assert.equal(result.issues[1].state, 'unclear');
});

test('a CI ID cannot also be a reviewer comment or a clean reference to a different source', () => {
  rejectCitation(run, { ...cited, kind: 'comment' });
  rejectCitation(
    { ...run, runRef: 102 },
    { ...run, ref: '102' },
    { ...cited, kind: 'comment', ref: 102 },
  );
});

test('an earlier CI observation with a missing ID cannot rule out reuse on the fix', () => {
  const result = replayInAnyOrder({ ...run, ref: undefined, pin: original }, cited);
  assert.ok(result.blocked);
  assert.equal(result.verified, 0);
  assert.equal(result.recheck, null);
});

test('a missing parent CI record cannot pass as a standalone reviewer check', () => {
  rejectCitation({ ...run, ref: 102, runRef: 101, state: 'failed' });
});

test('a parent CI run cannot reuse an original finding reference', () => {
  rejectCitation({ ...run, runRef: 'finding-1' }, { ...run, ref: 'finding-1' });
});

test('an executed test cannot rehabilitate a stale or misrouted reviewer verdict', () => {
  rejectCitation(run, { ...cited, pin: original });
  rejectCitation(run, { ...cited, pin: { ...run.pin, number: 222 } });
});

test('a newer pass cannot hide an earlier failure on a different run', () => {
  const failed = { ...run, ref: '102', sequence: 1, state: 'failed', finding: 'F2' };
  const result = replayInAnyOrder(failed, run, cited);
  assert.equal(result.ci, 'failed');
  assert.equal(result.verified, 1);
});

test('an explicitly null source sequence is unreadable', () => {
  rejectCitation({ ...run, sequence: null });
});

test('a job on another revision also reserves its parent run on that revision', () => {
  const olderJob = { ...run, pin: original, ref: 'job-on-original', runRef: 101 };
  rejectCitation(olderJob, run);
  assert.equal(replayInAnyOrder(olderJob, run).ci, 'unknown');
});

const failed = { ...run, ref: 102, sequence: 1, state: 'failed' };

test('a different passing job cannot override an executed failure for the same finding', () => {
  rejectCitation(failed, run);
});

test('a passing parent cannot override its failed child on the same finding', () => {
  rejectCitation(run, { ...failed, runRef: '101' });
});

test('a reviewer comment cannot override an executed failure for the same finding', () => {
  const comment = { ...onFix, kind: 'comment', actor: check.actor, ref: check.ref };
  rejectBalance(failed, comment, check);
});

test('only current failures matter, and sequence numbers are local to a single check', () => {
  const old = { ...failed, ref: 103, sequence: 9, pin: original };
  const superseding = { ...run, ref: '102' };
  const result = replayInAnyOrder(old, failed, superseding, run, cited, cancelCheck);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 2);
  assert.equal(result.ci, 'passed');
});

test('a numbered pass cannot supersede a failure of unknown order on the same job', () => {
  const unnumbered = { ...onFix, kind: 'ci', ref: '101', state: 'failed' };
  rejectCitation(run, unnumbered);
  assert.equal(replayInAnyOrder(run, unnumbered).ci, 'unknown');
});

test('a passing job cannot rely on a parent with mixed numbered and unnumbered results', () => {
  const job = { ...run, runRef: '102' };
  const unnumbered = { ...onFix, kind: 'ci', ref: 102, state: 'failed' };
  const parent = { ...unnumbered, sequence: 1, state: 'passed' };
  rejectCitation(job, unnumbered, parent);
  assert.equal(replayInAnyOrder(job, unnumbered, parent).ci, 'unknown');
});

const stillOpen = { ...check, ref: '102', state: 'open' };

test('an executed failing check can show a defect is still open without hiding a verified fix', () => {
  const result = replayInAnyOrder(failed, stillOpen, cancelCheck);
  assert.equal(result.blocked, null);
  assert.equal(result.ci, 'failed');
  assert.equal(result.verified, 1);
  assert.equal(result.recheck, null);
  assert.deepEqual(
    result.issues.map((issue) => issue.state),
    ['open', 'fixed'],
  );
  assert.match(result.summary, /Still open.*Overdraft/);
});

test('an open verdict needs an executed failure covering that exact finding', () => {
  for (const change of [
    { state: 'passed' },
    { state: 'cancelled' },
    { executed: false },
    { finding: 'F3' },
    { pin: original },
  ]) {
    rejectBalance({ ...failed, ...change }, stillOpen);
  }
});

test('a failure cited for the wrong issue also disputes a fixed verdict for the issue it covers', () => {
  const result = replayInAnyOrder({ ...failed, finding: 'F2' }, stillOpen, cancelCheck);
  assert.ok(result.blocked);
  assert.equal(result.verified, 0);
  assert.equal(result.recheck, null);
  assert.deepEqual(
    result.history.update.issues.map((i) => i.state),
    ['unclear', 'unclear'],
  );
});

test('an unordered failure contradicts another verdict even when the reviewer cites a different check', () => {
  const { sequence, ...unsequenced } = failed;
  rejectBalance(unsequenced, { ...run, ref: failed.ref }, check);
  rejectBalance(failed, { ...failed, state: 'passed' }, check);
});

test('a conflict explains the failed check rather than reporting both fixes verified', () => {
  const result = replayInAnyOrder(failed, check, cancelCheck);
  assert.match(result.blocked ?? '', /failed|failing/i);
  assert.doesNotMatch(result.summary, /2 of 2/);
});

test('a later result can clear a failure only when it reruns that finding on the same job', () => {
  const later = { ...run, ref: failed.ref };
  for (const change of [{ executed: false }, { finding: 'F2' }, { finding: undefined }]) {
    const other = { ...later, ...change };
    rejectBalance(failed, other, check);
    assert.notEqual(replayInAnyOrder(failed, other).ci, 'passed');
  }
  const oldJob = { ...failed, runRef: 201 };
  const movedJob = { ...later, runRef: 202 };
  rejectBalance(oldJob, movedJob, check, { ...run, ref: 201 }, { ...run, ref: 202 });
  rejectCitation({ ...failed, runRef: 101 }, movedJob, run, { ...run, ref: 202 });
});

test('a failed workflow that never ran the check does not contradict a separate reviewer check', () => {
  const result = replayInAnyOrder({ ...failed, executed: false }, check, cancelCheck);
  assert.equal(result.verified, 2);
  assert.equal(result.ci, 'failed');
});

test('a foreign verdict cannot share a CI run to enter the verified history', () => {
  rejectCitation(run, { ...cited, actor: 'foreign' });
  rejectCitation(run, { ...cited, review: 'foreign' });
});

test('a failed check with an unreadable ID cannot silently leave its finding fixed in history', () => {
  for (const ref of [undefined, ' bad', 2 ** 53]) rejectBalance({ ...failed, ref }, check);
});

test('the summary names a CI failure even when it concerns a separate finding', () => {
  const result = replayInAnyOrder({ ...failed, finding: 'F2' }, check);
  assert.equal(result.verified, 1);
  assert.match(result.summary, /CI.*failed/i);
});

test('the summary flags unconfirmed CI when a malformed failure accompanies two verified fixes', () => {
  const result = replayInAnyOrder({ ...failed, finding: null }, check, cancelCheck);
  assert.equal(result.verified, 2);
  assert.equal(result.ci, 'unknown');
  assert.match(result.summary, /2 of 2/);
  assert.match(result.summary, /CI could not be confirmed/);
});

const rerun = { ...run, ref: failed.ref };

test('a rerun reported as both executed and skipped or uncertain cannot clear a failure', () => {
  for (const executed of [false, undefined, null, 'true']) {
    const conflicting = { ...rerun, executed };
    rejectBalance(failed, rerun, conflicting, check);
    assert.notEqual(replayInAnyOrder(failed, rerun, conflicting).ci, 'passed');
  }
});

test('a later pass for F2 cannot hide a contradictory F1 rerun', () => {
  const pending = { ...rerun, state: 'pending' };
  const other = { ...rerun, sequence: 3, finding: 'F2' };
  rejectBalance(failed, rerun, pending, other, check);
});

test('a later failure on the same job disputes a comment even after an earlier pass', () => {
  rejectBalance(rerun, { ...failed, sequence: 3 }, check);
});

test('a clear later rerun of F1 can recover from a disputed attempt', () => {
  const skipped = { ...rerun, executed: false };
  const later = { ...rerun, sequence: 3 };
  const result = replayInAnyOrder(failed, rerun, skipped, later, check, cancelCheck);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 2);
  assert.equal(result.ci, 'passed');
  assert.equal(result.recheck, null);
});

test('a disputed rerun cannot clear a failure by omitting or changing the finding', () => {
  for (const finding of [undefined, 'F2']) {
    const conflicting = { ...rerun, finding, executed: false };
    rejectBalance(failed, rerun, conflicting, check);
    rejectCitation(failed, rerun, conflicting, run);
  }
});

test('an uncited check with conflicting coverage or execution cannot turn CI green', () => {
  for (const conflict of [{ finding: 'F2' }, { finding: undefined }, { executed: false }]) {
    assert.equal(replayInAnyOrder(run, { ...run, ...conflict }).ci, 'unknown');
  }
});

const skippedLater = { ...rerun, sequence: 3, executed: false };

test('a later skip cannot hide conflicting records at an intermediate attempt', () => {
  for (const state of ['cancelled', 'failed']) {
    const conflict = { ...rerun, state, executed: false, finding: 'F2' };
    rejectBalance(failed, rerun, conflict, skippedLater, check);
    assert.notEqual(replayInAnyOrder(failed, rerun, conflict, skippedLater).ci, 'passed');
  }
});

test('a pass tied with a failure is not a newer pass even before a later skip', () => {
  const tied = { ...failed, sequence: rerun.sequence };
  rejectBalance(rerun, tied, skippedLater, check);
});

test('a lone rerun missing execution evidence cannot clear a failed finding for a comment', () => {
  const { executed, ...unconfirmed } = rerun;
  rejectBalance(failed, unconfirmed, check);
  assert.notEqual(replayInAnyOrder(failed, unconfirmed).ci, 'passed');
});

const first = { ...onFix, kind: 'ci', ref: 101, sequence: 1, state: 'failed' };
const retry = { ...first, sequence: 2, state: 'passed' };

test('a plain workflow retry can restore green CI without proving either finding', () => {
  const result = replayInAnyOrder(first, retry);
  assert.equal(result.ci, 'passed');
  assert.equal(result.verified, 0);
  rejectCitation(first, retry);
});

test('an executed retry cannot clear an executed failure when neither names a finding', () => {
  const result = replayInAnyOrder({ ...first, executed: true }, { ...retry, executed: true });
  assert.equal(result.ci, 'unknown');
  assert.equal(result.verified, 0);
});

test('a skipped workflow retry cannot restore green CI until a later pass', () => {
  const skipped = { ...retry, executed: false };
  const result = replayInAnyOrder(first, skipped);
  assert.equal(result.ci, 'unknown');
  assert.equal(result.verified, 0);

  const recovered = replayInAnyOrder(first, skipped, { ...retry, sequence: 3, executed: true });
  assert.equal(recovered.ci, 'passed');
  assert.equal(recovered.verified, 0);
});
