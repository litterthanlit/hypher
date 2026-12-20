import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
async function setup(t) {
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
    source,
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
    source,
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
    push: ({ active }) => {
      assert.ok(active());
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
  const last = await poll({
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
  assert.equal(last.status, 'checked');
  assert.equal(last.repair.session, session);
  assert.equal(last.recheck.issues[0].state, 'fixed');
  assert.equal(JSON.stringify(last).includes('const palette'), false);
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
    push: () => {
      throw Error('private details');
    },
  });
  assert.equal(result.status, 'paused');
  assert.equal(result.repair.state, 'unconfirmed');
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
