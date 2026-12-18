import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmedLine } from './control.mjs';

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
