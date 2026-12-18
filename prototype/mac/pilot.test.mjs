import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mkdtempSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pilot } from './pilot.mjs';

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-pilot-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const pin = {
    repo: 'demo/app',
    number: 1,
    base: 'a'.repeat(40),
    head: 'b'.repeat(40),
    baseBranch: 'main',
    headBranch: 'change',
  };
  const source = {
    ancestor: pin.base,
    files: [{ path: 'app.js', before: null, after: 'private source material\n' }],
  };
  const input = {
    url: 'https://github.com/demo/app/pull/1',
    request: 'Support checkout',
    constraints: 'Keep guests',
    implementer: 'Neon',
    watching: false,
  };
  const events = [];
  const calls = [];
  const deps = {
    home,
    emit: (e) => events.push(e),
    select: async () => ({ pin, source, inspect: () => pin }),
    review: async ({ id, bind }) => {
      calls.push(id);
      bind('dedicated');
      return { findings: [], limitation: 'Static review only.' };
    },
  };
  const send = (action, fields = {}) => pilot({ action, ...fields }, deps);
  const prepare = async () => ({ ...input, token: (await send('preview', input)).preview.token });
  return { home, pin, source, input, events, calls, deps, send, prepare };
}

test('preview contains paths but no source. Only identical consent dispatches', async (t) => {
  const { send, input, prepare, pin, calls, events, source } = fixture(t);
  const accepted = await prepare();
  const { preview } = await send('preview', input);
  assert.match(preview.text, /app.js/);
  assert.ok(preview.text.includes(pin.head) && preview.text.includes(pin.base));
  assert.doesNotMatch(preview.text, /private source/);
  for (const changed of [
    { token: '' },
    { implementer: 'Someone else' },
    { constraints: 'none' },
    { request: 'different' },
    { watching: true },
  ]) {
    await assert.rejects(send('start', { ...accepted, ...changed }));
  }
  pin.head = 'c'.repeat(40);
  await assert.rejects(send('start', accepted));
  pin.head = 'b'.repeat(40);
  assert.deepEqual(calls, []);
  const { record } = await send('start', accepted);
  assert.deepEqual(calls, [record.id]);
  assert.equal(events[0].record.id, record.id);
  assert.equal(events[0].record.pending, true);
  assert.equal(record.pending, false);
  assert.equal(record.notice, 'result');
  assert.ok(!JSON.stringify({ events, record }).includes(source.files[0].after.trim()));
  assert.match((await send('history')).records[0].status, /unknown|unverified|historical/i);
});
test('stop wins against a late reviewer and a pending record cannot be deleted', async (t) => {
  const { deps, send, prepare } = fixture(t);
  deps.review = async ({ bind, id }) => {
    bind('dedicated');
    await assert.rejects(send('remove', { id }));
    assert.equal((await send('stop', { id })).record.pending, false);
    return { findings: [], limitation: 'Late response' };
  };
  const { record } = await send('start', await prepare());
  assert.match(record.status, /stopped|cancel/i);
  assert.doesNotMatch(record.detail, /Late response/);
});
test('offline removal touches only a selected pilot record. No settings, sessions or CLI records', async (t) => {
  const { home, send, prepare } = fixture(t);
  const { record } = await send('start', await prepare());
  const { id } = (await send('start', await prepare())).record;
  const others = [
    '.codex/config.toml',
    '.codex/sessions/other',
    '.config/gh/hosts.yml',
    '.hypher/reviews/' + record.id + '.json',
    '.hypher/pilot-reviews/notes.txt',
  ];
  for (const file of others) {
    mkdirSync(join(home, file, '..'), { recursive: true });
    writeFileSync(join(home, file), 'untouched');
  }
  await assert.rejects(send('remove', { id: '../reviews/' + record.id }));
  await send('remove', { id: record.id });
  assert.deepEqual(
    (await send('history')).records.map((r) => r.id),
    [id],
  );
  await send('remove', { id });
  assert.deepEqual((await send('history')).records, []);
  for (const file of others) assert.equal(readFileSync(join(home, file), 'utf8'), 'untouched');
  const link = join(home, '.hypher/pilot-reviews/' + id + '.json');
  symlinkSync(join(home, others[0]), link);
  await assert.rejects(send('remove', { id }));
  assert.ok(existsSync(link));
});
test('invalid inputs never start a repair or use an invalid brief', async (t) => {
  const { input, send, calls } = fixture(t);
  await assert.rejects(send('repair', input));
  await assert.rejects(send('preview', { ...input, request: 'a\nb' }));
  assert.deepEqual(calls, []);
});
test('a closing parent cannot start a second turn or submit a late result', async (t) => {
  const { deps, send, prepare, calls } = fixture(t);
  deps.parentAlive = () => false;
  await assert.rejects(send('start', await prepare()));
  assert.equal(calls.length, 0);
  let alive = true;
  deps.parentAlive = () => alive;
  deps.review = async ({ bind, active }) => {
    bind('dedicated');
    alive = false;
    assert.equal(active(), false);
    return { findings: [], limitation: 'Late response' };
  };
  const { record } = await send('start', await prepare());
  assert.match(record.status, /cancel/i);
  assert.doesNotMatch(record.detail, /Late response/);
});

test('watch binds the displayed model and stops on a clean initial assessment', async (t) => {
  const { input, send, deps, events } = fixture(t);
  let model = 'chosen';
  input.watching = true;
  const select = deps.select;
  deps.select = async () => ({ ...(await select()), options: { model } });
  const { preview } = await send('preview', input);
  assert.match(preview.text, /chosen/);
  model = 'replacement';
  await assert.rejects(send('start', { ...input, token: preview.token }));
  model = 'chosen';
  deps.ci = (pin) => ({ head: pin.head, state: 'failed', failed: 2 });
  deps.review = async ({ bind }) => {
    bind('dedicated');
    return { turn: 'one', report: { findings: [], limitation: 'No runtime test.' } };
  };
  const { record } = await send('start', { ...input, token: preview.token });
  assert.equal(record.notice, 'result');
  assert.match(record.detail, /checks · failed.*2 failed/);
  assert.equal(events.filter((e) => e.record.notice).length, 0);
});
