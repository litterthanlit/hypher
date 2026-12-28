import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function run(...args) {
  return spawnSync(process.execPath, [fileURLToPath(new URL('./rehearse.mjs', import.meta.url)), ...args],
    { encoding: 'utf8', env: {}, timeout: 5000 });
}

test('rehearsal shows the limits, one answer, and the original contributions on demand', () => {
  const { status, stdout, stderr } = run();
  assert.equal(status, 0, stderr);
  assert.match(stdout, /6 turns.*15 minutes.*no paid overage/);
  assert.match(stdout, /simulated/);
  assert.equal(stdout.match(/Recommendation/g)?.length, 1);
  assert.match(stdout, /Project only \(2 of 3\)/);
  assert.match(stdout, /Dissent · Neon/);
  assert.match(stdout, /Opus · Whole workspace → Project only/);
  assert.doesNotMatch(stdout, /First proposals/);
  const expanded = run('--details');
  assert.equal(expanded.status, 0);
  assert.ok(expanded.stdout.startsWith(stdout));
  assert.match(expanded.stdout, /First proposals/);
  assert.match(expanded.stdout, /Opus challenged Astra/);
  assert.match(expanded.stdout, /Assumption · One workspace can serve several clients/);
  assert.match(expanded.stdout, /Risk · A guest may need several invitations/);
  assert.match(expanded.stdout, /Check · Search for a second project/);
});

test('a split leaves the decision open and Stop prevents the entire second round', () => {
  const split = run('--split');
  assert.equal(split.status, 0);
  assert.match(split.stdout, /No consensus/);
  assert.doesNotMatch(split.stdout, /Recommendation/);
  const stopped = run('--stop');
  assert.equal(stopped.status, 0);
  assert.match(stopped.stdout, /Incomplete.*3 of 6 turns/);
  assert.doesNotMatch(stopped.stdout, /Recommendation|Dissent/);
});

test('no extra mode or custom input can silently run the demo', () => {
  const unexpected = run('--live');
  assert.equal(unexpected.status, 2);
  assert.equal(unexpected.stdout, '');
});
