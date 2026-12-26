import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayCloudReview } from './cloud-replay.mjs';
import {
  answer,
  cancelCheck,
  check,
  current,
  onFix,
  original,
  pin,
  replay,
  request,
  review,
  revision,
} from './cloud-fixture.mjs';

const parent = { ...onFix, kind: 'ci', ref: 101, state: 'passed' };
const job = { ...parent, ref: 'job', runRef: '101', executed: true, finding: 'F1' };
const cited = { ...check, ref: job.ref };

function stable(...events) {
  const result = replay(events);
  assert.deepEqual(replay([...events, ...events].reverse()), result);
  return result;
}

function blocked(result) {
  assert.ok(result.blocked);
  assert.equal(result.verified, 0);
  assert.equal(result.recheck, null);
}

const otherParent = { ...parent, ref: 102 };
const conflicting = { ...job, runRef: '102' };

for (const [label, events] of [
  ['missing', [job]],
  ['on another commit', [job, { ...parent, pin: original, state: 'failed' }]],
  ['conflicting', [job, conflicting, parent, otherParent]],
]) {
  test(`CI cannot report a pass when an uncited job's parent is ${label}`, () => {
    assert.equal(stable(...events).ci, 'unknown');
  });
}

test('the current parent failure remains visible even when the child passed', () => {
  assert.equal(stable(job, { ...parent, state: 'failed' }).ci, 'failed');
  assert.equal(stable(job, parent).ci, 'passed');
});

test('one cited job cannot belong to two runs even if both passed', () => {
  const result = stable(job, conflicting, parent, otherParent, cited);
  blocked(result);
  assert.equal(result.history.update.issues[0].state, 'unclear');
});

test('an unreadable parent ID blocks a recheck even without a citation', () => {
  for (const runRef of [null, 2 ** 53, ' bad', '']) blocked(stable({ ...job, runRef }));
});

test('a missing parent still reserves its ID against a request, answer or original finding', () => {
  for (const ref of [request.ref, answer.ref]) {
    const result = stable({ ...job, runRef: ref }, request, answer);
    blocked(result);
    assert.equal(result.history.update.recheck, undefined);
  }
  blocked(stable({ ...job, runRef: review.findings[0].ref }));
});

test('a clean report cannot borrow an absent parent run ID', () => {
  const report = {
    review: review.id,
    pin: original,
    actor: review.reviewer,
    completed: true,
    ref: 101,
  };
  const result = replayCloudReview(
    { ...review, findings: [], report },
    [{ ...job, pin: original }],
    { ...current, pin: original },
  );
  blocked(result);
  assert.equal(result.history.original.report, undefined);
});

test('a CI verdict cannot carry an edit or copy an unchecked version into history', () => {
  const secret = 'hyp_' + 's'.repeat(24);
  for (const fields of [{ edited: true }, { edited: 0 }, { version: 'v1' }, { version: secret }]) {
    const result = stable(parent, job, { ...cited, ...fields });
    blocked(result);
    assert.equal(result.history.update.issues[0].state, 'unclear');
    assert.equal(JSON.stringify(result).includes(secret), false);
  }
});

test('a job for F2 cannot rely on a parent using the original F1 reference', () => {
  const ref = review.findings[0].ref;
  const result = stable(
    { ...parent, ref },
    { ...job, finding: 'F2', runRef: ref },
    { ...cancelCheck, ref: job.ref },
  );
  blocked(result);
  assert.equal(result.history.update.issues[1].state, 'unclear');
});

test('competing fixes that cite one test for different findings both lose that citation', () => {
  const rival = { ...pin, head: '3'.repeat(40) };
  const result = stable(
    parent,
    job,
    cited,
    { ...revision, pin: rival },
    { ...cancelCheck, pin: rival, ref: job.ref },
  );
  blocked(result);
  for (const fix of result.history.competing) {
    assert.deepEqual(
      fix.issues.map((issue) => issue.state),
      ['unclear', 'unclear'],
    );
  }
});

test('a job cannot establish a fix if its parent explicitly says it never ran', () => {
  const skipped = { ...parent, executed: false };
  assert.equal(stable(job, skipped).ci, 'unknown');
  blocked(stable(job, skipped, cited));
});

test('a failed child check can confirm an open issue even when its run failed', () => {
  const failed = { ...job, state: 'failed' };
  const open = { ...cited, state: 'open' };
  const result = stable({ ...parent, state: 'failed' }, failed, open, cancelCheck);
  assert.equal(result.blocked, null);
  assert.equal(result.ci, 'failed');
  assert.equal(result.verified, 1);
  assert.equal(result.issues[0].state, 'open');
  blocked(stable(failed, open));
  blocked(stable({ ...parent, state: 'pending' }, failed, open));
});

test('a broken parent chain cannot be green, even without a citation', () => {
  assert.equal(stable(job, { ...parent, runRef: otherParent.ref }, otherParent).ci, 'unknown');
  assert.equal(stable({ ...job, runRef: job.ref }).ci, 'unknown');
});

test('unreadable CI references cannot enter history even if the verdict repeats the same value', () => {
  const secret = 'hyp_' + 's'.repeat(24);
  for (const ref of [secret, undefined, null, 2 ** 53]) {
    const result = stable({ ...parent, ref, executed: true, finding: 'F1' }, { ...check, ref });
    blocked(result);
    assert.equal(result.history.update.issues[0].state, 'unclear');
    assert.equal(JSON.stringify(result).includes(secret), false);
  }
});

const failedBalance = { ...parent, state: 'failed', finding: 'F1' };

function disputedBalance(...events) {
  const result = stable(...events, check, cancelCheck);
  blocked(result);
  assert.deepEqual(
    result.history.update.issues.map(({ state, ref }) => [state, ref]),
    [
      ['unclear', undefined],
      ['fixed', cancelCheck.ref],
    ],
  );
}

test('a failed check with no execution flag disputes a fixed verdict for that finding', () => {
  disputedBalance(failedBalance);
});

test('a malformed execution flag cannot dismiss a failure', () => {
  for (const executed of [null, 'false', 0, {}]) disputedBalance({ ...failedBalance, executed });
});

test('a failure without execution evidence cannot itself prove the issue is open', () => {
  const open = { ...check, state: 'open', ref: failedBalance.ref };
  for (const executed of [undefined, null, 'true', false]) {
    const result = stable({ ...failedBalance, executed }, open);
    blocked(result);
    assert.equal(result.history.update.issues[0].state, 'unclear');
  }
  const confirmed = stable({ ...failedBalance, executed: true }, open);
  assert.equal(confirmed.history.update.issues[0].state, 'open');
});

test('a rerun under an unknown parent cannot clear an earlier failure for a comment verdict', () => {
  const failed = { ...job, state: 'failed', sequence: 1 };
  const rerun = { ...job, sequence: 2 };
  disputedBalance({ ...parent, state: 'unknown' }, failed, rerun);
  const result = stable(parent, failed, rerun, check, cancelCheck);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 2);
  assert.equal(result.ci, 'passed');
});

const failedJob = { ...job, state: 'failed', sequence: 1 };
const retry = { ...job, sequence: 2 };
const unresolved = { ...parent, state: 'failed', executed: true, finding: 'F2', sequence: 1 };
const balancePass = { ...parent, executed: true, finding: 'F1', sequence: 2 };
const citeParent = { ...check, ref: parent.ref };

test('a run with an unresolved failure cannot prove a different finding directly', () => {
  assert.equal(stable(unresolved, balancePass).ci, 'unknown');
  blocked(stable(unresolved, balancePass, citeParent));
});

for (const [label, verdict] of [
  ['citation', cited],
  ['comment', check],
]) {
  test(`a parent with an unresolved failure cannot validate a child rerun for a ${label}`, () => {
    const events = [unresolved, { ...parent, sequence: 2 }, failedJob, retry];
    assert.equal(stable(...events).ci, 'unknown');
    blocked(stable(...events, verdict));
  });
}

for (const state of ['failed', 'pending']) {
  test(`a child rerun under a ${state} parent cannot clear a failure for a comment`, () => {
    disputedBalance({ ...parent, state }, failedJob, retry);
  });
}

test('a later skipped child cannot hide that its retry ran under a skipped parent', () => {
  const skipped = { ...job, sequence: 3, executed: false };
  disputedBalance({ ...parent, executed: false }, failedJob, retry, skipped);
});

const cancelJob = { ...job, finding: 'F2' };
const citeCancelJob = { ...cancelCheck, ref: job.ref };

test('an invalid parent citation preserves child evidence for another finding', () => {
  const result = stable(parent, citeParent, cancelJob, citeCancelJob);
  blocked(result);
  const [balance, cancellation] = result.history.update.issues;
  assert.equal(balance.state, 'unclear');
  assert.equal(cancellation.state, 'fixed');
  assert.equal(cancellation.ref, cancelJob.ref);
});

test('a parent and its child can supply distinct checks for different findings', () => {
  const result = stable(balancePass, citeParent, cancelJob, citeCancelJob);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 2);
  assert.equal(result.ci, 'passed');
});

test('a workflow with no ID cannot become the parent of an unrelated standalone check', () => {
  const result = stable({ ...parent, ref: undefined }, balancePass, citeParent);
  blocked(result);
  assert.equal(result.history.update.issues[0].state, 'fixed');
});

function rejectMalformedParent(...runs) {
  const events = [...runs, failedJob, retry];
  assert.equal(stable(...events).ci, 'unknown');
  for (const verdict of [cited, check]) {
    const result = stable(...events, verdict, cancelCheck);
    blocked(result);
    assert.deepEqual(
      result.history.update.issues.map((issue) => issue.ref),
      [undefined, cancelCheck.ref],
    );
  }
}

test('a malformed or unassigned finding cannot identify the failed test a parent reran', () => {
  for (const finding of [null, '', 0, false, 'bad', 'F0', 'F3', {}, NaN]) {
    rejectMalformedParent({ ...unresolved, finding }, { ...balancePass, finding });
  }
  const recovered = stable({ ...unresolved, finding: 'F1' }, balancePass, failedJob, retry, cited);
  assert.equal(recovered.verified, 1);
});

test('a malformed parent execution flag cannot authorize a child rerun', () => {
  for (const executed of ['false', 'true', 0, null, {}, NaN]) {
    rejectMalformedParent({ ...parent, executed });
  }
  assert.equal(stable({ ...parent, executed: true }, failedJob, retry, cited).verified, 1);
});

test('invalid metadata disputes the entire attempt but a later clean retest can recover', () => {
  const first = { ...balancePass, sequence: 1, state: 'failed' };
  for (const fields of [{ executed: 'true' }, { finding: 'F3' }]) {
    const invalid = { ...balancePass, ...fields };
    rejectMalformedParent(first, invalid, balancePass);
    const later = { ...balancePass, sequence: 3 };
    const result = stable(first, invalid, balancePass, later, failedJob, retry, cited);
    assert.equal(result.verified, 1);
    assert.equal(result.ci, 'passed');
  }
});

test('replaying cloned malformed parent records cannot change the verdict', () => {
  for (const fields of [{ executed: {} }, { finding: {} }, { executed: NaN }, { finding: NaN }]) {
    const events = [{ ...parent, ...fields }, failedJob, retry, cited, cancelCheck];
    const result = replay(events);
    assert.deepEqual(replay([...events, ...structuredClone(events)]), result);
    blocked(result);
  }
});
