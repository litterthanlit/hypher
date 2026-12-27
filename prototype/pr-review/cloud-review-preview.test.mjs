import test from 'node:test';
import assert from 'node:assert/strict';
import { draftCloudReview, previewCloudReview } from './cloud-review-preview.mjs';

const pin = {
  repo: 'litterthanlit/hypher', number: 900, baseBranch: 'main', headBranch: 'practice/example',
  base: 'a'.repeat(40), head: 'b'.repeat(40),
};
const scope = {
  pin, files: ['practice/trial-card.mjs'], implementer: 'builder-1', session: 'claude-1',
  sender: 'github-actions[bot]', reviewer: 'chatgpt-codex-connector[bot]',
};
const grant = {
  id: 'grant-1', setupId: 'setup-1', approved: true, action: 'gift-card-first-review-v2', scope,
  setupAt: 1000, approvedAt: 2000, expires: 1000 + 30 * 60_000,
};
const current = {
  setupId: grant.setupId, createdAt: 1500, grantId: grant.id, now: 3000, stopped: false, revoked: false, connected: true,
  scope: structuredClone(scope), identitiesConfirmed: true, open: true, draft: true,
  main: pin.base, headRepo: pin.repo, parents: [pin.base],
  capsEnforced: true, includedOnly: true, attempt: 1, dispatch: 'unused',
  usage: { setups: 1, reviews: 0, repairWakes: 0, reports: 0 },
};

function refused(change = {}, changedGrant = {}) {
  const result = previewCloudReview({ ...grant, ...changedGrant }, { ...current, ...change });
  assert.equal(result.preview, null);
  assert.ok(result.blocked);
}

test('first review preview binds the approved revision without copying answers, PR prose or agent output', () => {
  const input = { ...current, body: 'private text', findings: ['overdraft', 'cancelled card accepted'] };
  const saved = structuredClone(input);
  const { preview, blocked } = previewCloudReview(grant, input);
  assert.equal(blocked, null);
  assert.equal(preview.expires, grant.expires);
  assert.equal(preview.sender, scope.sender);
  assert.equal(preview.reviewer, scope.reviewer);
  assert.match(preview.message, /^@codex review /);
  for (const value of ['litterthanlit/hypher#900', pin.base, pin.head, ...scope.files, 'evidence'])
    assert.ok(preview.message.includes(value), value);
  assert.doesNotMatch(preview.message, /private text|overdraft|cancelled card accepted|F1|F2|claude-1/i);
  assert.equal(preview.message, previewCloudReview(grant, current).preview.message);
  assert.deepEqual(input, saved);
  const both = { ...scope, files: [...scope.files, 'practice/trial-card.test.mjs'] };
  const withTest = previewCloudReview({ ...grant, scope: both }, { ...current, scope: both });
  assert.ok(withTest.preview.message.includes(both.files[1]));
});

test('missing approval, wrong grant, clock errors and an extended trial never produce a request', () => {
  for (const key of Object.keys(grant)) refused({}, { [key]: undefined });
  for (const key of Object.keys(current)) refused({ [key]: undefined });
  for (const invalid of [
    { approved: 'true' }, { action: 'repair' }, { setupAt: 2100 }, { approvedAt: 3001 },
    { expires: grant.expires + 1 }, { expires: Infinity }, { setupAt: -1 },
  ]) refused({}, invalid);
  refused({ now: grant.expires });
  refused({ now: 2999.5 });
  refused({ grantId: 'grant-2' });
});

test('stop, disconnect and uncertain or duplicate delivery suppress the preview, including native usage', () => {
  for (const change of [
    { stopped: true }, { revoked: true }, { connected: false }, { attempt: 2 },
    { capsEnforced: false }, { includedOnly: false }, { identitiesConfirmed: false },
  ]) refused(change);
  for (const dispatch of ['reserved', 'sent', 'timed-out', 'unknown', 'cancelled']) refused({ dispatch });
  for (const key of Object.keys(current.usage))
    refused({ usage: { ...current.usage, [key]: current.usage[key] + 1 } });
});

test('only the exact approved draft, scope, session and participants are eligible', () => {
  for (const change of [
    { open: false }, { draft: false }, { headRepo: 'other/hypher' }, { main: pin.head },
    { parents: [pin.head] }, { parents: [pin.base, pin.head] },
  ]) refused(change);
  for (const change of [
    { number: pin.number + 1 }, { base: 'c'.repeat(40) }, { head: 'c'.repeat(40) },
    { headBranch: 'practice/new' },
  ]) refused({ scope: { ...scope, pin: { ...pin, ...change } } });
  for (const change of [
    { implementer: 'builder-2' }, { session: 'claude-2' },
    { files: [...scope.files, 'practice/trial-card.test.mjs'] },
  ]) refused({ scope: { ...scope, ...change } });
});

test('even matching inputs cannot authorize other senders, old PRs or files outside this exercise', () => {
  for (const change of [
    { sender: 'owner' }, { reviewer: 'other' }, { implementer: scope.reviewer.toUpperCase() },
    { session: '' }, { files: ['practice/trial-card.test.mjs'] }, { files: [...scope.files, 'other'] },
    ...[221, 236, 237, 240].map(number => ({ pin: { ...pin, number } })),
    { pin: { ...pin, head: 'short' } }, { pin: { ...pin, baseBranch: 'dev' } },
    { pin: { ...pin, head: pin.base } }, { pin: { ...pin, headBranch: 'main' } },
  ]) {
    const bad = { ...scope, ...change };
    refused({ scope: bad }, { scope: bad });
  }
});

test('the implementer name alone cannot identify the original session, and PR numbers must fit the grader', () => {
  for (const change of [
    { session: scope.implementer.toUpperCase() },
    { pin: { ...pin, number: 1_000_000_000 } },
  ]) {
    const bad = { ...scope, ...change };
    refused({ scope: bad }, { scope: bad });
  }
});

test('a later PR number alone cannot prove this draft came from the approved setup', () => {
  refused({ setupId: 'other-setup' });
  refused({ createdAt: grant.setupAt - 1 });
  refused({ createdAt: grant.approvedAt + 1 });
  refused({ createdAt: NaN });
  refused({ setupId: grant.id }, { setupId: grant.id });
});

test('v1 consent cannot approve the new contract', () => {
  refused({}, { action: 'gift-card-first-review-v1' });
});

test('the first review carries the contract even without a test file and requires read-only review', () => {
  const { message } = previewCloudReview(grant, current).preview;
  for (const required of [
    'synchronous payWithGiftCard(card, orderCents, now)', 'boolean cancelled', 'ISO timestamp expiresAt',
    'now is a Date', 'safe integer cents', 'up to the available balance',
    '{ card: { balanceCents }, stillToPayCents }', 'Reject expired cards',
    'throw an Error with the exact message "cancelled" or "This gift card has been cancelled"',
    'Findings only', 'Do not change code', 'Do not execute PR code',
  ]) assert.ok(message.includes(required), required);
  assert.doesNotMatch(message, /\$|\b(425|575|1000|1500)\b|planted|seeded|bug count/i);
});

for (const field of ['implementer', 'session']) {
  for (const alias of ['github-actions', 'chatgpt-codex-connector']) {
    test(`the ${field} cannot be the bot alias ${alias} even when the records match`, () => {
      for (const value of [alias, alias.toUpperCase()]) {
        const bad = { ...scope, [field]: value };
        refused({ scope: bad }, { scope: bad });
      }
    });
  }
}

test('even a matching draft and approval cannot authorize another repository', () => {
  const other = { ...scope, pin: { ...pin, repo: 'other/hypher' } };
  refused({ scope: other, headRepo: other.pin.repo }, { scope: other });
});

test('changing case cannot turn setup approval into review approval', () => {
  const setupId = grant.id.toUpperCase();
  refused({ setupId }, { setupId });
});

test('before consent the builder sees the exact proposed review without a usable approval', () => {
  const { approvedAt, ...pending } = structuredClone(grant);
  pending.approved = null;
  const observed = { ...structuredClone(current), now: approvedAt - 1, body: 'private PR text' };
  pending.scope.pin.extra = observed.scope.pin.extra = 'private PR text';
  const { blocked, proposal, preview } = draftCloudReview(pending, observed);
  assert.equal(blocked, null);
  assert.equal(preview, undefined);
  assert.equal(proposal.requiresApproval, true);
  assert.deepEqual(proposal.pin, pin);
  assert.deepEqual(proposal.files, scope.files);
  assert.equal(proposal.implementer, scope.implementer);
  assert.equal(proposal.session, scope.session);
  const approved = previewCloudReview(grant, current).preview;
  for (const key of ['message', 'sender', 'reviewer', 'expires'])
    assert.equal(proposal[key], approved[key], key);
  assert.doesNotMatch(JSON.stringify(proposal), /private PR text/);
  assert.equal(previewCloudReview(pending, current).preview, null);
  assert.equal(previewCloudReview(proposal, current).preview, null);
  pending.scope.pin.head = 'c'.repeat(40);
  pending.scope.files.push('unexpected');
  assert.deepEqual(proposal.pin, pin);
  assert.deepEqual(proposal.files, scope.files);
});

test('pending requests require a fresh eligible draft and no prior decision or attempt', () => {
  const { approvedAt, ...pending } = { ...grant, approved: null };
  const deny = (plan, state = current) => {
    const result = draftCloudReview(plan, state);
    assert.equal(result.proposal, null);
    assert.ok(result.blocked);
  };
  deny(grant);
  deny({ ...pending, approved: false });
  deny({ ...pending, approvedAt });
  deny({ ...pending, approved: undefined });
  deny(pending, null);
  for (const change of [
    { stopped: true }, { revoked: true }, { now: grant.expires }, { now: current.createdAt - 1 },
    { identitiesConfirmed: false }, { capsEnforced: false }, { includedOnly: false }, { connected: false },
    { setupId: 'other' }, { dispatch: 'unknown' }, { usage: { ...current.usage, reviews: 1 } },
    { parents: [pin.head] }, { main: pin.head }, { draft: false }, { open: false },
  ]) deny(pending, { ...current, ...change });
  for (const number of [221, 236, 237, 240]) {
    const old = { ...scope, pin: { ...pin, number } };
    deny({ ...pending, scope: old }, { ...current, scope: old });
  }
});
