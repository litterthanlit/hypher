import assert from 'node:assert/strict';
import test from 'node:test';
import { checkScope, assess } from './review.mjs';
import { events } from './codex.mjs';

const pin = { repo: 'demo/app' };
const added = (text) => ({ files: [{ path: 'app.js', before: null, after: text, changed: null }] });
const line = '🚲 a non-ASCII line for review';
const large = added((line + '\n').repeat(2200));
test('all pages fit, all changed lines survive exactly once with their original file and line', () => {
  const { pages, mode } = checkScope(pin, large);
  assert.equal(mode, 'changes');
  assert.ok(pages.length > 1);
  const numbers = [];
  for (const [index, page] of pages.entries()) {
    assert.ok(Buffer.byteLength(page) <= 32000);
    assert.ok(page.startsWith('Page ' + (index + 1) + '\n'));
    assert.match(page, /File 1 after app.js/);
    for (const [, n, text] of page.matchAll(/^\*(\d+) (.+)$/gm)) {
      numbers.push(+n);
      assert.equal(text, line);
    }
  }
  assert.deepEqual(
    numbers,
    Array.from({ length: 2200 }, (_, i) => i + 1),
  );
});
test('a large edit discloses nearby context but never remote lines, and scans excluded text', () => {
  const original = Array.from({ length: 3000 }, (_, i) => 'before content ' + (i + 1)).join('\n');
  const file = {
    path: 'a.js',
    before: original,
    after: original.replace('before content 42\n', 'new line\n'),
    changed: { before: [[42, 42]], after: [[42, 42]] },
  };
  const { pages } = checkScope(pin, { files: [file] });
  assert.equal(pages.length, 1);
  assert.match(pages[0], /\*42 new line/);
  assert.match(pages[0], / 39 before content 39\n/);
  assert.doesNotMatch(pages[0], /content 38|content 46/);
  file.before += '\nghp_' + 'A'.repeat(30);
  assert.throws(() => checkScope(pin, { files: [file] }), /secret/i);
});
test('a reviewer must read every page before the answer. A duplicate cannot stand in for a missed page', () => {
  const pages = ['Page 1\nhello', 'Page 2\nworld'];
  function run(sequence) {
    const stream = events(() => {}, pages);
    stream.accept({ type: 'thread.started', thread_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' });
    stream.accept({ type: 'turn.started' });
    for (const page of sequence) {
      const item =
        page === 'answer'
          ? { type: 'agent_message', text: '{"findings":[]}' }
          : {
              type: 'mcp_tool_call',
              server: 'hypher_snapshot',
              tool: 'read_change',
              status: 'completed',
              ...(page === 'probe'
                ? {
                    arguments: { page: 3 },
                    result: {
                      isError: true,
                      content: [{ type: 'text', text: 'Unavailable page.' }],
                    },
                  }
                : { result: { content: [{ type: 'text', text: page }] } }),
            };
      stream.accept({ type: 'item.completed', item });
    }
    stream.accept({ type: 'turn.completed' });
    return stream.finish();
  }
  assert.deepEqual(run([...pages, 'answer']), { findings: [] });
  assert.throws(() => run([pages[0], pages[0], 'answer']));
  assert.throws(() => run([pages[0], 'answer', pages[1]]));
  assert.throws(() => run([...pages, 'modified', 'answer']));
  assert.throws(() => run([pages[0], 'probe', 'answer']));
  assert.deepEqual(run([...pages, 'probe', 'answer']), { findings: [] });
});
test('rechecks expose only the current file, with every current line preserved', () => {
  const file = {
    ...large.files[0],
    before: 'previous version',
    changed: { before: [[1, 1]], after: [[1, 2200]] },
  };
  const { pages } = checkScope(pin, { files: [file] }, true);
  assert.ok(pages.length > 1);
  assert.doesNotMatch(pages.join(''), /previous version|\*1 /);
  assert.ok(pages.at(-1).includes('2200 ' + line));
});
test('oversized reviews fail with a specific safe reason and never truncate', () => {
  assert.throws(() => checkScope(pin, added('private'.repeat(5000))), /line/i);
  assert.throws(() => checkScope(pin, added((line + '\n').repeat(6000))), /pages/i);
});
test('harmless reviewer formatting survives assessment without revealing quoted source', () => {
  const report = assess(
    {
      findings: [
        {
          file: 1,
          side: 'after',
          line: 1,
          requirement: 1,
          severity: 'important',
          behavior: 'The `guestEnabled` flag\nis wrong.',
          reproduce: 'Try guest checkout.',
        },
      ],
      limitation: 'Static review.',
    },
    added('const guestEnabled = false;'),
  );
  assert.equal(report.findings[0].behavior, 'The guestEnabled flag is wrong.');
});

test('empty files have no citable line and a final newline change is visible', () => {
  assert.equal(JSON.parse(checkScope(pin, added('')).pages[0])[0].after, '');
  const file = {
    path: 'notes',
    before: 'hello',
    after: 'hello\n',
    changed: { before: [[1, 1]], after: [[1, 1]] },
  };
  const full = JSON.parse(checkScope(pin, { files: [file] }).pages[0])[0];
  assert.notEqual(full.before, full.after);
  assert.match(full.before, /no final newline/i);
  const packet = checkScope(pin, { files: [...large.files, file, ...added('').files] });
  assert.match(packet.pages.join(''), /no final newline/i);
  assert.match(packet.pages.join(''), /\(empty file\)/);
});

test('secret errors identify safe location and rule only, including excluded lines', () => {
  const token = 'ghp_' + 'a'.repeat(30);
  const after = 'ok\n'.repeat(14000) + token;
  const source = {
    files: [
      { path: 'test/a.js', before: after, after, changed: { before: [[4, 4]], after: [[4, 4]] } },
    ],
  };
  assert.throws(
    () => checkScope(pin, source),
    (e) =>
      !e.message.includes(token) &&
      /GitHub token.*test\/a\.js:14001.*before.*unchanged/i.test(e.message),
  );
  source.files[0].path = token;
  assert.throws(
    () => checkScope(pin, source),
    (e) => !e.message.includes(token) && /secret/i.test(e.message),
  );
});

test('an impossible sequence of edit positions cannot yield a partial packet', () => {
  // Isolate an out-of-order interval from an out-of-bounds final interval.
  for (const edits of [
    [10, 600, 500, 1401],
    [10, 500, 1401, 7100],
  ]) {
    const ranges = edits.map((n) => [n, n]);
    const file = {
      path: 'notes.txt',
      before: 'old line data\n'.repeat(2000),
      after: 'new line data\n'.repeat(2000),
      changed: { before: ranges, after: ranges },
    };
    assert.throws(() => checkScope(pin, { files: [file] }), /positions/);
  }
});

test('zero length intervals display nearby context with no changed marker on the empty side', () => {
  const text = 'entry\n'.repeat(3600);
  const old = text + 'tail\n',
    next = text + 'added\ntail\n';
  for (const [before, after, empty, changed] of [
    [old, next, 'before', 'after'],
    [next, old, 'after', 'before'],
  ]) {
    const file = {
      path: 'catalog',
      before,
      after,
      changed: { [empty]: [[3601, 3600]], [changed]: [[3601, 3601]] },
    };
    const packet = checkScope(pin, { files: [file] });
    const page = packet.pages[0];
    assert.match(page, /\*3601 added/);
    const context = page.split('File 1 ' + empty + ' catalog\n')[1].split('File 1 ')[0];
    assert.match(context, / 3598 entry/);
    assert.match(context, / 3601 tail/);
    assert.doesNotMatch(context, /\*/);
  }
});
