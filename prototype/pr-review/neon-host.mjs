// Entry point for an opt-in Antigravity global sidecar. No network listener.
// The only input is a review ID. Neither agent supplies a command or a destination.
import { execFileSync } from 'node:child_process';
import { readdirSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { deliver } from './original-neon.mjs';
import { inspect, matchesOrigin } from './source.mjs';
import { openStore } from './store.mjs';

export function antigravity(run) {
  return {
    metadata(id) {
      const result = run('get-conversation-metadata', id);
      if (result.error) throw Error('Metadata unavailable');
      const response = result.response;
      return (response?.metadata ?? response?.conversationMetadata?.metadata ?? response)
        ?.projectId;
    },
    send(id, text) {
      const result = run('send-message', id, text);
      return !!result?.response && !result.error;
    },
  };
}

function api(...args) {
  return JSON.parse(
    execFileSync('agentapi', args, {
      encoding: 'utf8',
      timeout: 12000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
  );
}

export function checkCheckout(pin, run) {
  const git = (...args) =>
    run('git', [
      '--no-replace-objects',
      '--no-optional-locks',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ]).trim();
  const main = run('gh', [
    'api',
    '--hostname',
    'github.com',
    'repos/' + pin.repo,
    '--jq',
    '.default_branch',
  ]).trim();
  if (
    !main ||
    main === 'null' ||
    main === pin.headBranch ||
    pin.baseBranch === pin.headBranch ||
    !matchesOrigin(pin.repo, git('remote', 'get-url', '--all', 'origin')) ||
    !matchesOrigin(pin.repo, git('remote', 'get-url', '--push', '--all', 'origin')) ||
    git('branch', '--show-current') !== pin.headBranch ||
    git('rev-parse', 'HEAD') !== pin.head ||
    git('status', '--porcelain', '-uno')
  )
    throw Error('Checkout changed');
}

function current({ pin, watch }) {
  // Never run the target repository or pass the sidecar's environment to it.
  const { HOME, USER, LOGNAME, LANG, PATH, TMPDIR } = process.env;
  const run = (program, args) =>
    execFileSync(program, args, {
      cwd: watch.original.folder,
      encoding: 'utf8',
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: {
        HOME,
        USER,
        LOGNAME,
        LANG,
        PATH: PATH + ':/opt/homebrew/bin:/usr/local/bin',
        TMPDIR,
        GH_HOST: 'github.com',
        GH_PROMPT_DISABLED: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_NO_LAZY_FETCH: '1',
      },
    });
  const result = inspect('https://github.com/' + pin.repo + '/pull/' + pin.number, run);
  checkCheckout(pin, run);
  return result;
}

export function drain(
  root,
  store,
  { inspectRow = current, host = antigravity(api), only, active } = {},
) {
  for (const name of readdirSync(root)) {
    if (!/^[a-f0-9]{32}\.neon$/.test(name)) continue;
    const id = name.slice(0, 32);
    if (only && id !== only) continue;
    try {
      const row = store.get(id);
      if (row.status === 'neon-queued')
        deliver({ store, id, inspect: () => inspectRow(row), active, ...host });
    } catch {
      // The client has a deadline. An interrupted or unreadable job is never resent.
    } finally {
      try {
        unlinkSync(join(root, name));
      } catch {}
    }
    if (only) return true;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = join(homedir(), '.hypher', 'reviews');
  const store = openStore(root);
  const [flag, only] = process.argv.slice(2);
  if (
    process.argv.length !== 2 &&
    !(process.argv.length === 4 && flag === '--once' && /^[a-f0-9]{32}$/.test(only))
  )
    throw Error('Use --once REVIEW_ID or no arguments');
  for (;;) {
    if (only) {
      const row = store.get(only);
      if (Date.now() >= row.expires || !['neon-ready', 'neon-queued'].includes(row.status)) break;
    }
    if (drain(root, store, { only })) break;
    await delay(1000);
  }
}
