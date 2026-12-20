import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePr, inspect, snapshot } from './source.mjs';

const a = 'a'.repeat(40),
  b = 'b'.repeat(40),
  c = 'c'.repeat(40),
  d = 'd'.repeat(40);
const url = 'https://github.com/acme/app/pull/42';
const metadata = {
  number: 42,
  state: 'OPEN',
  isCrossRepository: false,
  baseRefName: 'main',
  headRefName: 'feature/test',
  baseRefOid: a,
  headRefOid: b,
};
const pin = {
  repo: 'acme/app',
  number: 42,
  baseBranch: 'main',
  headBranch: 'feature/test',
  base: a,
  head: b,
};

test('parsePr accepts only exact safe GitHub PR URLs', () => {
  assert.deepEqual(parsePr(url), { repo: 'acme/app', number: 42 });
  for (const bad of [
    url + '?x=1',
    url + '/',
    url.replace('/42', '/0'),
    url.replace('/42', '/042'),
    'https://github.com/acme/../pull/1',
    'https://user@github.com/acme/app/pull/1',
    'https://github.com/acme/app/pull/9007199254740992',
  ])
    assert.throws(() => parsePr(bad));
});

test('inspect verifies metadata and local origin', () => {
  const calls = [];
  const run = (program, args) => {
    calls.push([program, args]);
    return program === 'gh' ? JSON.stringify(metadata) : 'git@github.com:acme/app.git\n';
  };
  assert.deepEqual(inspect(url, run), pin);
  assert.deepEqual(calls[0], [
    'gh',
    [
      'pr',
      'view',
      '42',
      '--repo',
      'acme/app',
      '--json',
      'number,state,isCrossRepository,baseRefName,headRefName,baseRefOid,headRefOid',
    ],
  ]);
  for (const change of [
    { state: 'CLOSED' },
    { isCrossRepository: true },
    { headRefOid: 'B'.repeat(40) },
    { headRefName: '-bad' },
    { number: 43 },
  ]) {
    assert.throws(() =>
      inspect(url, (p) =>
        p === 'gh' ? JSON.stringify({ ...metadata, ...change }) : 'https://github.com/acme/app.git',
      ),
    );
  }
  assert.throws(() =>
    inspect(url, (p) =>
      p === 'gh' ? JSON.stringify(metadata) : 'https://github.com/other/app.git',
    ),
  );
});

test('snapshot reads changed committed blobs by hash', () => {
  const calls = [];
  const run = (program, args) => {
    assert.equal(program, 'git');
    calls.push(args);
    if (args.includes('merge-base')) return c + '\n';
    if (args.includes('--unified=0')) return '@@ -1 +1 @@\n-before\n+after\n';
    if (args.includes('diff'))
      return `:100644 100644 ${a} ${b} M\0src/app/page.tsx\0:000000 100644 ${'0'.repeat(40)} ${d} A\0README.md\0`;
    if (args.includes('cat-file')) {
      const content = args.at(-1) === a ? 'before' : args.at(-1) === b ? 'after' : 'new';
      return args.includes('-s') ? String(Buffer.byteLength(content)) : content;
    }
    throw Error('unexpected');
  };
  assert.deepEqual(snapshot(pin, run), {
    ancestor: c,
    files: [
      {
        path: 'src/app/page.tsx',
        before: 'before',
        after: 'after',
        changed: { before: [[1, 1]], after: [[1, 1]] },
      },
      { path: 'README.md', before: null, after: 'new', changed: null },
    ],
  });
  assert.ok(calls.every((args) => args[0] === '--no-replace-objects'));
  assert.ok(calls.find((args) => args.includes('diff')).includes('--no-ext-diff'));
});

test('snapshot rejects unsafe paths, modes, binary and oversized content', () => {
  const makeRun =
    (path, mode = '100644', content = 'ok') =>
    (_p, args) =>
      args.includes('merge-base')
        ? c
        : args.includes('diff')
          ? `:100644 ${mode} ${a} ${b} M\0${path}\0`
          : args.includes('-s')
            ? String(Buffer.byteLength(content))
            : content;
  for (const path of ['../secret', '.env.local', 'keys/private.key', 'a\nfile', 'a//b'])
    assert.throws(() => snapshot(pin, makeRun(path)));
  assert.throws(() => snapshot(pin, makeRun('file', '120000')));
  assert.throws(() => snapshot(pin, makeRun('file', '100644', 'a\0b')));
  assert.throws(() => snapshot(pin, makeRun('file', '100644', 'a\x01b')));
  assert.throws(() => snapshot(pin, makeRun('file', '100644', 'x'.repeat(204801))));
});

test('snapshot rejects malformed diffs and more than 32 files', () => {
  const entry = (index) => `:100644 100644 ${a} ${b} M\0file${index}.js\0`;
  for (const raw of [
    entry(1).slice(0, -1),
    Array.from({ length: 33 }, (_, i) => entry(i)).join(''),
    entry(1) + entry(1),
  ]) {
    assert.throws(() => snapshot(pin, (_p, args) => (args.includes('merge-base') ? c : raw)));
  }
});

test('multi-page reviews accept up to 32 regular files and stop before reading a 33rd', () => {
  const snapshotWith = (count) =>
    snapshot(pin, (_p, args) => {
      if (args.includes('merge-base')) return c;
      if (args.includes('diff'))
        return Array.from(
          { length: count },
          (_, i) => ':000000 100644 ' + '0'.repeat(40) + ' ' + b + ' A\0file' + i + '.js\0',
        ).join('');
      if (count > 32) assert.fail('overflow must stop before reading blobs');
      return args.includes('-s') ? '2' : 'ok';
    });
  assert.equal(snapshotWith(21).files.length, 21);
  assert.equal(snapshotWith(32).files.length, 32);
  assert.throws(() => snapshotWith(33), /32 files/);
});

test('a short edit in a large file stays eligible while raw reads stay bounded', () => {
  const mock = (count, size) => (_p, args) => {
    if (args.includes('merge-base')) return c;
    if (args.includes('--unified=0')) return '@@ -1 +1 @@\n-x\n+y\n';
    if (args.includes('diff'))
      return Array.from(
        { length: count },
        (_, i) => ':100644 100644 ' + a + ' ' + b + ' M\0file' + i + '.json\0',
      ).join('');
    if (args.includes('-s')) return String(size);
    return (
      (args.at(-1) === a ? 'x' : 'y') +
      '\n' +
      'record\n'.repeat(Math.ceil(size / 7)).slice(0, size - 2)
    );
  };
  assert.equal(snapshot(pin, mock(1, 450000)).files.length, 1);
  assert.throws(() => snapshot(pin, mock(1, 524289)), /512 KiB/);
  assert.throws(() => snapshot(pin, mock(3, 450000)), /2 MiB/);
});
