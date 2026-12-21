import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSandbox } from './sandbox.mjs';

const proposal = { path: 'content/checkout.json', guest: true };
const git = (s, ...args) => s.run('git', ['--no-replace-objects', ...args]);
const read = (s, rev, path) => git(s, 'cat-file', 'blob', `${rev}:${path}`);

test('real history and a single direct-child repair preserve data and mode', () => {
  const s = createSandbox();
  try {
    const a = s.inspect();
    assert.deepEqual(
      Object.keys(a).sort(),
      ['base', 'baseBranch', 'head', 'headBranch', 'number', 'repo'].sort(),
    );
    assert.equal(a.repo, 'fixture/checkout');
    assert.equal(a.number, 1);
    assert.equal(git(s, 'merge-base', a.base, a.head).trim(), a.base);
    assert.deepEqual(JSON.parse(read(s, a.base, proposal.path)), { guest: true, expiryDays: 30 });
    assert.deepEqual(JSON.parse(read(s, a.head, proposal.path)), { guest: false, expiryDays: 365 });
    const b = s.apply(a, proposal, () => true);
    assert.equal(git(s, 'cat-file', '-p', b.head).match(/^parent (.+)$/m)[1], a.head);
    assert.deepEqual(JSON.parse(read(s, b.head, proposal.path)), { guest: true, expiryDays: 365 });
    assert.equal(read(s, a.head, 'README.md'), read(s, b.head, 'README.md'));
    assert.match(
      git(
        s,
        'diff',
        '--no-relative',
        '--raw',
        '-z',
        '--no-renames',
        '--no-abbrev',
        '--no-ext-diff',
        '--no-textconv',
        '--ignore-submodules=none',
        a.head,
        b.head,
        '--',
      ),
      /^:100644 100644 [0-9a-f]{40} [0-9a-f]{40} M\0content\/checkout.json\0$/,
    );
    assert.deepEqual(s.inspect(), b);
    assert.throws(() => s.apply(b, proposal, () => true));
    assert.throws(() => s.apply(a, proposal, () => true));
  } finally {
    s.dispose();
  }
});

test('rejects invalid proposals, pins, and authorization without moving refs', () => {
  const s = createSandbox();
  try {
    const a = s.inspect();
    for (const p of [
      null,
      {},
      { ...proposal, extra: 1 },
      { path: 'README.md', guest: true },
      { ...proposal, guest: false },
    ])
      assert.throws(() => s.apply(a, p, () => true));
    for (const pin of [
      null,
      { ...a, base: a.head },
      { ...a, repo: 'other/repo' },
      { ...a, extra: true },
    ])
      assert.throws(() => s.apply(pin, proposal, () => true));
    for (const allow of [
      undefined,
      () => false,
      () => 1,
      () => Promise.resolve(true),
      () => {
        throw Error('no');
      },
    ])
      assert.throws(() => s.apply(a, proposal, allow));
    assert.deepEqual(s.inspect(), a);
    assert.notEqual(s.apply(a, proposal, () => true).head, a.head);
  } finally {
    s.dispose();
  }
});

test('rejects a head moved before or during the final authorization check', () => {
  for (const during of [false, true]) {
    const s = createSandbox();
    try {
      const a = s.inspect();
      if (!during) s.advance();
      assert.throws(() =>
        s.apply(a, proposal, () => {
          if (during) s.advance();
          return true;
        }),
      );
      const moved = s.inspect();
      assert.notEqual(moved.head, a.head);
      assert.equal(git(s, 'cat-file', '-p', moved.head).match(/^parent (.+)$/m)[1], a.head);
    } finally {
      s.dispose();
    }
  }
});

test('read runner denies commands, options, paths, and revision expressions outside its contract', () => {
  const s = createSandbox();
  try {
    const a = s.inspect();
    for (const [program, args] of [
      ['sh', ['-c', 'true']],
      ['git', ['status']],
      ['git', ['--no-replace-objects', 'config', '--list']],
      ['git', ['--no-replace-objects', 'diff', '--output=x', a.base, a.head]],
      ['git', ['--no-replace-objects', 'cat-file', 'blob', 'HEAD:README.md']],
      ['git', ['--no-replace-objects', 'cat-file', 'blob', `${a.head}:../../etc/passwd`]],
      ['git', ['--no-replace-objects', 'merge-base', '--all', a.base, a.head]],
    ])
      assert.throws(() => s.run(program, args));
  } finally {
    s.dispose();
  }
});
