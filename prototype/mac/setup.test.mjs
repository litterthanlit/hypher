import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSetup } from './setup.mjs';

const missing = Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });

// Each fake answers like the real tool: exit status plus combined output.
function host(overrides = {}) {
  const answers = {
    git: { status: 0, output: 'git version 2.45.1\n' },
    gh: { status: 0, output: 'github.com\n  ✓ Logged in to github.com account octo-dev (keyring)\n' },
    codex: { status: 0, output: 'Logged in using ChatGPT\n' },
    ...overrides,
  };
  const calls = [];
  const exec = (program, args) => {
    calls.push([program, ...args]);
    const answer = answers[program];
    if (answer instanceof Error) return { error: answer };
    return { status: answer.status, stdout: answer.output, stderr: '' };
  };
  return { exec, calls };
}

const byId = (checks) => Object.fromEntries(checks.map((c) => [c.id, c]));

test('ready when every tool is present and signed in', () => {
  const { exec, calls } = host();
  const { checks } = checkSetup({ exec, node: 'v22.22.3' });
  assert.deepEqual(
    checks.map((c) => c.id),
    ['git', 'node', 'github', 'codex'],
  );
  assert.ok(checks.every((c) => c.ok && !c.fix));
  const row = byId(checks);
  assert.equal(row.git.detail, 'Version 2.45.1');
  assert.equal(row.node.detail, 'Version 22.22.3');
  assert.equal(row.github.detail, 'Signed in as @octo-dev');
  assert.equal(row.codex.detail, 'Signed in with ChatGPT');
  // Read-only status commands only. No login, network write or prompt.
  assert.deepEqual(calls, [
    ['git', '--version'],
    ['gh', 'auth', 'status', '--hostname', 'github.com'],
    ['codex', 'login', 'status'],
  ]);
});

test('older GitHub CLI wording still names the account', () => {
  const { exec } = host({ gh: { status: 0, output: '✓ Logged in to github.com as octo-dev (oauth_token)' } });
  assert.equal(byId(checkSetup({ exec, node: 'v22.1.0' }).checks).github.detail, 'Signed in as @octo-dev');
});

test('names the exact command for each missing sign-in', () => {
  const { exec } = host({
    gh: { status: 1, output: 'You are not logged into any GitHub hosts. To log in, run: gh auth login' },
    codex: { status: 1, output: 'Not logged in' },
  });
  const row = byId(checkSetup({ exec, node: 'v22.22.3' }).checks);
  assert.equal(row.github.ok, false);
  assert.equal(row.github.detail, 'Not signed in');
  assert.equal(row.github.fix, 'gh auth login');
  assert.equal(row.codex.ok, false);
  assert.equal(row.codex.fix, 'codex login');
});

test('an API key sign-in is not enough for Codex', () => {
  const { exec } = host({ codex: { status: 0, output: 'Logged in using an API key - sk-proj-***' } });
  const row = byId(checkSetup({ exec, node: 'v22.22.3' }).checks).codex;
  assert.equal(row.ok, false);
  assert.match(row.detail, /ChatGPT/);
  assert.doesNotMatch(row.detail, /sk-/);
  assert.equal(row.fix, 'codex login');
});

test('missing tools and old Node point to an install, never echo output', () => {
  const { exec } = host({ git: missing, gh: missing, codex: missing });
  const row = byId(checkSetup({ exec, node: 'v20.11.0' }).checks);
  assert.deepEqual(
    Object.values(row).map((c) => c.ok),
    [false, false, false, false],
  );
  assert.equal(row.git.fix, 'xcode-select --install');
  assert.equal(row.node.detail, 'Version 20.11.0. Hypher needs 22 or newer');
  assert.equal(row.node.fix, 'brew install node@22');
  assert.equal(row.github.detail, 'Not installed');
  assert.equal(row.github.fix, 'brew install gh');
  assert.equal(row.codex.fix, 'npm install -g @openai/codex');
});

test('an unreadable account name still counts as signed in without inventing one', () => {
  const { exec } = host({ gh: { status: 0, output: 'something new' } });
  const row = byId(checkSetup({ exec, node: 'v22.22.3' }).checks).github;
  assert.equal(row.ok, true);
  assert.equal(row.detail, 'Signed in');
});
