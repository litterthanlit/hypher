import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  symlinkSync,
  statSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve, join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { openStore } from './store.mjs';

function fixture(t) {
  const base = mkdtempSync(resolve('store-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return { base, root: join(base, 'private'), store: openStore(join(base, 'private')) };
}

test('refuses a shared directory for private records', (t) => {
  const { base } = fixture(t);
  const shared = join(base, 'shared');
  mkdirSync(shared);
  chmodSync(shared, 0o755);
  assert.throws(() => openStore(shared));
});

test('creates private records and preserves application fields', (t) => {
  const { root, store } = fixture(t);
  const item = store.create({
    title: 'synthetic',
    owner: 'worker',
    nested: { n: 1 },
    id: 'bad',
    status: 'done',
    lastEvent: 0,
  });
  assert.match(item.id, /^[0-9a-f]{32}$/);
  assert.equal(item.status, 'requested');
  assert.ok(item.lastEvent > 0);
  assert.deepEqual(store.get(item.id), item);
  assert.equal(statSync(root).mode & 0o777, 0o700);
  assert.equal(statSync(join(root, `${item.id}.json`)).mode & 0o777, 0o600);
  const updated = store.update(item.id, 'requested', {
    status: 'reviewing',
    id: 'other',
    lastEvent: 0,
  });
  assert.equal(updated.id, item.id);
  assert.ok(updated.lastEvent >= item.lastEvent);
  assert.equal(updated.title, 'synthetic');
});

test('cancel and remove enforce state and stale updates fail', (t) => {
  const { store } = fixture(t);
  const item = store.create({ owner: 'worker' });
  assert.throws(() => store.remove(item.id));
  const cancelled = store.cancel(item.id);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.owner, 'none');
  assert.throws(() => store.update(item.id, 'requested', { status: 'reviewing' }));
  assert.throws(() => store.cancel(item.id));
  store.remove(item.id);
  assert.throws(() => store.get(item.id));
});

test('rejects malicious ids and symlink records or directories', (t) => {
  const { base, root, store } = fixture(t);
  for (const id of ['../escape', '', 'a'.repeat(31), 'A'.repeat(32), 'a'.repeat(32) + '/x']) {
    for (const action of [
      () => store.get(id),
      () => store.update(id, 'requested', {}),
      () => store.cancel(id),
      () => store.remove(id),
    ])
      assert.throws(action);
  }
  const id = 'a'.repeat(32);
  const target = join(base, 'target');
  writeFileSync(target, '{}');
  symlinkSync(target, join(root, `${id}.json`));
  for (const action of [
    () => store.get(id),
    () => store.update(id, 'requested', {}),
    () => store.cancel(id),
    () => store.remove(id),
  ])
    assert.throws(action);
  mkdirSync(join(base, 'actual'));
  symlinkSync(join(base, 'actual'), join(base, 'link'));
  assert.throws(() => openStore(join(base, 'link', 'child')));
  assert.throws(() => openStore('relative'));
});

test('concurrent processes cannot both update the same status', async (t) => {
  const { root, store } = fixture(t);
  const item = store.create({});
  const program = `import { openStore } from ${JSON.stringify(new URL('./store.mjs', import.meta.url).href)}; try { openStore(process.argv[1]).update(process.argv[2], 'requested', {status:'reviewing'}); } catch { process.exitCode = 1; }`;
  const run = () =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', program, root, item.id], {
        stdio: 'ignore',
      });
      child.on('error', reject);
      child.on('exit', resolve);
    });
  assert.deepEqual((await Promise.all([run(), run()])).sort(), [0, 1]);
  assert.equal(store.get(item.id).status, 'reviewing');
});

test('fails closed if a lock is replaced during an update', (t) => {
  const { root, store } = fixture(t);
  const item = store.create({});
  const lock = join(root, `${item.id}.lock`);
  const patch = {
    get status() {
      rmSync(lock, { recursive: true });
      mkdirSync(lock);
      return 'reviewing';
    },
  };
  assert.throws(() => store.update(item.id, 'requested', patch));
  assert.equal(store.get(item.id).status, 'requested');
  assert.ok(statSync(lock).isDirectory());
});

const url = JSON.stringify(new URL('./store.mjs', import.meta.url).href);
const script = (body) => [
  '--input-type=module',
  '-e',
  `import { openStore } from ${url}; const [, root, id] = process.argv; ${body}`,
];
const die = "process.kill(process.pid, 'SIGKILL'); for (;;);";

function crash(root, id, patch = `{ get status() { ${die} } }`) {
  const body = `openStore(root).update(id, 'requested', ${patch});`;
  const child = spawnSync(process.execPath, [...script(body), root, id]);
  assert.equal(child.signal, 'SIGKILL');
  return child.pid;
}

for (const [moment, patch] of [
  ['before', undefined],
  ['while', `{ status: 'reviewing', brief: { toJSON() { ${die} } } }`],
])
  test(`a program that dies ${moment} saving leaves a review that still works`, (t) => {
    const { root, store } = fixture(t);
    const { id } = store.create({ brief: 'private' });
    crash(root, id, patch);
    assert.ok(readdirSync(root).length > 1);
    const started = Date.now();
    assert.equal(store.cancel(id).status, 'cancelled');
    assert.ok(Date.now() - started < 2000);
    assert.deepEqual(readdirSync(root), [`${id}.json`]);
    store.remove(id);
    assert.deepEqual(readdirSync(root), []);
  });

const finish = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.on('error', reject);
    child.on('close', () => resolve(out));
  });

test('only one program can act on a review after a crash', async (t) => {
  const { root, store } = fixture(t);
  const { id } = store.create({});
  crash(root, id);
  const body = `try { openStore(root).update(id, 'requested', { status: 'reviewing' }); console.log('won'); } catch (e) { console.log(e.message); }`;
  const results = await Promise.all(
    Array.from({ length: 8 }, () => finish([...script(body), root, id])),
  );
  assert.deepEqual(results.sort(), [...Array(7).fill('Status mismatch\n'), 'won\n']);
  assert.deepEqual(readdirSync(root), [`${id}.json`]);
});

test('a crash while clearing a lock is cleared too', (t) => {
  const { root, store } = fixture(t);
  const { id } = store.create({});
  const pid = crash(root, id);
  const lock = join(root, `${id}.lock`);
  symlinkSync(`${pid}.${'0'.repeat(16)}`, `${lock}.${readlinkSync(lock)}`);
  store.cancel(id);
  assert.deepEqual(readdirSync(root), [`${id}.json`]);
});

test('a program that was slow to clear a lock leaves the next one alone', async (t) => {
  const { root, store } = fixture(t);
  const { id } = store.create({});
  crash(root, id);
  const lock = join(root, `${id}.lock`);
  const claim = `${lock}.${readlinkSync(lock)}`;
  const other = `${process.pid}.${'0'.repeat(16)}`;
  symlinkSync(other, claim);
  const slow = finish([...script('console.log(openStore(root).cancel(id).status);'), root, id]);
  await delay(700);
  rmSync(lock);
  symlinkSync(other, lock);
  rmSync(claim);
  await delay(300);
  assert.equal(readlinkSync(lock), other);
  rmSync(lock);
  assert.equal(await slow, 'cancelled\n');
  assert.deepEqual(readdirSync(root), [`${id}.json`]);
});

test('never interrupts a slow save, and clears a nameless lock from an older version', async (t) => {
  const { root, store } = fixture(t);
  const [live, old, unsure] = [1, 2, 3].map(() => store.create({}).id);
  crash(root, unsure);
  // Hold the real writer inside serialization until all contenders finish.
  // Counting 500 lock waits can take longer than 6.5s on a loaded Mac.
  const slow = spawn(process.execPath, [
    ...script(
      `import { readFileSync, writeSync } from 'node:fs';
       openStore(root).update(id, 'requested', { status: 'reviewing', x: { toJSON() {
         writeSync(1, 'saving');
         readFileSync(0);
       } } });`,
    ),
    root,
    live,
  ]);
  t.after(() => slow.stdin.end());
  const saved = once(slow, 'exit');
  mkdirSync(join(root, `${old}.lock`));
  const [ready] = await Promise.race([once(slow.stdout, 'data'), saved]);
  assert.equal(String(ready), 'saving');
  assert.ok(readdirSync(root).some((name) => name.startsWith(`.${live}.`)));
  const body = `const t = Date.now(); let out; try { out = openStore(root).cancel(id).status; } catch (e) { out = e.message; } console.log(JSON.stringify([out, Date.now() - t]));`;
  const denied = "process.kill = () => { throw Object.assign(Error(), { code: 'EPERM' }); };";
  const [busy, cleared, refused] = (
    await Promise.all([
      finish([...script(body), root, live]),
      finish([...script(body), root, old]),
      finish([...script(denied + body), root, unsure]),
    ])
  ).map((line) => JSON.parse(line));
  assert.equal(busy[0], 'Lock busy');
  assert.equal(refused[0], 'Lock busy');
  assert.equal(cleared[0], 'cancelled');
  assert.ok(cleared[1] >= 4500);
  slow.stdin.end();
  assert.deepEqual(await saved, [0, null]);
  assert.equal(store.get(live).status, 'reviewing');
  store.cancel(unsure);
  assert.deepEqual(readdirSync(root).sort(), [live, old, unsure].map((id) => id + '.json').sort());
});

test('never removes something that is not a Hypher lock', (t) => {
  const { root, store } = fixture(t);
  for (const make of [
    (lock) => writeFileSync(lock, 'kept'),
    (lock) => symlinkSync('/etc/hosts', lock),
    (lock) => symlinkSync(`0.${'0'.repeat(16)}`, lock),
  ]) {
    const { id } = store.create({});
    make(join(root, `${id}.lock`));
    assert.throws(() => store.cancel(id), /Unsafe lock/);
    assert.ok(readdirSync(root).includes(`${id}.lock`));
    assert.equal(store.get(id).status, 'requested');
  }
});

test('a lock taken over during an update stays with its new owner', (t) => {
  const { root, store } = fixture(t);
  const { id } = store.create({});
  const lock = join(root, `${id}.lock`);
  const other = `${process.pid}.${'0'.repeat(16)}`;
  const patch = {
    get status() {
      rmSync(lock, { recursive: true });
      symlinkSync(other, lock);
      return 'reviewing';
    },
  };
  assert.throws(() => store.update(id, 'requested', patch), /Lock lost/);
  assert.equal(store.get(id).status, 'requested');
  assert.equal(readlinkSync(lock), other);
});
