import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from './store.mjs';
import { start } from './review.mjs';
import { poll, watch, checkHistory } from './watch.mjs';
import { ReviewScopeError } from './pages.mjs';

const pin = {
  repo: 'demo/app',
  number: 1,
  base: '0a'.repeat(20),
  head: 'a'.repeat(40),
  baseBranch: 'main',
  headBranch: 'demo',
};
const B = { ...pin, head: 'b'.repeat(40) },
  C = { ...pin, head: 'c'.repeat(40) };
const watchConfig = { model: 'example' };
const source = {
  ancestor: pin.base,
  files: [{ path: 'app.js', before: null, after: 'bad\nbad\n' }],
};
const patch = {
  ancestor: pin.base,
  files: [{ path: 'app.js', before: null, after: 'good\nbad\n' }],
};
const original = {
  limitation: 'Static check only',
  findings: [1, 2].map((line) => ({
    file: 1,
    side: 'after',
    requirement: 1,
    line,
    severity: 'important',
    behavior: 'Missing action ' + line,
    reproduce: 'Inspect button ' + line,
  })),
};
const resolution = {
  limitation: 'No runtime tests',
  issues: [
    { id: 'F1', state: 'fixed', file: 1, line: 1, reason: 'First button restored' },
    { id: 'F2', state: 'open', file: 1, line: 2, reason: 'Second button absent' },
  ],
};
const brief = {
  request: 'Both buttons must work',
  constraints: 'Preserve layout',
  implementer: 'Dev',
};
const receipt = { thread: 'bound', turn: 'turn-A' };
const host = {
  thread: {
    cwd: '/private/review',
    model: watchConfig.model,
    modelProvider: 'openai',
    ephemeral: false,
    id: 'bound',
  },
  turns: [{ id: 'turn-A', status: 'completed' }],
};
async function setup(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-loop-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = openStore(root);
  const deps = {
    store,
    pin,
    watch: watchConfig,
    source,
    brief,
    inspect: () => pin,
    review: async ({ bind }) => {
      bind('bound');
      return { report: original, turn: 'turn-A' };
    },
    ci: (p) => ({ head: p.head, state: 'unknown', origin: 'GitHub' }),
  };
  const initial = await start(deps);
  assert.equal(initial.status, 'waiting');
  assert.equal(initial.reviewer.thread, receipt.thread);
  assert.equal(initial.turn, receipt.turn);
  const calls = [];
  return {
    ...deps,
    root,
    id: initial.id,
    initial,
    calls,
    inspect: () => B,
    prepare: () => patch,
    recheck: async ({ bind, record }) => {
      calls.push(record.candidate.head);
      assert.equal(store.get(initial.id).status, 'claimed');
      bind('bound');
      return { report: resolution, turn: 'turn-B' };
    },
  };
}
test('A to B: freeze A, claim once, preserve ID and open issue, separate CI and delivery', async (t) => {
  const d = await setup(t);
  assert.equal((await poll({ ...d, inspect: () => pin })).status, 'waiting');
  const [r] = await Promise.all([poll(d), poll(d)]);
  const final = d.store.get(r.id);
  assert.equal(final.status, 'checked');
  assert.equal(final.turn, 'turn-A');
  assert.equal(final.secondTurn, 'turn-B');
  assert.deepEqual(final.evidence, d.initial.evidence);
  assert.deepEqual(
    final.recheck.issues.map((i) => [i.id, i.state]),
    [
      ['F1', 'fixed'],
      ['F2', 'open'],
    ],
  );
  assert.equal(final.receipt, false);
  assert.equal(final.delivery, 'assisted');
  assert.equal(final.candidateCI.state, 'unknown');
  assert.equal(final.candidateCI.head, B.head);
  await poll(d);
  assert.deepEqual(d.calls, [B.head]);
});
test('C arrives during B: retain history and no current verdict', async (t) => {
  const d = await setup(t);
  const review = d.recheck;
  d.recheck = async (args) => {
    const out = await review(args);
    d.inspect = () => C;
    return out;
  };
  const r = await poll({ ...d, inspect: () => d.inspect() });
  assert.equal(r.status, 'paused');
  assert.equal(r.revision, 'stale');
  assert.equal(r.recheck, null);
  assert.equal(r.evidence.findings.length, 2);
});
test('scope, owner, session and offline failures pause without resolving issues', async (t) => {
  for (const change of [
    {
      prepare() {
        throw Error();
      },
    },
    {
      inspect() {
        throw Error();
      },
    },
    {
      recheck: async ({ bind }) => {
        bind('other');
        return { report: resolution, turn: 'turn-B' };
      },
    },
    {
      recheck: async () => {
        throw Error('offline');
      },
    },
  ]) {
    const d = await setup(t);
    const r = await poll({ ...d, ...change });
    assert.equal(r.status, 'paused');
    assert.equal(r.recheck, null);
    assert.deepEqual(r.evidence, d.initial.evidence);
    assert.equal(r.receipt, false);
  }
});
test('a known recheck failure is saved as its own reason', async (t) => {
  const d = await setup(t);
  const recheck = async ({ bind }) => {
    bind('bound');
    throw new ReviewScopeError('You have reached your Codex usage limit.');
  };
  const r = await poll({ ...d, recheck });
  assert.equal(r.status, 'paused');
  assert.equal(r.reason, 'You have reached your Codex usage limit.');
  assert.equal(r.recheck, null);
});
test('cancel wins, even when recheck is already in flight', async (t) => {
  const d = await setup(t);
  const r = await poll({
    ...d,
    recheck: async (args) => {
      const out = await d.recheck(args);
      d.store.cancel(d.id);
      return out;
    },
  });
  assert.equal(r.status, 'cancelled');
  assert.equal(r.recheck, null);
  await poll(d);
  assert.equal(d.calls.length, 1);
});
test('restart after uncertain acceptance cannot spend another turn or delete a pending record', async (t) => {
  const d = await setup(t);
  d.store.update(d.id, 'waiting', { candidate: B, status: 'claimed' });
  assert.throws(() => d.store.remove(d.id));
  const fresh = openStoreForRestart(d);
  assert.equal((await poll(fresh)).status, 'claimed');
  assert.deepEqual(d.calls, []);
  d.store.cancel(d.id);
  assert.equal((await poll(fresh)).status, 'cancelled');
});
function openStoreForRestart(d) {
  return { ...d, store: openStore(d.root) };
}
test('sleep past expiry and a repeated wake cannot dispatch', async (t) => {
  const d = await setup(t);
  d.store.update(d.id, 'waiting', { expires: Date.now() - 1 });
  assert.equal((await watch(d)).status, 'paused');
  await poll(d);
  assert.deepEqual(d.calls, []);
});
test('verify the exact thread, workspace, model and prior turn before another turn', () => {
  const record = { reviewer: { thread: 'bound' }, turn: 'turn-A', watch: watchConfig };
  const verify = (r) => checkHistory(record, '/private/review', r);
  verify(host);
  for (const change of [
    { id: 'wrong' },
    { model: 'other' },
    { cwd: '/other' },
    { ephemeral: true },
  ])
    assert.throws(() => verify({ ...host, thread: { ...host.thread, ...change } }));
  for (const turns of [
    [],
    [...host.turns, ...host.turns],
    [{ id: 'other', status: 'completed' }],
    [{ id: 'turn-A', status: 'failed' }],
  ])
    assert.throws(() => verify({ ...host, turns }));
});
test('a resumed thread has to return the same answer in its own new turn', async () => {
  const { confirmTurn } = await import('./codex.mjs');
  const packet = {
    ...host,
    turns: [
      ...host.turns,
      { id: 'turn-B', status: 'completed', items: [{ type: 'agentMessage', text: 'final' }] },
    ],
  };
  const verify = (r) =>
    confirmTurn(r, {
      cwd: '/private/review',
      model: 'example',
      thread: 'bound',
      previous: 'turn-A',
      answer: 'final',
    });
  assert.equal(verify(packet), 'turn-B');
  for (const change of [
    { id: 'turn-A' },
    { status: 'failed' },
    { items: [] },
    { items: [{ type: 'agentMessage', text: 'wrong' }] },
  ]) {
    assert.throws(() =>
      verify({ ...packet, turns: [host.turns[0], { ...packet.turns[1], ...change }] }),
    );
  }
});
test('a changed brief, grant, finding or owner cannot authorize a recheck', async (t) => {
  for (const change of [
    { brief: { ...brief, request: 'different' } },
    { owner: 'unknown' },
    { files: ['extra'] },
    { reviewer: { thread: 'changed' } },
    { actions: ['write'] },
    { expires: Date.now() + 3600000 },
    { evidence: { ...original, findings: [] } },
  ]) {
    const d = await setup(t);
    d.store.update(d.id, 'waiting', change);
    assert.equal((await poll(d)).status, 'paused');
    assert.equal(d.calls.length, 0);
  }
});
test('a completed session whose PR moves during the first review never becomes a watch', async (t) => {
  const d = await setup(t);
  let now = pin;
  const r = await start({
    ...d,
    inspect: () => now,
    review: async (args) => {
      const out = await d.review(args);
      now = B;
      return out;
    },
  });
  assert.equal(r.status, 'paused');
  assert.equal(r.revision, 'stale');
  assert.equal(r.evidence.findings.length, 2);
});
test('interrupted acceptance is observable without adopting the unsaved reply', async () => {
  const { sessionState } = await import('./watch.mjs');
  const record = { watch: watchConfig, reviewer: { thread: 'bound' }, turn: 'turn-A' };
  const status = (turns) => sessionState(record, '/private/review', { ...host, turns });
  assert.equal(status(host.turns), 'original confirmed');
  const second = { id: 'turn-B', status: 'completed' };
  assert.equal(status([...host.turns, second]), 'unconfirmed extra activity');
  assert.equal(status([{ id: 'wrong', status: 'completed' }]), 'unknown');
  assert.equal(
    sessionState({ ...record, secondTurn: second.id }, '/private/review', {
      ...host,
      turns: [...host.turns, second],
    }),
    'both confirmed',
  );
});
test('a renamed branch cannot put unapproved metadata in a saved review', async (t) => {
  const d = await setup(t);
  const r = await poll({ ...d, inspect: () => ({ ...B, headBranch: 'new-private-label' }) });
  assert.equal(r.status, 'paused');
  assert.equal(JSON.stringify(r).includes('new-private-label'), false);
  assert.deepEqual(d.calls, []);
});
test('the second turn sees restored lines as current evidence, without old text or diff markers', async () => {
  const { currentText } = await import('./review.mjs');
  const file = {
    path: 'settings.json',
    before: 'enabled\nexpired',
    after: 'enabled\nnew',
    changed: { before: [[2, 2]], after: [[2, 2]] },
  };
  assert.deepEqual(JSON.parse(currentText([file])), [
    { path: 'settings.json', after: '1 enabled\n2 new' },
  ]);
});
