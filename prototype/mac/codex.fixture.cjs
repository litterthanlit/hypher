#!/usr/bin/env node
// Offline test executable. The fake host reads only the disposable price change.
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
assert.equal(process.env.OPENAI_API_KEY, undefined);
if (process.argv[2] === 'login') {
  console.log('Logged in using ChatGPT');
  process.exit(0);
}
const saved = process.env.HOME + '/codex-thread.json';
if (process.argv[2] === 'app-server') {
  require('node:readline')
    .createInterface({ input: process.stdin })
    .on('line', (line) => {
      const { id, method } = JSON.parse(line);
      if (!id) return;
      const { thread, turns } = fs.existsSync(saved) ? JSON.parse(fs.readFileSync(saved)) : {};
      const result = {
        initialize: {},
        'account/read': { account: { type: 'chatgpt' } },
        'model/list': {
          data: [
            { id: 'fixture', model: 'fixture', isDefault: true, hidden: false },
            { id: 'astra', model: 'gpt-6-astra', isDefault: false, hidden: false },
          ],
        },
        'thread/read': { thread },
        'thread/turns/list': { data: turns },
      }[method];
      console.log(JSON.stringify({ id, result }));
    });
  return;
}
assert.equal(process.argv[2], 'exec');
const watched = !process.argv.includes('--ephemeral');
assert.ok(process.argv.includes('read-only'));
const prompt = fs.readFileSync(0, 'utf8');
if (prompt.includes('Different scope'))
  fs.writeFileSync(process.env.HOME + '/unexpected-agent', 'launched');
const send = (data) => console.log(JSON.stringify(data));
const pending = prompt.includes('Stop this review');
// Publish the real process identity before the controller sees "in progress".
if (pending)
  fs.writeFileSync(process.env.HOME + '/reviewer.pid', String(process.pid), { flag: 'wx' });
const previous = process.argv.includes('resume') ? JSON.parse(fs.readFileSync(saved)) : null;
if (previous) assert.ok(process.argv.includes(previous.thread.id));
const thread = previous?.thread.id ?? randomUUID();
send({ type: 'thread.started', thread_id: thread });
send({ type: 'turn.started' });
if (pending) {
  // A self-exit must never count as a successful cancellation.
  setTimeout(() => {
    fs.writeFileSync(process.env.HOME + '/reviewer-expired', 'timeout');
    process.exit(1);
  }, 10000);
} else {
  const text = JSON.stringify([
    previous
      ? { path: 'price.txt', after: '1 12' }
      : { path: 'price.txt', before: null, after: '*1 10' },
  ]);
  const findings = prompt.includes('Check a guest price')
    ? [
        {
          requirement: 1,
          file: 1,
          side: 'after',
          line: 1,
          severity: 'important',
          behavior: 'Guests see the wrong price.',
          reproduce: 'Try a signed-out checkout.',
        },
      ]
    : [];
  send({
    type: 'item.completed',
    item: {
      type: 'mcp_tool_call',
      server: 'hypher_snapshot',
      tool: 'read_change',
      status: 'completed',
      result: { content: [{ type: 'text', text }] },
    },
  });
  const answer = JSON.stringify(
    previous
      ? {
          issues: [{ id: 'F1', state: 'fixed', file: 1, line: 1, reason: 'Guest price restored.' }],
          limitation: 'Static review only.',
        }
      : { findings, limitation: 'No runtime test.' },
  );
  if (watched)
    fs.writeFileSync(
      saved,
      JSON.stringify({
        thread: {
          id: thread,
          cwd: process.cwd(),
          model: process.argv.includes('gpt-6-astra') ? 'gpt-6-astra' : 'fixture',
          modelProvider: 'openai',
          ephemeral: false,
        },
        turns: [
          ...(previous?.turns ?? []),
          {
            id: previous ? 'turn-2' : 'turn-1',
            status: 'completed',
            items: [{ type: 'agentMessage', text: answer }],
          },
        ],
      }),
    );
  send({ type: 'item.completed', item: { type: 'agent_message', text: answer } });
  send({ type: 'turn.completed' });
}
