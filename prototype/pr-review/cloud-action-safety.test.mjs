import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { draftCloudReview, previewCloudReview } from './cloud-review-preview.mjs';
import { createActionSafety, openActionSafety } from './cloud-action-safety.mjs';

const MINUTE = 60_000;
const pin = {
  repo: 'litterthanlit/hypher', number: 900, baseBranch: 'main', headBranch: 'practice/example',
  base: 'a'.repeat(40), head: 'b'.repeat(40),
};
const scope = {
  pin, files: ['practice/trial-card.mjs'], implementer: 'builder-1', session: 'claude-1',
  sender: 'github-actions[bot]', reviewer: 'chatgpt-codex-connector[bot]',
};

// The message comes from the preview, as it would when shown for approval.
function requestFor(setupAt, id = 'grant-1', scoped = scope) {
  const grant = {
    id, setupId: 'setup-1', approved: true, action: 'gift-card-first-review-v2',
    scope: scoped, setupAt, approvedAt: setupAt, expires: setupAt + 30 * MINUTE,
  };
  const snapshot = {
    setupId: 'setup-1', grantId: id, createdAt: setupAt, connected: true, scope: scoped,
    identitiesConfirmed: true, open: true, draft: true, main: scoped.pin.base,
    headRepo: scoped.pin.repo, parents: [scoped.pin.base], capsEnforced: true, includedOnly: true,
  };
  const { preview } = previewCloudReview(grant, {
    ...snapshot, now: setupAt, stopped: false, revoked: false, attempt: 1, dispatch: 'unused',
    usage: { setups: 1, reviews: 0, repairWakes: 0, reports: 0 },
  });
  return structuredClone({ grant, snapshot, message: preview?.message ?? '' });
}

function fixture(t, { approve = true } = {}) {
  const base = fs.mkdtempSync(join(tmpdir(), 'hypher-action-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'trial');
  const created = createActionSafety(root, 'setup-1');
  assert.equal(created.blocked, null);
  const request = requestFor(created.setupAt);
  const safety = openActionSafety(root);
  if (approve) allowed(safety.approve(request));
  return { base, root, request, safety };
}

function allowed(result) {
  assert.equal(result.blocked, null);
  return result;
}
function refused(result, reason = /./) {
  assert.match(String(result.blocked ?? 'NOT BLOCKED'), reason);
  assert.notEqual(result.blocked, null);
  assert.equal(result.ticket, undefined);
  assert.equal(result.send, undefined);
}
const change = (request, edit) => {
  const copy = structuredClone(request);
  edit(copy);
  return copy;
};

const moduleUrl = JSON.stringify(new URL('./cloud-action-safety.mjs', import.meta.url).href);
const program = body => ['--input-type=module', '-e', `
  import fs from 'node:fs';
  import { syncBuiltinESMExports } from 'node:module';
  import { openActionSafety } from ${moduleUrl};
  const [, root, input, extra] = process.argv;
  const request = JSON.parse(input);
  const say = value => fs.writeSync(1, JSON.stringify(value) + '\\n');
  ${body}`];
const args = (body, root, request, extra = '') =>
  [...program(body), root, JSON.stringify(request), String(extra)];

function run(body, root, request, extra) {
  const child = spawnSync(process.execPath, args(body, root, request, extra), { encoding: 'utf8' });
  if (child.signal === null) assert.equal(child.status, 0, child.stderr);
  return { signal: child.signal, lines: child.stdout.split('\n').filter(Boolean).map(line => JSON.parse(line)) };
}

// Every child loads first, then all are released together.
async function race(t, body, count, root, requestOf) {
  const children = Array.from({ length: count }, (_, i) => {
    const child = spawn(process.execPath,
      args(`say('ready'); fs.readSync(0, Buffer.alloc(1)); ${body}`, root, requestOf(i), i),
      { stdio: ['pipe', 'pipe', 'inherit'] });
    t.after(() => child.kill('SIGKILL'));
    let out = '';
    const ready = new Promise(resolve => child.stdout.on('data', chunk => {
      out += chunk;
      if (out.includes('\n')) resolve();
    }));
    const done = once(child, 'close').then(([code]) => {
      assert.equal(code, 0);
      return JSON.parse(out.trim().split('\n').at(-1));
    });
    return { child, ready, done };
  });
  await Promise.all(children.map(({ ready }) => ready));
  for (const { child } of children) child.stdin.write('x');
  return Promise.all(children.map(({ done }) => done));
}

// Runs `during` at the instant this process is about to commit its next entry.
function beforeNextCommit(t, during) {
  const real = fs.linkSync;
  let armed = true;
  const mocked = t.mock.method(fs, 'linkSync', (from, to) => {
    if (armed && String(to).endsWith('.json')) {
      armed = false;
      during();
    }
    return real(from, to);
  });
  syncBuiltinESMExports();
  return () => {
    mocked.mock.restore();
    syncBuiltinESMExports();
    assert.equal(armed, false, 'the interleaving never happened');
  };
}

const entries = root => fs.readdirSync(root).filter(name => name.endsWith('.json')).sort();

test('a practice result cannot be reused as a fresh review even with matching records', t => {
  const { safety, request } = fixture(t, { approve: false });
  request.grant.scope.pin.number = 240;
  request.snapshot.scope.pin.number = 240;
  request.message = request.message.replace('hypher#900', 'hypher#240');
  refused(safety.approve(request));
  assert.deepEqual(safety.status().approvals, []);
});

test('showing the proposed request spends nothing and a later Stop wins over the approved message', t => {
  const { root, request, safety } = fixture(t, { approve: false });
  const { approvedAt, ...pending } = { ...request.grant, approved: null };
  const { proposal } = draftCloudReview(pending, {
    ...request.snapshot, stopped: false, revoked: false, now: approvedAt,
    usage: safety.status().usage, attempt: 1, dispatch: 'unused',
  });
  assert.equal(proposal.message, request.message);
  const unapproved = { ...request, grant: pending, message: proposal.message };
  refused(safety.approve(unapproved));
  refused(safety.approve({ ...unapproved, grant: { ...pending, approvedAt } }));
  refused(safety.reserve(unapproved));
  assert.deepEqual(safety.status().approvals, []);
  assert.equal(safety.status().attempt, null);

  // Simulate a separate decision on the displayed message. No transport.
  const approved = { ...request, message: proposal.message };
  allowed(safety.approve(approved));
  const { ticket } = allowed(safety.reserve(approved));
  allowed(openActionSafety(root).stop());
  refused(safety.start(ticket, approved), /stopped/i);
  refused(openActionSafety(root).reserve(approved), /stopped/i);
});

test('one approved request goes from approval to a recorded post, and only once', t => {
  const { safety, request } = fixture(t);
  const { ticket } = allowed(safety.reserve(request));
  const { send } = allowed(safety.start(ticket, request));
  assert.deepEqual(send, {
    sender: scope.sender, reviewer: scope.reviewer, expires: request.grant.expires, message: request.message,
  });
  refused(safety.start(ticket, request));
  assert.equal(allowed(safety.finish(ticket, { commentId: 42 })).delivery, 'posted');
  refused(safety.finish(ticket, { commentId: 43 }));
  refused(safety.reserve(request), /Do not retry/);
  const status = allowed(safety.status());
  assert.deepEqual(status.attempt, { grantId: 'grant-1', status: 'posted', commentId: 42 });
  assert.equal(status.usage.reviews, 1);
});

test('nothing can be reserved without a recorded approval, and no approval is recorded twice', t => {
  const { safety, request } = fixture(t, { approve: false });
  refused(safety.reserve(request), /approv/i);
  allowed(safety.approve(request));
  refused(safety.approve(request), /already/i);
  refused(safety.approve(requestFor(request.grant.setupAt, 'GRANT-1')), /already/i);
});

test('approval binds every part of the action, even when the changed records agree with each other', t => {
  const { safety, request, root } = fixture(t);
  const test2 = [...scope.files, 'practice/trial-card.test.mjs'];
  const variants = {
    repo: { pin: { ...pin, repo: 'other/hypher' } },
    number: { pin: { ...pin, number: 901 } },
    base: { pin: { ...pin, base: 'c'.repeat(40) } },
    head: { pin: { ...pin, head: 'c'.repeat(40) } },
    branch: { pin: { ...pin, headBranch: 'practice/other' } },
    files: { files: test2 },
    implementer: { implementer: 'builder-2' },
    session: { session: 'claude-2' },
    sender: { sender: 'someone[bot]' },
    reviewer: { reviewer: 'someone[bot]' },
  };
  const before = entries(root).length;
  for (const [name, patch] of Object.entries(variants))
    assert.ok(safety.reserve(requestFor(request.grant.setupAt, 'grant-1', { ...scope, ...patch })).blocked, name);
  for (const edit of [
    r => { r.grant.action = 'gift-card-repair-v1'; },
    r => { r.grant.expires -= 1; },
    r => { r.grant.approvedAt += 0.5; },
    r => { r.grant.note = 'unseen by the approver'; },
    r => { r.grant.setupId = r.snapshot.setupId = 'setup-2'; },
    r => { r.message += ' '; },
    r => { r.message = r.message.replace('Findings only', 'Fix it'); },
    r => { r.snapshot.scope.pin.head = 'c'.repeat(40); },
    r => { r.snapshot.main = 'c'.repeat(40); },
    r => { r.snapshot.draft = false; },
    r => { r.snapshot.connected = false; },
  ]) refused(safety.reserve(change(request, edit)));
  assert.equal(entries(root).length, before);
  allowed(safety.reserve(request));
});

test('an approval of a message other than the exact one that would be sent is refused', t => {
  const { safety, request } = fixture(t, { approve: false });
  refused(safety.approve({ ...request, message: request.message + '\nAlso fix it.' }), /message/i);
  refused(safety.approve({ ...request, message: undefined }));
  refused(safety.reserve(request));
});

test('a changed revision or message after reservation cannot start the send', t => {
  const { safety, request } = fixture(t);
  const { ticket } = allowed(safety.reserve(request));
  refused(safety.start(ticket, change(request, r => { r.snapshot.scope.pin.head = 'c'.repeat(40); })));
  refused(safety.start(ticket, change(request, r => { r.snapshot.main = 'c'.repeat(40); })));
  refused(safety.start(ticket, change(request, r => { r.message += '!'; })));
  assert.equal(allowed(safety.status()).attempt.status, 'reserved');
});

test('callers cannot supply the facts this record owns', t => {
  const { safety, request } = fixture(t);
  for (const owned of [
    { now: request.grant.setupAt }, { stopped: false }, { revoked: false }, { attempt: 1 },
    { dispatch: 'unused' }, { usage: { setups: 1, reviews: 0, repairWakes: 0, reports: 0 } },
    { stopped: true },
  ]) refused(safety.reserve({ ...request, snapshot: { ...request.snapshot, ...owned } }));
});

test('malformed requests are refused without spending or damaging anything', t => {
  const { safety, request, root } = fixture(t);
  const before = entries(root).length;
  const circular = structuredClone(request);
  circular.snapshot.self = circular;
  for (const bad of [
    undefined, null, 'request', [], {}, { ...request, grant: null }, { ...request, snapshot: null },
    { ...request, snapshot: [] }, { ...request, extra: 1 }, circular,
    { ...request, snapshot: { ...request.snapshot, createdAt: NaN } },
    { ...request, snapshot: { ...request.snapshot, createdAt: 1n } },
  ]) refused(safety.reserve(bad));
  assert.equal(entries(root).length, before);
  allowed(safety.reserve(request));
});

test('overlapping or unconfirmed identities cannot be approved', t => {
  const { safety, request } = fixture(t, { approve: false });
  const at = request.grant.setupAt;
  for (const patch of [
    { implementer: scope.reviewer }, { implementer: 'CHATGPT-codex-connector' },
    { session: 'github-actions' }, { session: 'BUILDER-1' }, { reviewer: scope.sender },
  ]) {
    const bad = requestFor(at, 'grant-1', { ...scope, ...patch });
    refused(safety.approve({ ...bad, message: request.message }), /identit|sender|session/i);
  }
  refused(safety.approve(change(request, r => { r.snapshot.identitiesConfirmed = false; })));
  refused(safety.approve(requestFor(at, 'SETUP-1')));
  assert.deepEqual(allowed(safety.status()).approvals, []);
});

test('only one of 12 separate processes can reserve the same request', async t => {
  const { root, request, safety } = fixture(t);
  const results = await race(t, 'say(openActionSafety(root).reserve(request));', 12, root, () => request);
  assert.equal(results.filter(r => r.blocked === null && r.ticket).length, 1);
  for (const lost of results.filter(r => r.blocked !== null)) refused(lost, /Do not retry/);
  assert.equal(allowed(safety.status()).usage.reviews, 1);
});

test('two different approvals racing in separate processes still allow one review', async t => {
  const { root, request, safety } = fixture(t);
  const second = requestFor(request.grant.setupAt, 'grant-2');
  allowed(safety.approve(second));
  const results = await race(t, 'say(openActionSafety(root).reserve(request));', 8, root, i => (i % 2 ? request : second));
  assert.equal(results.filter(r => r.ticket).length, 1);
});

test('a duplicated event holding the same ticket can start only one send', async t => {
  const { root, request, safety } = fixture(t);
  const { ticket } = allowed(safety.reserve(request));
  const body = `say(openActionSafety(root).start(${JSON.stringify(ticket)}, request));`;
  const results = await race(t, body, 8, root, () => request);
  assert.equal(results.filter(r => r.send).length, 1);
});

test('stop racing 8 senders leaves a true account of whether one had started', async t => {
  for (let round = 0; round < 4; round++) {
    const { root, request } = fixture(t);
    const body = `const s = openActionSafety(root);
      if (extra === '0') say(s.stop());
      else { const r = s.reserve(request); say(r.ticket ? s.start(r.ticket, request) : r); }`;
    const [stopped, ...senders] = await race(t, body, 9, root, () => request);
    allowed(stopped);
    const sent = senders.filter(r => r.send).length;
    assert.ok(sent <= 1);
    assert.equal(stopped.delivery, sent ? 'unknown' : 'none');
  }
});

test('stop, revoke or native usage landing at the last instant wins over a reservation', t => {
  for (const act of [s => s.stop(), s => s.revoke('grant-1'), s => s.recordNative('reviews', 'event-1')]) {
    const { safety, request } = fixture(t);
    const restore = beforeNextCommit(t, () => allowed(act(safety)));
    const result = safety.reserve(request);
    restore();
    refused(result);
    assert.equal(allowed(safety.status()).attempt, null);
  }
});

test('stop, revoke or native usage landing at the last instant wins over a send', t => {
  for (const act of [s => s.stop(), s => s.revoke('grant-1'), s => s.recordNative('reviews', 'event-1')]) {
    const { safety, request } = fixture(t);
    const { ticket } = allowed(safety.reserve(request));
    const restore = beforeNextCommit(t, () => allowed(act(safety)));
    const result = safety.start(ticket, request);
    restore();
    refused(result);
    assert.equal(allowed(safety.status()).attempt.status, 'reserved');
  }
});

test('a crash at any file operation never lets a restarted process send again', t => {
  const body = `
    let left = Number(extra);
    for (const name of ['openSync', 'writeFileSync', 'fsyncSync', 'linkSync', 'unlinkSync']) {
      const real = fs[name];
      fs[name] = (...a) => {
        if (left-- === 0) process.kill(process.pid, 'SIGKILL');
        const result = real(...a);
        if (left-- === 0) process.kill(process.pid, 'SIGKILL');
        return result;
      };
    }
    syncBuiltinESMExports();
    const s = openActionSafety(root);
    const { ticket } = s.reserve(request);
    if (ticket) say('reserved');
    if (ticket && s.start(ticket, request).send) say('sending');`;
  const seen = new Set();
  let crashes = 0;
  for (let point = 0; ; point++) {
    const { root, request, safety } = fixture(t);
    const first = run(body, root, request, point);
    // A new process, after the crash, tries the whole thing again.
    const again = run('const s = openActionSafety(root); const r = s.reserve(request); say(r.ticket ? s.start(r.ticket, request) : r);', root, request).lines[0];
    const sends = first.lines.filter(line => line === 'sending').length + (again.send ? 1 : 0);
    assert.ok(sends <= 1, `two sends after a crash at ${point}`);
    if (first.lines.includes('reserved')) refused(again);
    const { attempt } = allowed(safety.status());
    if (first.lines.includes('sending')) assert.equal(attempt.status, 'started');
    // The interrupted record stays usable, so Stop still works after it.
    allowed(safety.stop());
    assert.equal(allowed(safety.status()).stopped, true);
    seen.add(`${first.lines.at(-1) ?? 'none'}:${again.send ? 'fresh' : 'spent'}`);
    if (first.signal === null) break;
    assert.equal(first.signal, 'SIGKILL');
    crashes++;
  }
  assert.ok(crashes > 40, String(crashes));
  // Before the reservation is recorded the approval survives. After, it is spent.
  assert.deepEqual([...seen].sort(), ['none:fresh', 'none:spent', 'reserved:spent', 'sending:spent']);
});

test('Stop reports success only once a restart would see it', t => {
  const body = `
    let left = Number(extra);
    for (const name of ['openSync', 'writeFileSync', 'fsyncSync', 'linkSync', 'unlinkSync']) {
      const real = fs[name];
      fs[name] = (...a) => { if (left-- === 0) process.kill(process.pid, 'SIGKILL'); return real(...a); };
    }
    syncBuiltinESMExports();
    say(openActionSafety(root).stop());`;
  for (let point = 0; ; point++) {
    const { root, request, safety } = fixture(t);
    const first = run(body, root, request, point);
    if (first.lines.length) assert.equal(allowed(safety.status()).stopped, true);
    allowed(safety.stop());
    refused(safety.reserve(request));
    // Even if the first Stop died halfway, its record cannot now go missing.
    fs.unlinkSync(join(root, entries(root).at(-1)));
    refused(safety.reserve(request), /damaged/i);
    if (first.signal === null) break;
  }
});

test('an uncertain, missing or malformed receipt spends the attempt for good', t => {
  for (const receipt of [undefined, null, {}, { commentId: '42' }, { commentId: 0 }, { error: 'timeout' }]) {
    const { safety, request, root } = fixture(t);
    const { ticket } = allowed(safety.reserve(request));
    allowed(safety.start(ticket, request));
    assert.equal(allowed(safety.finish(ticket, receipt)).delivery, 'unknown');
    refused(safety.finish(ticket, { commentId: 42 }));
    refused(run('say(openActionSafety(root).reserve(request));', root, request).lines[0], /Do not retry/);
    refused(safety.approve(requestFor(request.grant.setupAt, 'grant-2')), /Do not retry/);
    assert.equal(allowed(safety.status()).attempt.status, 'uncertain');
  }
});

test('only the process that reserved can start or finish, and only in order', t => {
  const { safety, request } = fixture(t);
  refused(safety.start('0'.repeat(32), request));
  refused(safety.finish('0'.repeat(32), { commentId: 1 }));
  const { ticket } = allowed(safety.reserve(request));
  refused(safety.finish(ticket, { commentId: 1 }));
  refused(safety.start('0'.repeat(32), request));
  refused(safety.start(undefined, request));
  allowed(safety.start(ticket, request));
  refused(safety.finish(undefined, { commentId: 1 }));
});

test('a ticket for one approval cannot start another approval', t => {
  const { safety, request } = fixture(t);
  const second = requestFor(request.grant.setupAt, 'grant-2');
  allowed(safety.approve(second));
  const { ticket } = allowed(safety.reserve(request));
  refused(safety.start(ticket, second));
  allowed(safety.start(ticket, request));
});

test('the 30-minute window closes approval, reservation and sending, but not the record of a send', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const move = ms => t.mock.timers.setTime(1_800_000_000_000 + ms);
  const reserved = fixture(t);
  const { ticket } = allowed(reserved.safety.reserve(reserved.request));
  const started = fixture(t);
  const second = allowed(started.safety.reserve(started.request)).ticket;
  allowed(started.safety.start(second, started.request));
  const approvedOnly = fixture(t);
  const none = fixture(t, { approve: false });
  move(30 * MINUTE - 1);
  allowed(fixture(t).safety.status());
  move(30 * MINUTE);
  refused(none.safety.approve(none.request), /30-minute/);
  refused(approvedOnly.safety.reserve(approvedOnly.request), /30-minute/);
  refused(reserved.safety.start(ticket, reserved.request), /30-minute/);
  assert.equal(allowed(started.safety.finish(second, { commentId: 7 })).delivery, 'posted');
  allowed(approvedOnly.safety.stop());
});

// Moves a fake clock at a chosen moment inside the durable write of `start`.
function startWhileClockMoves(t, moment, from, to) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const trial = fixture(t);
  const { expires } = trial.request.grant;
  const { ticket } = allowed(trial.safety.reserve(trial.request));
  t.mock.timers.setTime(expires + from);
  const move = () => t.mock.timers.setTime(expires + to);
  let restore;
  if (moment === 'publishing') restore = beforeNextCommit(t, move);
  else {
    const real = fs.fsyncSync;
    const mocked = t.mock.method(fs, 'fsyncSync', fd => {
      real(fd);
      if (fs.fstatSync(fd).isDirectory()) move();
    });
    syncBuiltinESMExports();
    restore = () => { mocked.mock.restore(); syncBuiltinESMExports(); };
  }
  const result = trial.safety.start(ticket, trial.request);
  restore();
  assert.equal(Date.now(), expires + to, 'the clock never moved');
  return { ...trial, ticket, expires, result };
}

for (const moment of ['publishing', 'final sync']) {
  test(`a start still inside the window after the ${moment} returns permission`, t => {
    for (const [from, to] of [[-1, -1], [-5000, -1]])
      assert.equal(allowed(startWhileClockMoves(t, moment, from, to).result).send.message.slice(0, 13), '@codex review');
  });

  test(`a deadline or clock change during the ${moment} refuses permission and spends the attempt`, t => {
    for (const [from, to, reason] of [
      [-1, 0, /window/i], [-1, 1999, /window/i], [-5000, -5001, /clock/i], [-1, -10 * MINUTE, /clock/i],
    ]) {
      const { root, request, safety, ticket, expires, result } = startWhileClockMoves(t, moment, from, to);
      refused(result, reason);
      assert.equal(allowed(safety.status()).attempt.status, 'started');
      const saved = entries(root).length;
      // A restarted process whose clock is still inside the window gets nothing.
      const [again, fresh] = run(`const [ticket, now] = extra.split(',');
        Date.now = () => Number(now);
        const s = openActionSafety(root);
        say(s.start(ticket, request)); say(s.reserve(request));`, root, request, [ticket, expires + from]).lines;
      refused(again, /Do not retry/);
      refused(fresh, /Do not retry/);
      assert.equal(entries(root).length, saved);
    }
  });
}

test('after a start is refused at the deadline, Stop, revoke and an unknown result can still be recorded', t => {
  const { safety, ticket } = startWhileClockMoves(t, 'publishing', -1, 2000);
  assert.equal(allowed(safety.revoke('grant-1')).delivery, 'unknown');
  assert.equal(allowed(safety.stop()).delivery, 'unknown');
  assert.equal(allowed(safety.finish(ticket)).delivery, 'unknown');
  const status = allowed(safety.status());
  assert.equal(status.stopped, true);
  assert.equal(status.attempt.status, 'uncertain');
});

test('an approval cannot move the window by claiming a later setup time', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const { safety, request } = fixture(t, { approve: false });
  t.mock.timers.setTime(1_800_000_000_000 + 20 * MINUTE);
  refused(safety.approve(requestFor(request.grant.setupAt + 20 * MINUTE)), /setup/i);
  refused(safety.approve(requestFor(request.grant.setupAt - 1)), /setup/i);
});

test('a clock set backwards blocks sending but never blocks Stop', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const { safety, request } = fixture(t);
  t.mock.timers.setTime(1_800_000_000_000 + 10 * MINUTE);
  allowed(safety.recordNative('reports', 'late'));
  t.mock.timers.setTime(1_800_000_000_000 + 5 * MINUTE);
  refused(safety.reserve(request), /clock/i);
  allowed(safety.stop());
});

test('Stop survives a restart and refuses every later step, event and approval', t => {
  const { root, request, safety } = fixture(t);
  const { ticket } = allowed(safety.reserve(request));
  const stopped = run('say(openActionSafety(root).stop());', root, request).lines[0];
  allowed(stopped);
  assert.equal(stopped.delivery, 'none');
  assert.match(stopped.say, /not sent/i);
  const later = run(`const s = openActionSafety(root);
    say(s.start(extra, request)); say(s.reserve(request)); say(s.approve(request)); say(s.status());`, root, request, ticket).lines;
  for (const result of later.slice(0, 3)) refused(result);
  assert.equal(later[3].stopped, true);
  refused(safety.approve(requestFor(request.grant.setupAt, 'grant-2')), /stopped/i);
  const count = entries(root).length;
  allowed(safety.stop());
  assert.equal(entries(root).length, count);
});

test('revoking survives a restart, blocks a delayed approval and leaves other approvals alone', t => {
  const { root, request, safety } = fixture(t);
  const other = requestFor(request.grant.setupAt, 'grant-2');
  allowed(safety.approve(other));
  assert.equal(allowed(run('say(openActionSafety(root).revoke("GRANT-1"));', root, request).lines[0]).known, true);
  refused(run('say(openActionSafety(root).reserve(request));', root, request).lines[0]);
  const early = safety.revoke('grant-3');
  assert.equal(allowed(early).known, false);
  assert.match(early.say, /no approval/i);
  refused(safety.approve(requestFor(request.grant.setupAt, 'grant-3')));
  refused(safety.revoke('../x'));
  refused(safety.revoke(undefined));
  allowed(safety.reserve(other));
});

test('revoking the setup approval stops everything approved under it', t => {
  const { safety, request, root } = fixture(t);
  const { ticket } = allowed(safety.reserve(request));
  const revoked = allowed(safety.revoke('SETUP-1'));
  assert.equal(revoked.known, true);
  assert.equal(revoked.delivery, 'none');
  refused(run('say(openActionSafety(root).start(extra, request));', root, request, ticket).lines[0]);
  refused(safety.approve(requestFor(request.grant.setupAt, 'grant-2')));
  assert.equal(allowed(safety.status()).stopped, true);
  const sent = fixture(t);
  const second = allowed(sent.safety.reserve(sent.request)).ticket;
  allowed(sent.safety.start(second, sent.request));
  assert.equal(allowed(sent.safety.revoke('setup-1')).delivery, 'unknown');
});

test('Stop and revoke admit that a started or posted request cannot be recalled', t => {
  for (const act of [s => s.stop(), s => s.revoke('grant-1')]) {
    const { safety, request } = fixture(t);
    const { ticket } = allowed(safety.reserve(request));
    allowed(safety.start(ticket, request));
    const during = allowed(act(safety));
    assert.equal(during.delivery, 'unknown');
    assert.match(during.say, /cannot recall/i);
    // The send was already under way, so its receipt is still recorded.
    allowed(safety.finish(ticket, { commentId: 9 }));
    const after = allowed(act(safety));
    assert.equal(after.delivery, 'posted');
    assert.match(after.say, /cannot recall/i);
  }
});

test('native triggers count once each toward every limit, even after a restart', t => {
  for (const kind of ['setups', 'reviews', 'repairWakes', 'reports']) {
    const { root, request, safety } = fixture(t);
    allowed(safety.recordNative(kind, 'event-1'));
    allowed(run(`say(openActionSafety(root).recordNative(${JSON.stringify(kind)}, 'event-1'));`, root, request).lines[0]);
    const { usage } = allowed(safety.status());
    assert.equal(usage[kind], kind === 'setups' ? 2 : 1);
    refused(safety.reserve(request), /usage/i);
  }
});

test('a native trigger that cannot be identified blocks sending instead of being ignored', t => {
  for (const [kind, id] of [['mystery', 'event-1'], ['reviews', undefined], ['reviews', 'x y'], ['constructor', 'e'], [undefined, undefined]]) {
    const { safety, request, root } = fixture(t);
    allowed(safety.recordNative(kind, id));
    const count = entries(root).length;
    allowed(safety.recordNative(kind, id));
    assert.equal(entries(root).length, count);
    refused(safety.reserve(request));
  }
});

test('native usage and duplicate events from many processes are all counted exactly once', async t => {
  const { root, request, safety } = fixture(t);
  const body = "say(openActionSafety(root).recordNative('reviews', 'event-' + (Number(extra) % 5)));";
  for (const result of await race(t, body, 10, root, () => request)) allowed(result);
  assert.equal(allowed(safety.status()).usage.reviews, 5);
});

test('missing, damaged, reordered or truncated records block every permission', t => {
  const damage = {
    'missing directory': root => fs.rmSync(root, { recursive: true }),
    'empty directory': root => { for (const f of fs.readdirSync(root)) fs.unlinkSync(join(root, f)); },
    'missing setup': root => fs.unlinkSync(join(root, entries(root)[0])),
    'missing last entry': root => fs.unlinkSync(join(root, entries(root).at(-1))),
    'missing middle entry': root => fs.unlinkSync(join(root, entries(root)[1])),
    'missing seal': root => fs.unlinkSync(join(root, entries(root)[1].replace('.json', '.seal'))),
    'empty entry': root => fs.truncateSync(join(root, entries(root).at(-1)), 0),
    'half an entry': root => fs.truncateSync(join(root, entries(root).at(-1)), 90),
    // Still valid JSON and a legal history, but the revocation is gone.
    'one changed character': root => {
      const file = join(root, entries(root).at(-1));
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('grant-2', 'grant-9'));
    },
    'entries swapped': root => {
      const [a, b] = entries(root).slice(1, 3).map(name => join(root, name));
      const [x, y] = [a, b].map(file => fs.readFileSync(file));
      fs.writeFileSync(a, y);
      fs.writeFileSync(b, x);
    },
    'entry replaced by a link': root => {
      const file = join(root, entries(root).at(-1));
      fs.renameSync(file, join(root, '..', 'moved'));
      fs.symlinkSync(join(root, '..', 'moved'), file);
    },
    'entry replaced by a directory': root => {
      const file = join(root, entries(root).at(-1));
      fs.unlinkSync(file);
      fs.mkdirSync(file);
    },
    'unexpected file': root => fs.writeFileSync(join(root, 'notes.txt'), 'hi'),
    'readable by others': root => fs.chmodSync(root, 0o755),
    'directory replaced by a link': root => {
      fs.renameSync(root, root + '-moved');
      fs.symlinkSync(root + '-moved', root);
    },
  };
  for (const [name, break_] of Object.entries(damage)) {
    const { safety, request, root } = fixture(t);
    allowed(safety.approve(requestFor(request.grant.setupAt, 'grant-2')));
    allowed(safety.revoke('grant-2'));
    break_(root);
    for (const result of [
      safety.reserve(request), safety.approve(requestFor(request.grant.setupAt, 'grant-3')),
      safety.status(), safety.stop(), openActionSafety(root).reserve(request),
    ]) assert.ok(result.blocked && !result.ticket, name);
  }
});

test('deleting the Stop record alone cannot restore permission', t => {
  const { safety, request, root } = fixture(t);
  allowed(safety.stop());
  fs.unlinkSync(join(root, entries(root).at(-1)));
  refused(safety.reserve(request), /damaged/i);
});

test('an entry from another trial cannot stand in for the Stop record', t => {
  const { safety, request, root } = fixture(t);
  allowed(safety.stop());
  const other = fixture(t);
  allowed(other.safety.revoke('grant-9'));
  const last = entries(root).at(-1);
  assert.equal(entries(other.root).at(-1), last);
  fs.copyFileSync(join(other.root, last), join(root, last));
  refused(safety.reserve(request), /damaged/i);
});

test('each entry reaches the disk before permission is returned', t => {
  const { safety, request, root } = fixture(t);
  const next = join(root, '000003.json');
  const synced = [];
  const real = fs.fsyncSync;
  const mocked = t.mock.method(fs, 'fsyncSync', fd => {
    synced.push([fs.fstatSync(fd).isDirectory() ? 'directory' : 'entry', fs.existsSync(next)]);
    return real(fd);
  });
  syncBuiltinESMExports();
  const result = safety.reserve(request);
  mocked.mock.restore();
  syncBuiltinESMExports();
  allowed(result);
  assert.deepEqual(synced, [['entry', false], ['directory', true]]);
});

test('failure to write never grants permission and never claims Stop worked', t => {
  for (const name of ['fsyncSync', 'linkSync', 'writeFileSync']) {
    const { safety, request } = fixture(t);
    const mocked = t.mock.method(fs, name, () => { throw Object.assign(Error('full'), { code: 'ENOSPC' }); });
    syncBuiltinESMExports();
    const results = [safety.reserve(request), safety.stop()];
    mocked.mock.restore();
    syncBuiltinESMExports();
    for (const result of results) refused(result, /could not/i);
  }
});

test('a reservation that may not have reached the disk is spent, not granted', t => {
  const { safety, request } = fixture(t);
  const real = fs.fsyncSync;
  const mocked = t.mock.method(fs, 'fsyncSync', fd => {
    if (fs.fstatSync(fd).isDirectory()) throw Object.assign(Error('failed'), { code: 'EIO' });
    return real(fd);
  });
  syncBuiltinESMExports();
  const result = safety.reserve(request);
  mocked.mock.restore();
  syncBuiltinESMExports();
  refused(result, /could not/i);
  refused(safety.reserve(request), /Do not retry/);
});

test('a missing record is never recreated, and an existing one is never reset', t => {
  const { base, root, request } = fixture(t);
  refused(createActionSafety(root, 'setup-1'), /already/i);
  const gone = join(base, 'gone');
  const safety = openActionSafety(gone);
  refused(safety.approve(request));
  refused(safety.stop());
  assert.equal(fs.existsSync(gone), false);
  refused(createActionSafety(join(base, 'bad'), '../setup'));
  assert.equal(fs.existsSync(join(base, 'bad')), false);
  fs.mkdirSync(join(base, 'half'), { mode: 0o700 });
  refused(createActionSafety(join(base, 'half'), 'setup-1'), /already/i);
  refused(openActionSafety(join(base, 'half')).reserve(request));
});

test('a delivery receipt never becomes a test result or a reviewer verdict', t => {
  const { safety, request, root } = fixture(t);
  const { ticket } = allowed(safety.reserve(request));
  allowed(safety.start(ticket, request));
  const claims = { commentId: 5, tests: 'passed', reviewerConfirmed: true, verified: 2 };
  const result = allowed(safety.finish(ticket, claims));
  assert.deepEqual(Object.keys(result).sort(), ['blocked', 'delivery', 'say']);
  assert.match(result.say, /not .*(review|test)/i);
  const status = allowed(safety.status());
  assert.deepEqual(status.attempt, { grantId: 'grant-1', status: 'posted', commentId: 5 });
  const saved = entries(root).map(name => fs.readFileSync(join(root, name), 'utf8')).join();
  assert.doesNotMatch(saved + JSON.stringify(status), /passed|reviewerConfirmed|verified/i);
});

test('records are private and hold no caller extras', t => {
  const { safety, request, root } = fixture(t);
  allowed(safety.reserve({ ...request, snapshot: { ...request.snapshot, body: 'private words' } }));
  assert.equal(fs.statSync(root).mode & 0o777, 0o700);
  for (const name of fs.readdirSync(root)) {
    assert.equal(fs.statSync(join(root, name)).mode & 0o777, 0o600);
    assert.doesNotMatch(fs.readFileSync(join(root, name), 'utf8'), /private words/);
  }
});
