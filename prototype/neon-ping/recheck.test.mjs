import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { create, matches, message } from './ping.mjs';
import { validateHead, formatVerdict } from './recheck.mjs';

const original = '6d8460d733960209cfb50b000a5de3c6a7078c07';
const next = 'a'.repeat(40);
const packet = {
  ...create(randomUUID(), randomUUID()),
  topic: 'fix181',
  origin: 'https://test.trycloudflare.com',
  path: '/reply/' + '1'.repeat(48),
};
const info = {
  state: 'OPEN',
  number: 181,
  headRefName: 'prototype/supervision-pr-179-demo',
  baseRefName: 'main',
  headRefOid: next,
  isCrossRepository: false,
  autoMergeRequest: null,
};

test('only the exact open PR can supply the candidate', () => {
  assert.equal(validateHead(info), next);
  for (const other of [
    { state: 'MERGED' },
    { headRefName: 'main' },
    { number: 182 },
    { isCrossRepository: true },
    { autoMergeRequest: {} },
    { headRefOid: '--help' },
  ]) {
    assert.throws(() => validateHead({ ...info, ...other }));
  }
});

test('the fix request pins the original head and excludes unrelated work', () => {
  const prompt = message(packet);
  assert.ok(prompt.includes(original) && prompt.includes(info.headRefName));
  assert.match(prompt, /no force/i);
  const fixed = 'NEON-FIXED ' + packet.id + ' 181 ' + next;
  assert.ok(matches(packet, packet.conversation, fixed));
  assert.ok(!matches(packet, randomUUID(), fixed));
  for (const bad of [
    fixed.replace(next, original),
    fixed + ' extra',
    fixed.replace(' 181 ', ' 182 '),
  ]) {
    assert.ok(!matches(packet, packet.conversation, bad));
  }
  assert.ok(
    matches(
      packet,
      packet.conversation,
      'NEON-BLOCKED ' + packet.id + ' 181 Missing branch permission',
    ),
  );
});

test('all four findings require a disposition and valid evidence line', () => {
  const item = {
    status: 'fixed',
    file: 'app.js',
    line: 1,
    reason: 'Local context only. No raw text leaves.',
  };
  const files = { 'app.js': 'one\ntwo\n' };
  const review = {
    marker: next.slice(0, 8),
    F1: item,
    F2: item,
    F3: item,
    F4: { ...item, status: 'open' },
  };
  const verdict = formatVerdict(review, next, files);
  assert.ok(verdict.includes('F4 OPEN') && !verdict.includes(item.reason));
  assert.throws(() => formatVerdict({ ...review, F1: null }, next, files));
  assert.throws(() => formatVerdict({ ...review, F2: { ...item, line: 3 } }, next, files));
  assert.throws(() => formatVerdict({ ...review, marker: 'wrong' }, next, files));
  const outgoing = {
    ...packet,
    topic: 'verdict181',
    revision: next,
    verdict,
    receipt: '0123456789ab',
  };
  assert.ok(message(outgoing).includes(verdict));
  const ack =
    'NEON-VERIFIED ' +
    packet.id +
    ' 181 ' +
    next.slice(0, 12) +
    ' ' +
    outgoing.receipt +
    ' F1,F2,F3,F4 Three closed findings and one open clipboard issue.';
  assert.ok(matches(outgoing, packet.conversation, ack));
  assert.ok(!matches(outgoing, packet.conversation, ack.replace('F1,F2,F3,F4', 'F1,F2,F3')));
  assert.ok(
    !matches(outgoing, packet.conversation, ack.replace(next.slice(0, 12), 'bbbbbbbbbbbb')),
  );
});
