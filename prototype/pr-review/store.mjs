import { randomBytes } from 'node:crypto';
import {
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  rmdirSync,
  symlinkSync,
} from 'node:fs';
import { isAbsolute, parse, resolve, join } from 'node:path';

const pending = (status) =>
  [
    'requested',
    'reviewing',
    'neon-ready',
    'neon-queued',
    'neon-sending',
    'repair-ready',
    'repairing',
    'waiting',
    'claimed',
    'rechecking',
    'awaiting-ci',
  ].includes(status);
// The verdict in an awaiting-ci record is final. Only the GitHub checks are open.
export const finalStatus = (record) => (record.candidate ? 'checked' : 'reviewed');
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
  // A lock is a symlink whose text names its owner. Nothing follows it. Making
  // it is one step, so a crash can never leave a lock without an owner.
  function ownerOf(lock) {
    try {
      const stat = lstatSync(lock, { bigint: true });
      if (stat.isSymbolicLink()) return readlinkSync(lock);
      // Older versions made a directory that names no owner.
      if (stat.isDirectory()) return `old.${stat.ino}-${stat.ctimeNs}`;
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
    throw Error('Unsafe lock');
  }
  function gone(owner) {
    const pid = /^([1-9]\d*)\.[0-9a-f]{16}$/.exec(owner)?.[1];
    if (!pid) throw Error('Unsafe lock');
    try {
      process.kill(Number(pid), 0);
      return false;
    } catch (e) {
      return e.code === 'ESRCH';
    }
  }
  function acquire(lock) {
    const me = `${process.pid}.${randomBytes(8).toString('hex')}`;
    let last;
    let same = 0;
    // Count waits, not time. The clock also runs while the computer sleeps.
    for (let waits = 0; ; waits++) {
      try {
        symlinkSync(me, lock);
        return me;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
      const owner = ownerOf(lock);
      same = owner === last ? same + 1 : 0;
      last = owner;
      // A save takes about a millisecond. A nameless lock that outlasts the
      // whole wait was left behind.
      if (owner && (owner.startsWith('old.') ? same >= 500 : gone(owner))) clear(lock, owner);
      else if (waits >= 500) throw Error('Lock busy');
      else Atomics.wait(pause, 0, 0, 10);
    }
  }
  // Two programs can find the same dead lock. Without a claim on that exact
  // lock, the slower one could remove the lock the faster one just took.
  function clear(lock, owner) {
    const claim = `${lock}.${owner}`;
    const me = acquire(claim);
    try {
      if (ownerOf(lock) !== owner) return;
      if (owner.startsWith('old.')) rmdirSync(lock);
      else unlinkSync(lock);
    } finally {
      release(claim, me);
    }
  }
  function release(lock, me) {
    try {
      checkRoot();
      if (ownerOf(lock) === me) unlinkSync(lock);
    } catch {
      /* Never remove another owner's lock. */
    }
  }
  function locked(id, action) {
    file(id);
    checkRoot();
    const lock = join(root, `${id}.lock`);
    const me = acquire(lock);
    try {
      // An interrupted save can leave a private copy of the record. Only the
      // owner of this lock writes one, so any copy here is a leftover.
      for (const name of readdirSync(root))
        if (name.startsWith(`.${id}.`)) unlinkSync(join(root, name));
      return action(() => {
        checkRoot();
        if (ownerOf(lock) !== me) throw Error('Lock lost');
      });
    } finally {
      release(lock, me);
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
  function clearMarker(id) {
    try {
      unlinkSync(join(root, id + '.neon'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return {
    create(initial) {
      const id = randomBytes(16).toString('hex');
      const record = { ...initial, id, status: 'requested', lastEvent: Date.now() };
      return locked(id, (verify) => write(id, record, verify, true));
    },
    get: read,
    update(id, expectedStatus, patch) {
      return locked(id, (verify) => {
        const old = read(id);
        if (old.status !== expectedStatus) throw Error('Status mismatch');
        return write(id, { ...old, ...patch, id, lastEvent: Date.now() }, verify);
      });
    },
    cancel(id) {
      return locked(id, (verify) => {
        const old = read(id);
        if (!pending(old.status)) throw Error('Already final');
        const end =
          old.status === 'awaiting-ci'
            ? { status: finalStatus(old), owner: 'builder' }
            : { status: 'cancelled', owner: 'none' };
        const result = write(id, { ...old, ...end, lastEvent: Date.now() }, verify);
        if (old.watch?.original) clearMarker(id);
        return result;
      });
    },
    remove(id) {
      return locked(id, (verify) => {
        if (pending(read(id).status)) throw Error('Still pending');
        verify();
        clearMarker(id);
        unlinkSync(file(id));
      });
    },
  };
}
