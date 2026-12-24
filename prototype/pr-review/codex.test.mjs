import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { events } from './codex.mjs';
import { ReviewScopeError } from './pages.mjs';

const native = fileURLToPath(new URL('../mac/codex.fixture.cjs', import.meta.url));
const page = JSON.stringify([{ path: 'price.txt', before: null, after: '*1 10' }]);

function disposable(t, codex) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-codex-test-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, 'bin'));
  mkdirSync(join(home, 'tmp'));
  if (codex)
    writeFileSync(join(home, 'bin/codex'), `#!${process.execPath}\n${codex}`, { mode: 0o700 });
  return home;
}

// npm installs Codex as a launcher. It starts the real program with the same
// pipes and can forward SIGINT, SIGTERM and SIGHUP, but never SIGKILL.
function install(t, once = '') {
  return disposable(
    t,
    `const { existsSync } = require('node:fs');
    const child = require('node:child_process').spawn(
      process.execPath, [${JSON.stringify(native)}, ...process.argv.slice(2)], { stdio: 'inherit' });
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
    child.on('exit', (code) => process.exit(code ?? 1));
    const wait = setInterval(() => {
      if (!existsSync(process.env.HOME + '/reviewer.pid')) return;
      clearInterval(wait);
      ${once}
    }, 20);
    wait.unref();
    `,
  );
}

function host(
  home,
  request,
  { active = 'true', current = 'true', watch = false, model, path = process.env.PATH } = {},
) {
  return spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import { existsSync } from 'node:fs';
      import { review, watchModel } from ${JSON.stringify(new URL('./codex.mjs', import.meta.url).href)};
      try {
        const report = ${!!watch} ? await watchModel(${watch === 'original'}) : await review({
          id: 'a'.repeat(32),
          watch: ${JSON.stringify(model && { model })},
          packet: { pages: [${JSON.stringify(page)}], mode: 'full' },
          brief: { request: ${JSON.stringify(request)}, constraints: 'none' },
          active: () => ${active},
          current: async () => ${current},
          bind() {},
        });
        console.log(JSON.stringify(report));
      } catch (error) {
        if (error.name === 'ReviewScopeError') console.log(error.message);
        process.exitCode = 1;
      }
      if (['SIGINT', 'SIGTERM', 'SIGHUP'].some((s) => process.listenerCount(s))) process.exitCode = 2;
      `,
    ],
    {
      env: {
        HOME: home,
        PATH: join(home, 'bin') + ':' + path,
        TMPDIR: join(home, 'tmp'),
        OPENAI_API_KEY: 'must not reach the reviewer',
      },
      encoding: 'utf8',
      // The fixture gives up after ten seconds. That must never look like a Stop.
      timeout: 5000,
      killSignal: 'SIGKILL',
    },
  );
}

test('original Neon prefers visible Astra versions, then a visible default for explicit preview', (t) => {
  const catalog = (models) => {
    const fake = readFileSync(native, 'utf8')
      .replace(/^#!.*\n/, '')
      .replace(
        /'model\/list': \{[\s\S]*?\n        \},/,
        "'model/list': " + JSON.stringify({ data: models }) + ',',
      );
    return host(disposable(t, fake), 'catalog', { watch: 'original' });
  };
  const alt = { model: 'gpt-6.1-terra', isDefault: true };
  const astra = { model: 'gpt-6-astra' };
  const version = { model: 'gpt-6.3-astra' };
  for (const [models, expected] of [
    [[alt, astra, version], astra],
    [[alt, version], version],
    [[alt, { ...astra, hidden: true }], alt],
  ]) {
    const result = catalog(models);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(result.stdout.includes(JSON.stringify(expected.model)), result.stdout);
  }
  assert.equal(catalog([{ ...alt, hidden: true }]).status, 1);
});

test('a revision that is not confirmed never reaches Codex', (t) => {
  const home = install(t);
  assert.equal(host(home, 'Different scope', { current: 'false' }).status, 1);
  assert.equal(existsSync(join(home, 'unexpected-agent')), false);
  assert.equal(host(home, 'Different scope').status, 0);
  assert.equal(existsSync(join(home, 'unexpected-agent')), true);
});

test('the real launch path returns a report through the npm launcher', (t) => {
  const home = install(t);
  const result = host(home, 'Check a guest price');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).findings[0].behavior, 'Guests see the wrong price.');
  assert.deepEqual(readdirSync(join(home, 'tmp')), []);
});

for (const [reason, once, active] of [
  ['cancelling', '', "!existsSync(process.env.HOME + '/reviewer.pid')"],
  ['SIGINT', "process.kill(process.ppid, 'SIGINT');"],
  ['SIGTERM', "process.kill(process.ppid, 'SIGTERM');"],
  ['closing the terminal', "process.kill(process.ppid, 'SIGHUP');"],
  ['a launcher crash', 'process.exit(1);'],
])
  test(reason + ' stops the program behind the npm launcher', (t) => {
    const home = install(t, once);
    const result = host(home, 'Stop this review', { active });
    const pid = readFileSync(join(home, 'reviewer.pid'), 'utf8');
    // A container may keep a dead orphan as a zombie.
    const state = spawnSync('ps', ['-o', 'stat=', '-p', pid], { encoding: 'utf8' }).stdout.trim();
    try {
      assert.match(state, /^(?:Z.*)?$/, 'reviewer still running');
      assert.equal(result.error, undefined);
      assert.equal(result.status, 1);
      assert.ok(!existsSync(join(home, 'reviewer-expired')));
      assert.deepEqual(readdirSync(join(home, 'tmp')), []);
    } finally {
      if (state && !state.startsWith('Z')) process.kill(Number(pid), 'SIGKILL');
    }
  });

// Lines printed by Codex 0.161.0 and 0.179.0 against a local stand-in for OpenAI.
const thread = { type: 'thread.started', thread_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' };
const warning = {
  type: 'item.completed',
  item: { id: 'item_0', type: 'error', message: 'Model metadata for `x` not found.' },
};
const turn = { type: 'turn.started' };
const dropped =
  'stream disconnected before completion: Transport error: network error: error decoding response body';
const notice = { type: 'error', message: `Reconnecting... 1/5 (${dropped})` };
const offline = {
  type: 'error',
  message: 'Reconnecting... waiting for network (Connection failed: error sending request)',
};
const read = {
  type: 'item.completed',
  item: {
    type: 'mcp_tool_call',
    server: 'hypher_snapshot',
    tool: 'read_change',
    status: 'completed',
    result: { content: [{ type: 'text', text: page }] },
  },
};
// Only 0.179.0 prints these. The model finds or calls the approved reader this way.
const step = (type, tool) => ({ type, item: { id: 'item_1', type: 'tool_call', tool } });
const lookup = step('item.completed', 'tool_search');
const script = [step('item.started', 'exec'), step('item.completed', 'exec')];
const clean = { findings: [], limitation: 'Login was not tested.' };
const answer = {
  type: 'item.completed',
  item: { type: 'agent_message', text: JSON.stringify(clean) },
};
const done = { type: 'turn.completed' };
const failed = (message) => [
  { type: 'error', message },
  { type: 'turn.failed', error: { message } },
];
const lost = 'Codex lost its connection to OpenAI. Check your internet connection, then try again.';
const signIn =
  'Codex needs a current ChatGPT sign-in. Run codex login in Terminal, then try again.';
const replay = (lines) => {
  const stream = events(() => {}, page);
  for (const line of lines) stream.accept(line);
  return stream.finish();
};
const printing = (lines, end = '') => `
  if (process.argv[2] === 'login') {
    console.log('Logged in using ChatGPT');
    process.exit(0);
  }
  for (const line of ${JSON.stringify(lines)}) console.log(JSON.stringify(line));
  ${end}`;

test('warnings and recovered connections never cost a finished review', () => {
  assert.deepEqual(
    replay([thread, warning, turn, notice, read, offline, offline, answer, notice, done]),
    clean,
  );
});

test('the steps that reach the approved reader are allowed, every other tool is not', () => {
  assert.deepEqual(replay([thread, turn, lookup, read, answer, done]), clean);
  assert.deepEqual(replay([thread, turn, script[0], read, script[1], answer, done]), clean);
  for (const tool of ['view_image', 'collaborationspawn_agent', 'exec_command', undefined])
    assert.throws(() => replay([thread, turn, step('item.completed', tool), read, answer, done]), {
      name: 'AssertionError',
    });
  assert.throws(() => replay([thread, turn, ...script, answer, done]), { name: 'AssertionError' });
});

test('a notice cannot replace the scoped read, the answer or a completed turn', () => {
  for (const lines of [
    [thread, turn, notice, answer, done],
    [thread, turn, read, notice, done],
    [thread, turn, notice, read, { ...answer, item: { type: 'command_execution' } }, answer, done],
  ])
    assert.throws(() => replay(lines), { name: 'AssertionError' });
  // The last notice only explains a review that never came back.
  assert.throws(() => replay([thread, turn, read, answer, notice]), {
    name: 'ReviewScopeError',
    message: lost,
  });
  assert.throws(() => replay([thread, turn, notice, read, answer]), { name: 'AssertionError' });
});

test('each known failure gets one fixed sentence and never the text from Codex', () => {
  const limit = 'You have reached your Codex usage limit.';
  const checkUsage = limit + ' Check your usage in Codex, then try again.';
  const busy = 'OpenAI is too busy to finish this review. Try again in a few minutes.';
  const unknown =
    'Codex stopped with an error Hypher does not recognize. Check Codex, then try again.';
  const buy =
    'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits';
  for (const [message, expected] of [
    [buy + ' or try again at 9:45 PM.', limit + ' Try again after 9:45 PM.'],
    [
      buy + ' or try again at Dec 24th, 2026 8:45 PM.',
      limit + ' Try again after Dec 24th, 2026 8:45 PM.',
    ],
    [
      'You’ve hit your usage limit. To get more access now, send a request to your admin or try again later.',
      checkUsage,
    ],
    [buy + ' or try again at 9:45 PM ghp_private.', checkUsage],
    ['Your workspace is out of credits. Add credits to continue.', checkUsage],
    ['Quota exceeded. Check your plan and billing details.', checkUsage],
    [
      'To use Codex with your ChatGPT plan, upgrade to Plus: https://chatgpt.com/explore/plus.',
      'Your ChatGPT plan does not include Codex. Check your plan, then try again.',
    ],
    ['unexpected status 401 Unauthorized: private-token, url: http://127.0.0.1/v1', signIn],
    [
      'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.',
      signIn,
    ],
    ['We’re currently experiencing high demand, which may cause temporary errors.', busy],
    ['Selected model is at capacity. Please try a different model.', busy],
    ['exceeded retry limit, last status: 429 Too Many Requests', busy],
    ['rate limit exceeded: Rate limit reached. Please try again in 11s.', busy],
    [dropped, lost],
    ['error sending request for url (https://auth.openai.com/oauth/token)', lost],
    [
      "Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.",
      'This change is too large for one Codex review. Split it, then try again.',
    ],
    ['{"detail":"private: you’ve hit your usage limit"}', unknown],
    [undefined, unknown],
  ])
    assert.throws(
      () => replay([thread, turn, notice, ...failed(message)]),
      (error) => {
        assert.ok(error instanceof ReviewScopeError, message);
        assert.equal(error.message, expected);
        return true;
      },
    );
});

// A Watch also asks Codex for the session it just saved.
const saved = (codex) => `
  if (process.argv[2] === 'app-server') {
    const thread = {
      id: '${thread.thread_id}', cwd: process.cwd(), model: 'test', modelProvider: 'openai', ephemeral: false };
    const items = [{ type: 'agentMessage', text: ${JSON.stringify(answer.item.text)} }];
    const results = {
      initialize: {},
      'account/read': { account: { type: 'chatgpt' } },
      'thread/read': { thread },
      'thread/turns/list': { data: [{ id: 'turn', status: 'completed', items }] },
    };
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method } = JSON.parse(line);
      if (id) console.log(JSON.stringify({ id, result: results[method] }));
    });
  } else {
    ${codex}
  }`;

for (const [mode, model] of [['one-time review'], ['Watch', 'test']])
  for (const [name, setting] of [
    // Codex would not print either of these on every version.
    ['open a local image', '--disable view_image'],
    ['start another agent', '-c agents.enabled=false'],
  ])
    test(`a ${mode} is launched without the tool to ${name}`, (t) => {
      const home = disposable(
        t,
        saved(
          printing(
            [thread, turn, read, answer, done],
            `process.exitCode = process.argv.join(' ').includes(${JSON.stringify(setting)}) ? 0 : 1;`,
          ),
        ),
      );
      const result = host(home, 'Check a guest price', { model });
      assert.equal(result.status, 0, result.stderr);
      // The session lookup logs its own shutdown first.
      const report = JSON.parse(result.stdout.trim().split('\n').at(-1));
      assert.deepEqual(report, model ? { report: clean, turn: 'turn' } : clean);
    });

test('the real launch path survives a dropped connection', (t) => {
  const home = disposable(
    t,
    printing([thread, warning, turn, notice, ...script, read, offline, answer, done]),
  );
  const result = host(home, 'Check a guest price');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), clean);
});

for (const [name, codex, message, watch] of [
  [
    'a usage limit',
    printing(
      [thread, turn, ...failed('You’ve hit your usage limit. Or try again at 9:45 PM.')],
      'process.exitCode = 1;',
    ),
    'You have reached your Codex usage limit. Try again after 9:45 PM.',
  ],
  ['a lost network', printing([thread, turn, offline], 'process.exitCode = 1;'), lost],
  ['a signed-out Codex', "console.error('Not logged in'); process.exitCode = 1;", signIn],
  ['an API key sign-in', "console.log('Logged in using an API key - sk-***');", signIn],
  ['a signed-out Watch', "console.error('Not logged in'); process.exitCode = 1;", signIn, true],
  [
    'broken Codex settings',
    "console.error('Error loading configuration: private'); process.exitCode = 1;",
    'Codex could not check its sign-in. Run codex login status in Terminal to see why.',
  ],
  ...[false, true].map((watching) => [
    `a missing Codex${watching ? ' for a Watch' : ''}`,
    '',
    'Codex is not installed or Hypher cannot find it. Install the Codex CLI, then try again.',
    watching,
  ]),
])
  test(name + ' is reported in plain words', (t) => {
    const home = disposable(t, codex);
    // A developer may have the real Codex on their own path.
    const result = host(home, 'Check a guest price', { watch, path: '' });
    assert.equal(result.stdout.trim(), message, result.stderr);
    assert.equal(result.status, 1);
    assert.deepEqual(readdirSync(join(home, 'tmp')), []);
  });
