import { execFileSync } from 'node:child_process';
import { ensureCommits } from './fetch.mjs';
import { rejectScope, watchEstimate, checkScope } from './pages.mjs';
import { inspect, snapshot } from './source.mjs';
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

function prepare(first, next, paths) {
  ensureCommits(next, run);
  return recheckSource(first, next, paths, run);
}

export async function select(url, watching) {
  const inspect = lookup(url);
  const pin = inspect();
  ensureCommits(pin, run);
  const source = snapshot(pin, run);
  const packet = checkScope(pin, source);
  // Don't start a watch if the complete current files are already too large.
  const estimate = watching ? watchEstimate(pin, source) : undefined;
  const options = watching ? { model: await watchModel() } : undefined;
  return { inspect, pin, source, options, packet, estimate };
}

export function followFix(store, row) {
  return watch({
    store,
    id: row.id,
    inspect: lookupRecord(row),
    prepare,
    ci,
    recheck: review,
  });
}
