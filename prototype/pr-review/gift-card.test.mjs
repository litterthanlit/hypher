import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { check, cancelCheck, current, pin, original, request, answer } from './cloud-fixture.mjs';
import { giftReport } from './gift-card/report.mjs';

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
