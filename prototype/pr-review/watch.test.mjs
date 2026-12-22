import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from './store.mjs';
import { start } from './review.mjs';
import { poll, watch, checkHistory } from './watch.mjs';
import { ReviewScopeError } from './pages.mjs';
import { inspect } from './source.mjs';
import { ensureCommits } from './fetch.mjs';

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
const sample = (state, passed, failed, unresolved, finished = state !== 'pending') => ({
  origin: 'GitHub',
  state,
  passed,
  failed,
  unresolved,
  finished,
});
const pending = sample('pending', 1, 0, 2);
const passed = sample('passed', 3, 0, 0);
const offline = sample('unknown', 0, 0, 0, false);
const allFixed = {
  ...resolution,
  issues: resolution.issues.map((issue) => ({ ...issue, state: 'fixed' })),
};
// Every issue is fixed on B. GitHub answers with each sample in turn, then repeats the last.
async function fixedOnB(t, samples) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const d = await setup(t);
  const recheck = d.recheck;
  d.recheck = async (args) => ({ ...(await recheck(args)), report: allFixed });
  d.looks = [];
  d.ci = (p) => {
    d.looks.push(p.head);
    return { head: p.head, ...samples[Math.min(d.looks.length, samples.length) - 1] };
  };
  return d;
}
test('a check that fails after the recheck reaches the saved result', async (t) => {
  const d = await fixedOnB(t, [
    pending,
    pending,
    offline,
    pending,
    { ...sample('failed', 1, 1, 1), finished: false },
  ]);
  for (let look = 0; look < 3; look++) {
    const r = await poll(d);
    assert.equal(r.status, 'awaiting-ci');
    assert.equal(r.recheck.issues.length, 2);
    assert.throws(() => d.store.remove(d.id));
  }
  const r = await poll(d);
  assert.equal(r.status, 'checked');
  assert.equal(r.owner, 'builder');
  assert.equal(r.revision, 'current');
  assert.equal(r.candidateCI.state, 'failed');
  await poll(d);
  assert.deepEqual(d.looks, Array(5).fill(B.head));
  assert.deepEqual(d.calls, [B.head]);
});
test('a quiet commit is not finished while GitHub may still be listing its jobs', async (t) => {
  // Only the legacy status exists at first. Real jobs appeared up to 117 seconds after a push.
  const early = sample('unknown', 0, 0, 1);
  const d = await fixedOnB(t, [early, early, early, pending, passed]);
  const look = async (wait) => {
    t.mock.timers.tick(wait);
    return poll(d);
  };
  assert.equal((await poll(d)).status, 'awaiting-ci');
  assert.equal((await look(117000)).status, 'awaiting-ci');
  assert.equal((await look(15000)).candidateCI.state, 'pending');
  // Two looks must agree, because one job can start after another ends.
  assert.equal((await look(15000)).status, 'awaiting-ci');
  const r = await look(15000);
  assert.equal(r.status, 'checked');
  assert.equal(r.candidateCI.passed, 3);
  assert.equal(d.looks.length, 6);
});
test('a commit with no checks at all stops waiting after two minutes', async (t) => {
  const d = await fixedOnB(t, [sample('unknown', 0, 0, 0)]);
  assert.equal((await poll(d)).status, 'awaiting-ci');
  t.mock.timers.tick(120000);
  assert.equal((await poll(d)).status, 'checked');
});
test('open issues need work now, so they never wait for GitHub', async (t) => {
  const d = await setup(t);
  const r = await poll({ ...d, ci: (p) => ({ head: p.head, ...pending }) });
  assert.equal(r.status, 'checked');
  assert.equal(r.candidateCI.state, 'pending');
});
test('a clean first review waits for GitHub too, without spending a second turn', async (t) => {
  const d = await fixedOnB(t, [pending, pending, passed]);
  const first = await start({
    ...d,
    inspect: () => pin,
    review: async ({ bind }) => {
      bind('bound');
      return { report: { findings: [], limitation: 'Static check only' }, turn: 'turn-A' };
    },
  });
  assert.equal(first.status, 'awaiting-ci');
  const next = { ...d, id: first.id, inspect: () => pin };
  assert.equal((await poll(next)).status, 'awaiting-ci');
  t.mock.timers.tick(120000);
  assert.equal((await poll(next)).status, 'awaiting-ci');
  const r = await poll(next);
  assert.equal(r.status, 'reviewed');
  assert.equal(r.ci.state, 'passed');
  assert.deepEqual(d.looks, Array(4).fill(pin.head));
  assert.deepEqual(d.calls, []);
});
test('a newer push ends the wait and marks the result as old', async (t) => {
  const d = await fixedOnB(t, [pending]);
  await poll(d);
  const r = await poll({ ...d, inspect: () => C });
  assert.equal(r.status, 'checked');
  assert.equal(r.revision, 'stale');
  assert.deepEqual(d.calls, [B.head]);
});
test('Stop ends the wait and keeps the finished recheck', async (t) => {
  const d = await fixedOnB(t, [pending]);
  await poll(d);
  const stopped = d.store.cancel(d.id);
  assert.equal(stopped.status, 'checked');
  assert.equal(stopped.owner, 'builder');
  assert.deepEqual(
    stopped.recheck.issues.map((i) => i.state),
    ['fixed', 'fixed'],
  );
  assert.equal((await poll(d)).lastEvent, stopped.lastEvent);
  assert.throws(() => d.store.cancel(d.id));
  d.store.remove(d.id);
});
test('Stop during a look at GitHub is not overwritten', async (t) => {
  const d = await fixedOnB(t, [pending]);
  await poll(d);
  const r = await poll({
    ...d,
    ci(p) {
      d.store.cancel(d.id);
      return { head: p.head, ...sample('failed', 0, 1, 0) };
    },
  });
  assert.equal(r.status, 'checked');
  assert.equal(r.candidateCI.state, 'pending');
});
test('the finished recheck is handed over once, before the wait for GitHub', async (t) => {
  const d = await fixedOnB(t, [pending]);
  const told = [];
  const r = await watch({
    ...d,
    progress(row) {
      told.push([row.status, row.revision, row.recheck.issues.length]);
      d.store.cancel(d.id);
    },
  });
  assert.deepEqual(told, [['awaiting-ci', 'current', 2]]);
  assert.equal(r.status, 'checked');
});
test('the wait stops at the Watch deadline and says the checks were still running', async (t) => {
  const d = await fixedOnB(t, [pending]);
  await poll(d);
  t.mock.timers.reset();
  d.store.update(d.id, 'awaiting-ci', { expires: Date.now() + 700 });
  const r = await watch(d);
  assert.equal(r.status, 'checked');
  assert.equal(r.candidateCI.state, 'pending');
  assert.ok(Date.now() >= r.expires);
  // One look before the grant ran out and one after it.
  assert.equal(d.looks.length, 4);
});
// The real lookup. GitHub gives each answer in turn, then repeats the last. null never got through.
function github(...answers) {
  return () =>
    inspect('https://github.com/demo/app/pull/1', (program) => {
      if (program === 'git') return 'https://github.com/demo/app.git\n';
      const now = answers.length > 1 ? answers.shift() : answers[0];
      if (!now) throw Error('offline');
      return JSON.stringify({
        number: 1,
        state: now.state ?? 'OPEN',
        isCrossRepository: false,
        baseRefName: now.baseBranch,
        headRefName: now.headBranch,
        baseRefOid: now.base,
        headRefOid: now.head,
      });
    });
}
test('a failed lookup while waiting for a fix is tried again', async (t) => {
  const d = await setup(t);
  d.inspect = github(null, null, pin, null, B);
  for (const revision of ['unknown', 'unknown', 'current', 'unknown']) {
    const r = await poll(d);
    assert.equal(r.status, 'waiting');
    assert.equal(r.owner, 'Hypher');
    assert.equal(r.revision, revision);
    assert.equal(!!r.reason, revision === 'unknown');
  }
  const r = await poll(d);
  assert.equal(r.status, 'checked');
  assert.equal(r.revision, 'current');
  assert.equal(r.reason, undefined);
  assert.deepEqual(d.calls, [B.head]);
});
test('an answer that refuses the PR still ends the Watch at once', async (t) => {
  const d = await setup(t);
  const r = await poll({ ...d, inspect: github({ ...pin, state: 'CLOSED' }) });
  assert.equal(r.status, 'paused');
  assert.equal(r.reason, 'Choose an open pull request.');
  assert.deepEqual(d.calls, []);
});
test('a Watch that ends during an outage says why', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const d = await setup(t);
  d.inspect = github(null);
  assert.equal((await poll(d)).status, 'waiting');
  t.mock.timers.tick(15 * 60000);
  const r = await poll(d);
  assert.equal(r.status, 'paused');
  assert.match(r.reason, /ended without an answer from GitHub.*GitHub CLI access/);
  assert.deepEqual(d.calls, []);
});
test('a failed fetch of the fix is tried again, but a different origin is not', async (t) => {
  const d = await setup(t);
  let origin = 'https://github.com/demo/app.git\n';
  let online = false;
  const git = (_, args) => {
    if (args.includes('fetch') && !online) throw Error('offline');
    if (args.includes('cat-file') && !online) throw Error('missing');
    return args.includes('cat-file') ? 'commit\n' : origin;
  };
  d.prepare = (_, next) => {
    ensureCommits(next, git);
    return patch;
  };
  const r = await poll(d);
  assert.equal(r.status, 'waiting');
  assert.match(r.reason, /fetch.*Git access/);
  assert.equal(r.candidate, undefined);
  assert.deepEqual(d.calls, []);
  origin = 'https://github.com/demo/other.git\n';
  const other = await poll({ ...(await setup(t)), prepare: d.prepare });
  assert.equal(other.status, 'paused');
  assert.equal(other.candidate.head, B.head);
  origin = 'https://github.com/demo/app.git\n';
  online = true;
  assert.equal((await poll(d)).status, 'checked');
  assert.deepEqual(d.calls, [B.head]);
});
test('a drop just before the recheck waits for GitHub instead of losing the turn', async (t) => {
  const d = await setup(t);
  const recheck = d.recheck;
  const confirmed = [];
  d.wait = 1;
  // Two answers before the claim, then three at the launch.
  d.inspect = github(B, B, null, null, B);
  d.recheck = async (args) => {
    confirmed.push(await args.current());
    return recheck(args);
  };
  assert.equal((await poll(d)).status, 'checked');
  assert.deepEqual(confirmed, [true]);
  const late = await setup(t);
  const r = await poll({
    ...late,
    wait: 1,
    inspect: github(B, B, null, C),
    recheck: async ({ current }) => {
      assert.ok(await current());
      late.calls.push('sent');
    },
  });
  assert.equal(r.status, 'paused');
  assert.deepEqual(late.calls, []);
});
test('a grant that ends before the recheck closes the review without sending it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const d = await setup(t);
  const r = await poll({
    ...d,
    wait: 1,
    inspect: github(B, B, null),
    recheck: async ({ current }) => {
      t.mock.timers.tick(15 * 60000);
      await current();
      d.calls.push('sent');
    },
  });
  assert.equal(r.status, 'paused');
  assert.equal(r.owner, 'builder');
  assert.match(r.reason, /GitHub CLI access/);
  assert.deepEqual(d.calls, []);
});
test('Stop ends the wait before the recheck', async (t) => {
  const d = await setup(t);
  const r = await poll({
    ...d,
    wait: 1,
    inspect: github(B, B, null),
    recheck: async ({ current }) => {
      setTimeout(() => d.store.cancel(d.id), 20);
      await current();
      d.calls.push('sent');
    },
  });
  assert.equal(r.status, 'cancelled');
  assert.deepEqual(d.calls, []);
});
test('a finished recheck is kept when GitHub drops before it is confirmed', async (t) => {
  for (const [answer, revision] of [
    [B, 'current'],
    [C, 'stale'],
  ]) {
    const d = await setup(t);
    d.inspect = github(B, B, null, null, answer);
    const kept = await poll(d);
    assert.equal(kept.status, 'awaiting-ci');
    assert.equal(kept.revision, 'unknown');
    assert.equal(kept.recheck.issues.length, 2);
    const r = await poll(d);
    assert.equal(r.status, 'checked');
    assert.equal(r.revision, revision);
    assert.deepEqual(d.calls, [B.head]);
  }
});
test('a first review that finishes during an outage keeps its Watch', async (t) => {
  const d = await setup(t);
  const again = (findings, answers, watch = watchConfig) =>
    start({
      ...d,
      watch,
      inspect: github(pin, ...answers),
      review: async ({ bind }) => {
        bind('bound');
        return { report: { ...original, findings }, turn: 'turn-A' };
      },
    });
  const found = await again(original.findings, [null]);
  assert.equal(found.status, 'waiting');
  assert.equal(found.revision, 'unknown');
  assert.match(found.reason, /GitHub CLI access/);
  const recheck = async ({ bind }) => {
    bind('bound');
    return { report: resolution, turn: 'turn-B' };
  };
  const fixed = await poll({ ...d, id: found.id, inspect: github(B), recheck });
  assert.equal(fixed.status, 'checked');
  assert.equal(fixed.reason, undefined);
  assert.equal((await again([], [null])).status, 'awaiting-ci');
  const closed = await again(original.findings, [{ ...pin, state: 'CLOSED' }]);
  assert.equal(closed.status, 'paused');
  // An automatic push needs a confirmed revision.
  const repair = { path: 'app.js', checkSha256: 'a'.repeat(64) };
  assert.equal(
    (await again(original.findings, [null], { ...watchConfig, repair })).status,
    'paused',
  );
});
test('an outage and its end are each reported once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const d = await setup(t);
  const clock = setInterval(() => t.mock.timers.tick(5000), 20);
  t.after(() => clearInterval(clock));
  const told = [];
  const r = await watch({
    ...d,
    inspect: github(pin, null, null, pin, B),
    progress: (row) => told.push([row.status, row.revision]),
  });
  assert.equal(r.status, 'checked');
  assert.deepEqual(told, [
    ['waiting', 'unknown'],
    ['waiting', 'current'],
  ]);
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
