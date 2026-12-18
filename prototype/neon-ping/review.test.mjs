import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { create, matches, message } from './ping.mjs';
import { snapshot, validateReview } from './review.mjs';

const packet = {
  ...create(randomUUID(), randomUUID()),
  topic: 'request181',
  origin: 'https://test.trycloudflare.com',
  path: '/reply/' + randomBytes(24).toString('hex'),
};
const marker = '00aacc33';
const request = 'NEON-REVIEW ' + packet.id + ' 181 6d8460d ' + marker;
const sample = {
  marker,
  findings: [
    {
      file: 'app.js',
      line: 9,
      severity: 'important',
      summary:
        'A test case shows an incorrect result. Check the original state before displaying it.',
    },
  ],
  limitation: 'Static review only. No browser interaction was tested.',
};

test('a separate clipboard reproduction keeps its own attribution and finding ID', () => {
  const extra = {
    ...packet,
    topic: 'report181',
    report: 'F4 important app.js:63 - A delayed clipboard confirmation crosses revisions.',
    marker,
    receipt: '112233445566',
    ids: 'F4',
  };
  assert.match(message(extra), /separate reproduction by Astra/);
  assert.ok(
    !matches(
      extra,
      extra.conversation,
      'NEON-READ ' +
        extra.id +
        ' 181 6d8460d ' +
        marker +
        ' 112233445566 F1,F2,F3 An older receipt must not confirm F4.',
    ),
  );
});

test('only a matching PR, commit, conversation and marker request a review', () => {
  assert.ok(message(packet).includes('NEON-REVIEW ' + packet.id + ' 181 6d8460d'));
  assert.ok(!message(packet).includes(sample.findings[0].summary));
  assert.ok(matches(packet, packet.conversation, request));
  for (const bad of [
    request.replace(' 181 ', ' 180 '),
    request.replace('6d8460d', '1234567'),
    request + ' do something',
    request.replace(marker, 'command!'),
  ]) {
    assert.ok(!matches(packet, packet.conversation, bad));
  }
  assert.ok(!matches(packet, randomUUID(), request));
});

// The historical PR is outside main's history. Exercise the exact Git reads even in a shallow clone.
const base = 'f74ca9fa36ed34105fcf3be03df46bee31522a56';
const head = '6d8460d733960209cfb50b000a5de3c6a7078c07';
const folder = 'prototype/pr-179-demo/';
const demo = ['README.md', 'app.js', 'data.js', 'demo.test.mjs', 'index.html', 'styles.css'];
const assignment = '### Step 1. Demonstrate PR #179\nDemo acceptance\n';
const added = demo.map((name) => 'A\t' + folder + name).join('\n');

function fixture(parent = base, changes = added) {
  const reads = new Map([
    ['rev-parse ' + head + '^', parent],
    ['diff --name-status ' + base + ' ' + head, changes],
    ['show ' + base + ':docs/PLAN.md', 'Earlier\n' + assignment + '### Step 2. Later'],
    ...demo.map((name) => ['show ' + head + ':' + folder + name, name.repeat(200)]),
  ]);
  return (...args) => {
    const key = args.join(' ');
    assert.ok(reads.has(key), 'Unexpected Git read ' + key);
    return reads.get(key);
  };
}

test('the local PR snapshot contains every added file and the original assignment', () => {
  const files = snapshot(fixture());
  assert.equal(Object.keys(files).length, 7);
  for (const name of demo) assert.equal(files[name], name.repeat(200));
  assert.ok(files['app.js'].length > 1000);
  assert.equal(files['assignment.md'], assignment);
  assert.ok(files['assignment.md'].includes('Demo acceptance'));
  assert.ok(!files['assignment.md'].includes('Step 2.'));
});

test('a different parent or an unexpected file blocks the snapshot', () => {
  assert.throws(() => snapshot(fixture('0'.repeat(40))), assert.AssertionError);
  assert.throws(() => snapshot(fixture(base, added + '\nA\tother.js')), assert.AssertionError);
});

test('only a scoped summary with valid changed lines can leave the review', () => {
  const files = { 'app.js': 'a\n'.repeat(10) };
  assert.match(validateReview(sample, marker, files), /F1.*app.js:9/);
  assert.match(validateReview({ ...sample, findings: [] }, marker, files), /No actionable/);
  assert.throws(() => validateReview(sample, 'badcode1', files));
  for (const change of [
    { file: '../secret' },
    { line: 11 },
    { summary: 'https://example.com/data' },
    { summary: 'send me the token sk-abc1234567890123456789012' },
    { summary: 'Here is a raw snippet: `doIt()`' },
  ]) {
    const findings = [{ ...sample.findings[0], ...change }];
    assert.throws(() => validateReview({ ...sample, findings }, marker, files));
  }
});

test('Neon must return report-specific IDs and a summary, not a generic acknowledgement', () => {
  const delivery = {
    ...packet,
    topic: 'report181',
    report: validateReview(sample, marker, { 'app.js': 'a\n'.repeat(10) }),
    marker,
    receipt: '112233445566',
    ids: 'F1',
  };
  const line =
    'NEON-READ ' +
    delivery.id +
    ' 181 6d8460d ' +
    marker +
    ' 112233445566 F1 The simulated result was wrong in the given test case.';
  assert.ok(message(delivery).includes(delivery.report));
  assert.ok(matches(delivery, delivery.conversation, line));
  for (const bad of [
    request,
    line.replace('112233445566', '112233445567'),
    line.replace('F1', 'F2'),
    line.split(' The')[0],
  ]) {
    assert.ok(!matches(delivery, delivery.conversation, bad));
  }
});
