// An opt-in global Antigravity sidecar. Hypher owns one manifest. The user
// controls enablement in Antigravity. Never write config.json or grant tools.
import {
  closeSync,
  existsSync,
  futimesSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { rejectScope, ReviewScopeError } from '../pr-review/pages.mjs';
import { drain } from '../pr-review/neon-host.mjs';
import { openStore } from '../pr-review/store.mjs';
import { reviewRoot } from './asks.mjs';

const id = 'hypher-pilot-neon';
const script = fileURLToPath(import.meta.url);
const body =
  JSON.stringify(
    {
      command: process.execPath,
      args: [script, 'serve'],
      display_name: 'Hypher Pilot',
      description: 'Deliver approved review findings to the original local Neon.',
      restart_policy: 'on-failure',
    },
    null,
    2,
  ) + '\n';
const config = (home) => join(home, '.gemini', 'config');
const folder = (home) => join(config(home), 'sidecars', id);
const manifest = (home) => join(folder(home), 'sidecar.json');

function regular(path, directory = false) {
  const stat = lstatSync(path);
  return (
    stat.uid === process.getuid() &&
    realpathSync(path) === path &&
    (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)
  );
}
function ours(home) {
  try {
    return regular(manifest(home)) && readFileSync(manifest(home), 'utf8') === body;
  } catch {
    return false;
  }
}
function enabled(home) {
  const path = join(config(home), 'config.json');
  if (!existsSync(path)) return false;
  if (!regular(path)) throw Error();
  return JSON.parse(readFileSync(path, 'utf8')).sidecars?.[id]?.enabled === true;
}
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
export function connection(home) {
  if (!ours(home)) return 'missing';
  try {
    if (enabled(home)) {
      const root = reviewRoot(home);
      for (const name of readdirSync(root)) {
        const match = /^neon-(\d+)\.live$/.exec(name);
        if (!match || !alive(Number(match[1]))) continue;
        const file = join(root, name);
        if (regular(file) && Date.now() - lstatSync(file).mtimeMs < 8000) return 'ready';
      }
    }
  } catch {
    /* An uncertain connection cannot authorize a request. */
  }
  return 'waiting';
}
export function configure(home, install) {
  try {
    if (!regular(config(home), true)) throw Error();
    if (enabled(home)) rejectScope('Turn off Hypher Pilot in Antigravity Automations first.');
    if (install) {
      const base = join(config(home), 'sidecars');
      if (!existsSync(base)) mkdirSync(base, { mode: 0o700 });
      if (!regular(base, true)) throw Error();
      mkdirSync(folder(home), { mode: 0o700 });
      if (!regular(folder(home), true)) throw Error();
      writeFileSync(manifest(home), body, { mode: 0o600, flag: 'wx' });
    } else {
      if (!ours(home)) throw Error();
      unlinkSync(manifest(home));
      if (!readdirSync(folder(home)).length) rmdirSync(folder(home));
    }
  } catch (error) {
    if (error instanceof ReviewScopeError) throw error;
    rejectScope(
      'Check Antigravity is installed and the Hypher Pilot helper folder is unchanged. Existing files are never overwritten.',
    );
  }
  return connection(home);
}

async function serve(home) {
  const root = reviewRoot(home);
  const store = openStore(root);
  const pulse = join(root, 'neon-' + process.pid + '.live');
  let stopping = false;
  const online = () => !stopping && ours(home) && enabled(home);
  if (!online()) return;
  process.once('SIGTERM', () => {
    stopping = true;
  });
  const file = openSync(pulse, 'wx', 0o600);
  try {
    while (online()) {
      const now = new Date();
      futimesSync(file, now, now);
      drain(root, store, {
        active: (row) =>
          row.watch?.pilot === true &&
          online() &&
          alive(row.sender?.app) &&
          alive(row.sender?.bridge),
      });
      await delay(1000);
    }
  } finally {
    closeSync(file);
    unlinkSync(pulse);
  }
}
if (process.argv[1] === script && process.argv[2] === 'serve') await serve(homedir());
