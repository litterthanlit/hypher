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

const native = fileURLToPath(new URL('../mac/codex.fixture.cjs', import.meta.url));
const page = JSON.stringify([{ path: 'price.txt', before: null, after: '*1 10' }]);

// npm installs Codex as a launcher. It starts the real program with the same
// pipes and can forward SIGINT, SIGTERM and SIGHUP, but never SIGKILL.
function install(t, once = '') {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-codex-test-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, 'bin'));
  mkdirSync(join(home, 'tmp'));
  writeFileSync(
    join(home, 'bin/codex'),
    `#!${process.execPath}
    const { existsSync } = require('node:fs');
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
    { mode: 0o700 },
  );
  return home;
}

function host(home, request, active = 'true') {
  return spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import { existsSync } from 'node:fs';
      import { review } from ${JSON.stringify(new URL('./codex.mjs', import.meta.url).href)};
      try {
        const report = await review({
          id: 'test',
          packet: { pages: [${JSON.stringify(page)}], mode: 'full' },
          brief: { request: ${JSON.stringify(request)}, constraints: 'none' },
          active: () => ${active},
          current: () => true,
          bind() {},
        });
        console.log(JSON.stringify(report));
      } catch {
        process.exitCode = 1;
      }
      if (['SIGINT', 'SIGTERM', 'SIGHUP'].some((s) => process.listenerCount(s))) process.exitCode = 2;
      `,
    ],
    {
      env: {
        HOME: home,
        PATH: join(home, 'bin') + ':' + process.env.PATH,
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
    const result = host(home, 'Stop this review', active);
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
