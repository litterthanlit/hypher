import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayCloudReview } from './cloud-replay.mjs';
import {
  original,
  review,
  pin,
  onFix,
  current,
  revision,
  request,
  answer,
  check,
  cancelCheck,
  replay,
} from './cloud-fixture.mjs';

const comment = { ...onFix, kind: 'comment', actor: review.reviewer, ref: check.ref };

function settled(...events) {
  const result = replay(events);
  assert.deepEqual(replay([...events, ...events].reverse()), result);
  return result;
}

function denied(result) {
  assert.ok(result.blocked);
  assert.equal(result.verified, 0);
  assert.equal(result.recheck, null);
}

function disputedBalance(result) {
  denied(result);
  assert.deepEqual(
    result.history.update.issues.map(({ state, ref }) => [state, ref]),
    [
      ['unclear', undefined],
      ['fixed', cancelCheck.ref],
    ],
  );
}

function disputedReply(result) {
  denied(result);
  assert.equal(result.history.update.recheck?.answerRef, undefined);
}

for (const [label, scope] of [
  ['the original commit', { pin: original }],
  ['another review', { review: 'another-review' }],
  ['another PR', { pin: { ...pin, number: 222 } }],
  ['another repo', { pin: { ...pin, repo: 'other/store' } }],
  ['a changed base', { pin: { ...pin, base: 'b'.repeat(40) } }],
  ['a different base branch', { pin: { ...pin, baseBranch: 'stage' } }],
  ['a different head branch', { pin: { ...pin, headBranch: 'new-gift-cards' } }],
]) {
  test(`a reviewer comment on ${label} cannot support a verdict on this fix`, () => {
    disputedBalance(settled({ ...comment, ...scope }, check, cancelCheck));
  });

  test(`a reviewer verdict on ${label} cannot be reused in this fix's history`, () => {
    disputedBalance(settled({ ...check, ...scope }, check, cancelCheck));
  });

  test(`a reviewer comment on ${label} cannot answer this recheck`, () => {
    disputedReply(settled({ ...comment, ...scope, ref: answer.ref }, request, answer));
  });
}

function clean(source, version) {
  const report = {
    review: review.id,
    actor: review.reviewer,
    pin: original,
    ref: comment.ref,
    completed: true,
    version,
  };
  return replayCloudReview({ ...review, findings: [], report }, [source], {
    ...current,
    pin: original,
  });
}

test('a clean review cannot cite a reviewer comment from a different PR', () => {
  assert.equal(clean({ ...comment, pin: original }).blocked, null);
  const wrong = clean({ ...comment, pin: { ...original, number: 222 } });
  denied(wrong);
  assert.equal(wrong.history.original.report, undefined);
});

test('competing fixes cannot both claim a reviewer record with the same ID', () => {
  const rival = { ...pin, head: '3'.repeat(40) };
  const result = settled({ ...revision, pin: rival }, check, { ...check, pin: rival }, cancelCheck);
  denied(result);
  assert.deepEqual(
    result.history.competing.map(({ issues }) => issues.map(({ state }) => state)),
    [
      ['unclear', 'fixed'],
      ['unclear', 'unclear'],
    ],
  );
});

test('distinct earlier records leave a matching reviewer comment and reply intact', () => {
  const old = { ...check, pin: original, state: 'open', ref: 'prior-check' };
  const result = settled(old, comment, check, request, { ...comment, ref: answer.ref }, answer);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 1);
  assert.equal(result.recheckState, 'answered');
});

const edited = { ...comment, edited: true, version: 'v2' };
const checked = { ...check, version: edited.version };

test('an edited reviewer comment needs a matching version on the verdict', () => {
  disputedBalance(settled(edited, check, cancelCheck));
  disputedBalance(settled(edited, { ...check, version: 'v1' }, cancelCheck));
  disputedBalance(settled({ ...edited, version: undefined }, checked, cancelCheck));
});

test('an edited reply cannot end a recheck unless the receipt matches its version', () => {
  const reply = { ...edited, ref: answer.ref };
  disputedReply(settled(reply, request, answer));
  disputedReply(settled(reply, request, { ...answer, version: 'v1' }));
});

test('a clean review cannot cite a different version of an edited comment', () => {
  const source = { ...edited, pin: original };
  denied(clean(source));
  denied(clean(source, 'v1'));
  assert.equal(clean(source, edited.version).blocked, null);
});

test('conflicting comment versions leave only unrelated findings verified in history', () => {
  disputedBalance(settled(edited, { ...edited, version: 'v1' }, checked, cancelCheck));
});

test('matching edited comments can support a verdict and a distinct recheck reply', () => {
  const source = { ...edited, ref: answer.ref };
  const result = settled(edited, checked, request, source, { ...answer, version: source.version });
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 1);
  assert.equal(result.recheckState, 'answered');
});

test('a combined request and claim must describe the same edit of the same comment', () => {
  const grant = { ...review, claimActor: request.actor };
  const ask = { ...request, version: 'v2' };
  const source = { ...ask, kind: 'comment', edited: true };
  const claim = { ...ask, kind: 'claim', finding: 'F1' };
  const events = [source, ask, claim];
  assert.equal(replay(events, grant).recheckState, 'pending');
  for (const other of [request, { ...claim, version: 'v1' }, { ...source, version: undefined }]) {
    const result = replay([...events, other], grant);
    denied(result);
    assert.equal(result.history.update.recheck, undefined);
  }
});

test('missing claim IDs and missing or malformed versions cannot establish proof', () => {
  denied(settled({ ...onFix, kind: 'claim', actor: review.implementer, finding: 'F1' }, check));
  for (const version of [undefined, null, '', 'bad version', {}]) {
    disputedBalance(settled({ ...edited, version }, { ...check, version }, cancelCheck));
  }
  disputedBalance(settled(checked, cancelCheck)); // The referenced edit isn't in this batch.
});

test('a reviewer answer and a verdict cannot both use the same record as proof', () => {
  const result = settled(request, answer, { ...check, ref: answer.ref }, cancelCheck);
  disputedBalance(result);
  assert.equal(result.history.update.recheck, undefined);
});

test('a reply must name the exact request version it answered', () => {
  const ask = { ...request, version: 'v2' };
  const source = { ...ask, kind: 'comment', edited: true };
  const reply = { ...answer, requestVersion: ask.version };
  const stale = { ...answer, requestVersion: 'v1' };
  disputedReply(settled(source, ask, stale));
  disputedReply(settled(source, ask, answer));
  disputedReply(settled(source, ask, reply, stale));
  assert.equal(settled(source, ask, reply).recheckState, 'answered');
});

test('the original reviewer finding is bound to the approved version, actor and revision', () => {
  const [first, second] = review.findings;
  const source = { ...edited, pin: original, ref: first.ref };
  const assignment = { ...review, findings: [{ ...first, version: 'v2' }, second] };
  denied(replay([source]));
  for (const change of [{ version: 'v1' }, { actor: review.implementer }, { pin }]) {
    const changed = { ...source, ...change };
    denied(replay([changed], assignment));
    disputedBalance(replay([changed, check, cancelCheck], assignment));
  }
  const result = replay([source, check, cancelCheck], assignment);
  assert.equal(result.verified, 2);
  assert.equal(result.history.original.findings[0].version, 'v2');
});

test('a malformed edit marker cannot pass as an unedited comment', () => {
  disputedBalance(settled({ ...comment, edited: 0 }, check, cancelCheck));
});

test('an original finding marked as edited needs a versioned source', () => {
  const [first, second] = review.findings;
  const assignment = { ...review, findings: [{ ...first, edited: true }, second] };
  denied(replay([check], assignment));
});

test('a reviewer’s own claim cannot serve as verification, a receipt or a clean report', () => {
  const claim = { ...comment, kind: 'claim', finding: 'F1' };
  disputedBalance(settled(claim, check, cancelCheck));
  disputedReply(settled({ ...claim, ref: answer.ref }, request, answer));
  denied(clean({ ...claim, pin: original }));
});

test('combined claims and requests need one exact identity and complete PR scope', () => {
  const grant = { ...review, claimActor: request.actor };
  const claim = { ...request, kind: 'claim', finding: 'F1' };
  for (const change of [
    { actor: request.actor.toUpperCase() },
    { review: 'other' },
    ...[
      { repo: 'sample/other' },
      { number: 222 },
      { baseBranch: 'release' },
      { headBranch: 'other' },
      { base: 'c'.repeat(40) },
      { head: original.head },
    ].map((fields) => ({ pin: { ...pin, ...fields } })),
  ]) {
    for (const kind of ['claim', 'comment']) {
      const collision = { ...claim, kind, ...change };
      const events = [claim, request, answer, collision, cancelCheck];
      const result = replay(events, grant);
      assert.deepEqual(replay(events.toReversed(), grant), result);
      denied(result);
      assert.equal(result.history.update.recheck, undefined);
      assert.equal(result.history.update.issues[1].state, 'fixed');
    }
  }
});
