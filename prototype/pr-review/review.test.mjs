import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from './store.mjs';
import { assignment, start, freshness, assess, briefFor, maxFindings } from './review.mjs';
import { events } from './codex.mjs';
import { ReviewScopeError } from './pages.mjs';

const pin = {
  repo: 'demo/app',
  number: 5,
  base: 'a'.repeat(40),
  head: 'b'.repeat(40),
  baseBranch: 'main',
  headBranch: 'test',
};
const source = {
  ancestor: pin.base,
  files: [{ path: 'app.js', before: null, after: 'the private source line\n' }],
};
const issue = {
  file: 1,
  side: 'after',
  line: 1,
  requirement: 2,
  behavior: 'Missing guest checkout.',
  reproduce: 'Compare logged out flow.',
  severity: 'important',
};
const clean = { findings: [], limitation: 'Login was not tested.' };
const brief = {
  version: 1,
  request: 'Simplify checkout',
  constraints: 'Keep guest access',
  implementer: 'Neon 2',
};
function setup(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-review-test-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = openStore(root);
  return {
    pin,
    source,
    brief,
    store,
    inspect: () => pin,
    review: async ({ bind }) => {
      bind('thread-a');
      return clean;
    },
  };
}
test('only explicit, safe brief data accepted', () => {
  assert.deepEqual(briefFor(brief.request, brief.constraints, brief.implementer), brief);
  for (const request of ['', ' ', 'a\nb', '\x1bX', 'ghp_' + 'a'.repeat(21)])
    assert.throws(() => briefFor(request, 'none', 'Neon'));
});
test('pins then binds a fresh thread and saves no source, even on a clean result', async (t) => {
  const deps = setup(t);
  deps.review = async ({ bind, id }) => {
    assert.equal(deps.store.get(id).status, 'requested');
    bind('thread-a');
    const r = deps.store.get(id);
    assert.equal(r.reviewer.thread, 'thread-a');
    assert.equal(r.status, 'reviewing');
    assert.equal(r.owner, 'Codex');
    assert.equal(r.turnBudget, 1);
    return clean;
  };
  const r = await start(deps);
  assert.equal(r.status, 'reviewed');
  assert.equal(r.owner, 'builder');
  assert.equal(r.delivery, 'assisted');
  assert.equal(r.receipt, false);
  assert.deepEqual(r.evidence, clean);
  assert.equal(JSON.stringify(r).includes('private source'), false);
});
test('local IDs are assigned only to bounded references', () => {
  const assessOne = (overrides) =>
    assess({ findings: [{ ...issue, ...overrides }], limitation: clean.limitation }, source);
  const f = assessOne({}).findings[0];
  assert.equal(f.id, 'F1');
  assert.equal(f.path, 'app.js');
  assert.equal(f.kind, 'source');
  for (const patch of [
    { file: 0 },
    { requirement: 3 },
    { line: 0 },
    { line: 2 },
    { side: 'before' },
    { behavior: 'the private source line' },
    { severity: 'approved' },
    { reproduce: '\u001b[0m' },
  ])
    assert.throws(() => assessOne(patch));
  assert.throws(() => assess({ ...clean, limitation: '' }, source));
});
test('one unreadable finding costs only itself and is counted', async (t) => {
  const bad = [
    { ...issue, behavior: 'Reading `user?.id` fails' },
    { ...issue, behavior: 'x'.repeat(501) },
    { ...issue, reproduce: 'Paste ghp_' + 'a'.repeat(21) },
    { ...issue, line: 2 },
    null,
  ];
  for (const item of bad) {
    const { findings, unread } = assess({ ...clean, findings: [issue, item, issue] }, source);
    assert.deepEqual(
      findings.map((f) => [f.id, f.behavior]),
      [
        ['F1', issue.behavior],
        ['F2', issue.behavior],
      ],
    );
    assert.equal(unread, 1);
  }
  const deps = setup(t);
  deps.review = async ({ bind }) => {
    bind('thread-a');
    return { ...clean, findings: [...bad, issue] };
  };
  const saved = await start(deps);
  assert.equal(saved.status, 'reviewed');
  assert.equal(saved.evidence.findings.length, 1);
  assert.equal(saved.evidence.unread, 5);
  assert.doesNotMatch(JSON.stringify(saved), /ghp_/);
});
test('more than ten findings are kept, up to the record limit', () => {
  const many = (length) => assess({ ...clean, findings: Array(length).fill(issue) }, source);
  assert.equal(many(11).findings.length, 11);
  assert.equal(many(11).unread, undefined);
  assert.equal(many(maxFindings + 2).findings.length, maxFindings);
  assert.equal(many(maxFindings + 2).unread, 2);
});
test('an unreadable limitation keeps the findings but can never look like a clean review', () => {
  const limitation = 'The `<Button>` was not opened.';
  const kept = assess({ findings: [issue], limitation }, source);
  assert.equal(kept.findings.length, 1);
  assert.match(kept.limitation, /could not be read/);
  assert.throws(() => assess({ findings: [], limitation }, source));
});
test('a real line just outside a changed hunk is not evidence', () => {
  const file = {
    path: 'view',
    before: 'old\nlabel\nend',
    after: 'new\nlabel\nend',
    changed: { before: [[1, 1]], after: [[1, 1]] },
  };
  const cite = (line) => assess({ ...clean, findings: [{ ...issue, line }] }, { files: [file] });
  assert.throws(() => cite(3));
  assert.equal(cite(1).findings[0].line, 1);
});
test('missing GitHub access or moved base or head never looks current', async (t) => {
  const deps = setup(t);
  const r = await start(deps);
  assert.equal(
    freshness(r, () => pin),
    'current',
  );
  assert.equal(
    freshness(r, () => {
      throw Error();
    }),
    'unknown',
  );
  for (const key of ['head', 'base', 'headBranch', 'baseBranch', 'repo', 'number'])
    assert.equal(
      freshness(r, () => ({ ...pin, [key]: 'changed' })),
      'stale',
    );
});
test('a change before dispatch prevents the turn, a change during it preserves historical evidence only', async (t) => {
  const deps = setup(t);
  const moved = () => ({ ...pin, head: 'd'.repeat(40) });
  const early = await start({ ...deps, inspect: moved, review: () => assert.fail() });
  assert.equal(early.status, 'paused');
  assert.equal(early.reviewer.thread, null);
  let inspect = () => pin;
  const late = await start({
    ...deps,
    inspect: () => inspect(),
    review: async ({ bind }) => {
      bind('thread-a');
      inspect = moved;
      return clean;
    },
  });
  assert.equal(late.revision, 'stale');
  assert.deepEqual(late.evidence, clean);
});
test('cancellation wins over a late answer, missing binding and malformed answers pause', async (t) => {
  const deps = setup(t);
  const r = await start({
    ...deps,
    review: async ({ id, bind }) => {
      bind('thread-a');
      deps.store.cancel(id);
      return clean;
    },
  });
  assert.equal(r.status, 'cancelled');
  assert.equal(r.evidence, null);
  for (const review of [
    async () => clean,
    async ({ bind }) => {
      bind('a');
      return {};
    },
    async () => {
      throw Error('private');
    },
  ]) {
    const result = await start({ ...deps, review });
    assert.equal(result.status, 'paused');
    assert.equal(result.evidence, null);
    assert.equal(JSON.stringify(result).includes('private'), false);
  }
});
test('a known reviewer failure is saved as its own reason', async (t) => {
  const result = await start({
    ...setup(t),
    async review({ bind }) {
      bind('thread-a');
      throw new ReviewScopeError('You have reached your Codex usage limit.');
    },
  });
  assert.equal(result.status, 'paused');
  assert.equal(result.reason, 'You have reached your Codex usage limit.');
});
test('no dispatch or partial snapshot for an empty, oversized or secret-bearing change', async (t) => {
  const deps = setup(t);
  for (const files of [
    [],
    [{ path: 'a', before: null, after: 'x'.repeat(32000) }],
    [{ path: 'b', before: 'ghp_' + 'a'.repeat(21), after: null }],
  ]) {
    await assert.rejects(start({ ...deps, source: { ...source, files } }));
  }
});
test('one live stream must include a fresh thread, the scoped read and a complete turn', () => {
  const thread = { type: 'thread.started', thread_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' };
  const turn = { type: 'turn.started' };
  const read = {
    type: 'item.completed',
    item: {
      type: 'mcp_tool_call',
      server: 'hypher_snapshot',
      tool: 'read_change',
      status: 'completed',
      result: { content: [{ type: 'text', text: 'exact' }] },
    },
  };
  const answer = {
    type: 'item.completed',
    item: { type: 'agent_message', text: JSON.stringify(clean) },
  };
  const end = { type: 'turn.completed' };
  const run = (items) => {
    const stream = events((id) => assert.equal(id, thread.thread_id), 'exact');
    for (const item of items) stream.accept(item);
    return stream.finish();
  };
  assert.deepEqual(run([thread, turn, read, answer, end]), clean);
  for (const items of [
    [thread, turn, answer, end],
    [thread, turn, answer, read, end],
    [
      thread,
      turn,
      { ...read, item: { ...read.item, result: { content: [{ type: 'text', text: 'partial' }] } } },
      answer,
      end,
    ],
    [thread, thread],
    [thread, turn, read, answer],
    [thread, turn, { ...read, item: { ...read.item, server: 'other' } }],
    [thread, turn, { ...read, item: { ...read.item, type: 'command_execution' } }],
    [thread, turn, read, answer, end, turn],
  ])
    assert.throws(() => run(items));
});

test('scoped watch pins selected paths, repair routing and scope through continuation', async (t) => {
  const deps = setup(t);
  const watch = {
    model: 'reviewer',
    scoped: true,
    repair: { path: 'app.js', checkSha256: 'a'.repeat(64) },
  };
  const saved = await start({
    ...deps,
    watch,
    source: { ...source, selection: { total: 80, selected: 1 } },
    ci: () => ({ head: pin.head, state: 'unknown' }),
    review: async ({ bind }) => {
      bind('thread-a');
      return { turn: 'turn-a', report: { ...clean, findings: [issue] } };
    },
  });
  assert.equal(saved.status, 'repair-ready');
  assert.equal(saved.delivery, 'neon');
  assert.match(saved.scope, /1 of 80/);
  assert.equal(saved.assignment, assignment(saved));
  assert.notEqual(saved.assignment, assignment({ ...saved, files: [...saved.files, 'other.js'] }));
  assert.notEqual(saved.assignment, assignment({ ...saved, watch: { ...watch, scoped: false } }));
});
