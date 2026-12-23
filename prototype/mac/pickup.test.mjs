import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { openStore } from '../pr-review/store.mjs';
import { adopt, answer } from './ask.mjs';
import { askLife, chatOf, openAsks, reviewRoot } from './asks.mjs';
import { listen, pickupOn, setPickup } from './pickup.mjs';

const chat = '984809dc-6d31-4298-86a3-f991c2cb0c86';
const other = '11111111-6d31-4298-86a3-f991c2cb0c86';
const head = 'b'.repeat(40);
const fixedHead = 'e'.repeat(40);
const waiting = {
  pin: {
    repo: 'demo/app',
    number: 1,
    base: 'a'.repeat(40),
    head,
    baseBranch: 'main',
    headBranch: 'change',
  },
  files: ['app.js'],
  brief: { request: 'r', constraints: 'c', implementer: 'Claude Code' },
  delivery: 'agent',
  turnBudget: 2,
  owner: 'Hypher',
  revision: 'current',
  status: 'waiting',
  evidence: {
    findings: [
      {
        id: 'F1',
        kind: 'source',
        severity: 'important',
        requirement: 1,
        path: 'app.js',
        line: 1,
        side: 'after',
        behavior: 'Guests cannot pay.',
        reproduce: 'Try a guest.',
      },
    ],
    limitation: 'Static review only.',
  },
};
const checked = {
  status: 'checked',
  owner: 'builder',
  candidate: { ...waiting.pin, head: fixedHead },
  recheck: {
    issues: [
      { id: 'F1', kind: 'source', state: 'fixed', path: 'app.js', line: 1, reason: 'Guests pay.' },
    ],
    limitation: 'Static review only.',
  },
};

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-pickup-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const asks = openAsks(home);
  const reviews = openStore(reviewRoot(home));
  const ask = (fields = {}) =>
    asks.create({
      url: 'https://github.com/demo/app/pull/1',
      folder: home,
      brief: waiting.brief,
      chat,
      expires: Date.now() + askLife,
      ...fields,
    }).id;
  const approve = (id) => {
    const review = reviews.create({ expires: Date.now() + 60000 }).id;
    asks.update(id, 'requested', { status: 'approved', review });
    return (from, patch) => reviews.update(review, from, patch);
  };
  const wait = (fields = {}, options = {}) =>
    listen({ chat, ...fields }, { home, grace: 40, every: 5, ...options });
  const hear = async (id, fixed = false) => {
    const { text, returned } = await answer(id, fixed, { home, patience: 0 });
    returned?.();
    return text;
  };
  return { home, asks, ask, approve, wait, hear };
}

test('a closed chat gets its findings when it is reopened, and the result later', async (t) => {
  const { asks, ask, approve, wait, hear } = fixture(t);
  const id = ask();
  // The app closed while the request was still open. Then the user approved.
  let alive = true;
  const closed = wait({}, { alive: () => alive });
  await delay(30);
  alive = false;
  assert.equal(await closed, null);
  const review = approve(id);
  review('requested', { ...waiting });

  const woken = await wait({ reopened: true });
  assert.match(woken, /demo\/app\/pull\/1\nRun this[\s\S]*ask\.mjs' wait [a-f0-9]{32}$/);
  assert.ok(woken.endsWith(id));
  // The findings themselves only come from the command, which records them.
  assert.doesNotMatch(woken, /Guests/);
  assert.match(await hear(id), /Guests cannot pay/);

  // The agent pushes and ends its turn. Nothing is waiting in the chat.
  const result = wait();
  await delay(30);
  review('waiting', checked);
  assert.match(await result, /ask\.mjs' fixed [a-f0-9]{32}$/);
  assert.match(await hear(id, true), /Problem fixed/);
  assert.equal(await wait({ reopened: true }), null);
  assert.equal(asks.get(id).told, 'checked');
});

test('an agent that is still waiting by itself is never woken twice', async (t) => {
  const { ask, approve, wait, hear } = fixture(t);
  const id = ask();
  const listening = wait({}, { grace: 200 });
  const review = approve(id);
  review('requested', { ...waiting });
  await delay(30);
  await hear(id);
  review('waiting', checked);
  await delay(30);
  await hear(id, true);
  assert.equal(await listening, null);
});

test('a command that outlives a crashed chat does not take the findings', async (t) => {
  const { home, ask, approve, wait } = fixture(t);
  const id = ask();
  const review = approve(id);
  review('requested', { ...waiting });
  const script = fileURLToPath(new URL('./ask.mjs', import.meta.url));
  const run = (pid) =>
    spawnSync(process.execPath, [script, 'wait', id], {
      env: { HOME: home, PATH: process.env.PATH, CLAUDE_PID: String(pid) },
      encoding: 'utf8',
    }).stdout;
  const { pid: dead } = spawnSync(process.execPath, ['-e', '']);
  assert.equal(run(dead), '');
  assert.match(await wait({ reopened: true }), /Run this/);
  assert.equal(review('waiting', {}).returned, undefined);
  assert.match(run(process.pid), /Guests cannot pay/);
  assert.ok(review('waiting', {}).returned);
});

test('one wake for each step, unless the chat was closed in between', async (t) => {
  const { ask, approve, wait } = fixture(t);
  const review = approve(ask());
  review('requested', { ...waiting });
  assert.match(await wait(), /Run this/);
  // The agent ignored it and its turn ended. Do not start a loop.
  let alive = true;
  const quiet = wait({}, { alive: () => alive });
  await delay(120);
  alive = false;
  assert.equal(await quiet, null);
  assert.match(await wait({ reopened: true }), /Run this/);
});

test('only the chat that asked is woken, and the user can move it', async (t) => {
  const { home, asks, ask, approve, wait } = fixture(t);
  const id = ask();
  approve(id)('requested', { ...waiting });
  assert.equal(await wait({ chat: other }), null);
  assert.equal(await wait({ chat: undefined }), null);
  adopt(id, undefined, { home });
  assert.equal(asks.get(id).chat, chat);
  adopt(id, other, { home });
  assert.equal(await wait(), null);
  assert.match(await wait({ chat: other }), /Run this/);
  // An agent that names no chat is left to wait by itself.
  const silent = ask({ chat: undefined });
  approve(silent)('requested', { ...waiting });
  assert.equal(await wait({ chat: undefined }), null);
  assert.equal(chatOf({ CLAUDE_CODE_SESSION_ID: chat }), chat);
  for (const value of [undefined, '', '../x', chat + '/..'])
    assert.equal(chatOf({ CLAUDE_CODE_SESSION_ID: value }), undefined);
});

test("nothing wakes a chat about the user's own choice or an old review", async (t) => {
  const { asks, ask, approve, wait } = fixture(t);
  asks.update(ask(), 'requested', { status: 'declined' });
  asks.cancel(ask());
  approve(ask())('requested', { ...waiting, status: 'cancelled' });
  asks.update(ask(), 'requested', { status: 'approved', review: 'f'.repeat(32) });
  // The agent had the findings, pushed nothing and told the user why.
  approve(ask())('requested', { ...waiting, status: 'paused', reason: 'Late', returned: 1 });
  assert.equal(await wait({ reopened: true }), null);
  // The PR moved before approval, so the agent has to ask again.
  asks.update(ask(), 'requested', { status: 'cancelled', reason: 'The PR changed. Ask again.' });
  assert.match(await wait(), /Run this/);
});

test('a day-old answer stays quiet', async (t) => {
  const { ask, approve, wait } = fixture(t);
  approve(ask())('requested', { ...waiting });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + askLife });
  assert.equal(await wait({ reopened: true }), null);
});

test('the newest listener takes over and leaves nothing behind', async (t) => {
  const { home, ask, approve, wait } = fixture(t);
  const id = ask();
  const first = wait();
  await delay(20);
  const second = wait();
  assert.equal(await first, null);
  approve(id)('requested', { ...waiting });
  assert.match(await second, /Run this/);
  assert.deepEqual(readdirSync(join(home, '.hypher/pilot-requests')), [id + '.json']);
});

test('the agent is told to stop waiting only when Hypher can wake it', async (t) => {
  const { home, ask, approve } = fixture(t);
  const id = ask();
  const text = async (wakes, fixed = false) =>
    (await answer(id, fixed, { home, wakes, patience: 0 })).text;
  assert.match(await text(true), /Not approved yet[\s\S]*end your turn/);
  assert.doesNotMatch(await text(true), /Run this|ask\.mjs/);
  assert.match(await text(false), /Not approved yet[\s\S]*Run this to keep waiting/);
  approve(id)('requested', { ...waiting, status: 'reviewing' });
  assert.match(await text(true), /Codex is reading[\s\S]*end your turn/);
});

test('turning pickup on and off changes only the Hypher entries', (t) => {
  const { home } = fixture(t);
  assert.throws(() => setPickup(home, true), /Open it once/);
  assert.equal(setPickup(home, false), false);
  const folder = join(home, '.claude');
  const file = join(folder, 'settings.json');
  mkdirSync(folder);
  const mine = {
    model: 'opus',
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/x/.hypher/check' }] }],
    },
  };
  // Dotfile managers link this file. Keep the link and its permissions.
  const real = join(home, 'dotfiles.json');
  writeFileSync(real, JSON.stringify(mine));
  chmodSync(real, 0o600);
  symlinkSync(real, file);
  const now = () => JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(pickupOn(home), false);
  assert.equal(setPickup(home, true), true);
  assert.equal(setPickup(home, true), true);
  assert.equal(pickupOn(home), true);
  assert.ok(lstatSync(file).isSymbolicLink());
  assert.equal(statSync(real).mode & 0o777, 0o600);
  assert.equal(now().hooks.Stop.length, 2);
  assert.deepEqual(now().hooks.Stop[0], mine.hooks.Stop[0]);
  const [{ matcher, hooks }] = now().hooks.SessionStart;
  assert.equal(matcher, 'resume');
  assert.equal(hooks[0].asyncRewake, true);
  assert.equal(hooks[0].timeout, 86400);
  // Another copy of the app is not this one.
  writeFileSync(real, readFileSync(real, 'utf8').replaceAll('/pickup.mjs', '/moved/pickup.mjs'));
  assert.equal(pickupOn(home), false);
  assert.equal(setPickup(home, true), true);
  assert.equal(now().hooks.Stop.length, 2);
  assert.equal(setPickup(home, false), false);
  assert.deepEqual(now(), mine);

  writeFileSync(real, JSON.stringify({ ...mine, disableAllHooks: true }));
  assert.equal(setPickup(home, true), false);
  setPickup(home, false);
  writeFileSync(real, '{ broken');
  assert.throws(() => setPickup(home, true), /not valid JSON.*unchanged/);
  assert.throws(() => setPickup(home, false), /not valid JSON/);
  assert.equal(readFileSync(real, 'utf8'), '{ broken');
  assert.equal(pickupOn(home), false);
  // An agent with its own settings folder does not run the hooks above.
  const elsewhere = { CLAUDE_CONFIG_DIR: join(home, 'elsewhere') };
  writeFileSync(real, '{}');
  setPickup(home, true);
  assert.equal(pickupOn(home, elsewhere), false);
});

test('the saved command stays silent, wakes with code 2 and ends with its chat', async (t) => {
  const { home, ask, approve } = fixture(t);
  mkdirSync(join(home, '.claude'));
  setPickup(home, true);
  const settings = JSON.parse(readFileSync(join(home, '.claude/settings.json'), 'utf8'));
  const { command } = settings.hooks.Stop[0].hooks[0];
  const run = (input, script = command) => {
    const child = spawn('/bin/sh', ['-c', script], {
      env: { HOME: home, PATH: process.env.PATH },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    t.after(() => child.kill());
    let out = '';
    for (const pipe of [child.stdout, child.stderr]) pipe.on('data', (data) => (out += data));
    child.stdin.on('error', () => {});
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
    return new Promise((resolve) => child.on('close', (code) => resolve({ code, out })));
  };
  const quiet = { code: 0, out: '' };
  assert.deepEqual(await run({ session_id: chat }), quiet);
  assert.deepEqual(await run('not json'), quiet);
  assert.deepEqual(await run({ session_id: chat }, command.replaceAll('pickup.mjs', 'x')), quiet);

  const id = ask();
  // The chat is killed. Its listener must notice and end by itself.
  const inner = `(${command}) <"$HOME/input" & echo $! >"$HOME/pid"; sleep 0.6; kill -9 $$`;
  writeFileSync(join(home, 'input'), JSON.stringify({ session_id: chat }));
  await run('', inner);
  const pid = Number(readFileSync(join(home, 'pid'), 'utf8'));
  let running = true;
  for (let i = 0; i < 60 && running; i++) {
    await delay(50);
    try {
      process.kill(pid, 0);
    } catch {
      running = false;
    }
  }
  assert.equal(running, false);

  approve(id)('requested', { ...waiting });
  const { code, out } = await run({ session_id: chat, source: 'resume' });
  assert.equal(code, 2);
  assert.match(out, new RegExp(`^Hypher has news[\\s\\S]* wait ${id}\\n$`));
});
