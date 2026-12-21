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
        : args.includes('--unified=0')
          ? '@@ -1 +1 @@\n-old\n+' + content + '\n'
          : args.includes('diff')
            ? `:100644 ${mode} ${a} ${b} M\0${path}\0`
            : args.at(-1) === a
              ? args.includes('-s')
                ? '3'
                : 'old'
              : args.includes('-s')
                ? String(Buffer.byteLength(content))
                : content;
  assert.equal(snapshot(pin, makeRun('file')).files.length, 1);
  assert.throws(() => snapshot(pin, makeRun('file', '100644', 'x'.repeat(204801))), /32,000/);
  for (const path of ['../secret', '.env.local', 'keys/private.key', 'a\nfile', 'a//b'])
    assert.throws(() => snapshot(pin, makeRun(path)));
  assert.throws(() => snapshot(pin, makeRun('file', '120000')));
  assert.throws(() => snapshot(pin, makeRun('file', '100644', 'a\0b')));
  assert.throws(() => snapshot(pin, makeRun('file', '100644', 'a\x01b')));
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

const changeRun = (before, after, patch) => (_p, args) => {
  if (args.includes('merge-base')) return c;
  if (args.includes('--unified=0')) return patch;
  if (args.includes('diff')) return `:100644 100644 ${a} ${b} M\0file.txt\0`;
  const content = args.at(-1) === a ? before : after;
  return args.includes('-s') ? String(Buffer.byteLength(content)) : content;
};

const addition = (content) => (_p, args) => {
  if (args.includes('merge-base')) return c;
  if (args.includes('diff')) return `:000000 100644 ${'0'.repeat(40)} ${b} A\0file.txt\0`;
  return args.includes('-s') ? String(Buffer.byteLength(content)) : content;
};

test('snapshot rejects C1 controls and preserves ordinary Unicode, tabs and CRLF', () => {
  const content = 'café\t\u00a0日本語\r\n';
  assert.equal(snapshot(pin, addition(content)).files[0].after, content);
  for (let code = 0x80; code <= 0x9f; code++)
    assert.throws(
      () => snapshot(pin, addition(content + String.fromCharCode(code))),
      /unsupported text/,
    );
});

test('enforces the byte limit on each actual content line', () => {
  assert.equal(snapshot(pin, addition('x'.repeat(32000))).files.length, 1);
  assert.throws(() => snapshot(pin, addition('x'.repeat(32001))), /32,000/);
  assert.throws(() => snapshot(pin, addition('é'.repeat(16001))), /32,000/);
});

test('preserves empty-side anchors and empty files', () => {
  assert.deepEqual(
    snapshot(pin, changeRun('', 'new\n', '@@ -0,0 +1 @@\n+new\n')).files[0].changed,
    { before: [[1, 0]], after: [[1, 1]] },
  );
  assert.deepEqual(
    snapshot(pin, changeRun('old\n', '', '@@ -1 +0,0 @@\n-old\n')).files[0].changed,
    { before: [[1, 1]], after: [[1, 0]] },
  );
  assert.deepEqual(
    snapshot(pin, changeRun('a\nb\n', 'a\nx\nb\n', '@@ -1,0 +2 @@\n+x\n')).files[0].changed,
    { before: [[2, 1]], after: [[2, 2]] },
  );
});

test('rejects malformed, incomplete and inconsistent hunk ranges', () => {
  for (const patch of [
    '@@ -2 +2 @@\n-b\n+B\n@@ -1 +1 @@\n-a\n+A\n',
    '@@ -1,2 +1,2 @@\n-a\n+A\n',
    '@@ -3 +3 @@\n-c\n+C\n',
    '@@ -0 +1 @@\n-a\n+A\n',
    '@@ -1,0 +1,0 @@\n',
    '@@ -1 +1 @@\n-a\n+A\n',
    '@@ -1 +2 @@\n-a\n+B\n',
    '@@ -1 +1 @@\n-wrong\n+A\n',
    '@@ -999999999999999999999 +1 @@\n-a\n+A\n',
  ])
    assert.throws(() => snapshot(pin, changeRun('a\nb\n', 'A\nB\n', patch)), patch);
});

test('a change hidden in the gap between two valid hunks prevents a review', () => {
  const patch = '@@ -1 +1 @@\n-a\n+A\n@@ -3 +3 @@\n-c\n+C\n';
  const before = 'a\nmiddle\nc\n';
  assert.equal(snapshot(pin, changeRun(before, 'A\nmiddle\nC\n', patch)).files.length, 1);
  assert.throws(() => snapshot(pin, changeRun(before, 'A\nhidden\nC\n', patch)));
});

test('uses LF boundaries and rejects ambiguous text separators', () => {
  for (const separator of ['\r', '\u2028', '\u2029']) {
    // Added files have no patch parser to reject an invalid blob for us.
    assert.throws(() => snapshot(pin, addition('a' + separator + 'b')), /unsupported text/);
    assert.throws(() =>
      snapshot(pin, changeRun('a' + separator + 'b', 'A\n', '@@ -1 +1 @@\n-a\n+A\n')),
    );
    assert.throws(() =>
      snapshot(pin, changeRun('a\n', 'A\n', 'prefix' + separator + '@@ -1 +1 @@\n-a\n+A\n')),
    );
  }
  assert.equal(
    snapshot(pin, changeRun('a\r\n', 'A\r\n', '@@ -1 +1 @@\n-a\r\n+A\r\n')).files.length,
    1,
  );
});

test('accepts adjacent newline changes without dropping either change', () => {
  assert.deepEqual(
    snapshot(
      pin,
      changeRun('a\nb\n', 'a\nB', '@@ -2 +2 @@\n-b\n+B\n\\ No newline at end of file\n'),
    ).files[0].changed,
    { before: [[2, 2]], after: [[2, 2]] },
  );
});

test('SSH URLs match the same GitHub project regardless of repository case', () => {
  const withOrigin = (origin) =>
    inspect(url, (p) => (p === 'gh' ? JSON.stringify(metadata) : origin));
  assert.deepEqual(withOrigin('ssh://git@github.com/Acme/App.git'), pin);
  for (const origin of [
    'ssh://git@mirror.invalid/acme/app.git',
    'ssh://user@github.com/acme/app.git',
    'ssh://git@github.com/acme/app.git.git',
  ])
    assert.throws(() => withOrigin(origin));
});

test('selection validates all metadata and exact membership before any blob read', () => {
  let reads = 0;
  const entry = (path) => ':000000 100644 ' + '0'.repeat(40) + ' ' + b + ' A\0' + path + '\0';
  const git = (extra) => (_program, args) => {
    if (args.includes('merge-base')) return c;
    if (args.includes('diff')) return entry('one') + extra;
    reads++;
    throw Error();
  };
  for (const paths of [
    null,
    [],
    ['one', 'one'],
    ['missing'],
    ['one', 'missing'],
    'one',
    ['*'],
    Array.from({ length: 33 }, (_, i) => String(i)),
  ])
    assert.throws(() => snapshot(pin, git(''), paths));
  for (const name of ['.env', 'ghp_' + 't'.repeat(25), 'one', 'foo\nbar'])
    assert.throws(
      () => snapshot(pin, git(entry(name)), ['one']),
      (e) => !e.message.includes(name),
    );
  assert.equal(reads, 0);
});
