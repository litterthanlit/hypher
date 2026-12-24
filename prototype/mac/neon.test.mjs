import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pilot } from './pilot.mjs';
import { reviewRoot } from './asks.mjs';
import { openStore } from '../pr-review/store.mjs';
import { deliver } from '../pr-review/original-neon.mjs';
import { poll } from '../pr-review/watch.mjs';
import * as helper from './neon-link.mjs';

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-mac-neon-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = reviewRoot(home);
  const store = openStore(root);
  const pin = {
    repo: 'demo/app',
    number: 1,
    base: 'e'.repeat(40),
    head: 'b'.repeat(40),
    baseBranch: 'main',
    headBranch: 'demo',
  };
  const route = {
    conversation: 'a'.repeat(36),
    project: 'b'.repeat(36),
    folder: process.cwd(),
    fingerprint: 'c'.repeat(64),
  };
  const input = {
    url: 'https://github.com/demo/app/pull/1',
    original: true,
    watching: true,
    paths: ['app.ts'],
    request: 'Keep guests',
    constraints: 'none',
  };
  const source = {
    ancestor: pin.base,
    selection: { total: 3, selected: 1 },
    files: [{ path: 'app.ts', before: null, after: 'private change\n' }],
  };
  const events = [],
    messages = [],
    turns = [];
  const deps = {
    home,
    emit: (e) => events.push(e.record),
    connection: () => 'ready',
    locate: () => route,
    checkout: () => {},
    lookup: () => () => pin,
    select: async (url, watch, paths, _, astra) => {
      assert.equal(watch, true);
      assert.equal(astra, true);
      assert.deepEqual(paths, input.paths);
      return { pin, source, options: { model: 'gpt-6-astra', scoped: true }, inspect: () => pin };
    },
    ci: (p) => ({ head: p.head, state: 'failed', failed: 1 }),
    review: async ({ bind }) => {
      bind('astra');
      turns.push('one');
      return {
        turn: 'one',
        report: {
          limitation: 'Static review only.',
          findings: [
            {
              requirement: 1,
              file: 1,
              side: 'after',
              line: 1,
              severity: 'important',
              behavior: 'Guests cannot buy',
              reproduce: 'Try a guest checkout',
            },
          ],
        },
      };
    },
    tick: async (id) =>
      deliver({
        id,
        store,
        inspect: () => pin,
        locate: deps.locate,
        active: () => true,
        metadata: () => route.project,
        send: (to, message) => {
          messages.push([to, message]);
          return true;
        },
      }),
    follow: async (observed, row) => {
      const candidate = { ...pin, head: 'd'.repeat(40) };
      return poll({
        store: observed,
        id: row.id,
        inspect: () => candidate,
        prepare: () => source,
        ci: deps.ci,
        recheck: async ({ record, bind }) => {
          assert.equal(record.reviewer.thread, 'astra');
          bind('astra');
          turns.push('two');
          return {
            turn: 'two',
            report: {
              limitation: 'Static only',
              issues: [{ id: 'F1', state: 'fixed', file: 1, line: 1, reason: 'Guests can buy' }],
            },
          };
        },
      });
    },
    summary: () =>
      '1 of 1 original findings fixed · GitHub checks failed · merge conflicts with main.',
  };
  const run = (action, other = {}) => pilot({ action, ...other }, deps);
  const preview = async () => (await run('preview', input)).preview;
  const begin = async () =>
    (await run('start', { ...input, token: (await preview()).token })).record;
  const send = (row) => run('send', { id: row.id, token: row.offer.token });
  return {
    home,
    root,
    store,
    route,
    input,
    pin,
    deps,
    events,
    messages,
    turns,
    run,
    preview,
    begin,
    send,
  };
}

test('Mac review binds the original chat and exact findings before one send and automatic recheck', async (t) => {
  const f = fixture(t);
  const p = await f.preview();
  assert.match(p.text, /aaaaaaaa/);
  assert.match(p.disclosure, /30 minutes/);
  assert.match(p.disclosure, /3 original/);
  assert.doesNotMatch(JSON.stringify(p), /private change|aaaaaaaaaaaaaaaa/);
  const row = await f.begin();
  assert.equal(row.pending, true);
  assert.equal(row.notice, 'decision');
  assert.match(row.offer.message, /Guests cannot buy/);
  assert.ok(row.offer.until > Date.now());
  assert.equal(row.findingsText, null);
  assert.equal(f.messages.length, 0);
  assert.equal((await f.run('history')).records[0].offer, undefined);
  await assert.rejects(f.run('send', { id: row.id, token: 'incorrect' }));
  assert.equal(f.messages.length, 0);
  const result = (await f.send(row)).record;
  assert.deepEqual(f.messages, [[f.route.conversation, row.offer.message]]);
  assert.deepEqual(f.turns, ['one', 'two']);
  assert.equal(result.pending, false);
  assert.match(result.status, /fixed/i);
  assert.match(result.action, /merge conflicts/);
  assert.match(result.delivery, /accepted/);
  assert.ok(f.events.some((e) => /Waiting for Neon/.test(e.status)));
  assert.ok(f.events.some((e) => /Astra is checking/.test(e.status)));
  await assert.rejects(f.send(row));
  assert.equal(f.messages.length, 1);
});
test('new origin with same suffix invalidates the first approval', async (t) => {
  const f = fixture(t),
    p = await f.preview();
  f.deps.locate = () => ({ ...f.route, conversation: 'f'.repeat(28) + 'aaaaaaaa' });
  await assert.rejects(f.run('start', { ...f.input, token: p.token }));
  assert.deepEqual(f.turns, []);
});
test('a different visible default is disclosed and pinned before the first approval', async (t) => {
  const f = fixture(t);
  const select = f.deps.select;
  let model = 'gpt-6.1-terra';
  f.deps.select = async (...args) => {
    const selection = await select(...args);
    selection.options.model = model;
    return selection;
  };
  const preview = await f.preview();
  assert.match(preview.disclosure, /Astra unavailable.*gpt-6.1-terra/);
  model = 'gpt-6.3-astra';
  await assert.rejects(f.run('start', { ...f.input, token: preview.token }), /changed/);
  assert.deepEqual(f.turns, []);
  model = 'gpt-6.1-terra';
  const row = await f.begin();
  assert.doesNotMatch(row.offer.message, /from Astra/);
  assert.equal(f.store.get(row.id).watch.model, model);
});
test('a restored ready review explains that the lost approval requires a new review', async (t) => {
  const f = fixture(t);
  const row = await f.begin();
  assert.match(row.action, /Review the message/);
  const saved = (await f.run('history')).records[0];
  assert.equal(saved.offer, undefined);
  assert.match(saved.action, /start a new review/i);
  assert.doesNotMatch(saved.action, /review the message/i);
  assert.equal(saved.notice, null);
});
test('a deleted line can reach Neon from an assessed Mac review without widening scope', async (t) => {
  const f = fixture(t);
  const select = f.deps.select;
  f.deps.select = async (...args) => {
    const choice = await select(...args);
    choice.source.files[0] = { path: 'app.ts', before: 'guard\n', after: null };
    return choice;
  };
  const review = f.deps.review;
  f.deps.review = async (args) => {
    const result = await review(args);
    result.report.findings[0].side = 'before';
    return result;
  };
  const row = await f.begin();
  assert.ok(row.offer, row.action);
  assert.match(row.offer.message, /app.ts:1 \(before\)/);
  assert.match(row.offer.message, /run existing/i);
  await f.send(row);
  assert.deepEqual(f.messages, [[f.route.conversation, row.offer.message]]);
});
test('the Mac previews the fresh repair window and late approval can still recheck', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = fixture(t);
  const preview = await f.preview();
  assert.match(preview.disclosure, /30 minutes from send approval/i);
  const row = await f.begin();
  t.mock.timers.tick(row.offer.until - Date.now() - 5000);
  const when = Date.now();
  const follow = f.deps.follow;
  f.deps.follow = (store, sent) => {
    t.mock.timers.tick(10000);
    return follow(store, sent);
  };
  const final = await f.send(row);
  assert.equal(f.store.get(row.id).expires, when + 30 * 60000);
  assert.match(final.record.status, /fixed/i);
  assert.deepEqual(f.messages, [[f.route.conversation, row.offer.message]]);
});
test('slow remote checks use the approval clock, never a later send clock', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = fixture(t);
  const row = await f.begin();
  const approvedAt = Date.now();
  f.deps.checkout = () => t.mock.timers.tick(10000);
  await f.send(row);
  const grant = f.store.get(row.id);
  assert.equal(grant.expires, approvedAt + 30 * 60000);
  assert.equal(grant.watch.approvedAt, approvedAt);
});
for (const [reason, change] of Object.entries({
  'PR changed': (f) => (f.deps.lookup = () => () => ({ ...f.pin, head: 'f'.repeat(40) })),
  'chat active': (f) => (f.deps.locate = () => ({ ...f.route, fingerprint: 'changed' })),
  'helper off': (f) => (f.deps.connection = () => 'waiting'),
  'parent ended': (f) => (f.deps.parentAlive = () => false),
  cancelled: (f, r) => f.store.cancel(r.id),
  expired: (f, r) => f.store.update(r.id, 'neon-ready', { expires: 0 }),
  'report changed': (f, r) => f.store.update(r.id, 'neon-ready', { evidence: { findings: [] } }),
}))
  test('no Mac send if ' + reason, async (t) => {
    const f = fixture(t);
    const row = await f.begin();
    change(f, row);
    await assert.rejects(f.send(row));
    assert.deepEqual(f.messages, []);
    assert.deepEqual(f.turns, ['one']);
    assert.equal(existsSync(join(f.root, row.id + '.neon')), false);
  });
test('Stop while queued withdraws the marker before a helper can deliver', async (t) => {
  const f = fixture(t),
    row = await f.begin();
  f.deps.tick = async (id) => f.run('stop', { id });
  const result = await f.send(row);
  assert.match(result.record.status, /cancelled/i);
  assert.ok(!existsSync(join(f.root, row.id + '.neon')));
  assert.equal(f.messages.length, 0);
});
test('no send offer without a current, complete, shareable finding', async (t) => {
  const f = fixture(t);
  f.deps.review = async ({ bind }) => {
    bind('astra');
    return { turn: 'one', report: { findings: [], limitation: 'Static only' } };
  };
  const row = await f.begin();
  assert.equal(row.pending, false);
  assert.equal(row.offer, undefined);
  assert.equal(f.messages.length, 0);
});
test('Mac integration requires explicit selected files, a running link and a matching checkout', async (t) => {
  const f = fixture(t);
  for (const paths of [undefined, [], ['a', 'a']])
    await assert.rejects(f.run('preview', { ...f.input, paths }));
  f.deps.connection = () => 'waiting';
  await assert.rejects(f.preview(), /Antigravity/);
  f.deps.connection = () => 'ready';
  f.deps.checkout = () => {
    throw Error();
  };
  await assert.rejects(f.preview(), /checkout|branch/);
  assert.deepEqual(f.turns, []);
});
test('link uses only an owned manifest, leaves host settings alone and never overwrites edits', async (t) => {
  const f = fixture(t);
  delete f.deps.connection;
  const config = join(f.home, '.gemini/config');
  const file = join(config, 'sidecars/hypher-pilot-neon/sidecar.json');
  mkdirSync(config, { recursive: true });
  const settings = join(config, 'config.json');
  writeFileSync(settings, '{"other":17}');
  assert.equal((await f.run('link')).link, 'missing');
  assert.equal((await f.run('install')).link, 'waiting');
  const manifest = JSON.parse(readFileSync(file));
  assert.equal(manifest.command, process.execPath);
  assert.ok(manifest.args[0].endsWith('/mac/neon-link.mjs'));
  assert.equal(manifest.agent_permissions, undefined);
  assert.equal((await f.run('uninstall')).link, 'missing');
  assert.ok(!existsSync(file));
  assert.equal(readFileSync(settings, 'utf8'), '{"other":17}');
  await f.run('install');
  writeFileSync(file, '{}');
  await assert.rejects(f.run('uninstall'));
  await assert.rejects(f.run('install'));
  assert.equal(readFileSync(file, 'utf8'), '{}');
});
test('install refuses redirected sidecar folders', async (t) => {
  const f = fixture(t);
  const config = join(f.home, '.gemini/config');
  mkdirSync(config, { recursive: true });
  symlinkSync(f.home, join(config, 'sidecars'));
  await assert.rejects(f.run('install'), /Antigravity/);
  assert.equal(existsSync(join(f.home, 'hypher-pilot-neon')), false);
});

function linkFixture(t) {
  const f = fixture(t);
  delete f.deps.connection;
  const config = join(f.home, '.gemini/config');
  const folder = join(config, 'sidecars/hypher-pilot-neon');
  mkdirSync(config, { recursive: true });
  const file = join(folder, 'sidecar.json');
  const settings = join(config, 'config.json');
  const enable = () =>
    writeFileSync(settings, '{"sidecars":{"hypher-pilot-neon":{"enabled":true}},"other":17}');
  const legacy = {
    command: '/opt/homebrew/Cellar/node/22.21.0/bin/node',
    args: ['/Applications/Old Hypher.app/Contents/Resources/prototype/mac/neon-link.mjs', 'serve'],
    display_name: 'Hypher Pilot',
    description: 'Deliver approved review findings to the original local Neon.',
    restart_policy: 'on-failure',
  };
  const seed = (manifest = legacy) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
  };
  return { ...f, folder, file, settings, enable, seed, legacy };
}
test('install resumes after an interruption left just the helper directory', async (t) => {
  const f = linkFixture(t);
  mkdirSync(f.folder, { recursive: true });
  assert.equal((await f.run('link')).link, 'missing');
  assert.equal((await f.run('install')).link, 'waiting');
});
test('a leftover install receipt can be repaired or removed after an interruption', async (t) => {
  const f = linkFixture(t);
  await f.run('install');
  const before = readFileSync(f.file);
  rmSync(f.file);
  assert.equal((await f.run('link')).link, 'stale');
  assert.equal((await f.run('repair')).link, 'waiting');
  assert.deepEqual(readFileSync(f.file), before);
  rmSync(f.file);
  assert.equal((await f.run('uninstall')).link, 'missing');
  assert.equal(existsSync(f.folder), false);
});
test('Finder metadata survives removal and reinstallation without blocking either', async (t) => {
  const f = linkFixture(t);
  await f.run('install');
  const finder = join(f.folder, '.DS_Store');
  writeFileSync(finder, 'leave alone');
  assert.equal((await f.run('uninstall')).link, 'missing');
  assert.equal((await f.run('install')).link, 'waiting');
  assert.equal(readFileSync(finder, 'utf8'), 'leave alone');
});
for (const stage of ['before', 'after'])
  test(
    'repair interrupted ' + stage + ' the manifest swap is recoverable without a missing manifest',
    async (t) => {
      const f = linkFixture(t);
      f.seed();
      const old = readFileSync(f.file);
      const rename = fs.renameSync;
      let interrupted = false;
      const trap = t.mock.method(fs, 'renameSync', (from, to) => {
        if (to !== f.file) return rename(from, to);
        assert.deepEqual(readFileSync(f.file), old);
        if (stage === 'after') rename(from, to);
        interrupted = true;
        throw Error('Interrupted');
      });
      syncBuiltinESMExports();
      try {
        await assert.rejects(f.run('repair'));
      } finally {
        trap.mock.restore();
        syncBuiltinESMExports();
      }
      assert.ok(interrupted);
      assert.equal(existsSync(f.file), true);
      assert.equal((await f.run('link')).link, 'stale');
      assert.equal((await f.run('repair')).link, 'waiting');
      assert.equal(JSON.parse(readFileSync(f.file)).command, process.execPath);
      assert.equal((await f.run('uninstall')).link, 'missing');
    },
  );
test('recovery leaves unexpected files, invalid receipts and redirected files alone', async (t) => {
  const f = linkFixture(t);
  mkdirSync(f.folder, { recursive: true });
  for (const name of ['notes', '.hypher-install', '.DS_Store', 'sidecar.json']) {
    const path = join(f.folder, name);
    if (name === 'notes' || name === '.hypher-install') writeFileSync(path, 'keep');
    else symlinkSync(f.settings, path);
    assert.equal((await f.run('link')).link, 'conflict');
    for (const action of ['repair', 'uninstall', 'install']) await assert.rejects(f.run(action));
    assert.ok(fs.lstatSync(path));
    rmSync(path);
  }
});
for (const action of ['repair', 'uninstall'])
  test('a stale original helper supports explicit ' + action, async (t) => {
    const f = linkFixture(t);
    f.seed();
    assert.equal((await f.run('link')).link, 'stale');
    await assert.rejects(f.run('install'));
    const result = await f.run(action);
    if (action === 'repair') {
      assert.equal(result.link, 'waiting');
      assert.equal(JSON.parse(readFileSync(f.file)).command, process.execPath);
      assert.ok(JSON.parse(readFileSync(f.file)).args[0].endsWith('/mac/neon-link.mjs'));
      await f.run('uninstall');
    }
    assert.equal(existsSync(f.file), false);
  });
test('an edited helper cannot be removed or repaired, even if its label matches', async (t) => {
  const f = linkFixture(t);
  f.seed({ ...f.legacy, agent_permissions: { workspace_uris: ['file:///'] } });
  const original = readFileSync(f.file, 'utf8');
  assert.equal((await f.run('link')).link, 'conflict');
  for (const action of ['repair', 'install', 'uninstall']) await assert.rejects(f.run(action));
  assert.equal(readFileSync(f.file, 'utf8'), original);
});
test('path-only edits to a receipted installation are protected', async (t) => {
  const f = linkFixture(t);
  await f.run('install');
  f.seed();
  assert.equal((await f.run('link')).link, 'conflict');
  await assert.rejects(f.run('repair'));
  await assert.rejects(f.run('uninstall'));
  assert.deepEqual(JSON.parse(readFileSync(f.file)), f.legacy);
});
test('an enabled helper cannot be removed or repaired, and its settings stay intact', async (t) => {
  const f = linkFixture(t);
  await f.run('install');
  f.enable();
  const before = readFileSync(f.settings, 'utf8');
  await assert.rejects(f.run('uninstall'), /Turn off/);
  assert.equal(readFileSync(f.settings, 'utf8'), before);
  assert.ok(existsSync(f.file));
});
test('a live PID with an old heartbeat is not a running helper', async (t) => {
  const f = linkFixture(t);
  await f.run('install');
  f.enable();
  const pulse = join(f.root, 'neon-' + process.pid + '.live');
  writeFileSync(pulse, '');
  assert.equal((await f.run('link')).link, 'ready');
  const old = new Date(Date.now() - 9000);
  utimesSync(pulse, old, old);
  assert.equal((await f.run('link')).link, 'waiting');
});
test('the sidecar requires both the approving app and its bridge to be alive', async (t) => {
  const f = linkFixture(t);
  await f.run('install');
  f.enable();
  const row = { watch: { pilot: true }, sender: { app: process.pid, bridge: process.pid } };
  const active = () => helper.activeSender(f.home, row);
  assert.ok(active());
  for (const key of ['app', 'bridge']) {
    row.sender[key] = 0;
    assert.equal(active(), false);
    row.sender[key] = process.pid;
  }
});
