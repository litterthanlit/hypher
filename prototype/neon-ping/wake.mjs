// Opt-in local test. Never accept a caller's thread ID, prompt, or working directory.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

export function defaultModel(models) {
  const model = models.find((m) => m.isDefault && !m.hidden)?.model;
  assert.ok(model, 'No visible default model in signed-in Codex catalog');
  return model;
}

export function checkDormant(target, thread, turns) {
  // notLoaded is process-local. We also know our only previous owner exited.
  assert.equal(thread.id, target.threadId);
  assert.equal(thread.cwd, target.cwd);
  assert.equal(thread.status.type, 'notLoaded');
  assert.equal(turns.length, 1);
  assert.equal(turns[0].id, target.first);
  assert.equal(turns[0].status, 'completed');
}

export function claimOnce(dir, target) {
  // One wake per disposable directory. An uncertain dispatch stays claimed.
  try {
    writeFileSync(join(dir, 'pending.json'), JSON.stringify(target), {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    });
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
}

export function requestText({ marker }) {
  return (
    'Hypher wake ' +
    marker +
    '. Recall the word from the first user message in this chat. ' +
    'Reply with exactly AWAKE followed by a space, that word, a space and ' +
    marker +
    '. No punctuation or tools. If unknown, reply UNKNOWN.'
  );
}

// Use a fresh private stdio connection for each stage. No web listener or credential copying.
export async function withServer(cwd, action, timeoutMs = 150000) {
  const { HOME, USER, LOGNAME, PATH, TMPDIR, LANG } = process.env;
  const child = spawn('codex', ['app-server', '--listen', 'stdio://'], {
    cwd,
    env: { HOME, USER, LOGNAME, PATH, TMPDIR, LANG },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const closed = once(child, 'close');
  const timeout = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (data) => child.stdin.write(JSON.stringify(data) + '\n');
  let serial = 0;
  async function receive(match) {
    for (;;) {
      const { value, done } = await lines.next();
      if (done) throw Error('App server closed before confirmation. Do not retry this event.');
      const msg = JSON.parse(value);
      if (msg.id !== undefined && msg.method) throw Error('Unexpected host request: ' + msg.method);
      if (match(msg)) return msg;
    }
  }
  async function call(method, params) {
    const id = ++serial;
    send({ id, method, params });
    const msg = await receive((m) => m.id === id);
    if (msg.error)
      throw Error(method + ' failed: ' + msg.error.code + ' ' + msg.error.message.slice(0, 160));
    return msg.result;
  }
  async function ask(threadId, text, outputSchema) {
    const { turn } = await call('turn/start', {
      threadId,
      outputSchema,
      input: [{ type: 'text', text, text_elements: [] }],
      approvalPolicy: 'never',
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
    });
    const { params } = await receive(
      (m) =>
        m.method === 'turn/completed' &&
        m.params.threadId === threadId &&
        m.params.turn.id === turn.id,
    );
    if (params.turn.status !== 'completed')
      throw Error(
        'Turn ' + params.turn.status + ' ' + (params.turn.error?.message?.slice(0, 160) ?? ''),
      );
    return turn.id;
  }
  try {
    await call('initialize', {
      clientInfo: { name: 'hypher_wake', title: 'Hypher wake test', version: '0.1.0' },
    });
    send({ method: 'initialized' });
    const { account } = await call('account/read', { refreshToken: false });
    assert.equal(account?.type, 'chatgpt', 'Existing ChatGPT sign-in required');
    return await action({ call, ask, pid: child.pid });
  } finally {
    child.stdin.end();
    const stop = setTimeout(() => child.kill('SIGTERM'), 2500);
    await closed;
    clearTimeout(stop);
    clearTimeout(timeout);
    console.log('Closed Codex process', child.pid);
  }
}

export function checkSession(session, cwd) {
  assert.equal(session.thread.cwd, cwd);
  assert.ok(session.thread.id && session.thread.id !== process.env.CODEX_THREAD_ID);
  assert.equal(session.modelProvider, 'openai');
  assert.equal(session.approvalPolicy, 'never');
  assert.equal(session.sandbox.type, 'readOnly');
  assert.equal(session.sandbox.networkAccess, false);
}

export async function history(call, threadId) {
  const page = await call('thread/turns/list', {
    threadId,
    sortDirection: 'asc',
    limit: 4,
    itemsView: 'full',
  });
  assert.ok(!page.nextCursor);
  return page.data;
}

export function reply(turn) {
  assert.equal(turn.status, 'completed');
  assert.ok(
    turn.items.every((i) =>
      ['agentMessage', 'userMessage', 'reasoning', 'hookPrompt'].includes(i.type),
    ),
    'Unexpected activity in disposable chat',
  );
  return turn.items
    .filter((i) => i.type === 'agentMessage')
    .at(-1)
    ?.text.trim();
}

async function dispatch(dir, target, settings) {
  if (!claimOnce(dir, target)) return { duplicate: true };
  const { threadId, cwd } = target;
  return withServer(cwd, async ({ call, ask, pid }) => {
    assert.notEqual(pid, target.previousPid);
    const { thread } = await call('thread/read', { threadId });
    const turns = await history(call, threadId);
    checkDormant(target, thread, turns);
    assert.equal(reply(turns[0]), 'READY');
    console.log('Matched dormant thread', threadId, 'in new process', pid);
    const session = await call('thread/resume', { ...settings, threadId, excludeTurns: true });
    checkSession(session, cwd);
    assert.equal(session.model, settings.model);
    assert.equal(session.thread.id, threadId);
    assert.equal(session.thread.status.type, 'idle');
    return { second: await ask(threadId, requestText(target)) };
  });
}

export async function prepareWake() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-wake-')));
  const cwd = join(dir, 'empty');
  mkdirSync(cwd, { mode: 0o700 });
  const settings = {
    cwd,
    sandbox: 'read-only',
    approvalPolicy: 'never',
    modelProvider: 'openai',
    developerInstructions:
      'This is a disposable memory test. Respond only with requested text. Never use tools, files, apps or external services.',
  };
  const word = 'kiwi-' + randomBytes(6).toString('hex');
  console.log('Private test folder', dir);
  const target = await withServer(cwd, async ({ call, ask, pid }) => {
    settings.model = defaultModel((await call('model/list', { includeHidden: false })).data);
    console.log('Selected CLI default for this disposable chat', settings.model);
    const session = await call('thread/start', { ...settings, ephemeral: false });
    checkSession(session, cwd);
    assert.equal(session.model, settings.model);
    assert.equal(session.thread.ephemeral, false);
    const threadId = session.thread.id;
    console.log('Created disposable thread', threadId, 'process', pid, 'signed in via ChatGPT');
    const first = await ask(
      threadId,
      'Hypher disposable test. Remember the word ' +
        word +
        ' for the next turn. Do not use any tools. Reply only READY.',
    );
    return { cwd, threadId, first, previousPid: pid };
  });
  // Only release the one-use function after the creator process has exited.
  return async (marker) => {
    assert.ok(typeof marker === 'string' && /^[a-f0-9]{8}$/.test(marker));
    return completeWake(dir, { ...target, marker }, settings, word);
  };
}

async function completeWake(dir, target, settings, word) {
  const start = Date.now();
  console.log('Hypher wake signal', target.marker);
  const { second } = await dispatch(dir, target, settings);
  assert.ok(second && second !== target.first);
  const elapsedMs = Date.now() - start;
  // Simulate redelivery before writing a success receipt.
  assert.equal((await dispatch(dir, target, settings)).duplicate, true);
  const { threadId } = target;
  return withServer(target.cwd, async ({ call }) => {
    const { thread } = await call('thread/read', { threadId });
    assert.ok(thread.id === threadId && thread.cwd === target.cwd);
    const turns = await history(call, threadId);
    assert.deepEqual(
      turns.map((t) => t.id),
      [target.first, second],
    );
    const answer = reply(turns[1]);
    const inputs = turns[1].items.filter((i) => i.type === 'userMessage');
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0].content[0].text, requestText(target));
    assert.ok(!requestText(target).includes(word));
    assert.equal(answer, 'AWAKE ' + word + ' ' + target.marker);
    console.log(
      JSON.stringify({
        threadId,
        elapsedMs,
        answer,
        savedTurns: turns.length,
        duplicateBlocked: true,
      }),
    );
    await call('thread/archive', { threadId });
    console.log('Archived disposable thread.');
    return answer;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  if (process.argv.length !== 3 || process.argv[2] !== '--disposable-test')
    throw Error('Requires --disposable-test');
  const wake = await prepareWake();
  await wait(3000);
  await wake(randomBytes(4).toString('hex'));
}
