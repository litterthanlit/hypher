import { execFileSync } from 'node:child_process';

const file = 'practice/trial-card.mjs';
function requirePin(ok) {
  if (!ok) throw new Error('Unconfirmed practice revision');
}

// Fetch only the numbered pull ref. Never check it out, install it, or use its
// tests. Require the exact chain trusted main -> original -> single repair.
export function loadPair(env, cwd) {
  const { PRACTICE_PR: pr, ORIGINAL: original, FIX: fix, GITHUB_SHA: base } = env;
  requirePin(env.GITHUB_REPOSITORY === 'litterthanlit/hypher' && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_RUN_ATTEMPT === '1' &&
    /^[1-9]\d{0,19}$/.test(env.GITHUB_RUN_ID));
  requirePin(/^[1-9]\d{0,8}$/.test(pr) && pr !== '221');
  requirePin([original, fix, base].every(id => /^[a-f0-9]{40}$/.test(id)));

  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8192, timeout: 30000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  const line = (...args) => git(...args).toString().trimEnd();
  requirePin(line('rev-parse', 'HEAD') === base);
  git('fetch', '-q', '--no-tags', '--no-recurse-submodules', '--depth=3', 'origin', 'refs/pull/' + pr + '/head');
  requirePin(line('rev-parse', 'FETCH_HEAD') === fix);

  return [original, fix].map((head, index) => {
    const parent = index === 0 ? base : original;
    requirePin(line('rev-list', '--parents', '-1', head) === head + ' ' + parent);
    const paths = git('diff-tree', '-r', '-z', '--no-renames', '--no-ext-diff', '--name-only', parent, head)
      .toString().split('\0').slice(0, -1);
    requirePin(paths.includes(file) && paths.every(p => p === file || p === 'practice/trial-card.test.mjs'));
    const entry = line('ls-tree', head, '--', file);
    requirePin(/^100644 blob [a-f0-9]{40}\t/.test(entry));
    const blob = head + ':' + file;
    const size = Number(line('cat-file', '-s', blob));
    requirePin(size > 0 && size <= 4096);
    const source = git('cat-file', 'blob', blob);
    requirePin(source.length === size);
    return {
      pin: { repo: env.GITHUB_REPOSITORY, number: Number(pr), baseBranch: 'main', base,
        headBranch: 'pull/' + pr + '/head', head },
      source,
    };
  });
}
