import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolutionSchema, resolveIssues } from './resolution.mjs';

const prose = (value) => {
  assert.equal(typeof value, 'string');
  assert.ok(value.trim() && !value.includes('secret'));
  return value.trim();
};
const findings = [
  { id: 'F1', path: 'a.js' },
  { id: 'F2', path: 'b.js' },
];
const source = {
  files: [
    {
      path: 'a.js',
      before: 'old',
      after: 'first\n\nthird\n',
      changed: { before: [[1, 1]], after: [[1, 1]] },
    },
    { path: 'b.js', before: 'old', after: null, changed: null },
  ],
};
const report = () => ({
  issues: [
    { id: 'F2', state: 'unclear', file: 0, line: 0, reason: ' gone ' },
    { id: 'F1', state: 'fixed', file: 1, line: 3, reason: ' corrected ' },
  ],
  limitation: ' static only ',
  extra: 'discard',
});

test('schema is strict and requires every field', () => {
  assert.equal(resolutionSchema.additionalProperties, false);
  assert.deepEqual(resolutionSchema.required, ['issues', 'limitation']);
  const item = resolutionSchema.properties.issues.items;
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(item.required, ['id', 'state', 'file', 'line', 'reason']);
});

test('returns sanitized results in original order and accepts unchanged current lines', () => {
  assert.deepEqual(resolveIssues(report(), findings, source, prose), {
    issues: [
      { id: 'F1', state: 'fixed', path: 'a.js', line: 3, reason: 'corrected', kind: 'source' },
      { id: 'F2', state: 'unclear', path: 'b.js', line: 0, reason: 'gone', kind: 'source' },
    ],
    limitation: 'static only',
  });
});

test('rejects missing, duplicate, or unknown identities', () => {
  for (const ids of [['F1'], ['F1', 'F1'], ['F1', 'F3']]) {
    const r = report();
    r.issues = ids.map((id) => ({ id, state: 'unclear', file: 0, line: 0, reason: 'unknown' }));
    assert.throws(() => resolveIssues(r, findings, source, prose));
  }
});

test('requires current nonblank lines on the original file for a verified state', () => {
  for (const [file, line] of [
    [0, 0],
    [1, 2],
    [1, 4],
    [2, 1],
    [1, -1],
  ]) {
    const r = report();
    Object.assign(r.issues[1], { file, line });
    assert.throws(() => resolveIssues(r, findings, source, prose));
  }
  const wrong = report();
  Object.assign(wrong.issues[0], { state: 'open', file: 1, line: 1 });
  assert.throws(() => resolveIssues(wrong, findings, source, prose));
});

test('requires zero location for unavailable files and validates all prose', () => {
  const r = report();
  r.issues[0].line = 1;
  assert.throws(() => resolveIssues(r, findings, source, prose));
  const s = report();
  s.issues[1].reason = 'secret';
  assert.throws(() => resolveIssues(s, findings, source, prose));
  assert.throws(() => resolveIssues(report(), findings, source));
  const t = report();
  t.limitation = 'secret';
  assert.throws(() => resolveIssues(t, findings, source, prose));
});
