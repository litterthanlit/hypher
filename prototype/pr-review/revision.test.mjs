import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { recheckSource, updateSource, readCI } from './revision.mjs';
import * as source from './source.mjs';
import { checkScope, scopeLabel } from './pages.mjs';
import { verifyChanges } from './sample-check.mjs';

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
test('original Neon recheck accepts only one direct child, never a merge or multi-commit push', () => {
  const check = (parents) =>
    recheckSource(
      pin,
      current,
      ['file'],
      (program, args) =>
        args.includes('rev-list') ? parents : gitRun(raw('file'), raw('file'))(program, args),
      false,
      true,
    );
  assert.equal(check(c + ' ' + b + '\n').files.length, 1);
  for (const other of [c + ' ' + b + ' ' + d, c + ' ' + d, '']) assert.throws(() => check(other));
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
    finished: true,
    names: { failed: [], unconfirmed: [] },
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
      finished: true,
      names: { failed: [], unconfirmed: [name] },
    });
  }
});
test('a failure or a running job is never hidden behind a check nobody can confirm', () => {
  // Vercel leaves a legacy success on every commit, which stays unresolved.
  const vercel = [status('Vercel', 'success')];
  const failed = readCI(current, api([check('lint'), check('test', 'failure')], vercel));
  assert.equal(failed.state, 'failed');
  assert.deepEqual([failed.passed, failed.failed, failed.unresolved], [1, 1, 1]);
  assert.deepEqual(failed.names, { failed: ['test'], unconfirmed: ['Vercel'] });
  const running = readCI(current, api([check('test', null, 'queued')], vercel));
  assert.equal(running.state, 'pending');
  assert.deepEqual(running.names, { failed: [], unconfirmed: ['Vercel'] });
  assert.equal(readCI(current, api([check('lint')], vercel)).state, 'unknown');
});
test('says whether GitHub has finished, separately from what it found', () => {
  const finished = (...args) => readCI(current, api(...args)).finished;
  assert.equal(finished([check('test'), check('docs', 'skipped')]), true);
  assert.equal(finished([]), true);
  assert.equal(finished([check('test'), check('lint', null, 'in_progress')]), false);
  assert.equal(finished([check('test')], [status('deploy', 'pending')]), false);
  // One name can report a failure and still be running again.
  assert.equal(finished([check('test', 'failure'), check('test', null, 'queued')]), false);
  const offline = () => {
    throw Error('offline');
  };
  assert.equal(readCI(current, offline).finished, false);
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
test('a recheck retains a fully restored file even if it disappeared from the PR diff', () => {
  const run = gitRun(raw('file'), '');
  const currentFiles = recheckSource(pin, current, ['file'], (p, args) => {
    if (args[1] === 'merge-base' && args[2] === pin.head) return pin.head;
    return run(p, args);
  });
  assert.equal(currentFiles.files[0].path, 'file');
  assert.equal(currentFiles.files[0].after, 'y');
});

test('large PRs select literal paths, recheck restored files and reject changes outside selection', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hypher-selection-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (program, args) =>
    execFileSync(program, args, {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' },
    });
  const git = (...args) => run('git', args).trim();
  const write = (name, body) => writeFileSync(join(cwd, name), body);
  const revision = (parent) => {
    git('add', '-A');
    return git(
      'commit-tree',
      git('write-tree'),
      ...(parent ? ['-p', parent] : []),
      '-m',
      'fixture',
    );
  };
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  write('[id].js', 'base\n');
  const base = revision();
  write('[id].js', 'broken\n');
  write('i.js', '\0binary');
  for (let n = 0; n < 34; n++) write(n + '.js', 'added\n');
  const first = { ...pin, base, head: revision(base) };
  assert.throws(() => source.snapshot(first, run), /32 files/);
  const paths = ['[id].js', '1.js'];
  const selected = source.snapshot(first, run, paths);
  assert.deepEqual(selected.selection, { total: 36, selected: 2 });
  assert.deepEqual(
    selected.files.map((f) => f.path),
    paths,
  );
  assert.match(scopeLabel(checkScope(first, selected)), /2 of 36/);
  assert.equal(source.changedPaths(first, run).paths.length, 36);
  write('[id].js', 'base\n');
  write('1.js', 'fixed\n');
  const next = { ...first, head: revision(first.head) };
  const result = recheckSource(first, next, paths, run, true);
  assert.deepEqual(
    result.files.map((f) => f.after),
    ['base\n', 'fixed\n'],
  );
  assert.throws(() => recheckSource(first, next, paths, run));
  write('2.js', 'outside\n');
  const outside = { ...first, head: revision(next.head) };
  assert.throws(() => recheckSource(first, outside, paths, run, true));
});

function relativeFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'hypher-relative-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (program, args) =>
    execFileSync(program, args, {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' },
    });
  const git = (...args) => run('git', args).trim();
  const commit = () => {
    git('add', '--force', '--all');
    git('commit', '-qm', 'test');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-qb', 'main');
  git('config', 'user.name', 'Local fixture');
  git('config', 'user.email', 'fixture@example.test');
  git('config', 'diff.relative', 'true');
  writeFileSync(join(root, 'base'), 'base');
  const base = commit();
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/theme.ts'), 'changed');
  const first = { ...pin, base, head: commit() };
  const nested = (program, args) => run(program, ['-C', 'src', ...args]);
  writeFileSync(join(root, 'extra.ts'), 'separate edit');
  const next = { ...first, head: commit() };
  writeFileSync(join(root, '.env'), 'fixture only');
  const sensitive = { ...first, head: commit() };
  return { first, next, sensitive, nested };
}

test('subdirectory reviews always inspect the entire repository with diff.relative enabled', (t) => {
  const { first, next, sensitive, nested } = relativeFixture(t);
  assert.throws(() => source.changedPaths(sensitive, nested), /sensitive/);
  assert.deepEqual(source.changedPaths(next, nested).paths, ['extra.ts', 'src/theme.ts']);
  const selected = source.snapshot(next, nested, ['src/theme.ts']);
  assert.deepEqual(selected.selection, { total: 2, selected: 1 });
  assert.throws(() => updateSource(first, next, ['src/theme.ts'], nested, true));
});

test('the replay checks both root and nested changes even when Git defaults to relative paths', (t) => {
  const { next, nested } = relativeFixture(t);
  const input = source.snapshot(next, nested);
  assert.equal(verifyChanges(next, input, checkScope(next, input), nested), 2);
});

test('GitHub check and status calls explicitly use github.com', () => {
  const requests = [];
  readCI(current, (p, args) => {
    requests.push(args);
    return api([], [])(p, args);
  });
  assert.equal(requests.length, 2);
  for (const args of requests)
    assert.deepEqual(args.slice(0, 3), ['api', '--hostname', 'github.com']);
});

test('confirms Vercel completion only from the same commit status posted by its bot', () => {
  const reported = {
    ...status('Vercel', 'success'),
    id: 123,
    description: 'Deployment has completed',
    target_url: 'https://vercel.com/team/project/build',
  };
  const bot = { type: 'Bot', login: 'vercel[bot]', id: 35613825 };
  const verified = { ...reported, creator: bot };
  const read = (latest, checks = [check('test')], statuses = [reported]) =>
    readCI(current, (p, args) => {
      if (args.at(-1).includes('/statuses?')) {
        assert.deepEqual(args, [
          'api',
          '--hostname',
          'github.com',
          `repos/${current.repo}/commits/${c}/statuses?per_page=100&page=1`,
        ]);
        if (latest === null) throw Error('unavailable');
        return JSON.stringify(latest);
      }
      return api(checks, statuses)(p, args);
    });
  const result = read([verified]);
  assert.equal(result.state, 'passed');
  assert.equal(result.passed, 2);
  assert.equal(result.unresolved, 0);
  assert.equal(result.vercelCompleted, true);
  for (const latest of [
    [],
    null,
    [reported],
    [{ ...verified, creator: { ...bot, id: 999 } }],
    [{ ...verified, creator: { ...bot, type: 'User' } }],
    [{ ...verified, id: 124 }],
    [{ ...verified, state: 'pending' }, verified],
    [{ ...verified, description: 'Deployment started' }],
    [{ ...verified, target_url: 'https://example.com/' }],
  ]) {
    const unknown = read(latest);
    assert.deepEqual(unknown.names.unconfirmed, ['Vercel']);
    assert.equal(unknown.state, 'unknown');
    assert.equal(unknown.passed, 1);
  }
  for (const change of [
    { description: 'Deployment started' },
    { target_url: 'https://vercel.com.example.com/a/b/c' },
    { context: 'Vercel tests' },
  ]) {
    assert.equal(
      read([{ ...verified, ...change }], undefined, [{ ...reported, ...change }]).state,
      'unknown',
    );
  }
  assert.equal(read([verified], []).state, 'unknown');
  assert.equal(read([verified], [check('lint', 'failure')]).state, 'failed');
  assert.equal(read([verified], [check('lint', null, 'queued')]).state, 'pending');
  assert.equal(read([verified], [check('Vercel', 'failure')]).state, 'unknown');
  assert.equal(
    read([verified], undefined, [reported, status('Vercel', 'failure')]).state,
    'unknown',
  );
});
