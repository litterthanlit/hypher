import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.mjs';
import { start } from './review.mjs';
import { poll } from './watch.mjs';
import { repairOnce, loadCheck } from './auto.mjs';

const path = 'lib/palette.ts';
const pin = {
  repo: 'demo/app',
  number: 42,
  base: 'a'.repeat(40),
  head: 'b'.repeat(40),
  baseBranch: 'main',
  headBranch: 'change',
};
const head = 'c'.repeat(40);
const session = 'a2991a61-733a-45b4-9ed1-ee410076953e';
const source = {
  ancestor: pin.base,
  files: [{ path, before: null, after: 'const palette = "wrong";\n' }],
};
const edit = { path, before: '"wrong"', after: '"right"' };

test('incomplete and ambiguous CLI grants fail before resolving a PR or contacting a model', (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-grant-test-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
  const scope = ['--file', path, '--neon-fix', path];
  const check = ['--check', '/outside/check.mjs'];
  for (const flags of [
    [...scope, ...check],
    ['--watch', ...scope],
    ['--watch', ...check],
    ['--watch', '--file', 'other.ts', '--neon-fix', path, ...check],
    ['--watch', ...scope, ...check, ...check],
    ['--watch', ...scope, ...check, '--neon-fix', path],
  ]) {
    const r = spawnSync(
      process.execPath,
      [cli, 'start', '--pr', 'https://github.com/demo/app/pull/42', ...flags],
      {
        env: { HOME: home, PATH: '' },
        encoding: 'utf8',
        input: 'repair\n',
        timeout: 5000,
      },
    );
    assert.equal(r.status, 1);
    assert.match(r.stderr, /repair needs|repeated review option/);
    assert.equal(r.stdout, '');
  }
});
const report = {
  findings: [
    {
      requirement: 1,
      file: 1,
      side: 'after',
      line: 1,
      severity: 'important',
      behavior: 'Wrong color',
      reproduce: 'Choose the color',
    },
  ],
  limitation: 'Static only',
};
async function setup(t, fixture = source) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-one-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = openStore(dir);
  const checkPath = join(dir, 'check.mjs');
  writeFileSync(
    checkPath,
    `import fs from 'node:fs';console.log(fs.readFileSync(0,'utf8').includes('"right"')?'PASS':'FAIL')`,
    { mode: 0o600 },
  );
  const check = loadCheck(checkPath);
  const calls = [];
  let current = pin;
  const inspect = () => current;
  const ci = (p) => ({ head: p.head, state: 'unknown' });
  const row = await start({
    pin,
    source: fixture,
    brief: {
      request: 'Choose correct color',
      constraints: 'keep other colors',
      implementer: 'Neon',
    },
    store,
    inspect,
    ci,
    watch: { model: 'demo', repair: { path, checkSha256: check.digest } },
    review: async ({ bind }) => {
      bind('thread');
      return { turn: 'one', report };
    },
  });
  assert.equal(row.status, 'repair-ready');
  return {
    store,
    source: fixture,
    row,
    check,
    inspect,
    ci,
    calls,
    propose: async ({ files, findings }) => {
      calls.push('neon');
      assert.deepEqual(files, [{ path, after: source.files[0].after }]);
      assert.equal(findings[0].id, 'F1');
      return { session, edits: [edit] };
    },
    build: ({ changes }) => {
      calls.push('build');
      assert.equal(changes[0].after, 'const palette = "right";\n');
      return { head };
    },
    push: ({ active, beforePush }) => {
      assert.ok(active());
      beforePush?.();
      calls.push('push');
      current = { ...pin, head };
    },
    advance: () => {
      current = { ...pin, head: 'd'.repeat(40) };
    },
  };
}

test('spend one grant, verify the proposed change, push once and recheck in the original reviewer', async (t) => {
  const d = await setup(t);
  assert.ok(d.row.actions.includes('one guarded push'));
  assert.equal((await poll({ store: d.store, id: d.row.id })).status, 'repair-ready');
  const [r] = await Promise.all([repairOnce(d), repairOnce(d).catch(() => {})]);
  assert.equal(r.status, 'waiting');
  assert.equal(r.repair.head, head);
  assert.deepEqual(d.calls, ['neon', 'build', 'push']);
  assert.throws(() => d.store.update(d.row.id, 'repair-ready', { status: 'repairing' }));
  await assert.rejects(repairOnce({ ...d, row: r }));
  const fixed = await poll({
    ...d,
    id: r.id,
    prepare: () => ({ files: [{ path, before: null, after: 'const palette = "right";\n' }] }),
    recheck: async ({ bind }) => {
      bind('thread');
      return {
        turn: 'two',
        report: {
          issues: [{ id: 'F1', state: 'fixed', file: 1, line: 1, reason: 'Correct color' }],
          limitation: 'Static only',
        },
      };
    },
  });
  assert.equal(fixed.status, 'awaiting-ci');
  const last = await poll({ ...d, id: r.id, ci: (p) => ({ head: p.head, state: 'failed' }) });
  assert.equal(last.status, 'checked');
  assert.equal(last.candidateCI.state, 'failed');
  assert.equal(last.repair.session, session);
  assert.equal(last.recheck.issues[0].state, 'fixed');
  const { diff, ...repair } = last.repair;
  assert.equal(diff, exact);
  assert.equal(JSON.stringify({ ...last, repair }).includes('const palette'), false);
});

const exact = [
  '--- a/lib/palette.ts',
  '+++ b/lib/palette.ts',
  '@@ -1,1 +1,1 @@',
  '- "const palette = \\"wrong\\";\\n"',
  '+ "const palette = \\"right\\";\\n"',
].join('\n');

test('an automatic push shows and saves the exact change before anything is sent', async (t) => {
  const d = await setup(t);
  let shown = '';
  const result = await repairOnce({
    ...d,
    progress: (line) => (shown += line + '\n'),
    push: (args) => {
      args.beforePush();
      assert.ok(shown.includes(exact));
      assert.equal(d.store.get(d.row.id).repair.diff, exact);
      d.push({ ...args, beforePush: undefined });
    },
  });
  assert.equal(result.status, 'waiting');
  assert.equal(result.repair.diff, exact);
});

test('a change that cannot be saved is never pushed', async (t) => {
  const d = await setup(t);
  const store = {
    ...d.store,
    update(id, status, patch) {
      if (patch.repair?.diff) throw Error('disk full');
      return d.store.update(id, status, patch);
    },
  };
  const result = await repairOnce({ ...d, store });
  assert.equal(result.status, 'paused');
  assert.match(result.reason, /No push/);
  assert.equal(result.repair.diff, undefined);
  assert.deepEqual(d.calls, ['neon', 'build']);
});

test('the terminal shows the saved change and what the recheck did not cover', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-show-test-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const store = openStore(join(home, '.hypher', 'reviews'));
  const d = await setup(t);
  const pushed = await repairOnce(d);
  const { id } = store.create({
    ...pushed,
    candidate: { ...pin, head },
    recheck: {
      issues: [
        { id: 'F1', kind: 'source', state: 'fixed', path, line: 1, reason: 'Correct color' },
      ],
      limitation: 'Static only',
    },
  });
  store.update(id, 'requested', { status: 'awaiting-ci' });
  const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [cli, 'cancel', id], {
    env: { HOME: home, PATH: '' },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /F1 · fixed/);
  assert.ok(r.stdout.includes(head) && r.stdout.includes(exact));
  assert.match(r.stdout, /original findings only\. It did not look for new problems/);
});
test('a different push cannot take the reserved recheck', async (t) => {
  const d = await setup(t);
  await repairOnce(d);
  d.advance();
  let attempted = false;
  const result = await poll({
    ...d,
    id: d.row.id,
    prepare: () => {
      attempted = true;
    },
  });
  assert.equal(result.status, 'paused');
  assert.equal(attempted, false);
});
for (const [label, overrides] of [
  ['wrong file', { path: 'other.ts' }],
  ['absent anchor', { before: 'n/a' }],
  ['repeat anchor', { before: 't' }],
  ['failed check', { after: '"still wrong"' }],
  ['over budget', { after: 'a\n'.repeat(30) }],
  ['unsafe output', { after: 'a\x00b' }],
  ['possible secret', { after: '"right" // ghp_' + 'a'.repeat(30) }],
])
  test('no Git write for ' + label, async (t) => {
    const d = await setup(t);
    const result = await repairOnce({
      ...d,
      propose: async () => ({ session, edits: [{ ...edit, ...overrides }] }),
    });
    assert.equal(result.status, 'paused');
    assert.deepEqual(d.calls, []);
  });
test('stale pin at dispatch or after proposal stops the push', async (t) => {
  for (const before of [true, false]) {
    const d = await setup(t);
    if (before) d.advance();
    const result = await repairOnce({
      ...d,
      propose: async (args) => {
        d.advance();
        return d.propose(args);
      },
    });
    assert.equal(result.status, 'paused');
    assert.deepEqual(d.calls, before ? [] : ['neon']);
  }
});
test('cancellation while Neon is working is final', async (t) => {
  const d = await setup(t);
  const result = await repairOnce({
    ...d,
    propose: async (args) => {
      d.store.cancel(d.row.id);
      return d.propose(args);
    },
  });
  assert.equal(result.status, 'cancelled');
  assert.deepEqual(d.calls, ['neon']);
});
test('an uncertain send cannot be retried', async (t) => {
  const d = await setup(t);
  const result = await repairOnce({
    ...d,
    push: ({ beforePush }) => {
      beforePush?.();
      throw Error('private details');
    },
  });
  assert.equal(result.status, 'paused');
  assert.equal(result.repair.state, 'unconfirmed');
  assert.equal(result.repair.diff, exact);
  assert.doesNotMatch(JSON.stringify(result), /private details/);
  await assert.rejects(repairOnce(d));
});

test('a checkout cannot supply the check, even via an external symlink', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-check-test-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const checkout = mkdtempSync(join(dir, 'repo-'));
  const path = join(checkout, 'untrusted.mjs');
  writeFileSync(path, 'throw Error()', { mode: 0o600 });
  const alias = join(dir, 'alias.mjs');
  symlinkSync(path, alias);
  for (const file of [path, alias]) assert.throws(() => loadCheck(file, checkout), /outside/);
});

test('the frozen checker must fail before dispatch and must give an unambiguous verdict', async (t) => {
  for (const answer of ['PASS', 'ERROR', 'FAIL\nPASS']) {
    const d = await setup(t);
    writeFileSync(d.check.file, 'console.log(' + JSON.stringify(answer) + ')');
    assert.equal(d.check.run('unchanged'), 'FAIL');
    const updated = loadCheck(d.check.file);
    await assert.rejects(repairOnce({ ...d, check: updated }));
    if (answer !== 'PASS') assert.throws(() => updated.run('unchanged'));
    const result = await repairOnce({ ...d, check: { ...d.check, run: () => answer } });
    assert.equal(result.status, 'paused');
    assert.deepEqual(d.calls, []);
  }
});

test('a symlink cannot disguise a non-module checker', (t) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-extension-')));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const file = join(d, 'check.js'),
    link = join(d, 'alias.mjs');
  writeFileSync(file, 'throw Error()', { mode: 0o600 });
  symlinkSync(file, link);
  assert.throws(() => loadCheck(link), /trusted/);
});

test('a publisher refusal before dispatch is a confirmed no-push', async (t) => {
  const d = await setup(t);
  const result = await repairOnce({
    ...d,
    push: () => {
      throw Error('refused');
    },
  });
  assert.equal(result.status, 'paused');
  assert.match(result.reason, /no push/i);
  assert.notEqual(result.repair.state, 'unconfirmed');
});

const other = { path, before: 'Monday', after: 'Friday' };
const extended = 'const palette = "wrong";\n' + '\n'.repeat(16) + 'const label = "Monday";\n';
async function wide(t, edits, answer, original = extended) {
  const d = await setup(t, { ...source, files: [{ path, before: null, after: original }] });
  const input = new PassThrough(),
    output = new PassThrough();
  let display = '';
  input.isTTY = output.isTTY = !!answer;
  output.on('data', (chunk) => {
    display += chunk;
    const phrase = display.match(/approve [0-9a-f]{12}/)?.[0];
    if (phrase && !input.writableEnded) setImmediate(() => input.end(answer(phrase, d) + '\n'));
  });
  if (!answer) input.end('approve anything\n');
  let candidate;
  const result = await repairOnce({
    ...d,
    input,
    output,
    propose: async () => ({ session, edits }),
    build: ({ changes }) => {
      d.calls.push('build');
      candidate = changes[0];
      return { head };
    },
  });
  return { result, display, candidate, calls: d.calls };
}

for (const [name, control] of [
  ['NEL', '\u0085'],
  ['CSI', '\u009b'],
])
  test('reject a checker-passing single-line edit containing C1 ' + name, async (t) => {
    const { result, calls } = await wide(t, [{ ...edit, after: '"right" // ' + control }]);
    assert.deepEqual(calls, []);
    assert.equal(result.status, 'paused');
    assert.match(result.reason, /unsafe/);
  });

for (const [label, edits] of [
  ['a separate edit 17 lines from a finding', [edit, other]],
  [
    'a multiline replacement starting on the cited line',
    [
      {
        ...edit,
        before: extended,
        after: extended.replace('wrong', 'right').replace('Monday', 'Friday'),
      },
    ],
  ],
  ['a single-line expansion over 256 bytes', [{ ...edit, after: '"right" // ' + 'ø'.repeat(124) }]],
  ['a newline inserted into one line', [{ ...edit, after: '"right"\n' }]],
  ['a replacement wholly on an uncited line', [{ ...other, after: '"right"' }]],
])
  test('without an interactive terminal pause before Git for ' + label, async (t) => {
    const { result, calls, display } = await wide(t, edits);
    assert.equal(result.status, 'paused');
    assert.match(result.reason, /approval/i);
    assert.deepEqual(calls, []);
    assert.equal(display, '');
  });

test('automatically accept just the 256-byte boundary on the cited line and require approval beyond', async (t) => {
  const exact = { ...edit, after: '"right"'.padEnd(256 - Buffer.byteLength(edit.before)) };
  const a = await wide(t, [exact]),
    b = await wide(t, [{ ...exact, after: exact.after + ' ' }]);
  assert.deepEqual(a.calls, ['build', 'push']);
  assert.deepEqual(b.calls, []);
});

test('an exact approval shows both changes and binds the actual before and after contents', async (t) => {
  const { result, calls, candidate, display } = await wide(t, [edit, other], (phrase) => phrase);
  assert.match(display, /lib\/palette\.ts/);
  for (const word of ['wrong', 'right', 'Monday', 'Friday']) assert.ok(display.includes(word));
  assert.match(display, /@@ -18/);
  assert.equal(result.status, 'waiting');
  assert.deepEqual(calls, ['build', 'push']);
  const digest = createHash('sha256')
    .update(JSON.stringify([result.id, pin, path, candidate.before, candidate.after]))
    .digest('hex');
  assert.equal(result.repair.approvedDiff, digest);
  assert.ok(display.includes('approve ' + digest.slice(0, 12)));
  assert.equal(candidate.after, extended.replace('wrong', 'right').replace('Monday', 'Friday'));
  const { diff, ...repair } = result.repair;
  assert.ok(diff.includes('Friday') && display.includes('\n' + diff + '\n'));
  assert.ok(!JSON.stringify({ ...result, repair }).includes('Friday'));
});
for (const [label, answer] of [
  ['generic yes', () => 'yes'],
  ['wrong digest', (token) => token.slice(0, -1) + (token.endsWith('0') ? '1' : '0')],
  [
    'PR moved while waiting',
    (token, d) => {
      d.advance();
      return token;
    },
  ],
  [
    'cancellation while waiting',
    (token, d) => {
      d.store.cancel(d.row.id);
      return token;
    },
  ],
])
  test('no Git operation after ' + label, async (t) => {
    const { result, calls, display } = await wide(t, [edit, other], answer);
    assert.ok(display.includes('Friday'));
    assert.deepEqual(calls, []);
    assert.ok(['cancelled', 'paused'].includes(result.status));
    assert.ok(!JSON.stringify(result).includes('Friday'));
  });

test('show the entire affected line range with escaped terminal text, CRLF and no final newline', async (t) => {
  const original = 'const palette = "wrong";\r\nconst label = "Monday";';
  const replacement = original.replace('wrong', 'right').replace('Monday', 'a\u202eb');
  const { display, calls } = await wide(
    t,
    [{ path, before: original, after: replacement }],
    () => 'no',
    original,
  );
  assert.ok(display.includes('\\u202e'));
  assert.ok(!display.includes('\u202e'));
  assert.ok(display.includes('\\r'));
  assert.ok(display.includes('Monday'));
  assert.deepEqual(calls, []);
});
