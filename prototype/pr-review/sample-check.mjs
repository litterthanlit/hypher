import assert from 'node:assert/strict';

// Check the returned text against Git's +/- rows, independently of the
// reader's ranges. Exact round trips alone cannot catch an omitted edit.
export function verifyChanges(pin, { ancestor, files }, { mode, pages }, run) {
  const patch = run('git', [
    '--no-replace-objects',
    'diff',
    '--no-relative',
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    '--no-renames',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    '--unified=0',
    '--inter-hunk-context=0',
    ancestor,
    pin.head,
    '--',
  ]);
  const expected = new Map();
  let path, before, after;
  const key = (name, side, n) => [name, side, n].join('\0');
  for (const row of patch.split('\n')) {
    if (row.startsWith('diff --git ')) {
      path = row.split(' ')[3].slice(2);
      before = after = undefined;
    } else if (row.startsWith('@@ ')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(row);
      assert.ok(match);
      before = Number(match[1]);
      after = Number(match[2]);
    } else if (before !== undefined && (row[0] === '-' || row[0] === '+')) {
      const id = row[0] === '-' ? key(path, 'before', before++) : key(path, 'after', after++);
      assert.ok(!expected.has(id));
      expected.set(id, row.slice(1));
    }
  }
  const total = expected.size;
  // For a complete review also check every unmarked line against the original
  // Git blobs, including empty sides, page boundaries and final newlines.
  const complete = new Map();
  if (mode !== 'changes') {
    for (const file of files) {
      for (const side of ['before', 'after']) {
        const body = file[side];
        let rows;
        if (body === null) rows = ['(absent)'];
        else if (!body) rows = ['(empty file)'];
        else {
          rows = body
            .replace(/\n$/, '')
            .split('\n')
            .map((line, i) => i + 1 + ' ' + line);
          if (!body.endsWith('\n')) rows.push('(no final newline)');
        }
        complete.set(key(file.path, side, ''), rows.values());
      }
    }
  }
  const consume = (path, side, row) => {
    if (mode !== 'changes') {
      const next = complete.get(key(path, side, ''))?.next();
      assert.ok(next?.value === row.replace(/^[ *]/, ''), 'Wrong or repeated full-file context');
    }
    if (!row.startsWith('*')) return;
    const i = row.indexOf(' ');
    const id = key(path, side, row.slice(1, i));
    assert.ok(
      expected.get(id) === row.slice(i + 1) && expected.delete(id),
      'Mismatched or repeated changed line',
    );
  };
  if (mode === 'full') {
    for (const file of JSON.parse(pages[0])) {
      for (const side of ['before', 'after']) {
        const text = file[side] ?? '(absent)';
        for (const row of (text || '(empty file)').split('\n')) consume(file.path, side, row);
      }
    }
  } else {
    for (const [i, page] of pages.entries()) {
      let side, name;
      const rows = page.split('\n');
      assert.ok(rows.shift() === 'Page ' + (i + 1) && rows.pop() === '');
      for (const row of rows) {
        if (row.startsWith('File ')) {
          const [, number, version, file] = row.split(' ');
          assert.ok(files[Number(number) - 1]?.path === file);
          name = file;
          side = version;
        } else consume(name, side, row);
      }
    }
  }
  for (const rows of complete.values()) assert.ok(rows.next().done, 'Missing full-file context');
  assert.equal(expected.size, 0, 'Missing changed lines');
  return total;
}
