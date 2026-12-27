// A throwaway Git remote with the same pull ref shape as GitHub.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function practice(t) {
  const root = mkdtempSync(join(tmpdir(), 'hypher-gift-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'trusted');
  const repo = join(root, 'origin');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Tester', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  git('commit', '-qm', 'base', '--allow-empty');
  const base = git('rev-parse', 'HEAD');
  git('clone', '-q', '--depth=1', pathToFileURL(repo).href, cwd);
  git('switch', '-qc', 'trial');
  mkdirSync(join(repo, 'practice'));
  const file = join(repo, 'practice', 'trial-card.mjs');
  function commit(bytes, path = file) {
    if (bytes) writeFileSync(path, bytes);
    git('add', '.');
    git('commit', '-qm', 'trial', '--allow-empty');
    git('update-ref', 'refs/pull/42/head', 'HEAD');
    return git('rev-parse', 'HEAD');
  }
  const env = {
    GITHUB_SHA: base, GITHUB_RUN_ID: '17', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REPOSITORY: 'litterthanlit/hypher', GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch', PRACTICE_PR: '42',
  };
  return { cwd, env, commit, file, repo };
}
