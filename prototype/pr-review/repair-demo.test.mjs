import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareDemo } from './repair-demo.mjs';

async function setup(t, options) {
  const demo = await prepareDemo(options);
  t.after(demo.dispose);
  return demo;
}

test('one approved change rechecks both issues on the new commit and leaves one open', async (t) => {
  const demo = await setup(t);
  const { scope, confirmation, preview } = demo;
  for (const key of [
    'repo',
    'head',
    'path',
    'issue',
    'implementer',
    'reviewer',
    'check',
    'headBranch',
  ])
    assert.ok(preview.includes(scope[key]));
  assert.match(preview, /offline/i);
  assert.match(preview, /1 edit/);
  assert.match(preview, /1 update/);
  assert.match(preview, /1 recheck/);
  assert.ok(preview.includes(new Date(scope.expires).toISOString()));
  const result = await demo.decide(confirmation);
  assert.equal(result.status, 'checked');
  assert.equal(result.pin.head, scope.head);
  assert.notEqual(result.candidate.head, scope.head);
  assert.equal(result.candidate.head, demo.inspect().head);
  assert.equal(result.candidate.base, scope.base);
  assert.equal(result.receipt, false);
  assert.deepEqual(
    result.recheck.issues.map((i) => [i.id, i.state]),
    [
      ['F1', 'fixed'],
      ['F2', 'open'],
    ],
  );
  assert.equal(result.owner, 'builder');
  await assert.rejects(demo.decide(confirmation));
  assert.equal(demo.inspect().head, result.candidate.head);
});
test('declining spends no edit and a later yes cannot undo the decision', async (t) => {
  let edits = 0;
  const demo = await setup(t, {
    edit: () => {
      edits++;
    },
  });
  const r = await demo.decide('yes, the agent approves');
  assert.equal(r.status, 'cancelled');
  await assert.rejects(demo.decide(demo.confirmation));
  assert.equal(edits, 0);
  assert.equal(demo.inspect().head, demo.scope.head);
});
test('a concurrent or repeated request gets no second edit or recheck', async (t) => {
  let edits = 0;
  const demo = await setup(t, {
    edit: async () => {
      edits++;
      return { path: 'content/checkout.json', guest: true };
    },
  });
  const answers = await Promise.allSettled([
    demo.decide(demo.confirmation),
    demo.decide(demo.confirmation),
  ]);
  assert.equal(
    answers.filter((x) => x.status === 'fulfilled' && x.value.status === 'checked').length,
    1,
  );
  assert.equal(edits, 1);
});
test('wrong path or an extra operation consumes the attempt without moving the branch', async (t) => {
  for (const proposal of [
    { path: 'README.md', guest: true },
    { path: 'content/checkout.json', guest: true, expiryDays: 30 },
  ]) {
    const demo = await setup(t, { edit: () => proposal });
    await assert.rejects(demo.decide(demo.confirmation));
    await assert.rejects(demo.decide(demo.confirmation));
    assert.equal(demo.inspect().head, demo.scope.head);
  }
});
test('cancellation while preparing a fix prevents the update', async (t) => {
  const demo = await setup(t, {
    edit: () => {
      demo.cancel();
      return { path: 'content/checkout.json', guest: true };
    },
  });
  await assert.rejects(demo.decide(demo.confirmation));
  assert.equal(demo.inspect().head, demo.scope.head);
});
test('cancellation during the recheck reports the completed update without claiming a verdict', async (t) => {
  const demo = await setup(t);
  const flight = demo.decide(demo.confirmation);
  // The synchronous editor has returned. The async recheck is still pending.
  await Promise.resolve();
  const head = demo.inspect().head;
  assert.notEqual(head, demo.scope.head);
  demo.cancel();
  const result = await flight;
  assert.equal(result.status, 'cancelled');
  assert.equal(result.recheck, null);
  assert.equal(result.updatedHead, head);
  assert.match(result.message, /updated.*recheck cancelled/i);
  assert.doesNotMatch(result.message, /no repair attempted/i);
  await assert.rejects(demo.decide(demo.confirmation));
  assert.equal(demo.inspect().head, head);
});
test('a head change while the grant is on screen prevents even an edit', async (t) => {
  let edits = 0;
  const demo = await setup(t, {
    edit: () => {
      edits++;
    },
  });
  demo.advance();
  const head = demo.inspect().head;
  await assert.rejects(demo.decide(demo.confirmation));
  assert.equal(edits, 0);
  assert.equal(demo.inspect().head, head);
});
test('the offline command refuses targets, and the live CLI refuses unscoped repair requests', () => {
  for (const [name, args] of [
    ['repair-demo.mjs', ['--pr', 'https://github.com/example/demo/pull/1']],
    ['cli.mjs', ['repair', 'a'.repeat(32)]],
    ['cli.mjs', ['start', '--pr', 'https://github.com/example/demo/pull/1', '--repair']],
  ]) {
    const file = fileURLToPath(new URL(name, import.meta.url));
    const child = spawnSync(process.execPath, [file, ...args], {
      env: { PATH: '' },
      input: 'repair\n',
      encoding: 'utf8',
      timeout: 3000,
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /offline|unsupported/i);
  }
});
