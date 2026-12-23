import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pilot } from './pilot.mjs';
import { reviewRoot } from './asks.mjs';
import { openStore } from '../pr-review/store.mjs';
import { deliver } from '../pr-review/original-neon.mjs';
import { poll } from '../pr-review/watch.mjs';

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
