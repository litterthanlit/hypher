import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkDormant, claimOnce, requestText, defaultModel } from './wake.mjs';

test('use the signed-in CLI catalog default instead of the desktop model override', () => {
  assert.equal(
    defaultModel([{ model: 'other' }, { model: 'available', isDefault: true }]),
    'available',
  );
  assert.throws(() => defaultModel([]));
});

const target = { threadId: 'disposable', cwd: '/empty', first: 'seed', marker: 'abcd1234' };
const thread = { id: target.threadId, cwd: target.cwd, status: { type: 'notLoaded' } };
const turns = [{ id: target.first, status: 'completed' }];

test('only the exact dormant thread and original completed turn are eligible', () => {
  checkDormant(target, thread, turns);
  for (const change of [{ id: 'real-chat' }, { cwd: '/other' }, { status: { type: 'active' } }]) {
    assert.throws(() => checkDormant(target, { ...thread, ...change }, turns));
  }
  for (const history of [
    [],
    [...turns, ...turns],
    [{ id: 'wrong', status: 'completed' }],
    [{ id: target.first, status: 'inProgress' }],
  ]) {
    assert.throws(() => checkDormant(target, thread, history));
  }
});

test('replaying the signal cannot submit another wake even without a receipt', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hypher-claim-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(claimOnce(dir, target), true);
  assert.equal(claimOnce(dir, { ...target }), false);
  assert.throws(() => claimOnce(join(dir, 'missing'), target));
});

test('the wake request carries the new marker, never the secret from the first turn', () => {
  const prompt = requestText({ ...target, secret: 'canary-6756876' });
  assert.ok(prompt.includes(target.marker));
  assert.ok(!prompt.includes('canary-6756876'));
});
