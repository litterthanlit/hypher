import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from './store.mjs';
import { assignment, start } from './review.mjs';
import { poll } from './watch.mjs';
import { antigravity, checkCheckout, drain } from './neon-host.mjs';
import {
  createdHere,
  chooseOrigin,
  locate,
  queueFix,
  deliver,
  repairText,
  outcome,
} from './original-neon.mjs';

const pin = {
  repo: 'demo/app',
  number: 12,
  base: 'a'.repeat(40),
  head: 'b'.repeat(40),
  baseBranch: 'main',
  headBranch: 'feature/box',
};
const route = {
  project: 'c'.repeat(36),
  conversation: 'd'.repeat(36),
  fingerprint: 'e'.repeat(64),
  folder: '/fake',
};
const command = {
  type: 'PLANNER_RESPONSE',
  status: 'DONE',
  source: 'MODEL',
  model: 'gemini-4-neon-high',
  tool_calls: [
    {
      name: 'run_command',
      args: { CommandLine: 'git push origin feature/box && gh pr create --draft' },
    },
  ],
};
const output = {
  type: 'GENERIC',
  source: 'MODEL',
  status: 'DONE',
  content: 'Command exited with code 0\nCommand output:\nhttps://github.com/demo/app/pull/12\n',
};
test('only an actual Neon create command with a successful result for this PR counts', () => {
  assert.ok(createdHere([command, output], pin));
  for (const events of [
    [command],
    [output],
    [command, { ...output, type: 'USER_INPUT' }],
    [command, { ...output, content: output.content.replace('12', '123') }],
    [command, { ...output, content: output.content.replace('code 0', 'code 1') }],
    [{ ...command, model: 'other' }, output],
    [{ ...command, tool_calls: [] }, output],
    [command, { type: 'USER_INPUT' }, output],
  ])
    assert.equal(createdHere(events, pin), false);
  assert.equal(createdHere([command, output], { ...pin, headBranch: 'feature/b' }), false);
  assert.throws(() => chooseOrigin([]));
  assert.throws(() => chooseOrigin([route, route]));
});
test('a progress line ending in a bare carriage return precedes the PR link', () => {
  assert.ok(
    createdHere(
      [command, { ...output, content: output.content.replace('https:', 'Creating PR\rhttps:') }],
      pin,
    ),
  );
});
test('separate push and create require consecutive successful commands for the same branch and PR', () => {
  const call = (CommandLine) => ({
    ...command,
    tool_calls: [{ name: 'run_command', args: { CommandLine } }],
  });
  const push = call('git push -u origin feature/box');
  const ok = {
    ...output,
    content: 'Command exited with code 0\nCommand output:\nTo github.com:demo/app.git\n',
  };
  const create = call('gh pr create --draft');
  assert.ok(createdHere([push, ok, create, output], pin));
  for (const steps of [
    [push, { ...ok, content: ok.content.replace('code 0', 'code 1') }, create, output],
    [call('git push origin other'), ok, create, output],
    [push, ok, { type: 'USER_INPUT' }, create, output],
    [push, ok, call('echo gh pr create'), output],
    [push, ok, create, { ...output, content: output.content.replace('12', '123') }],
    [push, ok, call('gh pr create --head other'), output],
  ])
    assert.equal(createdHere(steps, pin), false);
});
test('HEAD needs an explicit branch mapping from Git, never a guess', () => {
  const cmd = {
    ...command,
    tool_calls: [
      {
        name: 'run_command',
        args: { CommandLine: 'git push -u origin HEAD && gh pr create --draft' },
      },
    ],
  };
  const proof = (branch) => ({
    ...output,
    content: output.content.replace('https:', ' * [new branch] HEAD -> ' + branch + '\nhttps:'),
  });
  assert.ok(createdHere([cmd, proof('feature/box')], pin));
  const mapped = (prefix) => ({
    ...output,
    content: output.content.replace('https:', prefix + ' HEAD -> feature/box\nhttps:'),
  });
  assert.ok(createdHere([cmd, mapped('  abc1234..1234abc  ')], pin));
  for (const prefix of ['remote:', 'remote: * [new branch]', 'status:'])
    assert.equal(createdHere([cmd, mapped(prefix)], pin), false, prefix);
  assert.equal(createdHere([cmd, proof('other')], pin), false);
  assert.equal(createdHere([cmd, output], pin), false);
  assert.throws(() => chooseOrigin([]), /branch.*Review only/i);
});
const prCommand = 'git push origin feature/box && gh pr create ';
const cropped = (text) => JSON.stringify(text).slice(0, -1);
function matchesCreate(CommandLine) {
  const step = { ...command, tool_calls: [{ name: 'run_command', args: { CommandLine } }] };
  return createdHere([step, output], pin);
}
for (const [label, line] of [
  ['ampersand in title', prCommand + '--title "Cart & checkout"'],
  ['semicolon in body', prCommand + '--title "Cart" --body "Adds cart; no tests yet"'],
  ['pipe in body', prCommand + '--body "a | b"'],
  ['multiline body', prCommand + '--body "First line\nSecond line"'],
  ['JSON-escaped body', JSON.stringify(prCommand + '--body "Cart; checkout"')],
  ['trailing stderr redirect', prCommand + '--fill 2>&1'],
  ['quoted flag names', prCommand + '--body "Examples: --head other and -H other"'],
  ['literal flag value', prCommand + "--body '--head'"],
  ['quoted body with escapes', prCommand + '--body "Say \\"hi\\" & continue"'],
  ['cropped quoted body', cropped(prCommand + "--body 'See --head and a | b")],
]) {
  test('PR creation accepts ' + label, () => assert.equal(matchesCreate(line), true));
}
for (const [label, line] of [
  ['unclosed quote', prCommand + '--title "Cart'],
  ['unclosed quote in complete JSON', JSON.stringify(prCommand + "--body 'Cart")],
  ['substitution in double quotes', prCommand + '--body "$(other)"'],
  ['backtick substitution', prCommand + '--title `other`'],
  ['head flag with attached value', prCommand + '-Hother'],
  ['quoted option name', prCommand + '"--head" other'],
  ['cut outside a quote', cropped(prCommand + '--body "done" --dra')],
  ['cut after an operator', cropped(prCommand + '--draft && echo "text')],
  ['cut after a substitution', cropped(prCommand + '--body "$(other)')],
  ['cut inside an escape', cropped(prCommand + '--body "cut\\')],
  ['chained after closing quote', prCommand + '--title "a & b" && echo other'],
  ['chained after redirect', prCommand + '--fill 2>&1 && echo other'],
  ['redirect with more arguments', prCommand + '--fill 2>&1 --draft'],
  ['redirect in place of a value', prCommand + '--body 2>&1'],
  ['other redirection', prCommand + '--fill >file'],
  ['head override after quoted body', prCommand + '--body "Cart" --head=other'],
  ['short head override', prCommand + '--title "Cart" -H other'],
]) {
  test('PR creation rejects ' + label, () => assert.equal(matchesCreate(line), false));
}
test('a command chained after PR creation cannot provide the recipient URL', () => {
  for (const separator of [' && ', ' || ', ' ; ', '\n', ' | ']) {
    const CommandLine =
      command.tool_calls[0].args.CommandLine +
      separator +
      'echo https://github.com/demo/app/pull/12';
    const step = { ...command, tool_calls: [{ name: 'run_command', args: { CommandLine } }] };
    assert.equal(createdHere([step, output], pin), false, separator);
  }
});
test('a command that merely mentions the push, or pushes a different branch, cannot select a recipient', () => {
  for (const CommandLine of [
    'echo "git push origin feature/box && gh pr create"',
    'git push origin other && gh pr create --title "feature/box"',
    'git push upstream feature/box && gh pr create',
  ]) {
    const step = { ...command, tool_calls: [{ name: 'run_command', args: { CommandLine } }] };
    assert.equal(createdHere([step, output], pin), false);
  }
});
test('a cropped tool reply with a URL cannot certify creation', () => {
  const cropped = {
    ...output,
    content: output.content.replace(
      'Command exited with code 0',
      'log mentions Command exited with code 0',
    ),
  };
  assert.equal(createdHere([command, cropped], pin), false);
});
test('a long command can be JSON-escaped and shortened after PR creation in local records', () => {
  const CommandLine = JSON.stringify(
    'cd "demo-app" && git push -u origin feature/box && gh pr create --body "...',
  ).slice(0, -1);
  const step = {
    ...command,
    tool_calls: [{ name: 'read_file' }, { name: 'run_command', args: { CommandLine } }],
  };
  const events = [step, { type: 'GENERIC' }, output];
  assert.ok(createdHere(events, pin, 'demo-app'));
  assert.equal(createdHere(events, pin, 'other-folder'), false);
});

// A long PR creation first returns a running tool. Antigravity later sends
// its exit status in a system record, independently of any progress reports.
function background(conversation) {
  const task = conversation + '/task-1';
  const line = prCommand + '--draft --title "Cart & checkout"';
  const start = {
    ...command,
    step_index: 0,
    tool_calls: [{ name: 'run_command', args: { CommandLine: JSON.stringify(line) } }],
  };
  const running = {
    ...output,
    status: 'RUNNING',
    step_index: 1,
    content: [
      'Created At: 2026-01-01T10:00:00Z',
      'Tool is running as a background task with task id: ' + task,
      'Task Description: ' + line,
      'Log output:',
    ].join('\n'),
  };
  const finish = {
    type: 'SYSTEM_MESSAGE',
    source: 'SYSTEM',
    status: 'DONE',
    step_index: 4,
    content: [
      'The following is a <SYSTEM_MESSAGE> from the host.',
      '',
      '<SYSTEM_MESSAGE>',
      '[Message] timestamp=2026-01-01T10:00:12Z sender=' +
        task +
        ' priority=MESSAGE_PRIORITY_HIGH content=Task id "' +
        task +
        '" finished with result:',
      'Duration: 12s',
      'Command exited with code 0.',
      '',
      'Command output:',
      '\r⣽\rhttps://github.com/demo/app/pull/12\r',
      '',
      'Log: file:///fixture',
      '</SYSTEM_MESSAGE>',
    ].join('\n'),
  };
  return [
    start,
    running,
    { ...command, step_index: 2, tool_calls: [{ name: 'manage_task', args: { TaskId: task } }] },
    { ...output, step_index: 3, content: 'Status: DONE' },
    finish,
    { ...command, step_index: 5, tool_calls: [] },
  ];
}
test('a background PR creation needs the host completion for the same chat and task', () => {
  const chat = randomUUID();
  const rows = background(chat);
  const match = (steps) => createdHere(steps, pin, undefined, chat);
  assert.equal(match(rows), true);
  assert.equal(createdHere(rows, pin, undefined, randomUUID()), false);
  assert.equal(createdHere(rows, pin), false);
  assert.equal(match([...rows, { ...rows[4], step_index: 6 }]), false);
  for (const [index, fields] of [
    [1, { step_index: 2 }],
    [1, { source: 'USER_EXPLICIT' }],
    [1, { status: 'DONE' }],
    [4, { source: 'MODEL' }],
    [4, { type: 'GENERIC' }],
    [4, { status: 'RUNNING' }],
  ]) {
    const changed = rows.with(index, { ...rows[index], ...fields });
    assert.equal(match(changed), false, JSON.stringify(fields));
  }
  for (const [index, from, to] of [
    [1, '/task-1', '/task-11'],
    [1, 'Cart & checkout', 'Other'],
    [4, 'sender=' + chat, 'sender=' + randomUUID()],
    [4, '/task-1"', '/task-11"'],
    [4, 'code 0.', 'code 1.\nCommand exited with code 0.'],
    [4, '/pull/12', '/pull/123'],
    [4, 'Command output:', 'Command output:\nA pull request already exists.'],
    [4, '</SYSTEM_MESSAGE>', ''],
  ]) {
    const content = rows[index].content.replace(from, to);
    assert.notEqual(content, rows[index].content);
    assert.equal(match(rows.with(index, { ...rows[index], content })), false, from);
  }
  // A URL in the agent's progress report or a later ordinary reply cannot certify creation.
  const progress = rows.slice(0, 4).with(3, output);
  assert.equal(match([...progress, { ...rows[5], content: rows[4].content }]), false);
});

test('a fix verdict cannot hide conflicts, missing checks, or an out-of-date head', () => {
  const row = {
    pin,
    candidate: { ...pin, head: 'f'.repeat(40) },
    candidateCI: { state: 'unknown' },
    recheck: { issues: [{ state: 'fixed' }, { state: 'fixed' }] },
  };
  const view = {
    number: pin.number,
    state: 'OPEN',
    baseRefOid: pin.base,
    headRefOid: row.candidate.head,
    mergeable: 'CONFLICTING',
  };
  const summary = (pr, revision = 'current') =>
    outcome(row, revision, (cmd, args) => {
      assert.equal(cmd, 'gh');
      assert.deepEqual(args.slice(0, 5), ['pr', 'view', '12', '--repo', 'demo/app']);
      return JSON.stringify(pr);
    });
  assert.match(summary(view), /2 of 2.*checks unknown.*merge conflicts/i);
  assert.match(summary({ ...view, headRefOid: pin.head }), /historical/i);
  assert.match(summary({ ...view, baseRefOid: pin.head }), /historical/i);
  assert.match(summary({ ...view, state: 'CLOSED' }), /historical/i);
  assert.match(summary(view, 'stale'), /historical/i);
  assert.match(
    outcome(row, 'current', () => {
      throw Error();
    }),
    /unconfirmed/i,
  );
  row.recheck.issues[0].state = 'open';
  row.candidateCI.state = 'failed';
  assert.match(summary({ ...view, mergeable: 'UNKNOWN' }), /1 of 2.*checks failed.*unconfirmed/i);
});

test('invalid and duplicate original Neon options fail before any host runs', (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-cli-check-')));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
  const options = ['--original-neon', '--watch', '--file', 'a'];
  for (const flags of [
    ['--original-neon'],
    ['--watch', '--original-neon'],
    [...options, '--neon-fix', 'a', '--check', 'b'],
    [...options, '--original-neon'],
  ]) {
    const result = spawnSync(
      process.execPath,
      [cli, 'start', '--pr', 'https://github.com/demo/app/pull/12', ...flags],
      { timeout: 10000, encoding: 'utf8', env: { HOME: home, PATH: home } },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Original Neon needs|Unknown or repeated/);
  }
});

async function setup(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-original-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = openStore(root);
  const row = await start({
    pin,
    source: { ancestor: pin.base, files: [{ path: 'app.ts', before: null, after: 'bad\n' }] },
    brief: { request: 'Preserve data', constraints: 'Bound reads', implementer: 'Neon' },
    store,
    inspect: () => pin,
    ci: () => ({ head: pin.head }),
    watch: { model: 'gpt-6-astra', original: route },
    review: async ({ bind }) => {
      bind('thread');
      return {
        turn: 'one',
        report: {
          limitation: 'Static review only',
          findings: [
            {
              requirement: 1,
              file: 1,
              side: 'after',
              line: 1,
              severity: 'important',
              behavior: 'An entry disappears',
              reproduce: 'Try a large set',
            },
          ],
        },
      };
    },
  });
  assert.equal(row.status, 'neon-ready');
  const sent = [];
  const deps = {
    root,
    store,
    id: row.id,
    inspect: () => pin,
    locate: () => route,
    metadata: () => route.project,
    send: (to, msg) => {
      sent.push([to, msg]);
      return true;
    },
  };
  return { row, sent, deps };
}
test('explicit approval, one addressed send, then only an eligible push wakes the bound thread', async (t) => {
  const { row, deps, sent } = await setup(t);
  assert.equal(deliver(deps).status, 'neon-ready');
  assert.throws(() => queueFix(deps, 'wrong'));
  queueFix(deps, repairText(row));
  assert.throws(() => queueFix(deps, repairText(row)));
  assert.equal(deliver(deps).status, 'waiting');
  deliver(deps);
  assert.deepEqual(sent, [[route.conversation, repairText(row)]]);
  let turns = 0;
  const next = { ...pin, head: 'f'.repeat(40) };
  const checks = {
    ...deps,
    inspect: () => next,
    prepare: () => ({
      ancestor: pin.base,
      files: [{ path: 'app.ts', before: null, after: 'good\n' }],
    }),
    ci: (p) => ({ head: p.head, state: 'failed' }),
    recheck: async ({ record, bind }) => {
      assert.equal(record.reviewer.thread, 'thread');
      turns++;
      bind('thread');
      return {
        turn: 'two',
        report: {
          limitation: 'Static only',
          issues: [{ id: 'F1', state: 'fixed', file: 1, line: 1, reason: 'Entry retained' }],
        },
      };
    },
  };
  const verified = await poll(checks);
  assert.equal(verified.recheck.issues[0].state, 'fixed');
  await poll(checks);
  assert.equal(turns, 1);
});
test('a late approval grants one fresh, checksum-bound repair window with the same displayed message', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { deps, row, sent } = await setup(t);
  const text = repairText(row);
  t.mock.timers.tick(row.expires - Date.now() - 5000);
  const approvedAt = Date.now();
  const queued = queueFix(deps, text);
  assert.equal(queued.expires, approvedAt + 30 * 60000);
  assert.equal(queued.sendUntil, approvedAt + 45000);
  assert.equal(queued.assignment, assignment(queued));
  assert.notEqual(queued.assignment, row.assignment);
  assert.match(text, /30 minutes from (?:your |builder )?approval/i);
  assert.equal(repairText(queued), text);
  assert.equal(deliver(deps).status, 'waiting');
  assert.deepEqual(sent, [[route.conversation, text]]);
  t.mock.timers.tick(10000);
  assert.equal((await poll(deps)).status, 'waiting');
  t.mock.timers.tick(30 * 60000);
  assert.equal((await poll(deps)).status, 'paused');
});
test('the repair grant cannot be issued if the first approval expires during validation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { deps, row } = await setup(t);
  deps.locate = () => {
    t.mock.timers.tick(row.expires - Date.now() + 1);
    return route;
  };
  assert.throws(() => queueFix(deps, repairText(row)));
  assert.equal(deps.store.get(row.id).status, 'neon-ready');
});
test('Neon gets a push budget from receipt, even at the last allowed dispatch instant', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { row, deps, sent } = await setup(t);
  const preview = repairText(row);
  const grant = queueFix(deps, preview);
  t.mock.timers.tick(44999);
  assert.equal(deliver(deps).status, 'waiting');
  const text = sent[0][1];
  assert.equal(text, preview);
  assert.match(text, /start sending within 45 seconds/i);
  assert.match(text, /push within 25 minutes of receiving this message/i);
  assert.match(text, /do not (?:commit or push|push or commit)/i);
  assert.doesNotMatch(text, /deadline has passed or is uncertain/i);
  assert.ok(Date.now() + 25 * 60000 < grant.expires);
});
test('a changed send cutoff cannot extend the approved dispatch limit', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { row, deps, sent } = await setup(t);
  const grant = queueFix(deps, repairText(row));
  deps.store.update(row.id, 'neon-queued', { sendUntil: grant.expires });
  t.mock.timers.tick(45000);
  assert.equal(deliver(deps).status, 'paused');
  assert.deepEqual(sent, []);
});
test('source-only grants require existing checks and never request an extra file', async (t) => {
  const { row } = await setup(t);
  const plain = repairText(row);
  assert.doesNotMatch(plain, /add focused regression coverage/i);
  assert.match(plain, /run existing/i);
  assert.match(plain, /only these paths may change: \["app.ts"\]/i);
  const tests = repairText({ ...row, files: ['app.ts', 'app.test.ts'] });
  assert.match(tests, /regression coverage.*app.test.ts/i);
  assert.match(tests, /fail[s]? first/i);
});
test('a deleted guard is explicitly cited on the before side alongside current lines', async (t) => {
  const { row } = await setup(t);
  const previous = { ...row.evidence.findings[0], id: 'F2', line: 12, side: 'before' };
  row.evidence.findings.push(previous);
  const message = repairText(row);
  assert.match(message, /app.ts:12 \(before\)/);
  assert.match(message, /app.ts:1"/);
  previous.side = 'unknown';
  assert.throws(() => repairText(row));
});
for (const [label, change] of Object.entries({
  'changed chat': (d) => {
    d.locate = () => ({ ...route, fingerprint: 'new' });
  },
  'wrong project': (d) => {
    d.metadata = () => 'elsewhere';
  },
  'chat changes during the host lookup': (d) => {
    let fingerprint = route.fingerprint;
    d.locate = () => ({ ...route, fingerprint });
    d.metadata = () => {
      fingerprint = 'new';
      return route.project;
    };
  },
  'stale PR': (d) => {
    d.inspect = () => ({ ...pin, head: 'c'.repeat(40) });
  },
  expired: (d) => d.store.update(d.id, 'neon-queued', { sendUntil: 0 }),
  'changed findings': (d) => d.store.update(d.id, 'neon-queued', { evidence: { findings: [] } }),
  cancelled: (d) => d.store.cancel(d.id),
  'late cancellation': (d) => {
    d.metadata = () => {
      d.store.cancel(d.id);
      return route.project;
    };
  },
}))
  test('no delivery after ' + label, async (t) => {
    const { row, deps, sent } = await setup(t);
    queueFix(deps, repairText(row));
    change(deps);
    assert.ok(['paused', 'cancelled'].includes(deliver(deps).status));
    assert.equal(sent.length, 0);
  });
test('a lost send receipt cannot be retried', async (t) => {
  const { row, deps, sent } = await setup(t);
  queueFix(deps, repairText(row));
  deps.send = () => {
    sent.push(1);
    throw Error();
  };
  assert.equal(deliver(deps).status, 'paused');
  deliver(deps);
  assert.equal(sent.length, 1);
});
test('cancellation removes the outstanding request even with the sidecar off', async (t) => {
  const { row, deps } = await setup(t);
  queueFix(deps, repairText(row));
  const marker = join(deps.root, row.id + '.neon');
  assert.equal(existsSync(marker), true);
  deps.store.cancel(row.id);
  assert.equal(existsSync(marker), false);
});
test('a waiting original-session review needs a recorded send before it can consume a turn', async (t) => {
  const { deps, row } = await setup(t);
  deps.store.update(row.id, 'neon-ready', { status: 'waiting', owner: 'Hypher' });
  let reads = 0;
  const result = await poll({
    ...deps,
    inspect: () => {
      reads++;
      return pin;
    },
  });
  assert.equal(result.status, 'paused');
  assert.equal(reads, 0);
});
test('check the effective push URL, clean checkout and default branch before contacting Neon', () => {
  const origin = 'git@github.com:demo/app.git';
  function fixture(overrides = {}) {
    const results = {
      branch: pin.headBranch,
      head: pin.head,
      push: origin,
      fetch: origin,
      status: '',
      main: 'main',
      ...overrides,
    };
    return (program, args) => {
      if (program === 'gh') return results.main;
      if (args.includes('remote')) return args.includes('--push') ? results.push : results.fetch;
      if (args.includes('branch')) return results.branch;
      if (args.includes('rev-parse')) return results.head;
      if (args.includes('status')) {
        assert.ok(args.includes('core.fsmonitor=false'));
        return results.status;
      }
      throw Error('unexpected command');
    };
  }
  assert.doesNotThrow(() => checkCheckout(pin, fixture()));
  for (const change of [
    { main: pin.headBranch },
    { main: '' },
    { push: 'git@github.com:another/app.git' },
    { fetch: 'other' },
    { push: origin + '\n' + origin },
    { status: ' M one.txt' },
    { head: pin.base },
    { branch: 'other' },
  ]) {
    assert.throws(() => checkCheckout(pin, fixture(change)));
  }
});
test('local discovery requires a real summaries file and an idle, matching top-level session', (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-lookup-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, '.gemini', 'antigravity');
  const conversation = randomUUID(),
    project = randomUUID();
  const logs = join(dir, 'brain', conversation, '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  const file = join(dir, 'conversation_summaries.db');
  const other = join(home, 'other.db');
  const db = new DatabaseSync(other);
  t.after(() => db.close());
  db.exec(
    'CREATE TABLE conversation_summaries (conversation_id,project_id,workspace_uris,status,step_count,killed,not_fully_idle,nesting_depth)',
  );
  db.prepare(
    "INSERT INTO conversation_summaries VALUES (?,?,?,'CASCADE_RUN_STATUS_IDLE',3,0,0,0)",
  ).run(conversation, project, JSON.stringify(['file://' + home]));
  const final = { ...command, tool_calls: [], content: 'private message' };
  writeFileSync(
    join(logs, 'transcript.jsonl'),
    [command, output, final].map((e) => JSON.stringify(e)).join('\n'),
  );
  symlinkSync(other, file);
  assert.throws(() => locate(pin, home, home));
  rmSync(file);
  db.exec("VACUUM INTO '" + file.replaceAll("'", "''") + "'");
  const result = locate(pin, home, home);
  assert.deepEqual(result, {
    project,
    conversation,
    folder: home,
    fingerprint: result.fingerprint,
  });
  assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
  const live = new DatabaseSync(file);
  for (const change of [
    "status='CASCADE_RUN_STATUS_RUNNING'",
    'killed=1',
    'step_count=4',
    'nesting_depth=1',
  ]) {
    live.exec(
      'SAVEPOINT one_change; UPDATE conversation_summaries SET ' + change + '; RELEASE one_change',
    );
    assert.throws(() => locate(pin, home, home), undefined, change);
    live.exec(
      "UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_IDLE',killed=0,step_count=3,nesting_depth=0",
    );
    assert.equal(locate(pin, home, home).conversation, conversation);
  }
  live.exec('UPDATE conversation_summaries SET not_fully_idle=1');
  assert.throws(() => locate(pin, home, home));
  const steps = background(conversation);
  writeFileSync(join(logs, 'transcript.jsonl'), steps.map((e) => JSON.stringify(e)).join('\n'));
  live.exec('UPDATE conversation_summaries SET step_count=6, not_fully_idle=0');
  assert.equal(locate(pin, home, home).conversation, conversation);
  live.exec("UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_RUNNING'");
  live.close();
  assert.throws(() => locate(pin, home, home));
});
test('one-review helper ignores unrelated jobs and uses a normal message only', async (t) => {
  const { row, deps, sent } = await setup(t);
  queueFix(deps, repairText(row));
  const { root, store } = deps;
  const host = {
    ...antigravity((...args) => {
      sent.push(args);
      return { response: { metadata: { projectId: route.project } } };
    }),
    locate: deps.locate,
  };
  drain(root, store, { inspectRow: deps.inspect, host, only: '0'.repeat(32) });
  assert.equal(store.get(row.id).status, 'neon-queued');
  assert.equal(sent.length, 0);
  drain(root, store, { inspectRow: deps.inspect, host, only: row.id });
  drain(root, store, { inspectRow: deps.inspect, host, only: row.id });
  assert.deepEqual(sent, [
    ['get-conversation-metadata', route.conversation],
    ['send-message', route.conversation, repairText(row)],
  ]);
});
