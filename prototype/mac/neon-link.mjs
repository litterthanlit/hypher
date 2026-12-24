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
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, isAbsolute, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { rejectScope, ReviewScopeError } from '../pr-review/pages.mjs';
import { drain } from '../pr-review/neon-host.mjs';
import { openStore } from '../pr-review/store.mjs';
import { reviewRoot } from './asks.mjs';

const id = 'hypher-pilot-neon';
const script = fileURLToPath(import.meta.url);
const render = (command, entry) =>
  JSON.stringify(
    {
      command,
      args: [entry, 'serve'],
      display_name: 'Hypher Pilot',
      description: 'Deliver approved review findings to the original local Neon.',
      restart_policy: 'on-failure',
    },
    null,
    2,
  ) + '\n';
const body = render(process.execPath, script);
const config = (home) => join(home, '.gemini', 'config');
const folder = (home) => join(config(home), 'sidecars', id);
const manifest = (home) => join(folder(home), 'sidecar.json');
const receipt = (home) => join(folder(home), '.hypher-install');
const digest = (text) => createHash('sha256').update(text).digest('hex');
const present = (path) => !!lstatSync(path, { throwIfNoEntry: false });

function regular(path, directory = false) {
  const stat = lstatSync(path);
  return (
    stat.uid === process.getuid() &&
    realpathSync(path) === path &&
    (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)
  );
}
function ownedText(path) {
  if (!present(path)) return null;
  if (!regular(path)) throw Error();
  return readFileSync(path, 'utf8');
}

// Keep the bytes we validated so an edit made while staging a replacement
// invalidates the operation. An incomplete pair never enables delivery.
function installation(home) {
  const missing = { state: 'missing', raw: null, stamp: null };
  const conflict = { state: 'conflict' };
  try {
    const dir = folder(home);
    if (!present(dir)) return missing;
    if (!regular(dir, true)) return conflict;
    for (const name of readdirSync(dir)) {
      if (name === 'sidecar.json' || name === '.hypher-install') continue;
      if (name !== '.DS_Store' || !regular(join(dir, name))) return conflict;
    }
    const raw = ownedText(manifest(home));
    const stamp = ownedText(receipt(home));
    if (stamp !== null && !/^[a-f0-9]{64}(?:\n[a-f0-9]{64})?$/.test(stamp)) return conflict;
    if (raw === null) return stamp === null ? missing : { state: 'stale', raw, stamp };
    const { command, args } = JSON.parse(raw);
    if (
      !Array.isArray(args) ||
      typeof command !== 'string' ||
      typeof args[0] !== 'string' ||
      raw !== render(command, args[0])
    )
      return conflict;
    if (stamp !== null) {
      if (!stamp.split('\n').includes(digest(raw))) return conflict;
    } else if (raw !== body) {
      // Older packaged builds did not keep a receipt. Accept only their
      // exact generated layout, including all settings and path shapes.
      if (
        ![command, args[0]].every(
          (p) => isAbsolute(p) && normalize(p) === p && !/[\x00-\x1f]/.test(p),
        ) ||
        !command.endsWith('/node') ||
        !args[0].endsWith('.app/Contents/Resources/prototype/mac/neon-link.mjs')
      )
        return conflict;
    }
    const current = raw === body && !stamp?.includes('\n');
    return { state: current ? 'current' : 'stale', raw, stamp };
  } catch {
    return conflict;
  }
}
const installed = (home) => installation(home).state;

// Stage outside the host's discovery directory. A crash can leave only an
// ignored private temp file, never half a manifest in Antigravity.
function replace(home, path, previous, next) {
  const tmp = join(reviewRoot(home), randomUUID() + '.tmp');
  writeFileSync(tmp, next, { mode: 0o600, flag: 'wx' });
  try {
    if (!regular(folder(home), true) || ownedText(path) !== previous || enabled(home))
      throw Error();
    renameSync(tmp, path);
  } finally {
    if (present(tmp)) unlinkSync(tmp);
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
  const state = installed(home);
  if (state !== 'current') return state;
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
export function configure(home, action) {
  if (typeof action === 'boolean') action = action ? 'install' : 'uninstall';
  try {
    if (!regular(config(home), true)) throw Error();
    if (enabled(home)) rejectScope('Turn off Hypher Pilot in Antigravity Automations first.');
    const { state, raw, stamp } = installation(home);
    if (action === 'install' && state === 'missing') {
      const base = join(config(home), 'sidecars');
      if (!existsSync(base)) mkdirSync(base, { mode: 0o700 });
      if (!regular(base, true)) throw Error();
      if (!present(folder(home))) mkdirSync(folder(home), { mode: 0o700 });
    } else if (
      !(action === 'uninstall' && ['current', 'stale'].includes(state)) &&
      !(action === 'repair' && state === 'stale')
    )
      throw Error();
    if (action === 'uninstall') {
      if (raw !== null) unlinkSync(manifest(home));
      if (stamp !== null) unlinkSync(receipt(home));
      if (!readdirSync(folder(home)).length) rmdirSync(folder(home));
    } else {
      openStore(reviewRoot(home));
      // A two-digest receipt covers either side of the atomic manifest swap.
      // After an interruption only explicit repair or removal is allowed.
      const final = digest(body);
      const pending = raw === null ? final : digest(raw) + '\n' + final;
      replace(home, receipt(home), stamp, pending);
      replace(home, manifest(home), raw, body);
      if (pending !== final) replace(home, receipt(home), pending, final);
    }
  } catch (error) {
    if (error instanceof ReviewScopeError) throw error;
    rejectScope(
      'Check Antigravity is installed and the Hypher Pilot helper folder is unchanged. Edited files are left alone.',
    );
  }
  return connection(home);
}

export function activeSender(home, row) {
  return (
    row.watch?.pilot === true &&
    alive(row.sender?.app) &&
    alive(row.sender?.bridge) &&
    installed(home) === 'current' &&
    enabled(home)
  );
}

async function serve(home) {
  const root = reviewRoot(home);
  const store = openStore(root);
  const pulse = join(root, 'neon-' + process.pid + '.live');
  let stopping = false;
  const online = () => !stopping && installed(home) === 'current' && enabled(home);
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
        active: (row) => !stopping && activeSender(home, row),
      });
      await delay(1000);
    }
  } finally {
    closeSync(file);
    unlinkSync(pulse);
  }
}
if (process.argv[1] === script && process.argv[2] === 'serve') await serve(homedir());
