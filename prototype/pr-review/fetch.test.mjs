import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ensureCommits } from './fetch.mjs';

const base = '1'.repeat(40),
  head = '2'.repeat(40);
const pin = {
  repo: 'owner/repo',
  number: 1,
  baseBranch: 'main',
  headBranch: 'feature',
  base,
  head,
};
function runner({
  present = [],
  configured = 'git@github.com:owner/repo.git',
  resolved = configured,
  fetched = true,
} = {}) {
  const calls = [],
    objects = new Set(present);
  return {
    calls,
    run(cmd, args) {
      calls.push([cmd, args]);
      assert.equal(cmd, 'git');
      if (args.includes('config')) return configured;
      if (args.includes('remote')) return resolved;
      if (args.includes('cat-file')) {
        const sha = args.at(-1);
        if (!objects.has(sha)) throw new Error('private child details');
        return 'commit\n';
      }
      if (args.includes('fetch')) {
        if (fetched) for (const sha of args.slice(args.indexOf('origin') + 1)) objects.add(sha);
        return '';
      }
      throw new Error('unexpected command');
    },
  };
}
test('existing commits need no fetch', () => {
  const r = runner({ present: [base, head] });
  ensureCommits(pin, r.run);
  assert.equal(
    r.calls.some(([, a]) => a.includes('fetch')),
    false,
  );
});
test('fetches only missing exact objects and verifies them', () => {
  const r = runner({ present: [base] });
  ensureCommits(pin, r.run);
  const fetch = r.calls.find(([, a]) => a.includes('fetch'))[1];
  assert.deepEqual(fetch.slice(fetch.indexOf('origin')), ['origin', head]);
  for (const flag of ['--no-tags', '--no-recurse-submodules', '--no-write-fetch-head'])
    assert.ok(fetch.includes(flag));
  assert.equal(r.calls.filter(([, a]) => a.includes('cat-file') && a.at(-1) === head).length, 2);
});
test('rejects invalid pins before commands', () => {
  for (const bad of [
    { ...pin, repo: '../repo' },
    { ...pin, base: '-bad' },
    { ...pin, head: '0'.repeat(40) },
    { ...pin, number: 0 },
  ]) {
    const r = runner();
    assert.throws(() => ensureCommits(bad, r.run));
    assert.equal(r.calls.length, 0);
  }
});
test('rejects unverified and rewritten origin without fetching', () => {
  for (const options of [{ configured: 'https://evil/repo' }, { resolved: 'https://evil/repo' }]) {
    const r = runner(options);
    assert.throws(() => ensureCommits(pin, r.run));
    assert.equal(
      r.calls.some(([, a]) => a.includes('fetch')),
      false,
    );
  }
});
test('unavailable objects fail generically', () => {
  const r = runner({ fetched: false });
  assert.throws(
    () => ensureCommits(pin, r.run),
    (e) => e instanceof Error && !e.message.includes('private child details'),
  );
});
