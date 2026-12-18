// Local, opt-in Antigravity App experiment. Never start this on install or at login.
import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { create, message } from './ping.mjs';

const read = (file) => readFileSync(file, 'utf8');
const write = (file, value) => writeFileSync(file, value, { flag: 'wx', mode: 0o600 });

function readSettings(file) {
  // Renaming over a symlink would silently replace the user's link.
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Unsafe settings file');
  const text = read(file);
  const settings = JSON.parse(text);
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isObject(settings) || (Object.hasOwn(settings, 'sidecars') && !isObject(settings.sidecars)))
    throw Error('Unsafe settings format');
  return { text, settings };
}

async function readStatus(file) {
  for (let i = 0; i < 60; i++) {
    await wait(500);
    try {
      return JSON.parse(read(file));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return { state: 'No receipt. Check the conversation before retrying.' };
}

// Install a single non-restarting command, then remove only our own registration.
export async function launch(base, work, receive = readStatus) {
  const id = 'hypher-once-' + randomUUID();
  const config = join(base, 'config.json');
  const dir = join(base, 'sidecars', id);
  const manifest = join(dir, 'sidecar.json');
  const result = join(work, 'status.json');
  const { text: before, settings } = readSettings(config);
  const enabled = JSON.stringify(
    {
      ...settings,
      sidecars: { ...settings.sidecars, [id]: { enabled: true } },
    },
    null,
    2,
  );

  function replace(expected, next) {
    const temp = config + '.' + id;
    write(temp, next);
    try {
      if (readSettings(config).text !== expected)
        throw Error('Antigravity settings changed concurrently. Check ' + id);
      renameSync(temp, config);
    } catch (error) {
      unlinkSync(temp);
      throw error;
    }
  }

  const description = JSON.stringify({
    display_name: 'Hypher · one-time Neon ping',
    command: process.execPath,
    args: [join(work, 'ping.mjs'), 'send', join(work, 'packet.json'), result],
    restart_policy: 'never',
  });
  mkdirSync(dir, { mode: 0o700 });
  write(manifest, description);
  try {
    replace(before, enabled);
    return await receive(result);
  } finally {
    if (read(manifest) === description) {
      unlinkSync(manifest);
      rmdirSync(dir);
    }
    const { text: now, settings: current } = readSettings(config);
    if (now === enabled) replace(now, before);
    else if (Object.hasOwn(current.sidecars ?? {}, id)) {
      delete current.sidecars[id];
      replace(now, JSON.stringify(current, null, 2));
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [flag, project, conversation] = process.argv.slice(2);
  if (flag !== '--send-once')
    throw Error('Use --send-once PROJECT_UUID CONVERSATION_UUID for an authorized test');
  const packet = create(project, conversation);
  const work = mkdtempSync(join(tmpdir(), 'hypher-ping-'));
  copyFileSync(new URL('./ping.mjs', import.meta.url), join(work, 'ping.mjs'));
  write(join(work, 'packet.json'), JSON.stringify(packet));
  console.log(work, message(packet));
  const result = await launch(join(homedir(), '.gemini/config'), work);
  console.log(result.state);
  if (result.state !== 'sent to host, awaiting reply') process.exitCode = 1;
}
