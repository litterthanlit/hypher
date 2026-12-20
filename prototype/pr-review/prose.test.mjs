import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plain, proseFor } from './prose.mjs';

const source = {
  files: [{ before: null, after: 'the private source line\nconst internalValue = 42;\n' }],
};

test('plain preserves strict brief validation', () => {
  assert.equal(plain('  a brief  '), 'a brief');
  for (const value of ['', 2, 'a\nb', 'a\u200bb', 'x'.repeat(501)])
    assert.throws(() => plain(value));
  assert.throws(() => plain('abcdef', 5));
});

test('review prose normalizes inline identifiers and line wraps', () => {
  const prose = proseFor(source);
  assert.equal(
    prose('The `internalValue` is\n  missing here.'),
    'The internalValue is missing here.',
  );
  for (const value of [
    '```js\nhello\n```',
    'Use `const x = 1;` here',
    'Use ~~~ here',
    'bad\u200btext',
    'bad\ttext',
  ])
    assert.throws(() => prose(value));
});

test('source quotes are rejected alone and redacted in useful prose', () => {
  const prose = proseFor(source);
  assert.throws(() => prose('the private source line'));
  const result = prose('This exposes the private source line to users.');
  assert.ok(!result.includes('the private source line'));
  assert.match(result, /\[redacted\]/i);
  assert.throws(() => prose('the private source line\nconst internalValue = 42;'));
});

test('invalid inputs and secrets do not pass through', () => {
  const prose = proseFor(source);
  for (const value of [null, '', 'x'.repeat(501), 'token ghp_' + 'X'.repeat(36)])
    assert.throws(() => prose(value));
});
