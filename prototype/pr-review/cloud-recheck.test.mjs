import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayCloudReview } from './cloud-replay.mjs';

import {
  original, review, pin, onFix, revision, request, answer, check, cancelCheck, replay,
} from './cloud-fixture.mjs';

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
  const events = [request, answer, { ...onFix, kind: 'ci', state: 'passed', ref: 'green-run' }];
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
  const claim = { ...onFix, kind: 'claim', actor: request.actor, finding: 'F1', ref: 'owner-msg' };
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

// Reused evidence. Every batch must give one answer reversed and duplicated.
function settled(events, assignment, label) {
  const result = replay(events, assignment);
  assert.deepEqual(replay([...events, ...events].reverse(), assignment), result, label);
  return result;
}

function assertRefused(result, label) {
  assert.ok(result.blocked, label);
  assert.equal(result.verified, 0, label);
  assert.equal(result.recheck, null, label);
}

test('one approved comment can claim both fixes and request one recheck without proving either', () => {
  for (const assignment of [
    { ...review, requester: review.implementer },
    { ...review, claimActor: request.actor },
  ]) {
    const ask = { ...request, actor: assignment.requester };
    const claims = ['F1', 'F2'].map((finding) => ({ ...ask, kind: 'claim', finding }));
    const events = [{ ...ask, kind: 'comment' }, ...claims, ask];
    const pending = settled(events, assignment);
    assert.equal(pending.blocked, null);
    assert.deepEqual(pending.claimed, ['F1', 'F2']);
    assert.equal(pending.recheckState, 'pending');
    assert.equal(pending.verified, 0);
    assert.equal(pending.recheck, null);

    const answered = settled([...events, answer, check], assignment);
    assert.equal(answered.recheckState, 'answered');
    assert.equal(answered.recheck, null);
    assert.equal(answered.verified, 1);
    assert.deepEqual(answered.issues.map((issue) => issue.state), ['fixed', 'unclear']);
    assert.deepEqual(answered.history.update.recheck, {
      requester: ask.actor,
      requestRef: ask.ref,
      answerRef: answer.ref,
    });
  }
});

test('every claim sharing a request must belong to that speaker, review, fix and finding list', () => {
  const linked = { ...review, claimActor: request.actor };
  const ask = { ...request, ref: '123' };
  const claim = { ...ask, kind: 'claim', ref: 123, finding: 'F1' };
  const events = [claim, ask, check];
  assert.equal(settled(events, linked).verified, 1);
  assertRefused(settled(events, review), 'unlinked requester');
  for (const [label, collision] of [
    ['other authorized speaker', { ...claim, actor: review.implementer }],
    ['different comment author', { ...ask, kind: 'comment', actor: 'someone-else' }],
    ['different comment revision', { ...ask, kind: 'comment', pin: original }],
    ['earlier claim', { ...claim, pin: original }],
    ['other branch', { ...claim, pin: { ...pin, headBranch: 'other' } }],
    ['other review', { ...claim, review: 'other' }],
    ['unknown finding', { ...claim, finding: 'F3' }],
    ['CI run', { ...onFix, kind: 'ci', ref: claim.ref, state: 'passed' }],
    ['verdict', { ...check, ref: ask.ref, finding: 'F2' }],
    ['reply', { ...answer, requestRef: ask.ref, ref: ask.ref }],
  ]) {
    const result = settled([...events, collision], linked, label);
    assertRefused(result, label);
    assert.equal(result.history.update.recheck, undefined, label);
  }
});

const onOriginal = { review: review.id, pin: original };
const earlierClaim = {
  ...onOriginal,
  kind: 'claim',
  actor: review.implementer,
  finding: 'F1',
  ref: 'author-msg',
};

test('a claim on the original commit stays reserved when the reviewer cites it on the fix', () => {
  const linked = { ...review, claimActor: 'account-4' };
  for (const [label, claim, assignment] of [
    ['implementer', earlierClaim, review],
    ['linked account', { ...earlierClaim, actor: 'account-4' }, linked],
    ['unlinked account', { ...earlierClaim, actor: 'account-4' }, review],
    ['unknown account', { ...earlierClaim, actor: undefined }, review],
    ['about the other finding', { ...earlierClaim, finding: 'F2' }, review],
  ]) {
    const result = settled([claim, { ...check, ref: claim.ref }, cancelCheck], assignment, label);
    assertRefused(result, label);
    assert.deepEqual(result.history.original.findings, review.findings, label);
    assert.deepEqual(
      result.history.update.issues.map(({ state, ref }) => [state, ref]),
      [
        ['unclear', undefined],
        ['fixed', cancelCheck.ref],
      ],
      label,
    );
  }
});

test('an earlier claim leaves distinct reviewer evidence and the current claims alone', () => {
  const result = settled([earlierClaim, check, cancelCheck, request, answer]);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 2);
  assert.equal(result.recheckState, 'answered');
  assert.deepEqual(result.claimed, []);
});

test('a reply receipt cannot reuse an earlier claim, on either commit', () => {
  for (const pinned of [original, pin]) {
    const claim = { ...earlierClaim, pin: pinned };
    for (const events of [
      [claim, request, { ...answer, ref: claim.ref }],
      [claim, { ...request, ref: claim.ref }],
    ]) {
      const result = settled(events);
      assertRefused(result);
      assert.equal(result.history.update.recheck, undefined);
    }
  }
});

test('a reply receipt cannot reuse the reviewer’s verdict on the original commit', () => {
  const earlier = { ...check, pin: original, state: 'open', ref: 'first-look' };
  assertRefused(settled([earlier, request, { ...answer, ref: earlier.ref }]));
  assert.equal(settled([earlier, request, answer]).recheckState, 'answered');
});

test('numeric and text forms of one reference are the same reference', () => {
  for (const pinned of [original, pin]) {
    const claim = { ...earlierClaim, pin: pinned, ref: 5050497745 };
    assertRefused(settled([claim, { ...check, ref: '5050497745' }]));
    assertRefused(settled([claim, request, { ...answer, ref: '5050497745' }]));
    assert.equal(settled([claim, { ...check, ref: '5050497746' }]).verified, 1);
  }
});

test('a reference that cannot be compared blocks instead of being ignored', () => {
  const secret = 'hyp_' + 'x'.repeat(24);
  const text = ['', ' author-msg', 'https://example.com/#author-msg', ['author-msg'], {}, secret];
  // A node ID run through Number() is NaN. A larger integer is already rounded.
  for (const ref of [...text, NaN, Infinity, 1.5, 2 ** 53, null]) {
    for (const pinned of [original, pin]) {
      const claim = { ...earlierClaim, pin: pinned, ref };
      for (const said of [
        claim,
        { ...claim, kind: 'comment' },
        { review: review.id, pin: pinned, kind: 'comment', actor: review.reviewer, ref },
      ]) {
        const label = `${said.kind} ${String(ref)}`;
        const result = settled([said, check], review, label);
        assertRefused(result, label);
        assert.equal(result.history.update.issues[0].ref, check.ref, label);
        assert.equal(JSON.stringify(result).includes(secret), false, label);
      }
    }
  }
});

const reviewerNote = { ...onFix, kind: 'comment', actor: review.reviewer };

test('only plain chatter may omit a comment reference', () => {
  assert.deepEqual(settled([reviewerNote, check]), replay([check]));
  assert.deepEqual(settled([reviewerNote]), replay([]));
  for (const fields of [{ ref: null }, { edited: true }, { version: 'v2' }]) {
    const note = { ...reviewerNote, ...fields };
    assertRefused(settled([note]));
    assertRefused(settled([note, check]));
  }
});

test('a rounded reviewer ID cannot clear a verdict, reply or clean review by its text form', () => {
  const ref = '9007199254740992';
  const note = { ...reviewerNote, pin: original, ref: Number(ref) };
  assertRefused(settled([note, { ...check, ref }]));
  assertRefused(settled([note, request, { ...answer, ref }]));
  const report = { ...onOriginal, actor: review.reviewer, completed: true, ref };
  const elsewhere = { ...note, pin: { ...original, number: 222 } };
  const assignment = { ...review, findings: [], report };
  const current = { pin: original, now: 50, revoked: false };
  assert.equal(replayCloudReview(assignment, [], current).blocked, null);
  assertRefused(replayCloudReview(assignment, [elsewhere], current));
});

test('a disputed original source blocks a report even before any fix is supplied', () => {
  const note = { ...reviewerNote, pin: original, ref: review.findings[0].ref };
  const current = { pin: original, now: 50, revoked: false };
  assert.equal(replayCloudReview(review, [note], current).blocked, null);
  assertRefused(replayCloudReview(review, [{ ...note, actor: review.implementer }], current));
});

test('a blocked citation of an original finding preserves unrelated verified history', () => {
  const ref = review.findings[0].ref;
  for (const [label, events, second] of [
    ['another verdict', [{ ...cancelCheck, ref }], 'unclear'],
    ['request', [cancelCheck, { ...request, ref }], 'fixed'],
    ['reply', [cancelCheck, request, { ...answer, ref }], 'fixed'],
  ]) {
    const result = settled([check, ...events], review, label);
    assertRefused(result, label);
    const [balance, cancellation] = result.history.update.issues;
    assert.equal(balance.state, 'fixed', label);
    assert.equal(balance.ref, check.ref, label);
    assert.equal(cancellation.state, second, label);
    assert.equal(result.history.update.recheck, undefined, label);
  }
});

test('resolving the original thread neither disputes the original nor proves a fix', () => {
  const resolved = { ...onFix, kind: 'resolved', ref: review.findings[0].ref };
  assert.deepEqual(settled([resolved]), replay([]));
  assert.deepEqual(settled([resolved, check]), replay([check]));
});

test('nothing said by anyone but the reviewer can be cited as the reviewer’s check', () => {
  for (const actor of [review.implementer, review.requester, 'stranger', undefined]) {
    for (const pinned of [original, pin]) {
      const comment = { review: review.id, pin: pinned, kind: 'comment', actor, ref: 'message-1' };
      const label = `${actor} on ${pinned.head[0]}`;
      const result = settled([comment, { ...check, ref: comment.ref }], review, label);
      assertRefused(result, label);
      assert.equal(result.history.update.issues[0].state, 'unclear', label);
      assertRefused(settled([comment, request, { ...answer, ref: comment.ref }]), label);
    }
  }
  const selfCheck = { ...check, pin: original, actor: review.implementer, ref: 'self-check' };
  assertRefused(settled([selfCheck, { ...check, ref: selfCheck.ref }]));
  const cited = settled([request, { ...check, ref: request.ref }]);
  assertRefused(cited);
  assert.equal(cited.history.update.issues[0].state, 'unclear');
});

test('a reviewer comment, a request comment and a CI run can share their own references', () => {
  const said = { ...onFix, kind: 'comment', actor: review.reviewer, ref: check.ref };
  const asked = { ...request, kind: 'comment' };
  const ci = { ...onFix, kind: 'ci', state: 'passed', ref: cancelCheck.ref, executed: true, finding: 'F2' };
  const result = settled([said, asked, ci, request, answer, check, cancelCheck]);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 2);
});

test('a clean review receipt cannot be the author’s own claim', () => {
  const report = {
    review: review.id,
    actor: review.reviewer,
    pin: original,
    ref: 'completed-review',
    completed: true,
  };
  const clean = (events) =>
    replayCloudReview({ ...review, findings: [], report }, events, {
      pin: original,
      now: 50,
      revoked: false,
    });
  assert.equal(clean([earlierClaim]).blocked, null);
  const result = clean([{ ...earlierClaim, ref: report.ref }]);
  assertRefused(result);
  assert.doesNotMatch(result.summary, /no findings/i);
});

test('conflicting verdicts stop the review but keep a trustworthy recheck receipt', () => {
  const conflict = { ...check, state: 'open', ref: 'second-look' };
  const result = settled([request, answer, check, conflict]);
  assertRefused(result);
  assert.deepEqual(result.history.update.recheck, {
    requester: review.requester,
    requestRef: request.ref,
    answerRef: answer.ref,
  });
  for (const events of [
    [request, { ...answer, requestRef: 'other' }],
    [{ ...request, actor: 'stranger' }, answer],
    [request, { ...answer, ref: conflict.ref }],
  ]) {
    const untrusted = settled([...events, check, conflict]);
    assertRefused(untrusted);
    assert.equal(untrusted.history.update.recheck, undefined);
  }
  const secret = 'hyp_' + 'x'.repeat(24);
  for (const requester of [secret, review.reviewer.toUpperCase()]) {
    const events = [{ ...request, actor: requester }, answer, check, conflict];
    const untrusted = settled(events, { ...review, requester });
    assertRefused(untrusted);
    assert.equal(untrusted.history.update.recheck, undefined);
    assert.equal(JSON.stringify(untrusted).includes(secret), false);
  }
});

// Neon's review removed these guards one at a time and the suite still passed.
test('a recheck cannot be requested or answered while there is no eligible fix', () => {
  const unscoped = { ...revision, inScope: false };
  for (const revisions of [[], [unscoped]]) {
    for (const activity of [
      [{ ...request, pin: null }],
      [
        { ...request, pin: null },
        { ...answer, pin: null },
      ],
    ]) {
      const result = replayCloudReview(review, [...revisions, ...activity], {
        pin: original,
        now: 50,
        revoked: false,
      });
      assertRefused(result);
      assert.equal(result.history.update, null);
    }
  }
});

test('an answer that names no request is refused when no request exists', () => {
  const { requestRef, ...orphan } = answer;
  for (const event of [orphan, { ...orphan, requestRef: undefined }]) {
    const result = settled([event]);
    assertRefused(result);
    assert.equal(result.history.update.recheck, undefined);
  }
});

test('an authorized requester can neither submit the fix nor verify it', () => {
  const pushed = replayCloudReview(review, [{ ...revision, actor: review.requester }, request], {
    pin,
    now: 50,
    revoked: false,
  });
  assertRefused(pushed);
  assert.equal(pushed.history.update, null);
  const judged = settled([request, answer, { ...check, actor: review.requester }]);
  assertRefused(judged);
  assert.equal(judged.history.update.issues[0].state, 'unclear');
});

test('recheck actors must match the assignment exactly, including case', () => {
  for (const events of [
    [{ ...request, actor: review.requester.toUpperCase() }],
    [{ ...request, actor: review.requester.toUpperCase() }, answer],
    [request, { ...answer, actor: review.reviewer.toUpperCase() }],
  ]) {
    const result = settled(events);
    assertRefused(result);
    assert.equal(result.history.update.recheck, undefined);
  }
});

test('a recheck binds the repo, number and both branches even when the commits match', () => {
  for (const change of [
    { repo: 'sample/other' },
    { number: 222 },
    { baseBranch: 'release' },
    { headBranch: 'other' },
  ]) {
    const elsewhere = { ...pin, ...change };
    const label = Object.keys(change)[0];
    for (const events of [
      [{ ...request, pin: elsewhere }],
      [request, { ...answer, pin: elsewhere }],
    ]) {
      const result = settled(events, review, label);
      assertRefused(result, label);
      assert.equal(result.history.update.recheck, undefined, label);
    }
  }
});
