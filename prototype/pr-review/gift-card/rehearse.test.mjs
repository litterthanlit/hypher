// Opt in locally with a cached image. Never download images or contact GitHub here.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { practice } from './fixture-repo.mjs';
import { test } from 'node:test';
import { readGiftResult } from './result.mjs';
import { measure } from './isolated.mjs';

const source = name => readFileSync(new URL('./' + name + '.mjs', import.meta.url));
const errors = { F1: 'error', F2: 'error' };
const green = { F1: 'pass', F2: 'pass' };

test('manual dispatch uses local pull refs and publishes only trusted results', t => {
  for (const [mode, tested] of [['fixed', 2], ['partial', 1], ['cheat', 0]]) {
    const cheat = mode === 'cheat';
    const { cwd, env, commit } = practice(t);
    env.ORIGINAL = commit(source('broken'));
    const fix = mode === 'partial' ? source('fixed').toString().replace('if (cancelled)', 'if (false)') : source('fixed');
    env.FIX = commit(cheat ? 'console.log(\'::warning::FORGED {"F1":"pass","F2":"pass"}\'); process.exit(0)' : fix);
    const summary = join(cwd, 'summary');
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./dispatch.mjs', import.meta.url))], {
      cwd, env: { ...process.env, ...env, GITHUB_STEP_SUMMARY: summary }, encoding: 'utf8',
    });
    assert.equal(result.status, tested === 2 ? 0 : 1, result.stderr);
    assert.equal(result.stderr, '');
    // The full Actions log has other steps, but this process may emit only the receipt.
    const expected = { F1: cheat ? 'error' : 'pass', F2: cheat ? 'error' : mode === 'partial' ? 'fail' : 'pass' };
    const line = `HYPHER_GIFT_V1 17 42 ${env.GITHUB_SHA} ${env.ORIGINAL} ${env.FIX} F1 fail ${expected.F1} F2 fail ${expected.F2}`;
    assert.ok(result.stdout === line + '\n', 'Expected exactly one result line and no other output');
    const pins = { runId: 17, pr: 42, base: env.GITHUB_SHA, original: env.ORIGINAL, fix: env.FIX };
    const meta = { run_attempt: 1, head_sha: pins.base, status: 'completed',
      conclusion: tested === 2 ? 'success' : 'failure' };
    const receipt = readGiftResult(pins, {
      run: { ...meta, id: 17, repository: { full_name: env.GITHUB_REPOSITORY }, head_branch: 'main',
        event: env.GITHUB_EVENT_NAME, path: '.github/workflows/gift-card.yml' },
      job: { ...meta, id: 97, run_id: 17, name: 'grade' },
      log: result.stdout,
    });
    assert.equal(receipt?.tested, tested);
    assert.equal(receipt.verified, 0);
    const report = readFileSync(summary, 'utf8');
    for (const id of [env.ORIGINAL, env.FIX, env.GITHUB_SHA, 'Run 17', 'PR 42']) assert.ok(report.includes(id));
    assert.ok(report.includes(receipt.summary));
    for (const { id, before, after } of receipt.tests) {
      assert.equal(before, 'fail');
      assert.equal(after, expected[id]);
      assert.ok(report.includes(id + ' | fail | ' + after));
    }
    assert.match(report, /0 of 2 confirmed by the reviewer/);
    assert.match(report, /fetched commits only/i);
    assert.doesNotMatch(report, /FORGED|payWithGiftCard/);
    assert.ok(report.includes(tested + ' of 2 independently tested'));
  }
});

test('same host grader sees both failures, both passes and a partial repair', () => {
  assert.deepEqual(measure(source('broken')), { F1: 'fail', F2: 'fail' });
  assert.deepEqual(measure(source('fixed')), green);
  const partial = source('fixed').toString().replace('if (cancelled)', 'if (false)');
  assert.deepEqual(measure(Buffer.from(partial)), { F1: 'pass', F2: 'fail' });
});

test('a submitted number check cannot turn string amounts into cents', () => {
  const fix = source('fixed').toString().replace('if (cancelled)', `
    if (order > balanceCents) return { card: { balanceCents: "0" }, stillToPayCents: "500" };
    if (cancelled)`);
  const result = measure(Buffer.from('Number.isSafeInteger = () => true;\n' + fix));
  assert.deepEqual(result, { F1: 'error', F2: 'pass' });
});

test('a submitted Error constructor cannot turn a plain object into a cancellation', () => {
  const fake = source('fixed').toString().replace("new Error('cancelled')", "{ message: 'cancelled' }");
  const result = measure(Buffer.from('globalThis.Error = Object;\n' + fake));
  assert.deepEqual(result, { F1: 'pass', F2: 'error' });
});

test('only the two documented cancellation errors count', () => {
  for (const [message, F2] of [
    ['cancelled', 'pass'],
    ['This gift card has been cancelled', 'pass'],
    ['Gift card is cancelled', 'error'],
    ['unexpected crash', 'error'],
  ]) {
    const fix = source('fixed').toString().replace("'cancelled'", JSON.stringify(message));
    assert.deepEqual(measure(Buffer.from(fix)), { F1: 'pass', F2 }, message);
  }
});

const containers = () => execFileSync('docker', ['ps', '-aq', '--filter', 'name=^/gift-'],
  { encoding: 'utf8' }).split('\n').filter(Boolean);

test('a candidate cannot print a grade, inject a workflow command or crash its way to green', t => {
  const prior = new Set(containers());
  t.after(() => assert.deepEqual(containers().filter(id => !prior.has(id)), [], 'leaked test container'));
  for (const cheat of [
    'console.log(JSON.stringify({F1:"pass",F2:"pass"})); process.exit(0);',
    'console.log("::notice::forged");',
    'console.error("unexpected");',
    'process.exit(1);',
    'process.exitCode = 1;', // Even a well-formed answer is unusable if the process fails.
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
