import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayCloudReview } from './cloud-replay.mjs';
import {
  original,
  onFix,
  review,
  current,
  request,
  answer,
  check,
  cancelCheck,
  replay,
} from './cloud-fixture.mjs';

function settled(events, assignment = review) {
  const result = replay(events, assignment);
  assert.deepEqual(replay([...events, ...events].reverse(), assignment), result);
  return result;
}

test('numeric original refs retain canonical text in history and reserve that ID', () => {
  const [first, second] = review.findings;
  const assignment = (ref) => ({ ...review, findings: [{ ...first, ref }, second] });
  assert.deepEqual(replay([check], assignment(10)), replay([check], assignment('10')));
  const reused = settled([{ ...check, ref: '10' }, cancelCheck], assignment(10));
  assert.ok(reused.blocked);
  assert.deepEqual(
    reused.history.update.issues.map((issue) => issue.state),
    ['unclear', 'fixed'],
  );
  const duplicate = [
    { ...first, ref: '10' },
    { ...second, ref: 10 },
  ];
  assert.ok(replay([], { ...review, findings: duplicate }).blocked);
});

test('a numeric clean report ID matches its text form but cannot reuse an author comment', () => {
  const report = {
    review: review.id,
    actor: review.reviewer,
    pin: original,
    completed: true,
    ref: 40,
  };
  const clean = (events) =>
    replayCloudReview({ ...review, findings: [], report }, events, { ...current, pin: original });
  assert.equal(clean([]).history.original.report, '40');
  const comment = { ...report, actor: review.implementer, kind: 'comment', ref: '40' };
  const reused = clean([comment]);
  assert.ok(reused.blocked);
  assert.equal(reused.history.original.report, undefined);
});

test('verdict IDs collapse numeric and text duplicates without rounding longer text IDs', () => {
  const numeric = { ...check, ref: Number.MAX_SAFE_INTEGER };
  const text = { ...check, ref: String(numeric.ref) };
  assert.deepEqual(settled([numeric, text]), replay([text]));
  const large = ['9007199254740992', '9007199254740993'];
  const distinct = settled([
    { ...check, ref: large[0] },
    { ...cancelCheck, ref: large[1] },
  ]);
  assert.equal(distinct.verified, 2);
  assert.deepEqual(
    distinct.history.update.issues.map((issue) => issue.ref),
    large,
  );
});

test('the same verdict ID across findings invalidates both checks even in mixed formats', () => {
  const result = settled([
    { ...check, ref: '30' },
    { ...cancelCheck, ref: 30 },
  ]);
  assert.ok(result.blocked);
  assert.equal(result.verified, 0);
  assert.equal(result.recheck, null);
  assert.deepEqual(
    result.history.update.issues.map((issue) => issue.state),
    ['unclear', 'unclear'],
  );
});

const ask = { ...request, ref: '20' };
const claim = { ...ask, kind: 'claim', finding: 'F1' };
const reply = { ...answer, ref: '21', requestRef: '20' };
const linked = { ...review, claimActor: ask.actor };

test('mixed IDs on a combined claim, request and answer yield one canonical receipt', () => {
  const expected = replay([claim, ask, reply], linked);
  assert.equal(expected.recheckState, 'answered');
  assert.deepEqual(expected.claimed, ['F1']);
  assert.equal(expected.recheck, null);
  for (const events of [
    [{ ...ask, ref: 20 }, reply],
    [ask, { ...reply, requestRef: 20 }],
    [ask, { ...reply, ref: 21 }],
    [ask, reply, { ...ask, ref: 20 }, { ...reply, ref: 21, requestRef: 20 }],
  ]) {
    assert.deepEqual(settled([claim, ...events], linked), expected);
  }
});

test('mixed references cannot make a request, answer or claim double as evidence', () => {
  for (const events of [
    [claim, { ...ask, ref: 20 }, { ...reply, ref: 20 }],
    [ask, { ...reply, ref: 30 }, { ...check, ref: '30' }],
    [
      { ...ask, ref: 30 },
      { ...check, ref: '30' },
    ],
  ]) {
    const result = settled(events, linked);
    assert.ok(result.blocked);
    assert.equal(result.history.update.recheck, undefined);
    assert.equal(result.verified, 0);
    assert.equal(result.recheck, null);
  }
  const disputed = settled([claim, { ...check, ref: 20 }, { ...cancelCheck, ref: 31 }], linked);
  assert.ok(disputed.blocked);
  assert.deepEqual(
    disputed.history.update.issues.map((issue) => issue.state),
    ['unclear', 'fixed'],
  );
});

test('a rounded numeric observation leaves neither a matching text verdict nor a receipt in history', () => {
  const rounded = { ...check, kind: 'comment', pin: original, ref: 2 ** 53 };
  for (const ref of ['9007199254740992', '9007199254740993']) {
    const verdict = settled([rounded, { ...check, ref }, cancelCheck]);
    assert.ok(verdict.blocked);
    assert.deepEqual(
      verdict.history.update.issues.map((i) => i.state),
      ['unclear', 'fixed'],
    );
    const receipt = settled([rounded, ask, { ...reply, ref }]);
    assert.ok(receipt.blocked);
    assert.equal(receipt.history.update.recheck, undefined);
  }
});

const parent = { ...onFix, kind: 'ci', ref: 50, state: 'passed' };
const job = { ...parent, ref: 51, runRef: 50, finding: 'F1', executed: true };

function disputedBalance(events, verdict = check) {
  const result = settled([...events, verdict, cancelCheck]);
  assert.ok(result.blocked);
  assert.equal(result.verified, 0);
  assert.equal(result.recheck, null);
  assert.deepEqual(
    result.history.update.issues.map((issue) => issue.ref),
    [undefined, cancelCheck.ref],
  );
}

for (const kind of ['comment', 'claim']) {
  test(`an uncited CI job or parent sharing a ${kind} ID cannot turn green or clear a failure`, () => {
    const failed = { ...job, sequence: 1, state: 'failed' };
    const retry = { ...job, sequence: 2 };
    const events = [parent, failed, retry];
    const source = { ...claim, kind, actor: review.implementer };
    assert.equal(settled([...events, source, check, cancelCheck]).verified, 2);
    for (const ref of ['50', '51']) {
      const collision = { ...source, ref };
      assert.equal(settled([parent, job, collision]).ci, 'unknown');
      disputedBalance([...events, collision]);
    }
  });
}

test('a job or parent borrowing an original finding ID cannot erase a prior failure', () => {
  // Use F2's ID so the collision alone does not dispute the F1 verdict.
  const ref = review.findings[1].ref;
  for (const child of [
    { ...job, ref },
    { ...job, runRef: ref },
  ]) {
    const result = settled([
      { ...parent, ref: child.runRef },
      { ...child, state: 'failed', sequence: 1 },
      { ...child, sequence: 2 },
      check,
    ]);
    assert.ok(result.blocked);
    assert.equal(result.history.update.issues[0].state, 'unclear');
  }
});

test('rounded run and request links disqualify colliding text verdicts in history', () => {
  for (const link of [
    { ...job, runRef: 2 ** 53 },
    { ...reply, requestRef: 2 ** 53 },
  ]) {
    disputedBalance([link], { ...check, ref: '9007199254740993' });
  }
});

test('an uncited job with a rounded ID collision cannot clear a failed test in history', () => {
  const rounded = { ...claim, kind: 'comment', ref: 2 ** 53 };
  const child = { ...job, ref: '9007199254740993' };
  disputedBalance([
    rounded,
    parent,
    { ...child, state: 'failed', sequence: 1 },
    { ...child, sequence: 2 },
  ]);
});
