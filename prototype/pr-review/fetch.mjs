import { validPin, matchesOrigin } from './source.mjs';
import { rejectScope } from './pages.mjs';

export function ensureCommits(pin, run) {
  if (!validPin(pin)) rejectScope('Invalid PR revision. Select the PR again.');
  try {
    const git = (...args) => run('git', ['--no-replace-objects', ...args]);
    const configured = git('config', '--get-all', 'remote.origin.url').trim();
    const resolved = git('remote', 'get-url', '--all', 'origin').trim();
    if (!matchesOrigin(pin.repo, configured) || !matchesOrigin(pin.repo, resolved)) throw Error();
    const exists = (sha) => {
      try {
        return git('cat-file', '-t', sha).trim() === 'commit';
      } catch {
        return false;
      }
    };
    const missing = [...new Set([pin.base, pin.head])].filter((sha) => !exists(sha));
    if (missing.length) {
      git(
        '-c',
        'fetch.recurseSubmodules=false',
        '-c',
        'core.hooksPath=/dev/null',
        'fetch',
        '--no-tags',
        '--no-recurse-submodules',
        '--no-write-fetch-head',
        '--no-auto-maintenance',
        '--refmap=',
        'origin',
        ...missing,
      );
      if (!missing.every(exists)) throw Error();
    }
  } catch {
    rejectScope(
      'Could not fetch the exact commits. Check the GitHub origin, Git access and network.',
    );
  }
}
