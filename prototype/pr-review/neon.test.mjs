import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { proposeNeon } from './neon.mjs';

const originalHome = process.env.HOME;
const path = 'example.ts';
const input = {
  pin: {
    repo: 'test/repo',
    head: 'a'.repeat(40),
    number: 12,
    branch: 'excluded',
  },
  files: [{ path, after: 'const secretFixture = false;', before: 'excluded' }],
  findings: [
    {
      path,
      line: 1,
      id: 'a',
      behavior: 'Disabled',
      reproduce: 'Inspect',
      meta: 'excluded',
    },
  ],
  active: () => true,
};
const session = 'cfbc277c-a2c6-40da-a5d1-80bf006ac468';
const edits = [{ path, before: 'false', after: 'true' }];
function emit(result, type = 'agent_response', model = 'gemini-4-neon-high') {
  const events = [
    { event: 'init', conversation_id: session, init: { model } },
    {
      event: 'step_update',
      step_update: { conversation_id: session, step_type: 'user_input', state: 'DONE' },
    },
    {
      event: 'step_update',
      step_update: { conversation_id: session, step_type: type },
    },
    {
      event: 'step_update',
      step_update: { conversation_id: session, step_type: 'finish', state: 'DONE' },
    },
    { event: 'result', result },
  ];
  return 'console.log(' + JSON.stringify(events.map((e) => JSON.stringify(e)).join('\n')) + ')';
}
const result = {
  num_turns: 1,
  conversation_id: session,
  status: 'SUCCESS',
  structured_output: { edits },
};

function fake(t, script) {
  const home = mkdtempSync(join(tmpdir(), 'neon-test-'));
  const original = originalHome;
  t.after(() => {
    process.env.HOME = original;
    rmSync(home, { recursive: true, force: true });
  });
  process.env.HOME = home;
  mkdirSync(join(home, '.gemini/bin'), { recursive: true });
  writeFileSync(
    join(home, '.gemini/bin/agy'),
    `#!${process.execPath}
const fs = require('node:fs');
const stdin = fs.readFileSync(0,'utf8');
fs.writeFileSync(process.env.HOME+'/seen',JSON.stringify({
  args:process.argv.slice(2), stdin, cwd:process.cwd(), files:fs.readdirSync('.'), env:Object.keys(process.env)
}));
${script}`,
    { mode: 0o700 },
  );
  return join(home, 'seen');
}

test('one signed-in Neon proposal with isolated input and deny rules', async (t) => {
  const file = fake(t, `${emit(result)}`);
  assert.deepEqual(await proposeNeon({ ...input, expires: Date.now() + 5000 }), { session, edits });
  const { args, stdin, env, cwd, files } = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(!existsSync(cwd));
  assert.deepEqual(files, []);
  assert.ok(!args.join(' ').includes('secretFixture'));
  assert.match(stdin, /secretFixture/);
  assert.doesNotMatch(stdin, /excluded/);
  assert.ok(!env.some((name) => /TOKEN|API_KEY|SECRET|PROXY|NODE_OPTIONS/.test(name)));
  const flag = (name) => args[args.indexOf(name) + 1];
  assert.equal(flag('--model'), 'gemini-4-neon-high');
  assert.equal(flag('--input-format'), 'stream-json');
  assert.equal(flag('--output-format'), 'stream-json');
  assert.ok(args.includes('--no-server') && args.includes('--disable-slash-commands'));
  assert.ok(!args.includes('--dangerously-skip-permissions'));
  const settings = JSON.parse(flag('--settings'));
  assert.deepEqual(settings.permissions.allow, []);
  for (const kind of [
    'command',
    'read_file',
    'write_file',
    'mcp',
    'read_url',
    'execute_url',
    'download_url',
  ]) {
    assert.ok(settings.permissions.deny.includes(kind + '(*)'));
  }
  assert.equal(settings.useG1Credits, false);
});

test('rejects invalid receipts, prose, malformed edits and nonzero exits without leaking data', async (t) => {
  for (const script of [emit(result, 'tool'), emit(result, 'finish', 'other-model')]) {
    fake(t, script);
    await assert.rejects(proposeNeon({ ...input, expires: Date.now() + 5000 }), /unconfirmed/);
  }
  for (const change of [
    { num_turns: 2 },
    { status: 'error' },
    { conversation_id: 'invented' },
    { error: 'private' },
    { structured_output: null, response: JSON.stringify({ edits }) },
    { structured_output: { edits: [{ ...edits[0], command: 'private' }] } },
    { structured_output: { edits: [{ ...edits[0], path: 'other.ts' }] } },
  ]) {
    fake(t, `console.error('private'); ${emit({ ...result, ...change })}`);
    await assert.rejects(
      proposeNeon({ ...input, expires: Date.now() + 5000 }),
      /^Error: Neon proposal failed or unconfirmed\.$/,
    );
  }
  fake(t, `console.error('private'); ${emit(result)}; process.exitCode = 1`);
  await assert.rejects(
    proposeNeon({ ...input, expires: Date.now() + 5000 }),
    (e) => !String(e).includes('private'),
  );
});

test('accepts a structured decline but rejects oversized responses', async (t) => {
  fake(t, `${emit({ ...result, structured_output: { edits: [] } })}`);
  assert.deepEqual(await proposeNeon({ ...input, expires: Date.now() + 5000 }), {
    session,
    edits: [],
  });
  fake(t, `process.stdout.write(' '.repeat(1024 * 1024)); ${emit(result)}`);
  await assert.rejects(proposeNeon({ ...input, expires: Date.now() + 5000 }), /unconfirmed/);
});

test('expired or stopped work cannot launch Neon, revocation interrupts running work', async (t) => {
  const file = fake(t, 'setInterval(() => {}, 1000)');
  await assert.rejects(proposeNeon({ ...input, expires: Date.now() }));
  await assert.rejects(proposeNeon({ ...input, active: () => false, expires: Date.now() + 5000 }));
  assert.ok(!existsSync(file));
  await assert.rejects(
    proposeNeon({
      ...input,
      active: () => !existsSync(file),
      expires: Date.now() + 5000,
    }),
    /stopped/,
  );
  assert.ok(existsSync(file));
});

test('the Neon CLI also receives a finite print timeout within its grant', async (t) => {
  const file = fake(t, emit(result));
  await proposeNeon({ ...input, expires: Date.now() + 10000 });
  const { args } = JSON.parse(readFileSync(file, 'utf8'));
  const timeout = args[args.indexOf('--print-timeout') + 1];
  assert.match(timeout, /^[1-9]\d*ms$/);
  assert.ok(parseInt(timeout, 10) <= 10000);
});

for (const signal of ['SIGINT', 'SIGTERM'])
  test(signal + ' reaps Neon and removes its working directory', (t) => {
    // Only the disposable Node host is signalled, once the fake CLI is running.
    const file = fake(
      t,
      `
   fs.writeFileSync(process.env.HOME+'/pid',String(process.pid));
   setTimeout(()=>process.exit(1),10000);
   process.kill(process.ppid,'${signal}');
 `,
    );
    const moduleUrl = new URL('./neon.mjs', import.meta.url).href;
    const host = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
   import {proposeNeon} from ${JSON.stringify(moduleUrl)};
   await proposeNeon({pin:{},files:[],findings:[],active:()=>true,expires:Date.now()+20000})
     .catch(()=>{process.exitCode=1});
 `,
      ],
      {
        env: { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.HOME },
        timeout: 5000,
        stdio: 'ignore',
      },
    );
    const { cwd } = JSON.parse(readFileSync(file, 'utf8'));
    const pid = Number(readFileSync(join(process.env.HOME, 'pid'), 'utf8'));
    try {
      assert.equal(host.error, undefined);
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      assert.ok(!existsSync(cwd));
      assert.notEqual(host.status, 0);
    } finally {
      try {
        process.kill(pid, 'SIGKILL');
      } catch (e) {
        if (e.code !== 'ESRCH') throw e;
      }
    }
  });
