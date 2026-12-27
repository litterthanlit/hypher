import assert from 'node:assert/strict';
import { readFileSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { practice } from './gift-card/fixture-repo.mjs';
import { loadPair } from './gift-card/pins.mjs';
import { containerArgs, image, purchase } from './gift-card/isolated.mjs';

test('manual-only trusted main, no write or secret channel and no candidate checkout', () => {
  const yml = readFileSync(new URL('../../.github/workflows/gift-card.yml', import.meta.url), 'utf8');
  assert.match(yml, /^on:\n  workflow_dispatch:\n/m);
  assert.doesNotMatch(yml, /pull_request|workflow_run|^  push:|secrets\.|github\.token|upload-artifact|actions\/cache/m);
  assert.match(yml, /^permissions: \{\}$/m);
  assert.match(yml, /github\.ref == 'refs\/heads\/main'/);
  assert.match(yml, /github\.run_attempt == '1'/);
  assert.match(yml, /uses: actions\/checkout@[a-f0-9]{40}\b/);
  assert.match(yml, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(yml, /persist-credentials: false/);
  assert.equal((yml.match(/uses:/g) ?? []).length, 1);
  assert.ok(yml.includes('docker pull ' + image));
});

test('each call has no mounts, network, host environment, capabilities or writeable root', () => {
  const args = containerArgs('trial');
  for (const flag of ['--rm', '--pull=never', '--network=none', '--read-only', '--user=65534:65534',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=32', '--memory=128m',
    '--cpus=0.5', '--log-driver=none', '--ipc=none']) assert.ok(args.includes(flag), flag);
  assert.doesNotMatch(args.join(' '), /--mount|--volume| --env|--privileged| -[ve] /);
  assert.match(image, /^node@sha256:[a-f0-9]{64}$/);
  assert.deepEqual(args.slice(args.indexOf(image) + 1), ['-i', '/usr/local/bin/node', '--permission', '--input-type=module', '-']);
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
  const { cwd, env, commit } = practice(t);
  env.ORIGINAL = commit('original');
  env.FIX = commit('fix');
  const [a, b] = loadPair(env, cwd);
  assert.equal(a.source.toString(), 'original');
  assert.equal(b.source.toString(), 'fix');
  assert.equal(b.pin.head, env.FIX);
  assert.equal(a.pin.head, env.ORIGINAL);
  for (const change of [{ GITHUB_REF: 'refs/heads/trial' }, { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_REPOSITORY: 'other/hypher' }, { GITHUB_EVENT_NAME: 'push' }, { PRACTICE_PR: '42;echo' },
    { PRACTICE_PR: '221' }, { FIX: 'HEAD' }, { GITHUB_SHA: env.FIX }, { ORIGINAL: env.FIX }]) {
    assert.throws(() => loadPair({ ...env, ...change }, cwd));
  }
  const moved = commit('third');
  assert.throws(() => loadPair(env, cwd));
  assert.throws(() => loadPair({ ...env, FIX: moved }, cwd));
});

test('reject unrelated changes, symlinks and oversized files', t => {
  for (const shape of ['scope', 'link', 'size']) {
    const { cwd, env, file, repo, commit } = practice(t);
    env.ORIGINAL = commit('original');
    if (shape === 'link') {
      unlinkSync(file);
      symlinkSync('elsewhere.mjs', file);
      env.FIX = commit(null);
    } else if (shape === 'scope') env.FIX = commit('drift', join(repo, 'other'));
    else env.FIX = commit('x'.repeat(4097));
    assert.throws(() => loadPair(env, cwd), shape);
  }
});
