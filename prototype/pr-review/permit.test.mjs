import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openStore } from './store.mjs';
import { offer, claim, valid } from './permit.mjs';

const scope = () => ({
  reviewId: 'a'.repeat(32),
  repo: 'fixture/checkout',
  number: 1,
  base: 'b'.repeat(40),
  head: 'c'.repeat(40),
  baseBranch: 'main',
  headBranch: 'trial',
  issue: 'F1',
  path: 'content/checkout.json',
  check: 'checkout-contract',
  implementer: 'fixture-editor',
  reviewer: 'fixture-reviewer',
  expires: Date.now() + 60000,
  edits: 1,
  updates: 1,
  rechecks: 1,
});
function fixture(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'permit-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return openStore(realpathSync(dir));
}
test('snapshots scope and spends only once', (t) => {
  const store = fixture(t),
    input = scope(),
    original = { ...input };
  const grant = offer(store, input);
  assert.equal(grant.status, 'requested');
  assert.equal(grant.confirmation, `repair ${grant.id}`);
  input.path = 'elsewhere';
  assert.deepEqual(store.get(grant.id).scope, original);
  assert.equal(valid(store, grant.id, original), false);
  assert.equal(claim(store, grant.id, grant.confirmation, original).status, 'spent');
  assert.equal(valid(store, grant.id, original), true);
  assert.throws(() => claim(store, grant.id, grant.confirmation, original));
});
test('invalid attempts are consumed', (t) => {
  const store = fixture(t);
  for (const change of [
    (s) => ({ ...s, headBranch: 'other' }),
    (s) => ({ ...s, reviewId: 'd'.repeat(32) }),
    (s) => ({ ...s, path: 'other' }),
    (s) => ({ ...s, edits: 2 }),
    (s) => ({ ...s, extra: true }),
  ]) {
    const s = scope(),
      grant = offer(store, s);
    assert.throws(() => claim(store, grant.id, grant.confirmation, change(s)));
    assert.throws(() => claim(store, grant.id, grant.confirmation, s));
    assert.equal(valid(store, grant.id, s), false);
  }
  for (const bad of [null, 1, { toString: () => 'repair' }, 'repair x', ' repair ']) {
    const s = scope(),
      grant = offer(store, s);
    assert.throws(() => claim(store, grant.id, bad, s));
    assert.throws(() => claim(store, grant.id, grant.confirmation, s));
    assert.equal(valid(store, grant.id, s), false);
  }
});
test('rejects malformed or excessive offers', (t) => {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const store = fixture(t);
  for (const patch of [
    { edits: 2 },
    { updates: 0 },
    { rechecks: 2 },
    { extra: 1 },
    { reviewId: 'A'.repeat(32) },
    { base: '0'.repeat(40) },
    { head: 'b'.repeat(40) },
    { expires: Date.now() - 1 },
    { expires: Date.now() + 900001 },
    { number: '1' },
    { baseBranch: 'dev' },
  ]) {
    assert.throws(() => offer(store, { ...scope(), ...patch }));
  }
  const missing = scope();
  delete missing.issue;
  assert.throws(() => offer(store, missing));
});
test('cancelled and expired grants fail and valid rechecks held scope', (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const store = fixture(t),
    s = scope(),
    cancelled = offer(store, s);
  store.cancel(cancelled.id);
  assert.throws(() => claim(store, cancelled.id, cancelled.confirmation, s));
  assert.equal(valid(store, cancelled.id, s), false);
  const expiredScope = { ...scope(), expires: Date.now() + 30 },
    expired = offer(store, expiredScope);
  now += 40;
  assert.throws(() => claim(store, expired.id, expired.confirmation, expiredScope));
  assert.equal(valid(store, expired.id, expiredScope), false);
  const g = offer(store, s);
  claim(store, g.id, g.confirmation, s);
  assert.equal(valid(store, g.id, { ...s, head: 'd'.repeat(40) }), false);
  assert.equal(valid(store, '0'.repeat(32), s), false);
});
