import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  symlinkSync,
  statSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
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

test('logs each status change with its time and nothing else', (t) => {
  const { store } = fixture(t);
  const item = store.create({ owner: 'worker', log: [{ at: 0, status: 'forged' }] });
  assert.deepEqual(item.log, [{ at: item.lastEvent, status: 'requested' }]);
  const same = store.update(item.id, 'requested', { owner: 'other' });
  assert.equal(same.log.length, 1);
  const moved = store.update(item.id, 'requested', { status: 'reviewing', log: [] });
  assert.deepEqual(
    moved.log.map((entry) => entry.status),
    ['requested', 'reviewing'],
  );
  assert.equal(moved.log[1].at, moved.lastEvent);
  const cancelled = store.cancel(item.id);
  assert.deepEqual(
    cancelled.log.map((entry) => entry.status),
    ['requested', 'reviewing', 'cancelled'],
  );
});
