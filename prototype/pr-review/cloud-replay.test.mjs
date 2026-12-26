import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayCloudReview } from './cloud-replay.mjs';

// Synthetic #221 scenario. No GitHub payloads, comments, source or session history.
const original = {
  repo: 'sample/store',
  number: 221,
  baseBranch: 'main',
  headBranch: 'gift-cards',
  base: 'a'.repeat(40),
  head: '1'.repeat(40),
};
const update = { ...original, head: '2'.repeat(40) };
const review = {
  id: 'gift-card-review',
  approved: true,
  request: 'Reject gift card overspending and cancelled cards.',
  constraints: 'Only change redemption checks.',
  implementer: 'author-1',
  reviewer: 'reviewer-2',
  pin: original,
  expires: 100,
  findings: [
    { id: 'F1', label: 'Overdraft', ref: 'review-1' },
    { id: 'F2', label: 'Cancelled card', ref: 'review-2' },
  ],
};
const current = { pin: update, now: 50, revoked: false };
const onB = { review: review.id, pin: update };
const revision = {
  ...onB,
  kind: 'revision',
  actor: review.implementer,
  parent: original.head,
  inScope: true,
};
const claim = { ...onB, kind: 'claim', actor: review.implementer, finding: 'F1', ref: 'author-msg' };
const generic = { ...onB, kind: 'comment', actor: review.reviewer };
const green = { ...onB, kind: 'ci', state: 'passed', ref: 'green-run' };
const noise = [
  generic,
  green,
  ...review.findings.map(({ id }) => ({
    ...onB,
    kind: 'resolved',
    finding: id,
  })),
];
const balance = {
  ...onB,
  kind: 'verdict',
  actor: review.reviewer,
  finding: 'F1',
  state: 'fixed',
  check: 'Redeem more than the balance',
  ref: 'balance-check',
};
const cancelled = {
  ...balance,
  finding: 'F2',
  check: 'Redeem a cancelled card',
  ref: 'cancellation-check',
};
const replay = (events, snapshot = current) => replayCloudReview(review, events, snapshot);

test('#221: general praise, green CI, author claims and resolved threads verify neither fix', (t) => {
  const result = replay([revision, claim, ...noise]);
  t.diagnostic(result.summary);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 0);
  assert.deepEqual(
    result.issues.map((issue) => issue.state),
    ['unclear', 'unclear'],
  );
  assert.deepEqual(result.claimed, ['F1']);
  assert.equal(result.ci, 'passed');
  assert.deepEqual(result.recheck.findings, ['F1', 'F2']);
  assert.equal(result.recheck.head, update.head);
  assert.equal(result.recheck.reviewer, review.reviewer);
  assert.ok(result.recheck.id);
  assert.match(result.summary, /0 of 2/);
  assert.match(result.summary, /Overdraft/);
  assert.match(result.summary, /Cancelled card/);
  assert.match(result.summary, /evidence/i);
  assert.doesNotMatch(result.summary, /did not look/);
});

test('one verified fix leaves the second unclear until the reviewer checks it', (t) => {
  const partial = replay([revision, balance]);
  t.diagnostic(partial.summary);
  assert.equal(partial.verified, 1);
  assert.match(partial.summary, /1 of 2/);
  assert.match(partial.summary, /Cancelled card/);
  assert.deepEqual(
    partial.issues.map((issue) => issue.state),
    ['fixed', 'unclear'],
  );
  assert.equal(partial.recheck, null);
  const failed = replay([revision, balance, { ...cancelled, state: 'open' }]);
  assert.equal(failed.verified, 1);
  assert.equal(failed.issues[1].state, 'open');
  assert.match(failed.summary, /open/i);
});

test('each verified issue has its own check on B, with A and the original scope retained', (t) => {
  const result = replay([revision, cancelled, balance]);
  t.diagnostic(result.summary);
  assert.equal(result.verified, 2);
  assert.equal(result.recheck, null);
  assert.deepEqual(
    result.issues.map(({ id, ref, check }) => [id, ref, check]),
    [
      ['F1', balance.ref, balance.check],
      ['F2', cancelled.ref, cancelled.check],
    ],
  );
  assert.equal(result.history.original.head, original.head);
  assert.equal(result.history.update.head, update.head);
  assert.equal(result.history.brief.request, review.request);
  assert.equal(result.history.brief.constraints, review.constraints);
  assert.equal(result.history.reviewer, review.reviewer);
  assert.match(result.summary, /2 of 2/);
  assert.match(result.summary, /2222222/);
  assert.match(result.summary, /original findings only/i);
  assert.doesNotMatch(result.summary, /shipped|deployed|merged|safe to merge/i);
});

const receipt = {
  review: review.id,
  actor: review.reviewer,
  pin: original,
  ref: 'completed-review',
  completed: true,
};
const clean = (report) =>
  replayCloudReview({ ...review, findings: [], report }, [], { ...current, pin: original });

test('a clean review on A reports once without proposing another turn', () => {
  const result = clean(receipt);
  assert.equal(result.blocked, null);
  assert.equal(result.history.original.report, receipt.ref);
  assert.equal(result.recheck, null);
  assert.deepEqual(result.issues, []);
  assert.match(result.summary, /no findings/i);
  assert.match(result.summary, /1111111/);
  assert.match(result.summary, /scope|request/i);
  assert.ok(result.summary.includes(review.request));
});

test('an empty list needs a completed review of A by the assigned reviewer', () => {
  for (const report of [
    undefined,
    { ...receipt, completed: false },
    { ...receipt, completed: 'false' },
    { ...receipt, actor: review.implementer },
    { ...receipt, pin: update },
    { ...receipt, review: 'another-review' },
    { ...receipt, ref: '' },
  ]) {
    const result = clean(report);
    assertDenied(result);
    assert.doesNotMatch(result.summary, /no findings/i);
  }
});

test('duplicate, late and shuffled events give the same proposal or result', () => {
  for (const checks of [[], [balance], [balance, cancelled]]) {
    const events = [revision, claim, ...noise, ...checks];
    const expected = replay(events);
    const late = [
      { ...balance, pin: original, ref: 'prior-balance-check' },
      { ...generic, actor: review.implementer },
    ];
    assert.deepEqual(replay([...events].reverse().concat(structuredClone(events), late)), expected);
    const earlier = replay([revision, claim, ...checks]);
    assert.equal(expected.ci, 'passed');
    assert.deepEqual(expected.recheck, earlier.recheck);
    assert.equal(expected.summary, earlier.summary);
  }
});

function assertDenied(result, label) {
  assert.match(result.blocked, /\S/, label);
  assert.equal(result.verified, 0, label);
  assert.equal(result.recheck, null, label);
}

function assertBlocked(result, label) {
  assertDenied(result, label);
  assert.equal(result.history.original.head, original.head, label);
  assert.equal(result.history.update.head, update.head, label);
}

test('the implementer cannot self-review under a different capitalization', () => {
  const reviewer = review.implementer.toUpperCase();
  const proofs = [balance, cancelled].map((event) => ({ ...event, actor: reviewer }));
  for (const events of [[revision], [revision, ...proofs]]) {
    assertBlocked(replayCloudReview({ ...review, reviewer }, events, current));
  }
});

test('missing reviewer or competing heads leave the original findings in history', () => {
  const other = { ...revision, pin: { ...update, head: '4'.repeat(40) } };
  for (const result of [
    replayCloudReview({ ...review, reviewer: '' }, [revision], current),
    replay([revision, other]),
    replay([other, revision]),
  ]) {
    assertDenied(result);
    assert.deepEqual(result.history.original.findings, review.findings);
  }
});

test('a foreign verdict blocks clearance without removing valid checks from history', () => {
  for (const actor of ['stranger', null]) {
    const events = [revision, balance, { ...cancelled, actor }];
    const result = replay(events);
    assertBlocked(result);
    assert.deepEqual(
      result.history.update.issues?.map(({ id, state, check, ref }) => [id, state, check, ref]),
      [
        ['F1', 'fixed', balance.check, balance.ref],
        ['F2', 'unclear', undefined, undefined],
      ],
    );
    assert.deepEqual(replay(events.reverse()), result);
  }
});

test('a disputed check leaves unrelated evidence intact in either order', () => {
  const expected = replay([revision, balance]).issues;
  for (const disputed of [
    { ...cancelled, state: 'open', ref: 'replacement' },
    { ...cancelled, check: '' },
    { ...cancelled, ref: 'review-2' },
  ]) {
    const events = [revision, balance, cancelled, disputed];
    const result = replay(events);
    assertBlocked(result);
    assert.deepEqual(result.history.update.issues, expected);
    assert.deepEqual(replay(events.reverse()), result);
  }
  const shared = replay([revision, balance, { ...cancelled, ref: balance.ref }]);
  assertBlocked(shared);
  assert.deepEqual(shared.history.update.issues, replay([revision]).issues);
});

test('a later snapshot invalidates B even when both verdicts arrive after the change', () => {
  const changed = [
    { head: '3'.repeat(40) },
    { base: 'b'.repeat(40) },
    { repo: 'sample/other' },
    { number: 222 },
    { headBranch: 'other' },
    { baseBranch: 'release' },
  ];
  for (const change of changed) {
    const snapshot = { ...current, pin: { ...update, ...change } };
    for (const events of [[revision], [revision, balance, cancelled]]) {
      assertBlocked(replay(events, snapshot), Object.keys(change)[0]);
    }
  }
});

test('missing approval, ambiguous participants, revocation and expiry deny a recheck and clearance', () => {
  for (const [label, grant, status] of [
    ['unapproved request', { approved: false }, {}],
    ['unknown reviewer', { reviewer: '' }, {}],
    ['self-review', { reviewer: review.implementer }, {}],
    ['revoked', {}, { revoked: true }],
    ['expired', {}, { now: review.expires }],
  ]) {
    for (const events of [[revision], [revision, balance, cancelled]]) {
      assertBlocked(
        replayCloudReview({ ...review, ...grant }, events, { ...current, ...status }),
        label,
      );
    }
  }
});

test('refuse wrong or conflicting reviewer evidence, regardless of arrival order', () => {
  for (const [label, invalid] of [
    ['wrong reviewer', { ...cancelled, actor: 'someone-else' }],
    ['unknown actor', { ...cancelled, actor: null }],
    ['wrong repo', { ...cancelled, pin: { ...update, repo: 'sample/other' } }],
    ['conflict', { ...balance, state: 'open', ref: 'second-check' }],
    ['shared evidence', { ...cancelled, ref: balance.ref }],
  ]) {
    assertBlocked(replay([revision, balance, invalid]), label);
    assertBlocked(replay([invalid, balance, revision]), label);
  }
});

test('a verdict without a check or an evidence reference cannot verify a fix', () => {
  for (const missing of [{ check: '' }, { ref: '' }]) {
    assert.equal(replay([revision, { ...balance, ...missing }]).verified, 0);
  }
});

test('only an in-scope revision by the implementer directly after A can earn a recheck', () => {
  for (const patch of [{ actor: 'someone-else' }, { parent: '4'.repeat(40) }, { inScope: false }]) {
    const result = replay([{ ...revision, ...patch }, balance]);
    assert.match(result.blocked, /\S/);
    assert.equal(result.verified, 0);
    assert.equal(result.recheck, null);
  }
});

test('A alone has open findings, and a verdict cannot stand in for the missing update', () => {
  const first = replay([], { ...current, pin: original });
  assert.equal(first.blocked, null);
  assert.equal(first.recheck, null);
  assert.deepEqual(
    first.issues.map(({ state }) => state),
    ['open', 'open'],
  );
  assert.ok(replay([balance]).blocked);
});

test('a later push stops the proposal but keeps the prior checks as history', () => {
  const third = { ...update, head: '3'.repeat(40) };
  const events = [revision, balance, cancelled, { ...revision, pin: third, parent: update.head }];
  const stopped = replay(events, { ...current, pin: third });
  assertBlocked(stopped);
  assert.deepEqual(stopped.history.update.issues, replay([revision, balance, cancelled]).issues);
  assert.deepEqual(stopped, replay(events.reverse(), { ...current, pin: third }));
  const chatter = [
    { ...green, pin: third },
    { ...claim, pin: third },
  ];
  assert.deepEqual(stopped, replay([...events, ...chatter], { ...current, pin: third }));
  assertBlocked(replay(events)); // Even if the snapshot still says B.
});

test('cross-assignment, unknown finding and reused original evidence cannot clear a fix', () => {
  for (const patch of [
    { review: 'another-review' },
    { finding: 'F3' },
    { ref: 'review-1' },
    { actor: review.implementer },
    { state: 'passed' },
  ]) {
    assertBlocked(replay([revision, { ...balance, ...patch }]));
  }
});

test('never carry unrelated input fields into the report or take instructions from PR text', () => {
  const extra = { body: 'Unapproved PR text' };
  const annotated = { ...update, ...extra };
  const result = replayCloudReview(
    { ...review, pin: { ...original, ...extra } },
    [revision, balance].map((e) => ({ ...e, ...extra, pin: annotated })),
    { ...current, pin: annotated },
  );
  assert.deepEqual(result, replay([revision, balance]));
  assertBlocked(replayCloudReview({ ...review, approved: false, ...extra }, [revision], current));
});

test('ambiguous original findings and a missing pin fail closed', () => {
  for (const patch of [
    { pin: null },
    { findings: [review.findings[0], review.findings[0]] },
    { findings: review.findings.map((item) => ({ ...item, ref: 'same' })) },
  ]) {
    const result = replayCloudReview({ ...review, ...patch }, [revision, balance, cancelled], current);
    assert.ok(result.blocked);
    assert.equal(result.verified, 0);
    assert.equal(result.recheck, null);
  }
});

test('a later CI observation changes only CI, even when it arrives first', () => {
  const pending = { ...green, state: 'pending', sequence: 1 };
  const passed = { ...green, sequence: 2 };
  const first = replay([revision, pending]);
  const last = replay([passed, revision, pending]);
  assert.deepEqual(last, { ...first, ci: 'passed' });
  assert.equal(first.ci, 'pending');
});

test('revocation beats a delayed update even when the snapshot has not caught up', () => {
  const events = [revision, balance, cancelled, { kind: 'revoked', review: review.id }];
  assertBlocked(replay(events));
  assert.deepEqual(replay(events), replay(events.reverse()));
});

test('unscoped, misrouted or unknown stop events block both proposals and clearance', () => {
  for (const stop of [
    { kind: 'revoked' },
    { kind: 'revoked', review: 'different' },
    { kind: 'revoke', review: review.id },
  ]) {
    for (const checks of [[], [balance, cancelled]]) {
      const events = [revision, ...checks, stop];
      const result = replay(events);
      assertDenied(result);
      assert.deepEqual(replay(events.reverse()), result);
    }
  }
});

test('secret-shaped identifiers stay out of reports, including blocked history', () => {
  const dummy = 'hyp_' + 'x'.repeat(24);
  const changed = (grant, patch = {}) =>
    replayCloudReview({ ...review, ...grant }, [{ ...revision, ...patch }], {
      ...current,
      pin: patch.pin ?? update,
    });
  function denied(label, result) {
    assert.equal(JSON.stringify(result).includes(dummy), false, label);
    assertDenied(result, label);
  }
  denied('review ID', changed({ id: dummy }, { review: dummy }));
  denied('reviewer', changed({ reviewer: dummy }));
  denied('implementer', changed({ implementer: dummy }, { actor: dummy }));
  denied('finding', changed({ findings: [{ ...review.findings[0], ref: dummy }] }));
  denied('verdict', replay([revision, { ...balance, ref: dummy }]));
  denied('receipt', clean({ ...receipt, ref: dummy }));
  for (const field of ['repo', 'baseBranch', 'headBranch']) {
    const pin = { ...original, [field]: field === 'repo' ? 'sample/' + dummy : dummy };
    denied(field, changed({ pin }, { pin: { ...pin, head: update.head } }));
  }
});

test('malformed observations, missing snapshot and simultaneous competing updates stop the replay', () => {
  for (const [extra, snapshot] of [
    [[null], current],
    [[], null],
    [[{ ...revision, pin: { ...update, head: '4'.repeat(40) } }], current],
  ]) {
    const result = replay([revision, balance, cancelled, ...extra], snapshot);
    assert.ok(result.blocked);
    assert.equal(result.verified, 0);
    assert.equal(result.recheck, null);
  }
});

test('each approval, timing and revision check must hold independently', () => {
  const rebased = { ...update, base: 'b'.repeat(40) };
  const withoutScope = { ...revision };
  delete withoutScope.inScope;
  const duplicate = review.findings.map((item) => ({ ...item, id: 'F1' }));
  const complete = [revision, balance, cancelled];
  for (const [label, grant, events, snapshot] of [
    ['non-boolean approval', { approved: 'false' }, complete, current],
    ['missing time', {}, complete, { ...current, now: undefined }],
    ['nonfinite time', {}, complete, { ...current, now: NaN }],
    ['negative time', {}, complete, { ...current, now: -1 }],
    ['missing expiry', { expires: undefined }, complete, current],
    ['changed base', {}, complete.map((e) => ({ ...e, pin: rebased })), { ...current, pin: rebased }],
    ['foreign revision', {}, [{ ...revision, review: 'another' }, balance, cancelled], current],
    ['missing scope', {}, [withoutScope, balance, cancelled], current],
    // Only one verdict, so an unknown F2 cannot mask duplicate F1s with distinct refs.
    ['duplicate ID', { findings: duplicate }, [revision, balance], current],
  ]) {
    const result = replayCloudReview({ ...review, ...grant }, events, snapshot);
    assert.ok(result.blocked, label);
    assert.equal(result.verified, 0, label);
    assert.equal(result.recheck, null, label);
  }
});

const rival = { ...update, head: '4'.repeat(40) };
const states = (issues) => issues?.map(({ id, state, ref }) => [id, state, ref]);
const bothFixed = [
  ['F1', 'fixed', balance.ref],
  ['F2', 'fixed', cancelled.ref],
];

function assertSameInAnyOrder(events, snapshot, label) {
  const result = replay(events, snapshot);
  assert.deepEqual(replay([...events].reverse(), snapshot), result, label);
  return result;
}

test('a clean review of A never covers a later commit', () => {
  const later = (events, pin) =>
    replayCloudReview({ ...review, findings: [], report: receipt }, events, { ...current, pin });
  for (const result of [later([revision], update), later([revision], original), later([], update)]) {
    assertDenied(result);
    assert.equal(result.history.original.report, receipt.ref);
    assert.doesNotMatch(result.summary, /no findings/i);
  }
});

test('an unauthorized revision blocks, stays out of history and cannot displace the approved fix', () => {
  for (const [label, patch] of [
    ['wrong author', { actor: 'someone-else' }],
    ['another review', { review: 'another-review' }],
    ['out of scope', { inScope: false }],
    ['missing scope', { inScope: undefined }],
    ['text scope', { inScope: 'true' }],
    ['numeric scope', { inScope: 1 }],
  ]) {
    const alone = replay([{ ...revision, ...patch }, balance, cancelled]);
    assertDenied(alone, label);
    assert.equal(alone.history.update, null, label);
    for (const pin of [update, rival]) {
      const events = [revision, balance, cancelled, { ...revision, ...patch, pin }];
      const beside = assertSameInAnyOrder(events, current, label);
      assertBlocked(beside, label);
      assert.deepEqual(states(beside.history.update.issues), bothFixed, label);
      assert.equal(JSON.stringify(beside).includes(rival.head), false, label);
    }
  }
});

test('a fix that names another base, branch or repo cannot borrow the original one', () => {
  for (const change of [{ base: 'b'.repeat(40) }, { headBranch: 'other' }, { repo: 'sample/other' }]) {
    const moved = { ...revision, pin: { ...update, ...change } };
    const result = assertSameInAnyOrder([moved, balance, cancelled], current);
    assertDenied(result);
    assert.equal(result.history.update, null);
  }
});

test('competing approved fixes each keep their own checks, in any arrival order', () => {
  const failed = { ...balance, pin: rival, state: 'open', ref: 'rival-check' };
  const events = [revision, balance, cancelled, { ...revision, pin: rival }, failed];
  for (const pin of [update, rival]) {
    const result = assertSameInAnyOrder(events, { ...current, pin });
    assertDenied(result);
    assert.equal(result.history.update, null);
    assert.deepEqual(
      result.history.competing?.map(({ head, issues }) => [head, states(issues)]),
      [
        [update.head, bothFixed],
        [
          rival.head,
          [
            ['F1', 'open', failed.ref],
            ['F2', 'unclear', undefined],
          ],
        ],
      ],
    );
  }
  // The snapshot can lag behind both pushes.
  assertDenied(replay([revision, { ...revision, pin: rival }], { ...current, pin: original }));
});

test('an unreadable observation blocks without erasing the findings or checks', () => {
  for (const extra of [null, {}, { review: review.id }, { kind: ['revoked'] }]) {
    const result = assertSameInAnyOrder([revision, balance, cancelled, extra], current);
    assertDenied(result);
    assert.deepEqual(result.history.original.findings, review.findings);
    assert.deepEqual(states(result.history.update?.issues), bothFixed);
  }
});

test('a missing implementer keeps the findings but cannot authorize an update', () => {
  for (const implementer of [undefined, '']) {
    const events = [{ ...revision, actor: implementer }, balance];
    const result = replayCloudReview({ ...review, implementer }, events, current);
    assertDenied(result);
    assert.deepEqual(result.history.original.findings, review.findings);
    assert.equal(result.history.update, null);
  }
});

test('evidence from another review of A blocks before and after the fix', () => {
  for (const event of [cancelled, claim, green]) {
    const foreign = { ...event, review: 'another-review', pin: original, ref: 'unrelated' };
    assertDenied(replay([foreign], { ...current, pin: original }), event.kind);
    const result = assertSameInAnyOrder([revision, balance, cancelled, foreign], current);
    assertBlocked(result, event.kind);
    assert.deepEqual(states(result.history.update.issues), bothFixed, event.kind);
  }
});

test('a verdict on B cannot cite a CI run from A, even if B also reports that ID', () => {
  const cited = { ...balance, ref: '101' };
  for (const ref of [101, '101']) {
    const old = { ...green, pin: original, ref };
    for (const extra of [[], [green], [{ ...green, ref: cited.ref }]]) {
      const events = [revision, old, cited, cancelled, ...extra];
      const result = assertSameInAnyOrder(events, current);
      assert.deepEqual(replay([...events, ...events]), result);
      assertBlocked(result);
      assert.deepEqual(states(result.history.update.issues), [
        ['F1', 'unclear', undefined],
        ['F2', 'fixed', cancelled.ref],
      ]);
    }
  }
});

test('a stale run with a corrupted ID cannot be ruled out as the cited run', () => {
  for (const ref of [NaN, 2 ** 53, ' bad-ref']) {
    const old = { ...green, pin: original, ref };
    assertBlocked(assertSameInAnyOrder([revision, old, balance], current));
  }
});

test('competing fixes keep a cited run only on the revision it actually checked', () => {
  const run = { ...green, pin: rival, ref: balance.ref, executed: true, finding: 'F1' };
  const events = [revision, balance, { ...revision, pin: rival }, { ...balance, pin: rival }, run];
  const result = assertSameInAnyOrder(events, current);
  assertDenied(result);
  assert.deepEqual(
    result.history.competing.map(({ head, issues }) => [head, issues[0].state]),
    [[update.head, 'unclear'], [rival.head, 'fixed']],
  );
});

test('the same CI run ID on two commits cannot establish a passing check', () => {
  const old = { ...green, pin: original, ref: 101 };
  const ambiguous = { ...green, ref: '101' };
  const result = assertSameInAnyOrder([revision, old, ambiguous], current);
  assert.equal(result.ci, 'unknown');
  assert.deepEqual(result.recheck, replay([revision]).recheck);
});

test('unrelated CI on A leaves the recheck and independent evidence on B intact', () => {
  const old = { ...green, pin: original, ref: 101, state: 'failed', sequence: 10 };
  assert.deepEqual(replay([revision, old]), replay([revision]));
  const fresh = { ...green, ref: 102, executed: true, finding: 'F1' };
  const result = assertSameInAnyOrder([revision, old, fresh, { ...balance, ref: '102' }], current);
  assert.equal(result.blocked, null);
  assert.equal(result.verified, 1);
  assert.equal(result.ci, 'passed');
});

test('conflicting CI at the same point is unknown and never changes the verified count', () => {
  const failed = { ...green, state: 'failed' };
  for (const sequence of [undefined, 3]) {
    const events = [revision, balance, { ...green, sequence }, { ...failed, sequence }];
    const result = assertSameInAnyOrder(events, current);
    assert.equal(result.ci, 'unknown');
    assert.equal(result.verified, 1);
  }
  assert.equal(replay([revision, green, { ...failed, sequence: -1 }]).ci, 'unknown');
});

test('a review can explicitly link a separate account for implementer claims only', () => {
  const grant = { ...review, claimActor: 'account-3' };
  const reply = { ...claim, actor: grant.claimActor, finding: 'F2' };
  const events = [revision, reply, claim, reply];
  const result = replayCloudReview(grant, events, current);
  assert.deepEqual(result.claimed, ['F1', 'F2']);
  assert.deepEqual(result.unattributedClaims, []);
  assert.equal(result.verified, 0);
  assert.deepEqual(result.recheck, replay([revision]).recheck);
  assert.deepEqual(replayCloudReview(grant, events.reverse(), current), result);
  assertDenied(replayCloudReview(grant, [{ ...revision, actor: grant.claimActor }], current));
  assertBlocked(
    replayCloudReview(grant, [revision, { ...balance, actor: grant.claimActor }], current),
  );
});

test('unlinked claims retain only original IDs and cannot assign their own speaker', () => {
  const stranger = 'unrecognized-account';
  const reply = { ...claim, actor: stranger, claimActor: stranger, body: stranger };
  const events = [
    revision,
    { ...reply, finding: 'F2' },
    { ...reply, actor: undefined },
    { ...reply, finding: stranger },
    reply,
  ];
  const result = replay(events);
  assert.deepEqual(result.unattributedClaims, ['F1', 'F2']);
  assert.deepEqual(result.claimed, []);
  assert.equal(JSON.stringify(result).includes(stranger), false);
  assert.deepEqual(result.recheck, replay([revision]).recheck);
  assert.equal(result.verified, 0);
  const grant = { ...review, claimActor: stranger.toUpperCase() };
  assert.deepEqual(replayCloudReview(grant, events, current), result);
});

test('linked claims are bound to the review and revision and cannot replace a verdict', () => {
  const grant = { ...review, claimActor: 'account-3' };
  const reply = { ...claim, actor: grant.claimActor };
  const events = [revision, reply, { ...reply, pin: original, finding: 'F2' }, cancelled];
  const result = replayCloudReview(grant, events, current);
  assert.deepEqual(result.claimed, ['F1']);
  assert.equal(result.verified, 1);
  assert.deepEqual(result.issues, replay([revision, cancelled]).issues);
  for (const patch of [{ review: 'other' }, { pin: rival }]) {
    assertBlocked(replayCloudReview(grant, [revision, { ...reply, ...patch }], current));
  }
});

test('invalid or reviewer-linked claim accounts block without dropping prior evidence', () => {
  const secret = 'hyp_' + 'x'.repeat(24);
  const invalid = ['', null, 3, 'a b', secret, review.reviewer, review.reviewer.toUpperCase()];
  for (const claimActor of invalid) {
    const result = replayCloudReview({ ...review, claimActor }, [revision, balance], current);
    assertBlocked(result);
    assert.deepEqual(result.history.update.issues, replay([revision, balance]).issues);
    assert.equal(JSON.stringify(result).includes(secret), false);
  }
});
