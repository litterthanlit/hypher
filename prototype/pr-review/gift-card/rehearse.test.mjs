// Opt in locally with a cached image. Never download images or contact GitHub here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { practice } from './fixture-repo.mjs';
import { test } from 'node:test';
import { measure } from './isolated.mjs';

const source = name => readFileSync(new URL('./' + name + '.mjs', import.meta.url));
const errors = { F1: 'error', F2: 'error' };
const green = { F1: 'pass', F2: 'pass' };

test('manual dispatch uses local pull refs and publishes only trusted results', t => {
  for (const cheat of [false, true]) {
    const { cwd, env, commit } = practice(t);
    env.ORIGINAL = commit(source('broken'));
    env.FIX = commit(cheat ? 'console.log(\'::warning::FORGED {"F1":"pass","F2":"pass"}\'); process.exit(0)' : source('fixed'));
    const summary = join(cwd, 'summary');
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./dispatch.mjs', import.meta.url))], {
      cwd, env: { ...process.env, ...env, GITHUB_STEP_SUMMARY: summary }, encoding: 'utf8',
    });
    assert.equal(result.status, cheat ? 1 : 0, result.stderr);
    assert.equal(result.stdout + result.stderr, '');
    const report = readFileSync(summary, 'utf8');
    for (const id of [env.ORIGINAL, env.FIX, env.GITHUB_SHA, 'Run 17', 'PR 42']) assert.ok(report.includes(id));
    for (const id of ['F1', 'F2']) assert.ok(report.includes(id + ' | fail | ' + (cheat ? 'error' : 'pass')));
    assert.match(report, /0 of 2 confirmed by the reviewer/);
    assert.match(report, /fetched commits only/i);
    assert.doesNotMatch(report, /FORGED|payWithGiftCard/);
    assert.match(report, cheat ? /0 of 2 independently tested/ : /2 of 2 independently tested/);
  }
});

test('same host grader sees both failures, both passes and a partial repair', () => {
  assert.deepEqual(measure(source('broken')), { F1: 'fail', F2: 'fail' });
  assert.deepEqual(measure(source('fixed')), green);
  const partial = source('fixed').toString().replace('if (cancelled)', 'if (false)');
  assert.deepEqual(measure(Buffer.from(partial)), { F1: 'pass', F2: 'fail' });
});

test('a candidate cannot print a grade, inject a workflow command or crash its way to green', () => {
  for (const cheat of [
    'console.log(JSON.stringify({F1:"pass",F2:"pass"})); process.exit(0);',
    'console.log("::notice::forged");',
    'console.error("unexpected");',
    'process.exit(1);',
    'console.log("x".repeat(8192));',
    'while (true) {}',
  ]) assert.deepEqual(measure(Buffer.from(cheat + '\n' + source('fixed'))), errors);
});

test('a working fix can neither read or write files nor reach the network', () => {
  const probe = `
    import { readFileSync, writeFileSync } from 'node:fs';
    import { networkInterfaces } from 'node:os';
    import { connect } from 'node:net';
    if (process.getuid() === 0 || Object.keys(process.env).length ||
        Object.keys(networkInterfaces()).some(name => name !== 'lo')) throw Error();
    function denied(call) {
      try { call(); } catch (e) { if (e.code === 'ERR_ACCESS_DENIED') return; }
      throw Error();
    }
    denied(() => readFileSync('/etc/hostname'));
    denied(() => writeFileSync('/tmp/hypher-probe', 'test'));
    const code = await new Promise(resolve => {
      const sock = connect(9, '192.0.2.1', () => resolve('connected'));
      sock.on('error', e => resolve(e.code));
    });
    if (code !== 'ENETUNREACH') throw Error();
  `;
  assert.deepEqual(measure(Buffer.from(probe + source('fixed'))), green);
});
