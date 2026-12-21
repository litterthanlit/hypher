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
    'route',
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

test('route names the project, both agents and each message in order', () => {
  const row = {
    ...base(),
    pin: { repo: 'org/repo', number: 12, head: 'originalhash1234', headBranch: 'fix-bug' },
    reviewer: { provider: 'Codex', role: 'read-only', thread: '0b5d2c1e-aaaa-bbbb-cccc-dddddddddddd' },
    log: [
      { at: 1000, status: 'requested' },
      { at: 2000, status: 'reviewing' },
      { at: 3000, status: 'waiting' },
    ],
  };
  const { route } = receipt(row, 'current', 500);
  assert.equal(route.project, 'org/repo #12 · fix-bug @ originalhash');
  assert.equal(route.reviewer, 'Codex · read-only · session 0b5d2c1e');
  assert.equal(route.implementer, 'Builder · label only');
  assert.deepEqual(
    route.messages.map((m) => [m.from, m.to, m.text, m.manual]),
    [
      ['Hypher', 'Codex', 'Review requested with your brief', false],
      ['Codex', 'Hypher', 'Review started', false],
      ['Codex', 'Hypher', '1 finding', false],
      ['Hypher', 'You', 'Findings ready to share', false],
      ['You', 'Builder', 'Share findings by hand · not tracked', true],
    ],
  );
  assert.equal(route.messages[0].at, new Date(1000).toISOString());
  // A hand-off Hypher cannot see has no time, rather than a guessed one.
  assert.equal(route.messages.at(-1).at, null);
});

test('route without findings needs no hand-off, and old records still read', () => {
  const row = { ...base(), status: 'reviewed', evidence: { findings: [] }, reviewer: undefined };
  const { route } = receipt(row, 'current', 500);
  assert.equal(route.reviewer, 'Codex · read-only · not started');
  assert.deepEqual(
    route.messages.map((m) => [m.from, m.to, m.text]),
    [
      ['Codex', 'Hypher', 'No findings in scope'],
      ['Hypher', 'You', 'Result ready'],
    ],
  );
  assert.equal(route.messages[0].at, new Date(0).toISOString());
});

test('a stop is the builder speaking to Hypher', () => {
  const row = { ...base(), status: 'cancelled', log: [{ at: 1, status: 'requested' }, { at: 2, status: 'cancelled' }] };
  const texts = receipt(row, 'unknown', 500).route.messages.map((m) => `${m.from}>${m.to}:${m.text}`);
  assert.deepEqual(texts, ['Hypher>Codex:Review requested with your brief', 'You>Hypher:Stopped the review']);
});

test('after a recheck the hand-off is the recheck result', () => {
  const row = {
    ...base(),
    status: 'checked',
    candidate: { head: 'candidatehash9999' },
    recheck: { issues: [{ id: 'F1', state: 'fixed' }] },
    log: [{ at: 1, status: 'checked' }],
  };
  const { route } = receipt(row, 'current', 500);
  assert.match(route.project, /@ candidateha/);
  assert.equal(route.messages.at(-1).text, 'Share the recheck by hand · not tracked');
});
