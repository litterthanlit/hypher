import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { rejectScope } from '../pr-review/pages.mjs';
import { poll } from '../pr-review/watch.mjs';
import { answer, request } from './ask.mjs';
import { askLife, openAsks, quote, reply } from './asks.mjs';
import { listen, setPickup } from './pickup.mjs';
import { pilot } from './pilot.mjs';

const url = 'https://github.com/demo/app/pull/1';
const sent = {
  pr: url,
  request: 'Support\n  checkout',
  constraints: 'Keep guests',
  agent: 'Claude',
};
const fixedHead = 'e'.repeat(40);

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-ask-')));
  const cwd = process.cwd();
  t.after(() => {
    process.chdir(cwd);
    rmSync(home, { recursive: true, force: true });
  });
  const folder = join(home, 'app');
  execFileSync('git', ['init', '-q', folder]);
  mkdirSync(join(folder, 'src'));
  process.chdir(join(folder, 'src'));
  const pin = {
    repo: 'demo/app',
    number: 1,
    base: 'a'.repeat(40),
    head: 'b'.repeat(40),
    baseBranch: 'main',
    headBranch: 'change',
  };
  const file = { path: 'app.js', before: null, after: 'private source material\n' };
  const events = [];
  const briefs = [];
  const deps = {
    home,
    emit: ({ record }) => events.push(record),
    select: async (wanted, watching) => {
      assert.equal(wanted, url);
      assert.equal(watching, true);
      return {
        pin: { ...pin },
        source: { ancestor: pin.base, files: [file] },
        inspect: () => pin,
        options: { model: 'chosen' },
      };
    },
    review: async ({ bind, brief }) => {
      briefs.push(brief);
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
              behavior: 'Guests cannot pay.',
              reproduce: 'Try a guest.',
            },
          ],
          limitation: 'Static review only.',
        },
      };
    },
    ci: ({ head }) => ({ head, state: 'failed', failed: 1, finished: true }),
    follow: async (store, row) => {
      for (let i = 0; i < 1000; i++) {
        const next = await poll({
          store,
          id: row.id,
          inspect: () => pin,
          ci: deps.ci,
          prepare: () => ({ files: [{ ...file, after: 'Guests can pay\n' }] }),
          recheck: async ({ bind, record }) => {
            bind(record.reviewer.thread);
            return {
              turn: 'two',
              report: {
                issues: [{ id: 'F1', state: 'fixed', file: 1, line: 1, reason: 'Guests can pay.' }],
                limitation: 'Static review only.',
              },
            };
          },
        });
        if (next.status !== 'waiting') return next;
        await delay(5);
        store.get(row.id);
      }
      throw Error('No fix arrived');
    },
  };
  const send = (action, fields = {}) => pilot({ action, ...fields }, deps);
  const ask = (fields = {}) => request(JSON.stringify({ ...sent, ...fields }), deps);
  const hear = (id, fixed = false, patience = 5000) => answer(id, fixed, { home, patience });
  const shown = async () => (await send('asks')).asks;
  const approve = ({ id, token, request, constraints }, fields = {}) =>
    send('approve', { id, token, request, constraints, ...fields });
  const saved = () => readdirSync(join(home, '.hypher/pilot-requests'));
  return { home, folder, pin, deps, events, briefs, send, ask, hear, shown, approve, saved };
}

test('an agent asks, the user approves once and the agent gets findings, then the result', async (t) => {
  const { folder, pin, events, briefs, send, ask, hear, shown, approve } = fixture(t);
  const id = await ask();
  const early = await hear(id, false, 0);
  assert.match(early.text, /Not approved yet/);
  assert.match(early.text, new RegExp(`ask\\.mjs' wait ${id}`));
  assert.equal(briefs.length, 0);

  const [card, ...rest] = await shown();
  assert.equal(rest.length, 0);
  assert.equal(card.agent, 'Claude');
  assert.equal(card.folder, folder);
  assert.equal(card.pr, 'demo/app #1');
  assert.equal(card.request, 'Support checkout');
  assert.match(card.disclosure, /OpenAI[\s\S]*60 minutes/);
  assert.match(card.text, /app\.js/);
  assert.doesNotMatch(JSON.stringify(card), /private source/);

  const done = approve(card);
  const findings = await hear(id);
  assert.match(findings.text, /F1: important[\s\S]*app\.js:1[\s\S]*Guests cannot pay/);
  assert.match(findings.text, /Change only these files.*"app\.js"/);
  assert.match(findings.text, /push once to change\. You have (59|60) minutes/);
  assert.match(findings.text, new RegExp(`ask\\.mjs' fixed ${id}`));
  assert.doesNotMatch(findings.text, /user corrected|private source/);
  assert.ok(events.every((e) => !/has the findings/.test(e.delivery)));
  findings.returned();
  assert.match((await hear(id, true, 0)).text, /No new commit on change yet/);
  await delay(50);
  pin.head = fixedHead;

  const { record } = await done;
  assert.equal(record.status, 'Problem fixed · GitHub check failed');
  assert.equal(record.owner, 'You');
  const result = await hear(id, true);
  assert.ok(result.text.includes(fixedHead));
  assert.match(result.text, /Problem fixed · GitHub check failed[\s\S]*Do not push again/);
  assert.equal(events.filter((e) => /has the findings/.test(e.delivery)).length >= 1, true);
  assert.ok(events.every((e) => e.notice === null));
  assert.equal(briefs.length, 1);
  assert.deepEqual(await shown(), []);

  // The panel stays open and learns that the agent heard the result.
  const line = async () => (await send('asks', { id: record.id })).delivery;
  assert.equal(await line(), record.delivery);
  assert.equal(record.delivery, 'Claude gets the result when it checks Hypher.');
  result.returned();
  assert.equal(await line(), 'Claude has the result.');
  assert.equal((await send('history')).records[0].delivery, 'Claude has the result.');
});

test('the panel follows a chat that Hypher wakes, because its own app may not', async (t) => {
  const { home, pin, deps, events, send, hear, shown, approve } = fixture(t);
  mkdirSync(join(home, '.claude'));
  setPickup(home, true);
  const chat = '984809dc-6d31-4298-86a3-f991c2cb0c86';
  const id = await request(JSON.stringify(sent), { ...deps, chat });
  const wake = () => listen({ chat, reopened: true }, { home, grace: 20, every: 5 });
  const seen = (pattern) => events.some((e) => pattern.test(e.status + ' | ' + e.delivery));

  const done = approve((await shown())[0]);
  assert.match(await wake(), new RegExp(`wait ${id}$`));
  assert.ok(seen(/Claude is next.*\| Hypher wakes Claude to pick up the findings/));
  assert.ok(!seen(/on it/));
  (await hear(id)).returned();
  await delay(50);
  assert.ok(seen(/Claude is on it.*\| Claude has the findings.*may not show this work/));
  pin.head = fixedHead;
  const { record } = await done;
  assert.ok(seen(/A fix arrived · Codex is checking it.*\| Hypher wakes Claude when/));
  assert.match(record.delivery, /^Hypher wakes Claude when the result is ready/);
  assert.match(await wake(), new RegExp(`fixed ${id}$`));
  (await hear(id, true)).returned();
  const { delivery } = await send('asks', { id: record.id });
  assert.match(delivery, /^Claude has the result\. Its own chat may not show/);

  // With the switch off again, an unheard result needs the user.
  setPickup(home, false);
  openAsks(home).update(id, 'approved', { told: undefined });
  assert.match((await send('asks', { id: record.id })).delivery, /when it checks Hypher/);
});

test('the panel promises a wake only where one can happen', async (t) => {
  const { home, deps, events, send, ask, shown } = fixture(t);
  mkdirSync(join(home, '.claude'));
  setPickup(home, true);
  const chat = '984809dc-6d31-4298-86a3-f991c2cb0c86';
  // Another agent asks. The switch is on, but Hypher cannot wake that agent.
  await ask({ agent: 'Neon' });
  let id;
  const follow = async (store, row) => store.get((id = row.id));
  const review = async () =>
    pilot({ action: 'approve', ...(await shown())[0] }, { ...deps, follow });
  await review();
  assert.match(events.at(-1).delivery, /^Neon has not picked up the findings yet/);
  assert.ok(events.every((e) => !/wakes/.test(e.delivery)));
  // The user stops the second one. Hypher wakes nobody for that.
  await request(JSON.stringify(sent), { ...deps, chat });
  await review();
  assert.match(events.at(-1).delivery, /^Hypher wakes Claude/);
  const { record } = await send('stop', { id });
  assert.equal(record.delivery, 'Claude gets the result when it checks Hypher.');
});

test('only the request on screen can be approved, and only once', async (t) => {
  const { deps, briefs, ask, shown, approve, send } = fixture(t);
  await ask();
  const [card] = await shown();
  await assert.rejects(approve(card, { token: 'f'.repeat(64) }), /Nothing was sent/);
  await assert.rejects(approve(card, { id: 'f'.repeat(32) }), /Nothing was sent/);
  for (const request of ['', 'Use ghp_' + 'a'.repeat(36), 'x'.repeat(1201)])
    await assert.rejects(approve(card, { request }), /Check the request.*secret/);
  assert.equal((await shown()).length, 1);
  assert.equal(briefs.length, 0);
  // Two copies of the app can show the same request.
  const choose = deps.select;
  let arrived = 0;
  let open;
  const both = new Promise((resolve) => (open = resolve));
  deps.select = async (...args) => {
    if (++arrived === 2) open();
    await both;
    return choose(...args);
  };
  deps.follow = (store, row) => store.cancel(row.id);
  const results = await Promise.allSettled([approve(card), approve(card)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(briefs.length, 1);
  assert.ok((await send('history')).records.every((r) => !r.pending));
});

test('a PR that moved after the request sends nothing and tells the agent to ask again', async (t) => {
  const { pin, briefs, ask, hear, shown, approve } = fixture(t);
  const id = await ask();
  const [card] = await shown();
  pin.head = 'c'.repeat(40);
  await assert.rejects(approve(card), /changed after the request/);
  assert.equal(briefs.length, 0);
  assert.deepEqual(await shown(), []);
  assert.match((await hear(id, false, 0)).text, /changed after the request.*Ask again/);
});

test('a request from a deleted folder says that nothing was sent', async (t) => {
  const { folder, home, briefs, ask, shown, approve, send } = fixture(t);
  await ask();
  const [card] = await shown();
  process.chdir(home);
  rmSync(folder, { recursive: true });
  await assert.rejects(approve(card), /folder.*no longer there.*Nothing was sent/);
  assert.equal(briefs.length, 0);
  await send('decline', { id: card.id });
  assert.deepEqual(await shown(), []);
});

test("the user's correction is what Codex judges, and the agent hears it", async (t) => {
  const { briefs, deps, ask, hear, shown, approve } = fixture(t);
  const id = await ask();
  const [card] = await shown();
  let finish;
  deps.follow = (store, row) =>
    new Promise((resolve) => (finish = () => resolve(store.cancel(row.id))));
  const done = approve(card, { request: 'Support guest\ncheckout' });
  const { text } = await hear(id);
  assert.equal(briefs[0].request, 'Support guest checkout');
  assert.match(text, /user corrected what you sent.*Support guest checkout/);
  finish();
  await done;
  assert.match((await hear(id, false, 0)).text, /user stopped this review/);
});

test('Not now, a newer request and a day without an answer all close a request', async (t) => {
  const { home, ask, hear, shown, send, saved } = fixture(t);
  const first = await ask();
  const second = await ask({ request: 'Support refunds' });
  assert.deepEqual(
    (await shown()).map((card) => card.id),
    [second],
  );
  assert.match((await hear(first, false, 0)).text, /withdrawn/);
  await send('decline', { id: second });
  await assert.rejects(send('decline', { id: second }));
  assert.match((await hear(second, false, 0)).text, /Not now\. Do not ask again/);
  const third = await ask();
  assert.equal(saved().length, 3);
  assert.deepEqual(openAsks(home).open(Date.now() + askLife), []);
  assert.deepEqual(saved(), []);
  assert.match((await hear(third, false, 0)).text, /no longer has this request/);
});

test('deleting a review also deletes the request with the same private words', async (t) => {
  const { deps, ask, hear, shown, approve, send, saved } = fixture(t);
  const id = await ask();
  deps.follow = (store, row) => store.cancel(row.id);
  const [card] = await shown();
  const { record } = await approve(card);
  assert.equal(saved().length, 1);
  await send('remove', { id: record.id });
  assert.deepEqual(saved(), []);
  assert.match((await hear(id, false, 0)).text, /no longer has this request/);
});

test('Check PR works on an agent review without a chosen folder', async (t) => {
  const { home, folder, deps, ask, shown, approve, send } = fixture(t);
  await ask();
  deps.follow = (store, row) => store.update(row.id, 'waiting', { status: 'paused' });
  const [card] = await shown();
  const { record } = await approve(card);
  assert.equal(record.asked, true);
  process.chdir(home);
  // No GitHub lookup. Only the folder matters here.
  const path = process.env.PATH;
  t.after(() => (process.env.PATH = path));
  process.env.PATH = '';
  await send('refresh', { id: record.id });
  assert.equal(process.cwd(), folder);
});

test('the agent never hears less than Hypher knows', () => {
  const ask = { id: 'a'.repeat(32), status: 'approved', review: 'b'.repeat(32) };
  const row = {
    id: ask.review,
    pin: { repo: 'demo/app', number: 1, head: 'b'.repeat(40), headBranch: 'change' },
    files: ['app.js'],
    brief: { request: 'r', constraints: 'c', implementer: 'Claude' },
    delivery: 'agent',
    turnBudget: 2,
    expires: 1000,
    evidence: { findings: [{ id: 'F1' }] },
  };
  // The fix was judged. Only the GitHub checks were still open at the deadline.
  const judged = {
    ...row,
    status: 'awaiting-ci',
    revision: 'current',
    candidate: { head: fixedHead },
    recheck: { issues: [{ id: 'F1', state: 'fixed' }] },
    candidateCI: { state: 'pending', passed: 1, failed: 0, unresolved: 1 },
  };
  assert.match(reply(ask, judged, { now: 500 }).still, /waiting for the GitHub checks/);
  assert.match(reply(ask, judged, { now: 1000 }).say, /Problem fixed · checks pending/);
  // After a push, a lost connection must not send the agent back to the findings.
  const lost = { ...row, status: 'waiting', reason: 'Could not verify this PR.' };
  assert.match(reply(ask, lost, { fixed: true, now: 500 }).still, /GitHub[\s\S]*' fixed a{32}$/);
  assert.match(reply(ask, lost, { now: 500 }).still, /' wait a{32}$/);
  assert.match(reply(ask, lost, { now: 1000 }).say, /ran out of time/);
});

test('the printed command survives any folder name', () => {
  const name = `/it's a "$HOME" \\ \`folder\``;
  assert.equal(
    execFileSync('/bin/sh', ['-c', 'printf %s ' + quote(name)], { encoding: 'utf8' }),
    name,
  );
});

test('problems the agent can solve never reach the user', async (t) => {
  const { home, deps, ask, shown } = fixture(t);
  for (const [fields, expected] of [
    [{ request: '' }, /Check the request/],
    [{ constraints: undefined }, /Check the constraints/],
    [{ request: 'Use ghp_' + 'a'.repeat(36) }, /looks like a secret/],
    [{ agent: 'x'.repeat(81) }, /Check the agent name/],
    [{ pr: url + '/files' }, /Check "pr"/],
  ])
    await assert.rejects(ask(fields), expected);
  await assert.rejects(request('not json', deps), /one JSON object/);
  deps.select = async () => rejectScope('Choose an open pull request.');
  await assert.rejects(ask(), /open pull request/);
  process.chdir(home);
  await assert.rejects(ask(), /folder of the repository/);
  assert.deepEqual(await shown(), []);
});

test('findings nobody picks up alert the user once', async (t) => {
  const { deps, events, ask, shown, approve } = fixture(t);
  await ask();
  deps.pickupWait = 20;
  deps.follow = async (store, row) => {
    for (let i = 0; i < 12; i++) {
      await delay(5);
      store.get(row.id);
    }
    return store.cancel(row.id);
  };
  const [card] = await shown();
  await approve(card);
  assert.deepEqual(events.map((e) => e.notice).filter(Boolean), ['pickup']);
});

test('the real command and the real app helper complete a handoff', async (t) => {
  const here = dirname(fileURLToPath(import.meta.url));
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-ask-real-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, '.local/bin');
  const folder = join(home, "app's copy");
  mkdirSync(bin, { recursive: true });
  const git = (...args) =>
    execFileSync(
      'git',
      ['-C', folder, '-c', 'user.name=T', '-c', 'user.email=t@e.invalid', ...args],
      {
        encoding: 'utf8',
      },
    ).trim();
  execFileSync('git', ['init', '-q', '-b', 'main', folder]);
  git('remote', 'add', 'origin', 'https://github.com/demo/app.git');
  git('commit', '-q', '--allow-empty', '-m', 'base');
  writeFileSync(join(folder, 'price.txt'), '10\n');
  git('add', '-A');
  git('commit', '-qm', 'price');
  const view = JSON.stringify({
    number: 1,
    state: 'OPEN',
    isCrossRepository: false,
    baseRefName: 'main',
    headRefName: 'demo',
    baseRefOid: git('rev-parse', 'HEAD^'),
    headRefOid: git('rev-parse', 'HEAD'),
  });
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\n[ -z "$GH_TOKEN$GITHUB_TOKEN" ] || exit 1\ncase "$1" in pr) echo '${view}' ;; *) exit 1 ;; esac\n`,
  );
  cpSync(join(here, 'codex.fixture.cjs'), join(bin, 'codex'));
  for (const name of ['gh', 'codex']) chmodSync(join(bin, name), 0o755);
  const env = {
    HOME: home,
    TMPDIR: home,
    PATH: [bin, dirname(process.execPath), process.env.PATH].join(delimiter),
  };
  const start = (file, args, input, onLine = () => {}, more = {}) => {
    const child = spawn(process.execPath, [join(here, file), ...args], {
      cwd: folder,
      env: { ...env, ...more },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    t.after(() => child.kill());
    let out = '';
    child.stdout.on('data', (data) => {
      out += data;
      onLine(out);
    });
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
    return new Promise((resolve) => child.on('close', (code) => resolve({ code, out })));
  };
  const app = async (input, onLine) => {
    const { out } = await start('bridge.mjs', [], input, onLine);
    return JSON.parse(out.trim().split('\n').at(-1));
  };
  // The first live run found a stale token in the agent's shell.
  const stale = { GH_TOKEN: 'stale', GITHUB_TOKEN: 'stale' };
  const wanted = { ...sent, request: 'Check a guest price' };
  const agent = start('ask.mjs', [], wanted, undefined, stale);
  let card;
  while (!card) {
    await delay(50);
    if (existsSync(join(home, '.hypher/pilot-requests')))
      [card] = (await app({ action: 'asks' })).asks;
  }
  assert.equal(card.folder, folder);
  let picked;
  const pickedUp = new Promise((resolve) => (picked = resolve));
  const review = app({ ...card, action: 'approve' }, (out) => {
    if (/Claude has the findings/.test(out)) picked();
  });
  const { code, out } = await agent;
  assert.equal(code, 0);
  assert.match(out, /F1: important[\s\S]*Guests see the wrong price\./);
  await pickedUp;
  // The printed command has to work when it is pasted into a shell.
  const next = out.match(/^4\. Then run: (.*) fixed ([a-f0-9]{32})$/m);
  assert.equal(next[2], card.id);
  const [{ id }] = (await app({ action: 'history' })).records;
  assert.match((await app({ action: 'stop', id })).record.status, /Cancelled/);
  assert.match((await review).record.status, /Cancelled/);
  assert.match(
    execFileSync('/bin/sh', ['-c', `${next[1]} fixed ${next[2]}`], { env, encoding: 'utf8' }),
    /user stopped this review/,
  );
});

test('Neon leaves a private brief, goes idle and only the two separate approvals release work', async (t) => {
  const { home, folder, deps, send, hear, shown, briefs } = fixture(t);
  const draft = await request(JSON.stringify({ pr: url, request: 'Keep guests' }), {
    ...deps,
    neon: true,
  });
  const [card] = await shown();
  assert.equal(card.id, draft);
  assert.equal(card.neon, true);
  assert.equal(card.folder, folder);
  assert.equal(card.constraints, 'none');
  assert.match(card.text, /app\.js/);
  assert.doesNotMatch(JSON.stringify(openAsks(home).get(draft)), /private source/);
  await assert.rejects(send('approve', card));
  const options = {
    original: true,
    watching: true,
    neonId: draft,
    neonToken: card.token,
    request: 'Guests can buy',
    constraints: '',
  };
  deps.connection = () => 'ready';
  deps.checkout = () => {};
  let chat = 'a'.repeat(36);
  deps.locate = () => ({
    folder,
    conversation: chat,
    project: 'b'.repeat(36),
    fingerprint: 'c'.repeat(64),
  });
  const first = (await send('preview', options)).preview;
  assert.match(first.text, /Guests can buy/);
  assert.match(first.text, /Original Neon · aaaaaaaa/);
  assert.equal(briefs.length, 0);
  chat = 'b'.repeat(36);
  await assert.rejects(send('start', { ...options, token: first.token }));
  chat = 'a'.repeat(36);
  const { record } = await send('start', { ...options, token: first.token });
  assert.equal(briefs.length, 1);
  assert.equal(briefs[0].request, 'Guests can buy');
  assert.equal(record.notice, 'decision');
  assert.equal(record.offer.recipient, 'aaaaaaaa');
  assert.match(record.delivery, /Nothing sent/);
  assert.deepEqual(await shown(), []);
  await assert.rejects(send('start', { ...options, token: first.token }));
  assert.doesNotMatch((await hear(draft, false, 0)).text, /Guests cannot pay|push once/);
  assert.equal(briefs.length, 1);
});

test('a Neon draft is bound to the original PR and can never fall through to ordinary pickup', async (t) => {
  const { deps, pin, send, shown, briefs } = fixture(t);
  const input = JSON.stringify({ pr: url, request: 'Keep guests' });
  const neonId = await request(input, { ...deps, neon: true });
  const [card] = await shown();
  const options = {
    original: true,
    watching: true,
    neonId,
    neonToken: card.token,
    request: card.request,
  };
  deps.connection = () => 'ready';
  deps.checkout = () => {};
  deps.locate = () => {
    throw Error('must reject before inspecting any chat');
  };
  await assert.rejects(send('preview', { ...options, neonToken: 'wrong' }), /changed|withdrawn/);
  await assert.rejects(
    send('approve', { ...options, id: neonId, token: card.token }),
    /changed|withdrawn/,
  );
  pin.head = fixedHead;
  await assert.rejects(send('preview', options), /changed/);
  assert.equal(briefs.length, 0);
});

test('a replaced Neon request cannot reuse a preview even with identical text and PR', async (t) => {
  const { folder, deps, send, shown, briefs, hear } = fixture(t);
  deps.connection = () => 'ready';
  deps.checkout = () => {};
  deps.locate = () => ({
    folder,
    conversation: 'a'.repeat(36),
    project: 'b'.repeat(36),
    fingerprint: 'c'.repeat(64),
  });
  const prepare = async () => {
    const neonId = await request(
      JSON.stringify({ pr: url, request: 'Keep guests', constraints: 'Keep cart' }),
      { ...deps, neon: true },
    );
    const [card] = await shown();
    return {
      original: true,
      watching: true,
      neonId,
      neonToken: card.token,
      request: card.request,
      constraints: card.constraints,
    };
  };
  const old = await prepare();
  const { preview } = await send('preview', old);
  const next = await prepare();
  assert.match((await hear(next.neonId, false, 0)).text, /separately approved/);
  await assert.rejects(send('start', { ...old, token: preview.token }), /withdrawn/);
  await assert.rejects(send('start', { ...next, token: preview.token }), /changed/);
  assert.equal(briefs.length, 0);
});
