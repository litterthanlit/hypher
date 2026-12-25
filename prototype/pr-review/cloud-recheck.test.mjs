import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayCloudReview } from './cloud-replay.mjs';

const original = {
  repo: 'sample/store',
  number: 221,
  baseBranch: 'main',
  headBranch: 'gift-cards',
  base: 'a'.repeat(40),
  head: '1'.repeat(40),
};
const review = {
  id: 'gift-card-review',
  approved: true,
  expires: 100,
  pin: original,
  request: 'Limit spending and reject cancelled cards.',
  constraints: 'Only change redemption checks.',
  implementer: 'agent-1',
  requester: 'owner-2',
  reviewer: 'reviewer-3',
  findings: [
    { id: 'F1', label: 'Overdraft', ref: 'finding-1' },
    { id: 'F2', label: 'Cancelled card', ref: 'finding-2' },
  ],
};
const pin = { ...original, head: '2'.repeat(40) };
const onFix = { review: review.id, pin };
const revision = {
  ...onFix,
  kind: 'revision',
  actor: review.implementer,
  parent: original.head,
  inScope: true,
};
const request = {
  ...onFix,
  kind: 'recheck-requested',
  actor: review.requester,
  ref: 'request-1',
};
const answer = {
  ...onFix,
  kind: 'recheck-answered',
  actor: review.reviewer,
  ref: 'answer-1',
  requestRef: request.ref,
};
const check = {
  ...onFix,
  kind: 'verdict',
  actor: review.reviewer,
  ref: 'balance-test',
  finding: 'F1',
  state: 'fixed',
  check: 'Redeem more than the balance.',
};

function replay(events, assignment = review) {
  return replayCloudReview(assignment, [revision, ...events], {
    pin,
    now: 50,
    revoked: false,
  });
}

test('one recheck request consumes the proposal even while waiting for the reviewer', () => {
  const comment = { ...request, kind: 'comment' };
  assert.deepEqual(replay([comment]).recheck.findings, ['F1', 'F2']);
  const waiting = replay([request]);
  assert.equal(waiting.blocked, null);
  assert.equal(waiting.recheckState, 'pending');
  assert.equal(waiting.recheck, null);
  assert.deepEqual(replay([request, { ...answer, kind: 'comment' }, request]), waiting);
});

test('#221: a linked generic reply ends the recheck but verifies neither finding', () => {
  const events = [request, answer, { ...onFix, kind: 'ci', state: 'passed' }];
  const result = replay(events);
  assert.equal(result.blocked, null);
  assert.equal(result.recheckState, 'answered');
  assert.equal(result.recheck, null);
  assert.equal(result.verified, 0);
  assert.equal(result.ci, 'passed');
  assert.deepEqual(
    result.issues.map((issue) => issue.state),
    ['unclear', 'unclear'],
  );
  assert.deepEqual(replay([...events, ...events].reverse()), result);
});

test('only the finding with independent evidence is verified after the reply', () => {
  const result = replay([answer, check, request]);
  assert.equal(result.blocked, null);
  assert.equal(result.recheckState, 'answered');
  assert.equal(result.recheck, null);
  assert.equal(result.verified, 1);
  assert.deepEqual(
    result.issues.map((issue) => issue.state),
    ['fixed', 'unclear'],
  );
});

test('a recheck requires a trusted requester separate from the reviewer', () => {
  const byAuthor = { ...request, actor: review.implementer };
  const authorized = replay([byAuthor], {
    ...review,
    requester: review.implementer,
  });
  assert.equal(authorized.recheckState, 'pending');
  for (const actor of [undefined, '', review.reviewer, review.reviewer.toUpperCase()]) {
    const result = replay([{ ...request, actor }], {
      ...review,
      requester: actor,
    });
    assert.ok(result.blocked);
    assert.equal(result.recheck, null);
  }
});

test('unlinked or ambiguous rechecks block both retry and clearance in any order', () => {
  for (const [label, events] of [
    ['orphan answer', [answer]],
    ['wrong request', [request, { ...answer, requestRef: 'other' }]],
    ['second request', [request, { ...request, ref: 'request-2' }]],
    ['second answer', [request, answer, { ...answer, ref: 'answer-2' }]],
    ['foreign request', [{ ...request, review: 'another' }, answer]],
    ['foreign answer', [request, { ...answer, review: 'another' }]],
    ['request on original', [{ ...request, pin: original }]],
    ['answer on another base', [request, { ...answer, pin: { ...pin, base: 'b'.repeat(40) } }]],
    ['unassigned requester', [{ ...request, actor: review.implementer }]],
    ['self reply', [request, { ...answer, actor: review.requester }]],
    ['missing request ref', [{ ...request, ref: undefined }]],
    ['empty answer ref', [request, { ...answer, ref: '' }]],
    ['reused request ref', [request, { ...answer, ref: request.ref }]],
    ['original ref', [{ ...request, ref: review.findings[0].ref }]],
    ['verdict ref', [request, { ...answer, ref: check.ref }, check]],
  ]) {
    for (const batch of [events, [...events, check]]) {
      const result = replay(batch);
      assert.ok(result.blocked, label);
      assert.equal(result.recheck, null, label);
      assert.equal(result.verified, 0, label);
      assert.deepEqual(replay([...batch].reverse()), result, label);
    }
  }
});

test('requesting a recheck and speaking for the implementer require separate bindings', () => {
  const claim = { ...onFix, kind: 'claim', actor: request.actor, finding: 'F1' };
  const events = [claim, request, answer];
  const unlinked = replay(events);
  assert.deepEqual(unlinked.claimed, []);
  assert.deepEqual(unlinked.unattributedClaims, ['F1']);
  const linked = replay(events, { ...review, claimActor: request.actor });
  assert.deepEqual(linked.claimed, ['F1']);
  assert.deepEqual(linked.unattributedClaims, []);
  assert.equal(linked.verified, 0);
  assert.equal(linked.recheck, null);
  assert.match(linked.summary, /recheck answered/i);
  assert.deepEqual(linked.history.update.recheck, {
    requester: request.actor,
    requestRef: request.ref,
    answerRef: answer.ref,
  });
  const claimOnly = { ...review, claimActor: request.actor, requester: undefined };
  assert.ok(replay(events, claimOnly).blocked);
});

test('a bad requester cannot propose a recheck and sensitive references stay out of history', () => {
  const secret = 'hyp_' + 'x'.repeat(24);
  for (const [events, assignment] of [
    [[], { ...review, requester: review.reviewer }],
    [[], { ...review, requester: secret }],
    [[{ ...request, ref: secret }], review],
    [[request, { ...answer, ref: secret }], review],
    [[request, { ...answer, requestRef: secret }], review],
  ]) {
    const result = replay(events, assignment);
    assert.ok(result.blocked);
    assert.equal(result.recheck, null);
    assert.equal(JSON.stringify(result).includes(secret), false);
  }
});

test('completed checks can arrive before the reply receipt without asking the builder to wait', () => {
  const second = { ...check, finding: 'F2', check: 'Redeem a cancelled card.', ref: 'cancel-test' };
  const result = replay([request, check, second]);
  assert.equal(result.verified, 2);
  assert.equal(result.recheck, null);
  assert.doesNotMatch(result.summary, /waiting/i);
});

test('a later stop preserves the known request and answer without granting another turn', () => {
  const events = [revision, request, answer, check];
  for (const change of [{ revoked: true }, { now: review.expires }, { pin: original }]) {
    const result = replayCloudReview(review, events, { pin, now: 50, revoked: false, ...change });
    assert.ok(result.blocked);
    assert.equal(result.recheck, null);
    assert.equal(result.verified, 0);
    assert.equal(result.history.update.recheck?.answerRef, answer.ref);
  }
});

test('an implementer claim cannot double as an independent verdict or a recheck reply', () => {
  const assignment = { ...review, claimActor: request.actor };
  const claim = { ...onFix, kind: 'claim', actor: request.actor, finding: 'F1', ref: 'owner-msg' };
  for (const event of [answer, check]) {
    const result = replay([request, claim, { ...event, ref: claim.ref }], assignment);
    assert.ok(result.blocked);
    assert.equal(result.verified, 0);
    assert.equal(result.recheck, null);
    assert.equal(result.history.update.issues[0].state, 'unclear');
  }
});
