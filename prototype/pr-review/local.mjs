import { execFileSync } from 'node:child_process';
import { ensureCommits } from './fetch.mjs';
import { rejectScope, ReviewScopeError } from './scope.mjs';
import { inspect, snapshot } from './source.mjs';
import { checkScope } from './review.mjs';
import { review, watchModel } from './codex.mjs';
import { readCI, recheckSource } from './revision.mjs';
import { watch } from './watch.mjs';

export const run = (program, args) =>
  execFileSync(program, args, {
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 512 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      ...process.env,
      GH_PROMPT_DISABLED: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_NO_LAZY_FETCH: '1',
    },
  });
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
  // Rechecks must see every current line, including lines restored by a fix.
  // Decline a watch that would already exceed the full-text budget.
  if (watching) {
    try {
      checkScope(pin, source, true);
    } catch (error) {
      if (!(error instanceof ReviewScopeError)) throw error;
      rejectScope(
        'The current files exceed the recheck limit. Turn off Watch and use a one-time review.',
      );
    }
  }
  const options = watching ? { model: await watchModel() } : undefined;
  return { inspect, pin, source, options, packet };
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
