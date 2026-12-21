import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assess } from '../pr-review/review.mjs';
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
        kind: 'source',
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
    'copyUntil',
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

const assessed = (status = 'waiting') => ({
  ...base(),
  status,
  pin: {
    repo: 'org/repo',
    number: 12,
    baseBranch: 'main',
    headBranch: 'fix/route',
    base: 'c'.repeat(40),
    head: 'a'.repeat(40),
  },
  files: ['a.js'],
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
    const { findingsText: text, copyUntil } = receipt(row, 'current', 500);
    assert.equal(copyUntil, status === 'waiting' ? row.expires : null);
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

test('assessed route templates and empty objects survive handoff', () => {
  const row = assessed();
  const source = { files: [{ path: 'a.js', before: null, after: 'private source line' }] };
  const finding = {
    ...row.evidence.findings[0],
    file: 1,
    line: 1,
    behavior: 'POST /items/{id} fails',
    reproduce: 'Send {}',
  };
  row.evidence = assess({ findings: [finding], limitation: 'Only /items/{id}' }, source);
  const text = receipt(row, 'current', 500).findingsText;
  assert.equal(typeof text, 'string');
  for (const value of [finding.behavior, finding.reproduce, row.evidence.limitation])
    assert.ok(text.includes(value));
  assert.doesNotMatch(text, /private source line/);
});

test('a current completed result outlives its turn budget and accepts normal review prose', () => {
  const row = assessed('reviewed');
  row.files[0] = row.evidence.findings[0].path = '.github/workflows/test.yml';
  row.evidence.findings[0].behavior = 'Job skipped; status unknown.';
  const text = receipt(row, 'current', row.expires + 1).findingsText;
  assert.match(text, /\.github\/workflows\/test.yml:4/);
  assert.match(text, /Job skipped; status unknown/);
});

function checked() {
  const row = assessed('checked');
  row.candidate = { ...row.pin, head: 'b'.repeat(40) };
  row.evidence.findings = [1, 2, 3].map((n) => ({ ...base().evidence.findings[0], id: 'F' + n }));
  row.recheck = {
    limitation: 'No runtime for /items/{id}',
    issues: ['fixed', 'open', 'unclear'].map((state, i) => ({
      id: 'F' + (i + 1),
      kind: 'source',
      state,
      path: 'a.js',
      line: i === 2 ? 0 : 9,
      reason: i === 0 ? 'Private fixed reason' : 'Assessed {}',
    })),
  };
  return row;
}

test('copy mixed recheck includes only unresolved findings with distinct citations', () => {
  const row = checked();
  row.recheck.issues.reverse();
  const { findingsText: text, copyUntil } = receipt(row, 'current', row.expires + 1);
  assert.equal(copyUntil, null);
  assert.equal(typeof text, 'string');
  assert.ok(text.includes('Assessed {}'));
  assert.ok(text.includes(row.recheck.limitation));
  assert.doesNotMatch(text, /Private fixed reason/);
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

function blocked(row, revision = 'current') {
  const result = receipt(row, revision, 500);
  assert.equal(result.findingsText, null);
  assert.equal(result.copyUntil, null);
}

test('copy requires a valid original pin and a distinct eligible candidate', () => {
  for (const patch of [
    { repo: '../repo' },
    { repo: 'org/repo.git' },
    { head: '0'.repeat(40) },
    { head: 'a'.repeat(64) },
    { base: 'bad' },
    { headBranch: '' },
  ]) {
    const row = assessed();
    Object.assign(row.pin, patch);
    blocked(row);
  }
  for (const patch of [
    { head: 'a'.repeat(40) },
    { head: '0'.repeat(40) },
    { head: 'b'.repeat(64) },
    { repo: 'org/other' },
    { number: 13 },
    { base: 'd'.repeat(40) },
    { headBranch: 'other' },
  ]) {
    const row = checked();
    Object.assign(row.candidate, patch);
    blocked(row);
  }
});

test('rechecks require one safe issue per original finding, including fixed issues', () => {
  for (const patch of [
    { id: 'F2' },
    { id: 'F4' },
    { path: 'other.js' },
    { line: 0 },
    { state: 'bad' },
    { reason: '~~~' },
  ]) {
    const row = checked();
    Object.assign(row.recheck.issues[0], patch);
    blocked(row);
  }
  const row = checked();
  row.recheck.issues.pop();
  blocked(row);
});

test('copy rejects unsafe or oversized limitations on either assessment', () => {
  for (const limitation of ['`code`', '~~~', 'ghp_' + 'a'.repeat(36), 'a'.repeat(501)]) {
    const row = checked();
    row.recheck.limitation = limitation;
    blocked(row);
    const waiting = assessed();
    waiting.evidence.limitation = limitation;
    blocked(waiting);
  }
});

test('copy keeps the assessment limits on finding count and prose length', () => {
  const row = assessed();
  const finding = row.evidence.findings[0];
  row.evidence.limitation = 'a'.repeat(500);
  row.evidence.findings = Array.from({ length: 10 }, (_, i) => ({ ...finding, id: 'F' + (i + 1) }));
  assert.match(receipt(row, 'current', 500).findingsText, /F10:/);
  row.evidence.findings.push({ ...finding, id: 'F11' });
  blocked(row);
});

test('copy fails closed for unavailable, empty, unsafe and malformed assessments', () => {
  const cases = [
    ...['paused', 'cancelled', 'requested', 'reviewing', 'claimed', 'rechecking', 'other'].map(
      (status) => assessed(status),
    ),
    { ...assessed(), expires: 500 },
    { ...assessed(), expires: NaN },
    { ...assessed(), expires: Number.MAX_SAFE_INTEGER },
    { ...assessed(), lastEvent: 'bad' },
    { ...assessed(), scope: false },
    { ...assessed(), pin: null },
    { ...assessed(), candidate: false },
    { ...assessed(), recheckScope: 'Unexpected scope' },
    { ...assessed(), evidence: null },
    { ...assessed(), evidence: { findings: [] } },
    { ...assessed('checked'), recheck: null },
    { ...assessed(), evidence: { findings: {} } },
    { ...assessed(), evidence: { findings: [null] } },
  ];
  for (const patch of [
    { behavior: 'unsafe\ntext' },
    { behavior: '`code`' },
    { reproduce: '~~~' },
    { path: 'other.js' },
    { kind: 'untrusted' },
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
  for (const row of cases) blocked(row);
  for (const revision of ['stale', 'unknown']) blocked(assessed(), revision);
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

test('a step with a missing or unreadable time keeps its message without a time', () => {
  const log = [
    { at: undefined, status: 'requested' },
    { at: 'x', status: 'cancelled' },
  ];
  const { route } = receipt({ ...base(), status: 'cancelled', log }, 'unknown', 500);
  assert.deepEqual(
    route.messages.map((m) => [m.text, m.at]),
    [
      ['Review requested with your brief', null],
      ['Stopped the review', null],
    ],
  );
});

test('route reads a record with a missing pin, log or reviewer without failing', () => {
  const row = { ...base(), pin: null, candidate: false, log: 'bad', reviewer: { thread: 7 } };
  const { route } = receipt(row, 'unknown', 500);
  assert.equal(route.project, 'Unknown');
  assert.equal(route.reviewer, 'Codex · read-only · not started');
});
