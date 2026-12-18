import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLoop } from './loop.mjs';

const id = '0123456789abcdef';
const code = 'a1b2c3d4';
const check = `CHECK ${id}`;
const answer = `ANSWER ${id} ${code}`;
const ack = `ACK ${id} ${code}`;

function setup() {
  let time = 100;
  const implementer = { project: 'project', app: 'app', session: 'one', name: 'same' };
  const reviewer = { project: 'project', app: 'app', session: 'two', name: 'same' };
  const loop = createLoop({
    project: 'project',
    implementer,
    reviewer,
    id,
    expires: 200,
    now: () => time,
  });
  return {
    loop,
    implementer,
    reviewer,
    setTime: (value) => {
      time = value;
    },
  };
}

test('routes one request and answer and accepts the matching receipt', () => {
  const { loop, implementer, reviewer } = setup();
  assert.equal(loop.status, 'waiting for request');
  assert.deepEqual(loop.receive(implementer, check), { to: reviewer, line: check });
  assert.equal(loop.status, 'waiting for reviewer');
  assert.deepEqual(loop.receive(reviewer, answer), { to: implementer, line: answer });
  assert.equal(loop.status, 'waiting for receipt');
  assert.equal(loop.receive(implementer, ack), null);
  assert.equal(loop.status, 'complete');
  assert.equal(loop.receive(implementer, check), null);
  loop.disconnect();
  assert.equal(loop.status, 'complete');
});

test('rejects invalid setup', () => {
  const implementer = { project: 'project', app: 'app', session: 'one', name: 'name' };
  const reviewer = { project: 'project', app: 'app', session: 'two', name: 'name' };
  const base = { project: 'project', implementer, reviewer, id, expires: 200, now: () => 100 };
  for (const change of [
    { project: '' },
    { project: 1 },
    { id: '' },
    { id: '0123456789abcdeF' },
    { reviewer: { ...reviewer, session: '  ' } },
    { expires: Number.MAX_SAFE_INTEGER + 1 },
    { id: '0123456789abcde' },
    { id: '0123456789abcdef0' },
    { id: 123 },
    { expires: 1.5 },
    { expires: NaN },
    { now: 100 },
    { implementer: null },
    { reviewer: {} },
    { implementer: { ...implementer, project: '' } },
    { reviewer: { ...reviewer, project: 'another' } },
    { reviewer: { ...reviewer, app: '' } },
    { reviewer: { ...reviewer, session: '' } },
    { reviewer: { ...implementer, name: 'different' } },
  ])
    assert.throws(() => createLoop({ ...base, ...change }));
});

test('a different implementer with the same name can neither start nor confirm the request', () => {
  const { loop, implementer, reviewer } = setup();
  const other = { ...implementer, session: 'idle' };
  assert.equal(loop.receive(other, check), null);
  assert.equal(loop.receive(implementer, check).to, reviewer);
  assert.equal(loop.receive(reviewer, answer).to, implementer);
  assert.equal(loop.receive(other, ack), null);
  assert.equal(loop.status, 'waiting for receipt');
  loop.receive(implementer, ack);
  assert.equal(loop.status, 'complete');
});

test('rejects impersonation, wrong origins, and mutated identity fields', () => {
  const { loop, implementer, reviewer } = setup();
  assert.equal(loop.receive({ ...implementer }, check), null);
  assert.equal(loop.receive(reviewer, check), null);
  for (const field of ['project', 'app', 'session']) {
    const original = implementer[field];
    implementer[field] = 'changed';
    assert.equal(loop.receive(implementer, check), null);
    implementer[field] = original;
  }
  assert.equal(loop.status, 'waiting for request');
  assert.deepEqual(loop.receive(implementer, check), { to: reviewer, line: check });
  assert.equal(loop.receive({ ...reviewer }, answer), null);
  assert.equal(loop.receive(implementer, answer), null);
  reviewer.session = 'changed';
  assert.equal(loop.receive(reviewer, answer), null);
  reviewer.session = 'two';
  assert.deepEqual(loop.receive(reviewer, answer), { to: implementer, line: answer });
  assert.equal(loop.receive({ ...implementer }, ack), null);
  assert.equal(loop.receive(reviewer, ack), null);
  assert.equal(loop.status, 'waiting for receipt');
  assert.equal(loop.receive(implementer, ack), null);
  assert.equal(loop.status, 'complete');
});

test('malformed, duplicate, and out-of-order messages do not advance or redispatch', () => {
  const { loop, implementer, reviewer } = setup();
  for (const line of [
    answer,
    ack,
    '',
    `CHECK ${id} `,
    `check ${id}`,
    `CHECK  ${id}`,
    `CHECK ${id.toUpperCase()}`,
    new String(check),
    null,
  ]) {
    assert.equal(loop.receive(implementer, line), null);
  }
  assert.equal(loop.status, 'waiting for request');
  assert.deepEqual(loop.receive(implementer, check), { to: reviewer, line: check });
  for (const line of [
    check,
    ack,
    `ANSWER ${id} ABCDEF12`,
    `ANSWER ${id} abcdef1`,
    `ANSWER ${id} abcdef123`,
    `ANSWER ${id} ${code} `,
    `ANSWER  ${id} ${code}`,
    `ANSWER 1111111111111111 ${code}`,
  ]) {
    assert.equal(loop.receive(reviewer, line), null);
  }
  assert.equal(loop.receive(implementer, check), null);
  assert.equal(loop.status, 'waiting for reviewer');
  assert.deepEqual(loop.receive(reviewer, answer), { to: implementer, line: answer });
  assert.equal(loop.receive(reviewer, answer), null);
  assert.equal(loop.receive(implementer, `ACK ${id} 00000000`), null);
  assert.equal(loop.receive(implementer, `${ack} `), null);
  assert.equal(loop.status, 'waiting for receipt');
  assert.equal(loop.receive(implementer, ack), null);
  assert.equal(loop.status, 'complete');
});

test('expiration occurs at the cutoff and remains terminal', () => {
  const { loop, implementer, setTime } = setup();
  setTime(199);
  assert.equal(loop.status, 'waiting for request');
  setTime(200);
  assert.equal(loop.receive(implementer, check), null);
  assert.equal(loop.status, 'expired');
  setTime(100);
  loop.disconnect();
  assert.equal(loop.status, 'expired');
  assert.equal(loop.receive(implementer, check), null);
});

test('status checks expiration while waiting for an offline reviewer or receipt', () => {
  for (const stage of ['reviewer', 'receipt']) {
    const { loop, implementer, reviewer, setTime } = setup();
    loop.receive(implementer, check);
    if (stage === 'receipt') loop.receive(reviewer, answer);
    assert.equal(
      loop.status,
      stage === 'reviewer' ? 'waiting for reviewer' : 'waiting for receipt',
    );
    setTime(200);
    assert.equal(loop.status, 'expired');
    assert.equal(
      loop.receive(
        stage === 'reviewer' ? reviewer : implementer,
        stage === 'reviewer' ? answer : ack,
      ),
      null,
    );
  }
});

test('disconnect is idempotent and terminal at each waiting stage', () => {
  for (const stage of ['request', 'reviewer', 'receipt']) {
    const { loop, implementer, reviewer, setTime } = setup();
    if (stage !== 'request') loop.receive(implementer, check);
    if (stage === 'receipt') loop.receive(reviewer, answer);
    loop.disconnect();
    loop.disconnect();
    assert.equal(loop.status, 'disconnected');
    assert.equal(loop.receive(implementer, check), null);
    assert.equal(loop.receive(reviewer, answer), null);
    assert.equal(loop.receive(implementer, ack), null);
    setTime(200);
    assert.equal(loop.status, 'disconnected');
  }
});
