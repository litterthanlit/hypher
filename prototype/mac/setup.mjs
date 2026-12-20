// Read-only readiness checks shown before the first review. Each runs a
// status command, never a login, and reports only versions and account names.
import { spawnSync } from 'node:child_process';

const quietly = (program, args) =>
  spawnSync(program, args, {
    encoding: 'utf8',
    timeout: 8000,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
  });

function probe(exec, program, args) {
  const result = exec(program, args);
  if (result.error?.code === 'ENOENT') return { installed: false };
  return {
    installed: !result.error,
    passed: !result.error && result.status === 0,
    output: (result.stdout ?? '') + (result.stderr ?? ''),
  };
}

const row = (id, label, ok, detail, fix) => ({ id, label, ok, detail, ...(!ok && { fix }) });

function git(exec) {
  const { installed, passed, output } = probe(exec, 'git', ['--version']);
  const version = output?.match(/git version (\d+(?:\.\d+)*)/)?.[1];
  if (!installed) return row('git', 'Git', false, 'Not installed', 'xcode-select --install');
  return row('git', 'Git', passed, passed && version ? 'Version ' + version : 'Not working', 'xcode-select --install');
}

function node(version) {
  const plain = version.replace(/^v/, '');
  const ok = Number(plain.split('.')[0]) >= 22;
  const detail = 'Version ' + plain + (ok ? '' : '. Hypher needs 22 or newer');
  return row('node', 'Node', ok, detail, 'brew install node@22');
}

function github(exec) {
  const { installed, passed, output } = probe(exec, 'gh', ['auth', 'status', '--hostname', 'github.com']);
  if (!installed) return row('github', 'GitHub CLI', false, 'Not installed', 'brew install gh');
  if (!passed) return row('github', 'GitHub CLI', false, 'Not signed in', 'gh auth login');
  const account = output.match(/Logged in to github\.com (?:account|as) ([A-Za-z0-9-]+)/)?.[1];
  return row('github', 'GitHub CLI', true, account ? 'Signed in as @' + account : 'Signed in');
}

// The reviewer refuses any sign-in except ChatGPT, so check the same thing.
function codex(exec) {
  const { installed, passed, output } = probe(exec, 'codex', ['login', 'status']);
  if (!installed) return row('codex', 'Codex CLI', false, 'Not installed', 'npm install -g @openai/codex');
  if (passed && output.includes('Logged in using ChatGPT'))
    return row('codex', 'Codex CLI', true, 'Signed in with ChatGPT');
  const detail = passed ? 'Signed in another way. Hypher needs a ChatGPT sign-in' : 'Not signed in';
  return row('codex', 'Codex CLI', false, detail, 'codex login');
}

export function checkSetup({ exec = quietly, node: version = process.version } = {}) {
  return { checks: [git(exec), node(version), github(exec), codex(exec)] };
}
