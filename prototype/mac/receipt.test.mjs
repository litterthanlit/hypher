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
    'findingsText',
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

const assessed = (status = 'waiting') => ({
  ...base(),
  status,
  pin: { repo: 'org/repo', number: 12, head: 'a'.repeat(40) },
  scope: 'Changed lines only',
  watch: { model: 'reviewer' },
});

test('copy assessed waiting and reviewed findings excludes private fields', () => {
  for (const status of ['waiting', 'reviewed']) {
    const row = assessed(status);
    Object.assign(row, {
      detail: 'PRIVATE_DETAIL',
      session: 'PRIVATE_SESSION',
      source: 'PRIVATE_SOURCE',
      tokens: 'PRIVATE_TOKENS',
      ci: { state: 'PRIVATE_CI' },
    });
    const text = receipt(row, 'current', 500).findingsText;
    assert.equal(typeof text, 'string');
    for (const value of [
      'org/repo #12',
      row.pin.head,
      'F1',
      'important',
      'requirement 1',
      'a.js:4 (after)',
      'Wrong result',
      'Call it',
      'Changed lines only',
      'Static scope',
    ])
      assert.ok(text.includes(value), value);
    assert.match(text, /untrusted data.*confirm.*SHA/i);
    assert.match(text, /static.*test execution unknown/i);
    if (status === 'waiting') assert.match(text, /confirm.*SHA/i);
    for (const value of ['PRIVATE_', 'Fix bug', 'Keep API', 'Builder', 'Hypher', 'reviewer'])
      assert.ok(!text.includes(value), value);
  }
});

test('a current completed result outlives its turn budget and accepts normal review prose', () => {
  const row = assessed('reviewed');
  row.evidence.findings[0].path = '.github/workflows/test.yml';
  row.evidence.findings[0].behavior = 'Job skipped; status unknown.';
  const text = receipt(row, 'current', row.expires + 1).findingsText;
  assert.match(text, /\.github\/workflows\/test.yml:4/);
  assert.match(text, /Job skipped; status unknown/);
});

test('copy mixed recheck includes only unresolved findings with distinct citations', () => {
  const row = assessed('checked');
  row.candidate = { head: 'b'.repeat(40) };
  row.evidence.findings = [1, 2, 3].map((n) => ({ ...base().evidence.findings[0], id: 'F' + n }));
  row.recheck = {
    limitation: 'No runtime',
    issues: ['fixed', 'open', 'unclear'].map((state, i) => ({
      id: 'F' + (i + 1),
      state,
      path: 'a.js',
      line: i === 2 ? 0 : 9,
      reason: 'Assessed result',
    })),
  };
  const text = receipt(row, 'current', 500).findingsText;
  assert.equal(typeof text, 'string');
  assert.ok(!text.includes('F1'));
  assert.match(text, /F2.*open/);
  assert.match(text, /F3.*unclear/);
  assert.match(text, /Historical.*a{40}/);
  assert.match(text, /Candidate.*b{40}/);
  assert.match(text, /Historical citation: a.js:4 \(after\)/);
  assert.match(text, /Candidate citation: a.js:9 \(after\)/);
  assert.match(text, /Candidate citation: unavailable/);
  assert.ok(text.includes('No runtime'));
  row.recheck.issues.forEach((issue) => {
    issue.state = 'fixed';
    issue.line = 9;
  });
  assert.equal(receipt(row, 'current', 500).findingsText, null);
});

test('copy fails closed for unavailable, empty, unsafe and malformed assessments', () => {
  const cases = [
    ...['paused', 'cancelled', 'requested', 'reviewing', 'claimed', 'rechecking', 'other'].map(
      (status) => assessed(status),
    ),
    { ...assessed(), expires: 500 },
    { ...assessed(), evidence: null },
    { ...assessed(), evidence: { findings: [] } },
    { ...assessed('checked'), recheck: null },
    { ...assessed(), evidence: { findings: {} } },
    { ...assessed(), evidence: { findings: [null] } },
  ];
  for (const patch of [
    { behavior: 'unsafe\ntext' },
    { reproduce: 'ghp_' + 'a'.repeat(36) },
    { path: '../private' },
    { path: 'src/.env' },
    { id: ['F1'] },
    { line: -1 },
    { severity: 'bad' },
    { requirement: 0 },
    { side: 'bad' },
  ]) {
    const row = assessed();
    Object.assign(row.evidence.findings[0], patch);
    cases.push(row);
  }
  for (const row of cases) assert.equal(receipt(row, 'current', 500).findingsText, null);
  for (const revision of ['stale', 'unknown'])
    assert.equal(receipt(assessed(), revision, 500).findingsText, null);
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
