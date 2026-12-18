import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { create, message } from './ping.mjs';
import { listenForReply } from './backend.mjs';
const request = {
  ...create(randomUUID(), randomUUID()),
  path: '/reply/' + randomBytes(24).toString('hex'),
};
const answer = 'NEON-PONG ' + request.id + ' ' + (request.a + request.b);

test('the callback prompt is synthetic and rejects other addresses', () => {
  const prompt = message({ ...request, origin: 'https://synthetic-test.trycloudflare.com' });
  assert.ok(prompt.includes(request.path));
  assert.ok(!prompt.includes(request.project) && !prompt.includes(request.conversation));
  assert.throws(() => message({ ...request, origin: 'https://example.org' }));
  assert.throws(() =>
    message({ ...request, origin: 'https://test.trycloudflare.com', path: '/other' }),
  );
});

test('accept one fresh, correct answer only', async (t) => {
  const box = await listenForReply(request);
  t.after(() => box.close());
  const url = box.address + request.path;
  const post = (body, target = url) => fetch(target, { method: 'POST', body });
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await post(answer, box.address + '/wrong')).status, 404);
  assert.equal((await post(message(request))).status, 404);
  assert.equal((await post(answer + '1')).status, 404);
  assert.equal((await post('NEON-PONG 0123456789abcdef 121')).status, 404);
  assert.equal((await post(answer)).status, 204);
  assert.equal(await box.result, answer);
  assert.equal((await post(answer)).status, 404);
});
test('a late callback is refused', async (t) => {
  const box = await listenForReply({ ...request, expires: 0 });
  t.after(() => box.close());
  const r = await fetch(box.address + request.path, { method: 'POST', body: answer });
  assert.equal(r.status, 404);
});

test('a consultation takes one bounded text reply with the expected request ID', async (t) => {
  const packet = { ...request, topic: 'wake', origin: 'https://test.trycloudflare.com' };
  assert.match(message(packet), /Codex desktop app/);
  assert.throws(() => message({ ...packet, topic: 'other' }));
  assert.throws(() => message({ ...packet, origin: undefined }));
  const box = await listenForReply(packet);
  t.after(() => box.close());
  const post = (body) => fetch(box.address + packet.path, { method: 'POST', body });
  const prefix = 'NEON-IDEA ' + packet.id + ' ';
  const idea = 'A sample response for a bounded architecture question with no executable actions.';
  for (const bad of [
    answer,
    idea,
    prefix,
    prefix + 'A'.repeat(2000),
    prefix + idea + '\nmore',
    prefix + idea + '\x1b',
    'NEON-IDEA 0000000000000000 ' + idea,
  ]) {
    assert.equal((await post(bad)).status, 404);
  }
  assert.equal((await post(prefix + idea)).status, 204);
  assert.equal(await box.result, prefix + idea);
  assert.equal((await post(prefix + idea)).status, 404);
});

test('the follow-up challenges the first proposal and needs its own reply ID', () => {
  const first = { ...request, topic: 'wake', origin: 'https://test.trycloudflare.com' };
  const second = { ...first, topic: 'challenge', id: randomBytes(8).toString('hex') };
  assert.match(message(second), /notLoaded/);
  assert.ok(!message(second).includes(first.id));
  assert.ok(message(second).includes('NEON-IDEA ' + second.id));
});

import { spawnSync } from 'node:child_process';
import { mkdtempSync, symlinkSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
test('the sidecar entry point runs through a macOS-style aliased path', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hypher-alias-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const alias = join(dir, 'alias');
  symlinkSync(fileURLToPath(new URL('.', import.meta.url)), alias, 'dir');
  const packet = join(dir, 'test.json');
  const result = spawnSync(process.execPath, [
    join(alias, 'ping.mjs'),
    'create',
    packet,
    randomUUID(),
    randomUUID(),
  ]);
  assert.equal(result.status, 0);
  assert.ok(existsSync(packet), 'CLI entry point did not execute');
});
