import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { check, cancelCheck, current, pin, original, request, answer } from './cloud-fixture.mjs';
import { giftReport } from './gift-card/report.mjs';
import { practice } from './gift-card/fixture-repo.mjs';

const cli = fileURLToPath(new URL('./gift-card.mjs', import.meta.url));
const red = { F1: 'fail', F2: 'fail' };
const green = { F1: 'pass', F2: 'pass' };

test('separate gift-card executions prove both fixes without a reviewer verdict or another ask', () => {
  const result = spawnSync(process.execPath, [cli], {
    encoding: 'utf8', env: { FAKE_SECRET: 'do-not-inherit', HOME: 'not-a-real-home' },
  });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.tested, 2);
  assert.equal(report.review.summary, undefined); // Don't give the CLI two conflicting headlines.
  assert.equal(report.before, original.head);
  assert.equal(report.after, pin.head);
  assert.equal(report.review.verified, 0);
  assert.equal(report.review.ci, 'passed');
  assert.equal(report.review.recheckState, 'answered');
  assert.equal(report.review.recheck, null);
  assert.deepEqual(report.review.issues.map(i => i.state), ['unclear', 'unclear']);
  assert.deepEqual(report.tests.map(t => [t.id, t.before, t.after]), [
    ['F1', 'fail', 'pass'], ['F2', 'fail', 'pass'],
  ]);
  assert.match(report.summary, /2 of 2 independently tested/);
  assert.match(report.summary, /failed on the original and passed on the update/);
  assert.doesNotMatch(report.summary, /still open|still failing/i);
  assert.match(report.summary, /0 of 2 confirmed by the reviewer/);
});

test('saved mode rejects a substitute, even a local working implementation', () => {
  const fixed = fileURLToPath(new URL('./gift-card/fixed.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, '--saved', fixed, fixed], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /snapshot/i);
  assert.ok(!result.stderr.includes(fixed));
});

test('each finding needs its own failure then pass, errors and existing passes earn nothing', () => {
  const r = giftReport(original, pin, { F1: 'pass', F2: 'error' }, green);
  assert.equal(r.tested, 0);
  const partial = giftReport(original, pin, red, { F1: 'pass', F2: 'fail' });
  assert.equal(partial.tested, 1);
  assert.equal(partial.review.ci, 'failed');
  const incomplete = giftReport(original, pin, red, { F1: 'error', F2: 'pass' });
  assert.equal(incomplete.tested, 1);
  assert.equal(incomplete.review.ci, 'unknown');
});

test('the headline identifies inconclusive cases on each revision', () => {
  const mixed = giftReport(original, pin, { ...red, F2: 'error' }, { ...green, F1: 'error' });
  assert.match(mixed.summary, /Inconclusive on the original — Cancelled card\./);
  assert.match(mixed.summary, /Inconclusive on the update — Overdraft\./);
  assert.doesNotMatch(mixed.summary, /failing/i);
  const errors = giftReport(original, pin, red, { F1: 'error', F2: 'error' });
  assert.match(errors.summary, /Inconclusive on the update — Overdraft, Cancelled card\./);
  assert.doesNotMatch(giftReport(original, pin, green, green).summary, /inconclusive/i);
});

test('a newly failing case is separate from one that still fails', () => {
  const mixed = giftReport(original, pin, { ...red, F1: 'pass' }, red);
  assert.match(mixed.summary, /Failing on the update — Overdraft\./);
  assert.match(mixed.summary, /Still failing — Cancelled card\./);
  assert.doesNotMatch(mixed.summary, /Another check failed/);
});

test('refused dispatches publish a fixed not-graded summary without echoing inputs', t => {
  const { cwd, env, commit } = practice(t);
  env.ORIGINAL = commit('original');
  env.FIX = commit('fix');
  commit('moved head');
  const dispatch = fileURLToPath(new URL('./gift-card/dispatch.mjs', import.meta.url));
  for (const [name, overrides] of [['stale', {}], ['invalid', { PRACTICE_PR: '::notice::FORGED' }]]) {
    const path = join(cwd, name);
    const result = spawnSync(process.execPath, [dispatch], {
      cwd, env: { ...process.env, ...env, ...overrides, GITHUB_STEP_SUMMARY: path }, encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Practice check stopped\./);
    assert.doesNotMatch(result.stderr, /FORGED/);
    assert.equal(readFileSync(path, 'utf8'),
      '### Gift cards · Not graded\n\nCheck the approved PR, commit pair and runtime.\n');
  }
});

test('the headline distinguishes failed tests from reviewer objections', () => {
  const failing = giftReport(original, pin, red, red);
  assert.match(failing.summary, /Still failing — Overdraft, Cancelled card/);
  assert.doesNotMatch(failing.summary, /still open/i);

  const open = giftReport(original, pin, red, green, [request, answer, { ...check, state: 'open' }]);
  assert.match(open.summary, /Reviewer says still open — Overdraft\./);
  assert.doesNotMatch(open.summary, /still failing/i);
  assert.equal(open.review.verified, 0);

  const other = giftReport(original, pin, red, green, [request, answer,
    { kind: 'ci', review: check.review, pin, ref: 'other', finding: 'F1', state: 'failed', executed: true },
  ]);
  assert.match(other.summary, /Another check failed/);
});

test('a reviewer must cite distinct current evidence and cannot clear a failing test', () => {
  const { tests } = giftReport(original, pin, red, green);
  const evidence = [check, cancelCheck].map((c, i) => ({ ...c, ref: tests[i].ref }));
  const withOne = giftReport(original, pin, red, green, [request, answer, evidence[0]]);
  assert.equal(withOne.tested, 2);
  assert.equal(withOne.review.verified, 1);
  const both = giftReport(original, pin, red, green, evidence);
  assert.equal(both.review.verified, 2);
  const contradicted = giftReport(original, pin, red, { ...green, F2: 'fail' }, evidence);
  assert.ok(contradicted.review.blocked);
  assert.equal(contradicted.review.verified, 0);
  assert.equal(contradicted.tested, undefined);
});

test('expired, revoked or stale comparisons cannot display a successful test headline', () => {
  for (const snapshot of [{...current, revoked: true}, {...current, now: 100}, {...current, pin: original}]) {
    const report = giftReport(original, pin, red, green, [request, answer], snapshot);
    assert.ok(report.review.blocked);
    assert.equal(report.tested, undefined);
    assert.equal(report.summary, report.review.blocked);
  }
});
