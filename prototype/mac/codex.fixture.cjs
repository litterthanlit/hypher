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
assert.equal(process.argv[2], 'exec');
assert.ok(process.argv.includes('--ephemeral'));
assert.ok(process.argv.includes('read-only'));
const prompt = fs.readFileSync(0, 'utf8');
if (prompt.includes('Different scope'))
  fs.writeFileSync(process.env.HOME + '/unexpected-agent', 'launched');
const send = (data) => console.log(JSON.stringify(data));
const pending = prompt.includes('Stop this review');
// Publish the real process identity before the controller sees "in progress".
if (pending)
  fs.writeFileSync(process.env.HOME + '/reviewer.pid', String(process.pid), { flag: 'wx' });
send({ type: 'thread.started', thread_id: randomUUID() });
send({ type: 'turn.started' });
if (pending) {
  // A self-exit must never count as a successful cancellation.
  setTimeout(() => {
    fs.writeFileSync(process.env.HOME + '/reviewer-expired', 'timeout');
    process.exit(1);
  }, 10000);
} else {
  const text = JSON.stringify([{ path: 'price.txt', before: null, after: '*1 10' }]);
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
  send({
    type: 'item.completed',
    item: {
      type: 'agent_message',
      text: JSON.stringify({ findings, limitation: 'No runtime test.' }),
    },
  });
  send({ type: 'turn.completed' });
}
