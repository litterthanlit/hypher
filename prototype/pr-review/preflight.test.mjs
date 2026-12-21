import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
function fixture(t, { executable = false, defaultHead = false } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-preflight-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, 'repo');
  mkdirSync(join(cwd, 'lib'), { recursive: true });
  const env = {
    HOME: home,
    PATH: home + ':' + process.env.PATH,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'file',
    GH_HOST: 'other.invalid',
  };
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  git('init', '-qb', 'main');
  git('config', 'user.email', 'fixture@example.test');
  git('config', 'user.name', 'Local fixture');
  git('remote', 'add', 'origin', 'https://github.com/demo/app.git');
  git('commit', '--allow-empty', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  const file = 'lib/theme.ts';
  writeFileSync(join(cwd, file), 'const theme = 1;\n', { mode: executable ? 0o755 : 0o644 });
  git('add', file);
  git('commit', '-qm', 'candidate');
  const head = git('rev-parse', 'HEAD');
  const view = {
    number: 1,
    state: 'OPEN',
    isCrossRepository: false,
    baseRefName: 'main',
    headRefName: 'work',
    baseRefOid: base,
    headRefOid: head,
  };
  const repo = { full_name: 'demo/app', default_branch: defaultHead ? 'work' : 'main' };
  const pull = {
    number: 1,
    state: 'open',
    head: { repo, ref: 'work', sha: head },
    base: { repo, ref: 'main', sha: base },
  };
  writeFileSync(
    join(home, 'gh'),
    `#!/bin/sh
echo "$GH_HOST" >> "$HOME/host"
if [ "$1" = pr ]; then echo '${JSON.stringify(view)}'; else echo '${JSON.stringify(pull)}'; fi
`,
    { mode: 0o700 },
  );
  writeFileSync(join(home, 'codex'), '#!/bin/sh\ntouch "$HOME/contacted"\nexit 1\n', {
    mode: 0o700,
  });
  const check = join(home, 'check.mjs');
  writeFileSync(check, 'console.log("FAIL")', { mode: 0o600 });
  return {
    home,
    run: (repair) =>
      spawnSync(
        process.execPath,
        [
          cli,
          repair ? 'start' : 'list',
          '--pr',
          'https://github.com/demo/app/pull/1',
          ...(repair ? ['--watch', '--file', file, '--neon-fix', file, '--check', check] : []),
        ],
        { cwd, env, encoding: 'utf8', input: '', timeout: 8000 },
      ),
  };
}

for (const [label, opts] of [
  ['default branch', { defaultHead: true }],
  ['executable', { executable: true }],
]) {
  test('repair rejects ' + label + ' before confirmation or Codex startup', (t) => {
    const { home, run } = fixture(t, opts);
    const r = run(true);
    assert.equal(r.status, 1);
    assert.equal(existsSync(join(home, 'contacted')), false);
    assert.doesNotMatch(r.stdout, /Original request/);
    assert.match(r.stderr, new RegExp(label, 'i'));
  });
}
test('PR selection overrides an unrelated GH_HOST', (t) => {
  const { home, run } = fixture(t);
  const r = run(false);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(home, 'host'), 'utf8').trim(), 'github.com');
});
