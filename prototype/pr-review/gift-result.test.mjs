import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readGiftResult } from './gift-card/result.mjs';

const base = 'a'.repeat(40), original = 'b'.repeat(40), fix = 'c'.repeat(40);
const expected = { runId: 17, pr: 42, base, original, fix };
const run = {
  id: 17, run_attempt: 1, repository: { full_name: 'litterthanlit/hypher' },
  event: 'workflow_dispatch', path: '.github/workflows/gift-card.yml',
  head_branch: 'main', head_sha: base, status: 'completed', conclusion: 'success',
};
const job = {
  id: 97, run_id: 17, name: 'grade', run_attempt: 1, head_sha: base,
  status: 'completed', conclusion: 'success',
};
const prefix = `HYPHER_GIFT_V1 17 42 ${base} ${original} ${fix} `;
const line = prefix + 'F1 fail pass F2 fail pass';
const log = `other output\r\n2026-12-27T10:50:12.1234567Z ${line}\r\ncleanup\r\n`;
const read = (changes = {}, pins = expected) => readGiftResult(pins, { run, job, log, ...changes });

test('a complete run gives two independent test results and zero reviewer confirmations', () => {
  const result = read();
  assert.equal(result.tested, 2);
  assert.equal(result.verified, 0);
  assert.deepEqual(result.pins, expected);
  assert.equal(result.jobId, 97);
  assert.match(result.summary, /0 of 2 confirmed by the reviewer/);
  assert.deepEqual(result.tests.map(t => [t.id, t.before, t.after]), [
    ['F1', 'fail', 'pass'], ['F2', 'fail', 'pass'],
  ]);
  assert.equal(result.recheck, undefined);
});

test('partial, inconclusive and already passing results stay distinct on red jobs', () => {
  for (const [cases, count, label] of [
    ['F1 fail pass F2 fail fail', 1, /Still failing — Cancelled card/],
    ['F1 error pass F2 fail error', 0, /Inconclusive on the update/],
    ['F1 pass pass F2 pass fail', 0, /Failing on the update/],
  ]) {
    const result = read({ log: prefix + cases, run: { ...run, conclusion: 'failure' },
      job: { ...job, conclusion: 'failure' } });
    assert.equal(result.tested, count);
    assert.equal(result.verified, 0);
    assert.match(result.summary, label);
  }
});

test('unreadable, ambiguous or inconsistent evidence has no test count', () => {
  for (const value of ['', undefined, 'Not graded', '::notice::' + line, line + '\n' + line,
    line + '\nHYPHER_GIFT_V2 invalid', line + ' extra', line.replace('F2', 'F1'),
    line.replace('fail', 'unknown'), line.replace('fail', 'error'), line.replace('17 ', '18 '),
    line.replace('42 ', '43 '), line.replace(base, original), line.replace(original, fix),
    line.replace(fix, base), line.slice(0, -1), 'x'.repeat(1_048_577) + '\n' + line]) {
    assert.equal(read({ log: value }), null);
  }
  for (const patch of [{ id: 18 }, { run_attempt: 2 }, { repository: { full_name: 'elsewhere/repo' } },
    { event: 'pull_request' }, { path: 'other.yml' }, { head_branch: 'other' }, { head_sha: fix },
    { status: 'queued' }, { conclusion: 'failure' }]) {
    assert.equal(read({ run: { ...run, ...patch } }), null, JSON.stringify(patch));
  }
  for (const patch of [{ id: null }, { run_id: 18 }, { run_attempt: 2 }, { name: 'other' },
    { head_sha: fix }, { status: 'waiting' }, { conclusion: 'cancelled' }]) {
    assert.equal(read({ job: { ...job, ...patch } }), null, JSON.stringify(patch));
  }
  for (const patch of [{ pr: 221 }, { pr: 43 }, { runId: 18 }, { base: fix },
    { original: base }, { fix: original }, { fix: 'd'.repeat(40) }]) {
    assert.equal(read({}, { ...expected, ...patch }), null);
  }
  for (const conclusion of ['failure', 'timed_out', 'cancelled', 'skipped', null]) {
    assert.equal(read({ run: { ...run, conclusion }, job: { ...job, conclusion } }), null);
  }
});

test('checkout can mention the marker without supplying or hiding a grade', () => {
  const stamp = '2026-12-27T10:49:48.5816957Z ';
  const checkout = stamp + 'HEAD is now at aaaaaaa Document HYPHER_GIFT_V1\r\n';
  assert.deepEqual(read({ log: checkout + log }), read());
  assert.equal(read({ log: checkout }), null);
  assert.equal(read({ log: checkout.replace('aaaaaaa', 'bbbbbbb') + log }), null);
  for (const extra of [line, 'HYPHER_GIFT_V2 unknown', 'HYPHER_GIFT_V1 truncated', ' ' + line]) {
    assert.equal(read({ log: checkout + log + stamp + extra }), null);
  }
});

test('invalid pins stay blocked even when every GitHub record agrees', () => {
  // The shared evaluator independently rejects all-zero SHAs too.
  const matching = pins => read({
    run: { ...run, head_sha: pins.base },
    job: { ...job, head_sha: pins.base },
    log: `HYPHER_GIFT_V1 17 ${pins.pr} ${pins.base} ${pins.original} ${pins.fix} F1 fail pass F2 fail pass`,
  }, pins);
  assert.deepEqual(matching(expected), read());
  for (const patch of [
    { pr: 221 }, { pr: 1_000_000_000 }, { base: '0'.repeat(40) }, { original: base }, { fix: base },
  ]) assert.equal(matching({ ...expected, ...patch }), null, JSON.stringify(patch));
});
