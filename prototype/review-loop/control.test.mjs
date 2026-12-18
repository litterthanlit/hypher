import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmedLine, resumeReviewer } from './control.mjs';

const thread = { id: 'bound', cwd: '/synthetic' };
const prompt = 'Synthetic request';
const line = 'CHECK 1111111111111111';
const turn = {
  id: 'second',
  status: 'completed',
  items: [
    { type: 'userMessage', content: [{ type: 'text', text: prompt }] },
    { type: 'agentMessage', text: line },
  ],
};
const prior = { id: 'first', status: 'completed' };

const reviewer = {
  session: thread.id,
  cwd: thread.cwd,
  ids: ['first'],
  pid: 1,
  settings: { model: 'test' },
};
function fakeHost({ busy = false, interveningTurn = false } = {}) {
  const calls = [];
  let resumed = false;
  const ready = { ...prior, items: [{ type: 'agentMessage', text: 'READY' }] };
  return {
    pid: 2,
    calls,
    async call(method, { threadId }) {
      assert.equal(threadId, thread.id);
      calls.push(method);
      if (method === 'thread/read') return { thread: { ...thread, status: { type: 'notLoaded' } } };
      if (method === 'thread/turns/list')
        return { data: resumed && interveningTurn ? [ready, turn] : [ready] };
      assert.equal(method, 'thread/resume');
      if (busy)
        throw Error('thread/resume failed: -32600 thread bound already has an active writer');
      resumed = true;
      return {
        thread: { ...thread, status: { type: 'idle' } },
        modelProvider: 'openai',
        model: 'test',
        approvalPolicy: 'never',
        sandbox: { type: 'readOnly', networkAccess: false },
      };
    },
  };
}

test('a process-local notLoaded status cannot override an active writer', async () => {
  const host = fakeHost({ busy: true });
  await assert.rejects(
    resumeReviewer(host, reviewer, Number.MAX_SAFE_INTEGER),
    /Blocked.*active writer/,
  );
  assert.deepEqual(host.calls, ['thread/read', 'thread/turns/list', 'thread/resume']);
});

test('never resume an expired request or dispatch after a competing turn', async () => {
  const expired = fakeHost();
  await assert.rejects(resumeReviewer(expired, reviewer, 0), /Expired/);
  assert.ok(!expired.calls.includes('thread/resume'));
  const changed = fakeHost({ interveningTurn: true });
  await assert.rejects(
    resumeReviewer(changed, reviewer, Number.MAX_SAFE_INTEGER),
    /history changed/,
  );
  await resumeReviewer(fakeHost(), reviewer, Number.MAX_SAFE_INTEGER);
});

// A host read and the exact completed turn must corroborate each apparent reply.
function check(overrides = {}) {
  return confirmedLine({
    target: { session: thread.id, cwd: thread.cwd },
    thread,
    turns: [prior, turn],
    ids: ['first', 'second'],
    prompt,
    ...overrides,
  });
}

test('only the exact stored host thread and turn can supply a reply', () => {
  assert.equal(check(), line);
  for (const change of [
    { thread: { ...thread, id: 'same-name-chat' } },
    { thread: { ...thread, cwd: '/other' } },
    { turns: [turn] },
    { turns: [prior, turn, turn] },
    { turns: [prior, { ...turn, id: 'different' }] },
    { turns: [prior, { ...turn, status: 'failed' }] },
    { prompt: 'Other request' },
  ])
    assert.throws(() => check(change));
});

test('a command, a second user input or an ambiguous answer cannot accompany a reply', () => {
  for (const extra of [{ type: 'commandExecution' }, ...turn.items]) {
    assert.throws(() => check({ turns: [prior, { ...turn, items: [...turn.items, extra] }] }));
  }
  const [user, agent] = turn.items;
  assert.throws(() =>
    check({
      turns: [
        prior,
        { ...turn, items: [{ ...user, content: [...user.content, ...user.content] }, agent] },
      ],
    }),
  );
});
