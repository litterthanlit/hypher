import { execFileSync } from 'node:child_process';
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
  // Only the already verified GitHub origin and the exact advertised commit.
  try {
    run('git', ['--no-replace-objects', 'cat-file', '-e', next.head + '^{commit}']);
  } catch {
    run('git', [
      'fetch',
      '--no-tags',
      '--no-write-fetch-head',
      '--no-recurse-submodules',
      'origin',
      next.head,
    ]);
  }
  return recheckSource(first, next, paths, run);
}

export async function select(url, watching) {
  const inspect = lookup(url);
  const pin = inspect();
  const source = snapshot(pin, run);
  checkScope(pin, source);
  const options = watching ? { model: await watchModel() } : undefined;
  return { inspect, pin, source, options };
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
