import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { create, message } from './ping.mjs';
import * as exchange from './exchange.mjs';

const packet = {
  ...create(randomUUID(), randomUUID()),
  topic: 'exchange',
  origin: 'https://test.trycloudflare.com',
  path: '/reply/' + randomBytes(24).toString('hex'),
};
const marker = '40ab315f';
const word = 'kiwi-1abc23456def';
const wake = 'NEON-WAKE ' + packet.id + ' ' + marker;
const answer = 'AWAKE ' + word + ' ' + marker;
const receipt = 'NEON-RECEIVED ' + packet.id + ' ' + marker + ' ' + word;

test('Neon gets the one-time address and no Codex word, marker or private identifiers', () => {
  const prompt = message(packet);
  assert.ok(prompt.includes(packet.origin + packet.path));
  assert.ok(prompt.includes('NEON-WAKE ' + packet.id));
  assert.ok(prompt.includes('NEON-RECEIVED ' + packet.id));
  for (const secret of [marker, word, packet.project, packet.conversation]) {
    assert.ok(!prompt.includes(secret));
  }
  assert.throws(() => message({ ...packet, origin: undefined }));
  assert.throws(() => message({ ...packet, origin: 'http://example.org' }));
});

async function setup(t, p = packet) {
  const box = await exchange.listenForWake(p);
  t.after(() => box.close());
  const post = (body, path = p.path) => fetch(box.address + path, { method: 'POST', body });
  return { box, post };
}

test('only one valid request wakes Codex, only a matching second POST counts as receipt', async (t) => {
  const { box, post } = await setup(t);
  let calls = 0;
  assert.equal((await post(wake)).status, 404);
  let release, started;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  box.arm(async (value) => {
    assert.equal(value, marker);
    calls++;
    started();
    await waiting;
    return answer;
  });
  assert.equal((await post(wake, '/wrong')).status, 404);
  for (const body of [
    receipt,
    wake + ' more',
    wake.replace(packet.id, '0000000000000000'),
    wake + '\n',
    wake.replace(marker, 'do stuff'),
    'a'.repeat(90),
  ]) {
    assert.equal((await post(body)).status, 404);
  }
  assert.equal(calls, 0);
  const first = post(wake);
  await ready;
  assert.equal((await post(wake)).status, 404);
  release();
  const response = await first;
  assert.equal(response.status, 200);
  assert.equal(await response.text(), answer);
  for (const body of [
    wake,
    answer,
    receipt.replace(marker, 'aaaaaaaa'),
    receipt.replace(word, 'kiwi-000000000000'),
  ]) {
    assert.equal((await post(body)).status, 404);
  }
  assert.equal((await post(receipt)).status, 204);
  assert.equal((await box.result).receipt, receipt);
  assert.equal((await post(receipt)).status, 404);
  assert.equal(calls, 1);
});

test('expired signal never starts a turn', async (t) => {
  const { box, post } = await setup(t, { ...packet, expires: 0 });
  let calls = 0;
  box.arm(async () => {
    calls++;
    return answer;
  });
  assert.equal((await post(wake)).status, 404);
  assert.equal(calls, 0);
});

test('unexpected model output is withheld and the wake stays spent', async (t) => {
  const { box, post } = await setup(t);
  box.arm(async () => answer + ' unsafe text');
  const response = await post(wake);
  assert.equal(response.status, 502);
  assert.equal(await response.text(), '');
  assert.ok((await box.result).error);
  assert.equal((await post(wake)).status, 404);
});
