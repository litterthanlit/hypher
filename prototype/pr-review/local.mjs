import { execFileSync } from 'node:child_process';
import { ensureCommits } from './fetch.mjs';
import { rejectScope, watchEstimate, checkScope } from './pages.mjs';
import { changedPaths, inspect, snapshot } from './source.mjs';
import { review, watchModel } from './codex.mjs';
import { readCI, recheckSource } from './revision.mjs';
import { watch } from './watch.mjs';

export const run = (program, args) => {
  const isDiff =
    program === 'git' &&
    (args[0] === 'diff' || (args[0] === '--no-replace-objects' && args[1] === 'diff'));
  try {
    return execFileSync(program, args, {
      encoding: 'utf8',
      timeout: 20000,
      maxBuffer: isDiff ? 2 * 1024 * 1024 : 512 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: {
        ...process.env,
        ...(program === 'gh' && { GH_HOST: 'github.com' }),
        // Diff metadata such as the missing-newline marker must be locale independent.
        ...(isDiff && { LC_ALL: 'C' }),
        GH_PROMPT_DISABLED: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_NO_LAZY_FETCH: '1',
      },
    });
  } catch (error) {
    if (isDiff && error.code === 'ENOBUFS')
      rejectScope('Git diff exceeds the output limit. Split this PR before review.');
    throw error;
  }
};
const lookup = (url) => () => inspect(url, run);
export const ci = (pin) => readCI(pin, run);
export const lookupRecord = (r) =>
  lookup('https://github.com/' + r.pin.repo + '/pull/' + r.pin.number);

export function prepare(first, next, paths, scoped = false, directOnly = false) {
  ensureCommits(next, run);
  return recheckSource(first, next, paths, run, scoped, directOnly);
}

export function listPaths(url) {
  const pin = inspect(url, run);
  ensureCommits(pin, run);
  return { pin, paths: changedPaths(pin, run).paths };
}

export async function select(url, watching, paths = undefined, preflight, astra = false) {
  const inspect = lookup(url);
  const pin = inspect();
  ensureCommits(pin, run);
  const source = snapshot(pin, run, paths);
  preflight?.(pin, source);
  const packet = checkScope(pin, source);
  // Don't start a watch if the complete current files are already too large.
  const estimate = watching ? watchEstimate(pin, source) : undefined;
  const options = watching
    ? { model: await watchModel(astra), ...(source.selection && { scoped: true }) }
    : undefined;
  return { inspect, pin, source, options, packet, estimate };
}

export function followFix(store, row, progress) {
  return watch({
    store,
    id: row.id,
    inspect: lookupRecord(row),
    prepare: (first, next, paths) =>
      prepare(first, next, paths, row.watch?.scoped === true, !!row.watch?.original),
    ci,
    recheck: review,
    progress,
  });
}
