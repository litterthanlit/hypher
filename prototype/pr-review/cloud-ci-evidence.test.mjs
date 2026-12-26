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
  const result = replayInAnyOrder(...events, cited, cancelCheck);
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
