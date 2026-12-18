import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receipt } from './receipt.mjs';

const base = () => ({
  id: 'id',
  pin: { repo: 'org/repo', number: 12, head: 'originalhash' },
  brief: { request: 'Fix bug', constraints: 'Keep API', implementer: 'Builder' },
  status: 'waiting',
  owner: 'Hypher',
  lastEvent: 0,
  expires: 1000,
  turnBudget: 2,
  turn: 'one',
  claim: { operation: 'review' },
  evidence: {
    findings: [
      {
        id: 'F1',
        path: 'a.js',
        side: 'after',
        line: 4,
        severity: 'important',
        requirement: 1,
        behavior: 'Wrong result',
        reproduce: 'Call it',
      },
    ],
    limitation: 'Static scope',
  },
});

test('waiting receipt exposes evidence and remaining future turn', () => {
  const result = receipt(base(), 'current', 500);
  assert.deepEqual(Object.keys(result), [
    'id',
    'pr',
    'head',
    'status',
    'owner',
    'activity',
    'remaining',
    'action',
    'delivery',
    'detail',
    'notice',
    'pending',
  ]);
  assert.equal(result.pr, 'org/repo #12');
  assert.equal(result.head, 'originalhash');
  assert.equal(result.activity, '1970-01-01T00:00:00.000Z');
  assert.match(result.remaining, /1/);
  assert.equal(result.notice, 'decision');
  assert.equal(result.pending, true);
  for (const text of ['Fix bug', 'Keep API', 'Builder', 'F1', 'a.js', '4', 'Static scope'])
    assert.ok(result.detail.includes(text));
  assert.match(result.detail, /static/i);
  assert.match(result.detail, /unknown/i);
});

test('candidate recheck reports historical original and each issue result', () => {
  const row = {
    ...base(),
    status: 'checked',
    owner: 'builder',
    candidate: { head: 'candidatehash' },
    ci: { head: 'originalhash', state: 'success' },
    candidateCI: { head: 'candidatehash', state: 'failure' },
    recheck: {
      issues: [{ id: 'F1', state: 'fixed', path: 'a.js', line: 5, reason: 'Corrected' }],
      limitation: 'No runtime',
    },
    secondTurn: 'two',
  };
  const result = receipt(row, 'current', 500);
  assert.equal(result.head, 'candidatehash');
  assert.equal(result.notice, 'result');
  assert.equal(result.pending, false);
  assert.match(result.remaining, /0/);
  for (const text of [
    'originalhash',
    'candidatehash',
    'historical',
    'success',
    'failure',
    'fixed',
    'Corrected',
    'No runtime',
  ])
    assert.ok(result.detail.includes(text));
});

test('pending and expiration follow store status while freshness blocks notice', () => {
  const row = {
    ...base(),
    status: 'rechecking',
    candidate: { head: 'newhash' },
    claim: { operation: 'recheck' },
  };
  const active = receipt(row, 'current', 500);
  assert.equal(active.pending, true);
  assert.equal(active.notice, null);
  assert.match(active.remaining, /0/);
  assert.match(active.detail, /pending|not yet/i);
  const expired = receipt(row, 'unknown', 1000);
  assert.equal(expired.pending, true);
  assert.equal(expired.notice, 'blocked');
  assert.match(expired.status, /expired|unverified/i);
  assert.match(expired.remaining, /0/);
  assert.equal(receipt({ ...row, status: 'paused' }, 'stale', 500).pending, false);
  assert.match(receipt({ ...row, status: 'paused' }, 'stale', 500).status, /stale/i);
});
test('in progress costs one turn, with no unsolicited notice, even before a verified revision', () => {
  const row = {
    ...base(),
    status: 'reviewing',
    watch: undefined,
    turnBudget: 1,
    turn: null,
    claim: undefined,
    evidence: null,
  };
  const info = receipt(row, 'unknown', 500);
  assert.match(info.remaining, /^0 /);
  assert.equal(info.notice, null);
  assert.equal(receipt({ ...row, status: 'cancelled' }, 'unknown', 500).notice, null);
});
test('a stale finding stays historical and a recheck summary distinguishes open issues', () => {
  const row = {
    ...base(),
    status: 'checked',
    candidate: { head: 'B' },
    recheck: {
      issues: [{ id: 'F1', state: 'open', line: 9, path: 'a.js', reason: 'Still blocked' }],
    },
  };
  assert.match(receipt(row, 'current', 500).status, /1 open/);
  const stale = receipt(row, 'stale', 500);
  assert.match(stale.status, /historical/i);
  assert.match(stale.action, /new review/i);
});
