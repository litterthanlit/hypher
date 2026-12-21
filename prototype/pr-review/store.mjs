import { randomBytes } from 'node:crypto';
import {
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  rmdirSync,
} from 'node:fs';
import { isAbsolute, parse, resolve, join } from 'node:path';

const pending = (status) =>
  [
    'requested',
    'reviewing',
    'repair-ready',
    'repairing',
    'waiting',
    'claimed',
    'rechecking',
  ].includes(status);
// Status transitions only: when, and to what. Callers cannot rewrite it,
// and records written before the log existed start one at their next change.
const logged = (old, status, at) => {
  const log = Array.isArray(old.log) ? old.log : [];
  return status === old.status && log.length ? log : [...log, { at, status }].slice(-50);
};
const pause = new Int32Array(new SharedArrayBuffer(4));

export function openStore(root) {
  if (typeof root !== 'string' || !isAbsolute(root) || root.split('/').includes('..'))
    throw Error('Invalid root');
  root = resolve(root);
  const parts = root.slice(parse(root).root.length).split('/').filter(Boolean);
  let path = parse(root).root;
  for (const part of parts) {
    path = join(path, part);
    try {
      mkdirSync(path, { mode: 0o700 });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Unsafe directory');
  }
  const rootStat = lstatSync(root);
  checkRoot();
  function checkRoot() {
    let current = parse(root).root;
    for (const part of parts) {
      current = join(current, part);
      const stat = lstatSync(current);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Unsafe directory');
    }
    const stat = lstatSync(root);
    if ((stat.mode & 0o077) !== 0 || stat.uid !== process.getuid())
      throw Error('Private directory required');
    if (stat.dev !== rootStat.dev || stat.ino !== rootStat.ino) throw Error('Store replaced');
  }
  function file(id) {
    if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) throw Error('Invalid id');
    return join(root, `${id}.json`);
  }
  function read(id) {
    checkRoot();
    const fd = openSync(file(id), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const record = JSON.parse(readFileSync(fd, 'utf8'));
      if (!record || record.id !== id) throw Error('Invalid record');
      return record;
    } finally {
      closeSync(fd);
    }
  }
  function locked(id, action) {
    file(id);
    checkRoot();
    const lock = join(root, `${id}.lock`);
    const deadline = Date.now() + 5000;
    for (;;) {
      try {
        mkdirSync(lock, { mode: 0o700 });
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const stat = lstatSync(lock);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Unsafe lock');
        if (Date.now() >= deadline) throw Error('Lock busy');
        Atomics.wait(pause, 0, 0, 10);
      }
    }
    const acquired = lstatSync(lock);
    function verify() {
      checkRoot();
      const stat = lstatSync(lock);
      if (
        !stat.isDirectory() ||
        stat.isSymbolicLink() ||
        stat.dev !== acquired.dev ||
        stat.ino !== acquired.ino
      )
        throw Error('Lock lost');
    }
    try {
      return action(verify);
    } finally {
      try {
        verify();
        rmdirSync(lock);
      } catch {
        /* Never remove another owner's lock. */
      }
    }
  }
  function write(id, record, verify, create = false) {
    const target = file(id);
    const temp = join(root, `.${id}.${randomBytes(16).toString('hex')}.tmp`);
    const fd = openSync(
      temp,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      writeFileSync(fd, JSON.stringify(record));
    } finally {
      closeSync(fd);
    }
    try {
      verify();
      try {
        const stat = lstatSync(target);
        if (!stat.isFile() || stat.isSymbolicLink() || create)
          throw Error('Unsafe or existing record');
      } catch (e) {
        if (e.code !== 'ENOENT' || !create) throw e;
      }
      verify();
      renameSync(temp, target);
    } finally {
      try {
        unlinkSync(temp);
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
    }
    return record;
  }
  return {
    create(initial) {
      const id = randomBytes(16).toString('hex');
      const now = Date.now();
      const record = {
        ...initial,
        id,
        status: 'requested',
        lastEvent: now,
        log: [{ at: now, status: 'requested' }],
      };
      return locked(id, (verify) => write(id, record, verify, true));
    },
    get: read,
    update(id, expectedStatus, patch) {
      return locked(id, (verify) => {
        const old = read(id);
        if (old.status !== expectedStatus) throw Error('Status mismatch');
        const now = Date.now();
        const status = patch.status ?? old.status;
        return write(
          id,
          { ...old, ...patch, id, lastEvent: now, log: logged(old, status, now) },
          verify,
        );
      });
    },
    cancel(id) {
      return locked(id, (verify) => {
        const old = read(id);
        if (!pending(old.status)) throw Error('Already final');
        return write(
          id,
          {
            ...old,
            status: 'cancelled',
            owner: 'none',
            lastEvent: Date.now(),
            log: logged(old, 'cancelled', Date.now()),
          },
          verify,
        );
      });
    },
    remove(id) {
      return locked(id, (verify) => {
        if (pending(read(id).status)) throw Error('Still pending');
        verify();
        unlinkSync(file(id));
      });
    },
  };
}
