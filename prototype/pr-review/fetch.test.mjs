import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ensureCommits } from './fetch.mjs';
import { run } from './local.mjs';
import { snapshot } from './source.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const base = '1'.repeat(40),
  head = '2'.repeat(40);
const pin = {
  repo: 'owner/repo',
  number: 1,
  baseBranch: 'main',
  headBranch: 'feature',
  base,
  head,
};
function runner({
  present = [],
  configured = 'git@github.com:owner/repo.git',
  resolved = configured,
  fetched = true,
} = {}) {
  const calls = [],
    objects = new Set(present);
  return {
    calls,
    run(cmd, args) {
      calls.push([cmd, args]);
      assert.equal(cmd, 'git');
      if (args.includes('config')) return configured;
      if (args.includes('remote')) return resolved;
      if (args.includes('cat-file')) {
        const sha = args.at(-1);
        if (!objects.has(sha)) throw new Error('private child details');
        return 'commit\n';
      }
      if (args.includes('fetch')) {
        if (fetched) for (const sha of args.slice(args.indexOf('origin') + 1)) objects.add(sha);
        return '';
      }
      throw new Error('unexpected command');
    },
  };
}
test('existing commits need no fetch', () => {
  const r = runner({ present: [base, head] });
  ensureCommits(pin, r.run);
  assert.equal(
    r.calls.some(([, a]) => a.includes('fetch')),
    false,
  );
});
test('fetches only missing exact objects and verifies them', () => {
  const r = runner({ present: [base] });
  ensureCommits(pin, r.run);
  const fetch = r.calls.find(([, a]) => a.includes('fetch'))[1];
  assert.deepEqual(fetch.slice(fetch.indexOf('origin')), ['origin', head]);
  for (const flag of [
    '--no-tags',
    '--no-recurse-submodules',
    '--no-write-fetch-head',
    '--no-auto-maintenance',
    '--refmap=',
  ])
    assert.ok(
      fetch.indexOf(flag) > fetch.indexOf('fetch') && fetch.indexOf(flag) < fetch.indexOf('origin'),
    );
  for (const config of ['core.hooksPath=/dev/null', 'fetch.recurseSubmodules=false']) {
    const index = fetch.indexOf(config);
    assert.ok(index > 0 && index < fetch.indexOf('fetch'));
    assert.equal(fetch[index - 1], '-c');
  }
  assert.equal(r.calls.filter(([, a]) => a.includes('cat-file') && a.at(-1) === head).length, 2);
});
test('reads a patch larger than 512 KiB from synthetic commits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fetch-test-'));
  const cwd = process.cwd();
  try {
    const git = (...args) =>
      execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
        cwd: dir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    git('init', '-q');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    writeFileSync(join(dir, 'edit.txt'), 'old content line\n'.repeat(20000));
    git('add', 'edit.txt');
    git('commit', '-qm', 'base');
    const before = git('rev-parse', 'HEAD');
    writeFileSync(join(dir, 'edit.txt'), 'new content line\n'.repeat(20000));
    git('commit', '-qam', 'head');
    const after = git('rev-parse', 'HEAD');
    process.chdir(dir);
    assert.ok(Buffer.byteLength(run('git', ['diff', before, after])) > 512 * 1024);
    const result = snapshot({ ...pin, base: before, head: after }, run);
    assert.equal(result.files.length, 1);
    assert.deepEqual(result.files[0].changed, { before: [[1, 20000]], after: [[1, 20000]] });
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});
test('bounds diff output and leaves other command limits unchanged', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fetch-test-'));
  try {
    const before = join(dir, 'before.txt');
    const after = join(dir, 'after.txt');
    writeFileSync(before, 'old content line\n'.repeat(70000));
    writeFileSync(after, 'new content line\n'.repeat(70000));
    assert.throws(
      () => run('git', ['diff', '--no-index', before, after]),
      (error) =>
        error.message === 'Git diff exceeds the output limit. Split this PR before review.',
    );
    assert.throws(
      () => run(process.execPath, ['-e', "process.stdout.write('x'.repeat(600000))"]),
      (error) => error.code === 'ENOBUFS',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('rejects invalid pins before commands', () => {
  for (const bad of [
    { ...pin, repo: '../repo' },
    { ...pin, base: '-bad' },
    { ...pin, head: '0'.repeat(40) },
    { ...pin, number: 0 },
  ]) {
    const r = runner();
    assert.throws(() => ensureCommits(bad, r.run));
    assert.equal(r.calls.length, 0);
  }
});
test('rejects unverified and rewritten origin without fetching', () => {
  for (const options of [{ configured: 'https://evil/repo' }, { resolved: 'https://evil/repo' }]) {
    const r = runner(options);
    assert.throws(() => ensureCommits(pin, r.run));
    assert.equal(
      r.calls.some(([, a]) => a.includes('fetch')),
      false,
    );
  }
});
test('unavailable objects fail generically', () => {
  const r = runner({ fetched: false });
  assert.throws(
    () => ensureCommits(pin, r.run),
    (e) => e instanceof Error && !e.message.includes('private child details'),
  );
});
