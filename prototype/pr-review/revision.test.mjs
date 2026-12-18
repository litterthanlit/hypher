import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateSource, readCI } from './revision.mjs';

const a = 'a'.repeat(40),
  b = 'b'.repeat(40),
  c = 'c'.repeat(40),
  d = 'd'.repeat(40);
const pin = {
  repo: 'org/repo',
  number: 1,
  baseBranch: 'main',
  headBranch: 'feature',
  base: a,
  head: b,
};
const current = { ...pin, head: c };
const raw = (path) => `:100644 100644 ${a} ${b} M\0${path}\0`;
function gitRun(since = '', final = '') {
  return (program, args) => {
    assert.equal(program, 'git');
    const cmd = args.slice(1);
    if (cmd[0] === 'merge-base' && cmd[1] === '--is-ancestor') return '';
    if (cmd[0] === 'merge-base') return d;
    if (cmd[0] === 'diff' && cmd.includes('--raw')) return cmd.includes(b) ? since : final;
    if (cmd[0] === 'cat-file' && cmd[1] === '-s') return '1';
    if (cmd[0] === 'cat-file') return cmd[2] === a ? 'x' : 'y';
    if (cmd[0] === 'diff') return '@@ -1 +1 @@\n-x\n+y\n';
    throw Error('unexpected command');
  };
}
test('updates within original scope, including a complete revert', () => {
  assert.deepEqual(updateSource(pin, current, ['file'], gitRun(raw('file'), '')), {
    ancestor: d,
    files: [],
  });
  assert.equal(
    updateSource(pin, current, ['file'], gitRun(raw('file'), raw('file'))).files[0].path,
    'file',
  );
});
test('rejects moved pins, non-fast-forward, and changes outside scope in either diff', () => {
  for (const change of [
    { repo: 'x/y' },
    { number: 2 },
    { baseBranch: 'other' },
    { headBranch: 'other' },
    { base: d },
    { head: b },
    { head: 'bad' },
  ])
    assert.throws(() => updateSource(pin, { ...current, ...change }, ['file'], gitRun()));
  assert.throws(() =>
    updateSource(pin, current, ['file'], () => {
      throw Error('not ancestor');
    }),
  );
  assert.throws(() => updateSource(pin, current, ['file'], gitRun(raw('other'), '')));
  assert.throws(() => updateSource(pin, current, ['file'], gitRun('', raw('other'))));
});
function api(checks, statuses = [], extra = {}) {
  return (program, args) => {
    assert.equal(program, 'gh');
    const endpoint = args.find((x) => x.includes('/commits/'));
    const isChecks = endpoint.includes('check-runs');
    return JSON.stringify(
      isChecks
        ? { total_count: checks.length, check_runs: checks, ...extra.checks }
        : { total_count: statuses.length, statuses, sha: c, ...extra.status },
    );
  };
}
const check = (name, conclusion = 'success', status = 'completed') => ({
  name,
  conclusion,
  status,
  head_sha: c,
});
const status = (context, state) => ({ context, state });
test('reports exact-head check results with bounded counts', () => {
  assert.deepEqual(readCI(current, api([check('test')], [status('test', 'success')])), {
    head: c,
    origin: 'GitHub',
    state: 'passed',
    passed: 1,
    failed: 0,
    unresolved: 0,
  });
  assert.equal(readCI(current, api([check('test', 'failure')])).state, 'failed');
  assert.equal(readCI(current, api([check('test', null, 'in_progress')])).state, 'pending');
  assert.equal(readCI(current, api([check('test'), check('test')])).passed, 1);
});
test('a passing check cannot clear a different legacy success without completion evidence', () => {
  for (const name of ['build', 'launch worker']) {
    const result = readCI(current, api([check('test')], [status(name, 'success')]));
    assert.deepEqual(result, {
      head: c,
      origin: 'GitHub',
      state: 'unknown',
      passed: 1,
      failed: 0,
      unresolved: 1,
    });
  }
});
test('does not claim success from missing, status-only, skipped, conflicting or wrong-head data', () => {
  for (const run of [
    api([]),
    api([], [status('build', 'success')]),
    api([check('test', 'skipped')]),
    api([check('test'), check('test', 'failure')]),
    api([{ ...check('test'), head_sha: b }]),
    api([check('test')], [], { checks: { total_count: 2 } }),
    () => {
      throw Error('offline');
    },
  ])
    assert.equal(readCI(current, run).state, 'unknown');
  assert.equal(
    readCI(current, api([check('test'), check('test', null, 'in_progress')])).state,
    'pending',
  );
  assert.equal(readCI(current, api([check('test')], [], { status: { sha: b } })).state, 'unknown');
  assert.equal(
    readCI(current, api([check('test')], [status('build', 'success'), status('build', 'failure')]))
      .state,
    'unknown',
  );
  assert.equal(readCI(current, api([check('launch')])).state, 'unknown');
  assert.equal(
    readCI(current, api([check('test')], [], { checks: { total_count: 101 } })).state,
    'unknown',
  );
});
test('a recheck retains a fully restored file even if it disappeared from the PR diff', async () => {
  const { recheckSource } = await import('./revision.mjs');
  const run = gitRun(raw('file'), '');
  const currentFiles = recheckSource(pin, current, ['file'], (p, args) => {
    if (args[1] === 'merge-base' && args[2] === pin.head) return pin.head;
    return run(p, args);
  });
  assert.equal(currentFiles.files[0].path, 'file');
  assert.equal(currentFiles.files[0].after, 'y');
});
