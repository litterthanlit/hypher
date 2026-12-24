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

test('a clean watch stays open until GitHub finishes, then alerts once', async (t) => {
  const { pin, input, send, deps, events } = fixture(t);
  const { poll } = await import('../pr-review/watch.mjs');
  input.watching = true;
  const select = deps.select;
  deps.select = async () => ({ ...(await select()), options: { model: 'chosen' } });
  const looks = ['pending', 'pending', 'failed'];
  deps.ci = (pin) => {
    const state = looks.shift();
    return { head: pin.head, state, failed: Number(state === 'failed'), finished: false };
  };
  deps.review = async ({ bind }) => {
    bind('dedicated');
    return { turn: 'one', report: { findings: [], limitation: 'No runtime test.' } };
  };
  deps.follow = async (store, row) => {
    const tick = () => poll({ store, id: row.id, inspect: () => pin, ci: deps.ci });
    assert.equal((await tick()).status, 'awaiting-ci');
    return tick();
  };
  const { preview } = await send('preview', input);
  const { record } = await send('start', { ...input, token: preview.token });
  assert.match(record.status, /No findings in scope.*GitHub check failed/);
  assert.equal(record.pending, false);
  assert.equal(record.notice, 'result');
  const waiting = events.filter((e) => /checks pending/.test(e.record.status));
  assert.ok(waiting.length && waiting.every((e) => e.record.pending));
  assert.ok(events.every((e) => e.record.notice === null));
});

test('losing GitHub during a watch shows a retry and asks for the fix only once', async (t) => {
  const { input, send, deps, events } = fixture(t);
  input.watching = true;
  const select = deps.select;
  deps.select = async () => ({ ...(await select()), options: { model: 'chosen' } });
  findingOnFirstTurn(deps);
  deps.follow = (store, row) => {
    for (const patch of [
      { revision: 'unknown', reason: 'Could not verify this PR.' },
      { revision: 'current', reason: undefined },
    ])
      store.update(row.id, 'waiting', patch);
    return store.cancel(row.id);
  };
  const { preview } = await send('preview', input);
  await send('start', { ...input, token: preview.token });
  const waiting = events.map((e) => e.record).filter((r) => /manual fix/.test(r.status));
  assert.deepEqual(
    waiting.map((r) => [/unreachable/.test(r.status), r.notice, !!r.findingsText]),
    [
      [false, 'decision', true],
      [true, null, false],
      [false, null, true],
    ],
  );
});

test('Check PR reads the GitHub checks again instead of repeating the saved sample', async (t) => {
  const { input, send, deps } = fixture(t);
  input.watching = true;
  const select = deps.select;
  deps.select = async () => ({ ...(await select()), options: { model: 'chosen' } });
  findingOnFirstTurn(deps);
  deps.follow = (store, row) => store.update(row.id, 'waiting', { status: 'paused' });
  const { preview } = await send('preview', input);
  const { record } = await send('start', { ...input, token: preview.token });
  assert.match(record.status, /checks unknown/);
  // No real GitHub lookup. The revision stays unverified.
  const path = process.env.PATH;
  t.after(() => (process.env.PATH = path));
  process.env.PATH = '';
  deps.ci = (pin) => ({ head: pin.head, state: 'failed', failed: 1 });
  assert.match((await send('refresh', { id: record.id })).record.status, /GitHub check failed/);
});

test('stop reconciles a result committed before the final event reached the menu', async (t) => {
  const { send, prepare } = fixture(t);
  const { record } = await send('start', await prepare());
  const stopped = await send('stop', { id: record.id });
  assert.equal(stopped.record.pending, false);
  assert.match(stopped.record.status, /No findings/);
  assert.match(stopped.record.status, /unverified/i);
});

function findingOnFirstTurn(deps) {
  deps.ci = (pin) => ({ head: pin.head, state: 'unknown' });
  deps.review = async ({ bind }) => {
    bind('dedicated');
    return {
      turn: 'one',
      report: {
        findings: [
          {
            requirement: 1,
            file: 1,
            side: 'after',
            line: 1,
            severity: 'important',
            behavior: 'No checkout',
            reproduce: 'Try a guest',
          },
        ],
        limitation: 'No runtime test.',
      },
    };
  };
}

test('Stop can still cancel a watch during the last GitHub lookup before waiting', async (t) => {
  const { input, send, deps, events } = fixture(t);
  input.watching = true;
  const select = deps.select;
  let cancelled;
  deps.select = async () => {
    const chosen = await select();
    return {
      ...chosen,
      options: { model: 'chosen' },
      inspect() {
        if (
          events.some((e) => e.record.owner === 'Codex' && e.record.status.includes('progress'))
        ) {
          cancelled = send('stop', { id: events[0].record.id });
          return { ...chosen.pin, head: 'd'.repeat(40) };
        }
        return chosen.pin;
      },
    };
  };
  findingOnFirstTurn(deps);
  const { preview } = await send('preview', input);
  const { record } = await send('start', { ...input, token: preview.token });
  const stopped = await cancelled;
  assert.match(stopped.record.status, /cancel/i);
  assert.match(record.status, /cancel/i);
});

test('bad history entries do not hide or block deleting a healthy record', async (t) => {
  const { home, send, prepare } = fixture(t);
  const { record } = await send('start', await prepare());
  const file = join(home, '.hypher', 'pilot-reviews', 'a'.repeat(32) + '.json');
  writeFileSync(file, 'broken');
  const history = await send('history');
  assert.equal(history.unreadable, 1);
  assert.deepEqual(
    history.records.map((r) => r.id),
    [record.id],
  );
  await send('remove', { id: record.id });
  assert.equal(readFileSync(file, 'utf8'), 'broken');
  await assert.rejects(send('remove', { id: 'a'.repeat(32) }));
});

test('a failed recheck cannot pass the original stale label to the new revision', async (t) => {
  const { deps, pin, send, prepare, input } = fixture(t);
  const { poll } = await import('../pr-review/watch.mjs');
  input.watching = true;
  const select = deps.select;
  deps.select = async () => ({ ...(await select()), options: { model: 'chosen' } });
  findingOnFirstTurn(deps);
  deps.follow = (store, row) =>
    poll({
      store,
      id: row.id,
      inspect: () => ({ ...pin, head: 'e'.repeat(40) }),
      prepare: () => {
        throw Error('fetch failed');
      },
    });
  const { record } = await send('start', await prepare());
  assert.equal(record.head, 'e'.repeat(40));
  assert.match(record.status, /unverified/i);
  assert.doesNotMatch(record.status, /stale/i);
  assert.match(record.detail, /historical/);
  assert.equal(record.notice, 'blocked');
});

test('multi-page approvals name complete coverage without copying source into history', async (t) => {
  const { source, send, prepare, calls, input } = fixture(t);
  source.files[0].after = 'private source material\n'.repeat(3100);
  const { preview } = await send('preview', input);
  assert.match(preview.disclosure, /Full before and after text/);
  assert.match(preview.disclosure, /3 pages/);
  assert.doesNotMatch(preview.text, /private source material/);
  const { record } = await send('start', await prepare());
  assert.equal(calls.length, 1);
  assert.match(record.detail, /Full before and after text.*3 pages/);
  assert.doesNotMatch(record.detail, /private source material/);
});

test('oversized versions still disclose omissions before and after approval', async (t) => {
  const { source, send, prepare, input } = fixture(t);
  const tail = 'private source material\n'.repeat(5000);
  source.files[0] = {
    path: 'app.js',
    before: 'old\n' + tail,
    after: 'new\n' + tail,
    changed: { before: [[1, 1]], after: [[1, 1]] },
  };
  const { preview } = await send('preview', input);
  const { record } = await send('start', await prepare());
  for (const summary of [preview.disclosure, record.detail]) {
    assert.match(summary, /changed lines.*context.*excluded.*1 page/i);
    assert.doesNotMatch(summary, /private source/);
  }
});

test('approval shows a fixed disclosure, current recheck estimate and binds exact page content', async (t) => {
  const { input, source, deps, send, calls } = fixture(t);
  const old = 'Original text.\n'.repeat(3500);
  source.files = [
    {
      path: 'changed.md',
      before: old,
      after: 'Edited text.\n' + old.slice(15),
      changed: { before: [[1, 1]], after: [[1, 1]] },
    },
    ...Array.from({ length: 31 }, (_, i) => ({
      path: 'file' + i + '.txt',
      before: null,
      after: 'added',
    })),
  ];
  input.watching = true;
  const choose = deps.select;
  deps.select = async () => ({ ...(await choose()), options: { model: 'chosen' } });
  const { preview } = await send('preview', input);
  assert.match(preview.disclosure, /OpenAI.*plan/i);
  assert.match(preview.disclosure, /Full before and after text.*5 pages.*bytes/);
  assert.match(preview.disclosure, /recheck.*full.*3 pages.*bytes/i);
  assert.match(preview.disclosure, /6 .*32,000/);
  assert.doesNotMatch(preview.disclosure, /changed.md|Edited text/);
  assert.ok(preview.text.includes('file30.txt'));
  const file = source.files[0];
  for (const side of ['before', 'after'])
    file[side] = file[side].slice(0, -15) + 'Distant text!.\n';
  await assert.rejects(send('start', { ...input, token: preview.token }), /changed/);
  for (const side of ['before', 'after'])
    file[side] = file[side].slice(0, -15) + 'Original text.\n';
  source.files[0].after = source.files[0].after.replace('Edited', 'Alterd');
  await assert.rejects(send('start', { ...input, token: preview.token }), /changed/);
  assert.equal(calls.length, 0);
});

test('a completed recheck carries the actual second scope separately from the original', async (t) => {
  const { input, deps, pin, send, prepare, events } = fixture(t);
  const { poll } = await import('../pr-review/watch.mjs');
  input.watching = true;
  const choose = deps.select;
  deps.select = async () => ({ ...(await choose()), options: { model: 'chosen' } });
  findingOnFirstTurn(deps);
  deps.follow = (store, row) =>
    poll({
      store,
      id: row.id,
      inspect: () => ({ ...pin, head: 'e'.repeat(40) }),
      prepare: () => ({
        files: [{ path: 'app.js', before: null, after: 'Support for guests\n'.repeat(2000) }],
      }),
      ci: deps.ci,
      recheck: async ({ bind, record }) => {
        bind(record.reviewer.thread);
        return {
          turn: 'two',
          report: {
            issues: [
              { id: 'F1', state: 'fixed', file: 1, line: 1, reason: 'Guests are supported.' },
            ],
            limitation: 'Static review only.',
          },
        };
      },
    });
  const { record } = await send('start', await prepare());
  assert.match(record.detail, /Recheck scope.*current.*2 pages.*bytes/i);
  assert.match(record.detail, /Recheck F1: fixed/);
  const waiting = events.find((e) => e.record.notice === 'decision').record;
  assert.ok(Number.isSafeInteger(waiting.copyUntil) && waiting.copyUntil > Date.now());
  assert.equal(record.copyUntil, null);
  assert.match(waiting.findingsText, /F1.*important/);
  assert.ok(waiting.findingsText.includes(pin.head));
  assert.doesNotMatch(waiting.findingsText, /private source|Neon|Keep guests|dedicated/);
  for (const event of events)
    if (event.record !== waiting) assert.equal(event.record.findingsText, null);
  assert.equal(record.findingsText, null);
});

test('the builder can copy an assessed finding but offline history has no verified revision', async (t) => {
  const { deps, send, prepare } = fixture(t);
  findingOnFirstTurn(deps);
  const review = deps.review;
  deps.review = async (args) => (await review(args)).report;
  const { record } = await send('start', await prepare());
  assert.match(record.findingsText, /app.js:1 \(after\)/);
  assert.match(record.findingsText, /Try a guest/);
  assert.equal(record.copyUntil, null);
  assert.equal((await send('history')).records[0].findingsText, null);
});

test('manual review needs the goal alone and binds the default values before approval', async (t) => {
  const { input, send, calls } = fixture(t);
  const draft = { ...input, request: 'Keep shipping free', constraints: '   ', implementer: '' };
  const { preview } = await send('preview', draft);
  assert.match(preview.text, /Constraints · none/);
  assert.match(preview.text, /Manual handoff · Unspecified/);
  await assert.rejects(send('preview', { ...draft, request: '   ' }));
  await assert.rejects(
    send('start', { ...draft, token: preview.token, constraints: 'Change only tests' }),
  );
  assert.deepEqual(calls, []);
  const { record } = await send('start', { ...draft, token: preview.token });
  assert.deepEqual(calls, [record.id]);
});
