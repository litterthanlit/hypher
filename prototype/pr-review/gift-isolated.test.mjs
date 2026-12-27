import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { practice } from './gift-card/fixture-repo.mjs';
import { loadPair } from './gift-card/pins.mjs';
import { containerArgs, image, purchase } from './gift-card/isolated.mjs';

test('manual-only trusted main, no write or secret channel and no candidate checkout', () => {
  const yml = readFileSync(new URL('../../.github/workflows/gift-card.yml', import.meta.url), 'utf8');
  // Match every trigger and job key, including any job-level permission override.
  const keys = yml.split('\n').filter(line => /^ {0,4}[^ #]/.test(line) && !line.startsWith('name:'));
  assert.deepEqual(keys, [
    'on:', '  workflow_dispatch:', '    inputs:', 'permissions: {}', 'jobs:', '  grade:',
    "    if: github.repository == 'litterthanlit/hypher' && github.ref == 'refs/heads/main' && github.run_attempt == '1'",
    '    runs-on: ubuntu-24.04', '    timeout-minutes: 5', '    steps:',
  ]);
  assert.doesNotMatch(yml, /pull_request|workflow_run|^  push:|secrets\.|github\.token|upload-artifact|actions\/cache/m);
  assert.match(yml, /uses: actions\/checkout@[a-f0-9]{40}\b/);
  assert.match(yml, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(yml, /persist-credentials: false/);
  assert.equal((yml.match(/uses:/g) ?? []).length, 1);
  assert.ok(yml.includes('docker pull ' + image));
});

test('each call has no mounts, network, host environment, capabilities or writeable root', () => {
  assert.match(image, /^node@sha256:[a-f0-9]{64}$/);
  assert.deepEqual(containerArgs('trial'), [
    'run', '--name', 'trial', '--rm', '--pull=never', '--interactive', '--log-driver=none',
    '--network=none', '--read-only', '--ipc=none', '--user=65534:65534',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=32',
    '--memory=128m', '--memory-swap=128m', '--cpus=0.5', '--ulimit=core=0',
    '--entrypoint=/usr/bin/env', image, '-i', '/usr/local/bin/node',
    '--permission', '--input-type=module', '-',
  ]);
});

test('only framed purchase data, never a grade or extra output', () => {
  const get = text => purchase(text, 'frame');
  assert.deepEqual(get('frame 0 500'), { card: { balanceCents: 0 }, stillToPayCents: 500 });
  assert.throws(() => get('frame cancelled'), /cancelled/);
  for (const line of ['{"F1":"pass","F2":"pass"}', 'frame 0 500\nextra', 'frame 0 500\n',
    'wrong 0 500', 'frame 0 Infinity', 'frame 0 0.1', 'frame NaN NaN', 'frame 1 9007199254740992']) {
    assert.equal(get(line), null, line);
  }
});

test('only the two pinned commits in order from this PR are read as data', t => {
  const { cwd, env, commit, repo } = practice(t);
  env.ORIGINAL = commit('original');
  env.FIX = commit('fix');
  // Provide a valid *local* ref so only the reserved PR guard can reject it.
  execFileSync('git', ['-C', repo, 'update-ref', 'refs/pull/221/head', env.FIX]);
  const [a, b] = loadPair(env, cwd);
  assert.equal(a.source.toString(), 'original');
  assert.equal(b.source.toString(), 'fix');
  assert.equal(b.pin.head, env.FIX);
  assert.equal(a.pin.head, env.ORIGINAL);
  for (const change of [{ GITHUB_REF: 'refs/heads/trial' }, { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_REPOSITORY: 'other/hypher' }, { GITHUB_EVENT_NAME: 'push' }, { PRACTICE_PR: '42;echo' },
    { PRACTICE_PR: '221' }, { GITHUB_RUN_ID: '17\n### Forged' }, { FIX: 'HEAD' },
    { GITHUB_SHA: env.FIX }, { ORIGINAL: env.FIX }]) {
    assert.throws(() => loadPair({ ...env, ...change }, cwd), /Unconfirmed practice revision/);
  }
  const moved = commit('third');
  assert.throws(() => loadPair(env, cwd));
  assert.throws(() => loadPair({ ...env, FIX: moved }, cwd));
  // Both fixes have the right parent and are locally available. Only the fetched head is valid.
  execFileSync('git', ['-C', repo, 'switch', '-q', '--detach', env.ORIGINAL]);
  const sibling = commit('different fix');
  assert.equal(loadPair({ ...env, FIX: sibling }, cwd)[1].source.toString(), 'different fix');
  assert.throws(() => loadPair(env, cwd), /Unconfirmed practice revision/);
});

test('local replace refs cannot substitute a different card implementation', t => {
  const { cwd, env, commit } = practice(t);
  env.ORIGINAL = commit('original');
  env.FIX = commit('fix');
  loadPair(env, cwd);
  const blob = id => execFileSync('git', ['-C', cwd, 'rev-parse', id + ':practice/trial-card.mjs'], { encoding: 'utf8' }).trim();
  execFileSync('git', ['-C', cwd, 'replace', blob(env.FIX), blob(env.ORIGINAL)]);
  assert.equal(loadPair(env, cwd)[1].source.toString(), 'fix');
});

test('reject unrelated changes, missing card edits, symlinks and invalid sizes', t => {
  for (const shape of ['scope', 'mixed', 'tests-only', 'empty', 'link', 'size']) {
    const { cwd, env, file, repo, commit } = practice(t);
    env.ORIGINAL = commit('original');
    if (shape === 'link') {
      unlinkSync(file);
      symlinkSync('elsewhere.mjs', file);
      env.FIX = commit(null);
    } else if (shape === 'scope') env.FIX = commit('drift', join(repo, 'other'));
    else if (shape === 'mixed') {
      writeFileSync(join(repo, 'other'), 'drift');
      env.FIX = commit('fix');
    } else if (shape === 'tests-only') env.FIX = commit('test', join(repo, 'practice', 'trial-card.test.mjs'));
    else env.FIX = commit(shape === 'empty' ? Buffer.alloc(0) : 'x'.repeat(4097));
    assert.throws(() => loadPair(env, cwd), /Unconfirmed practice revision/, shape);
  }
});
