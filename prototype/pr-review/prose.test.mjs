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

test('review prose accepts short safe inline tokens and rejects compound code', () => {
  const prose = proseFor(source);
  assert.equal(
    prose('Check `src/app.mjs`, `--dry-run`, `foo-bar`, `42`, `items[0]`, and `run()`.'),
    'Check src/app.mjs, --dry-run, foo-bar, 42, items[0], and run().',
  );
  for (const value of [
    'Use `foo(); bar()` here',
    'Use `a + b` here',
    'Use `foo\tbar` here',
    'Use `ghp_' + 'X'.repeat(36) + '` here',
  ])
    assert.throws(() => prose(value));
});

test('redacts partial source code with changed whitespace but keeps generic limitations', () => {
  const prose = proseFor({
    files: [
      {
        after:
          'const internalValue = calculateResult(input);\nconst note = "Static source review only";\nconst other = "No runtime tests";\n',
      },
    ],
  });
  for (const value of [
    'This exposes const internalValue = calculateResult(input) to users.',
    'This exposes const   internalValue=calculateResult(input) to users.',
  ]) {
    const result = prose(value);
    assert.match(result, /\[redacted\]/i);
    assert.ok(!result.includes('internalValue'));
  }
  assert.throws(() => prose('const internalValue = calculateResult(input)'));
  const repeated = prose(
    'Exposes const internalValue = calculateResult(input) and const internalValue = calculateResult(input) to users.',
  );
  assert.ok(!repeated.includes('internalValue'));
  const natural = proseFor(source)('This exposes the private   source line to users.');
  assert.match(natural, /\[redacted\]/i);
  assert.equal(prose('Static source review only'), 'Static source review only');
  assert.equal(prose('No runtime tests'), 'No runtime tests');
});

test('bare statements do not corrupt ordinary words or discard short findings', () => {
  const prose = proseFor({
    files: [{ before: 'return;\ncontinue;\nbreak;', after: 'thread;\nrun();\nx += fee;' }],
  });
  for (const sentence of [
    'The function returns early, continues the loop, breaks validation, and binds the thread.',
    'Should return.',
    'The thread is unbound.',
    'Call run() before saving.',
  ]) {
    assert.equal(prose(sentence), sentence);
  }
  assert.equal(
    prose('The code x += fee silently doubles fees.'),
    'The code [redacted] silently doubles fees.',
  );
});

test('generic limitations survive plain text in a file, but short code quotes do not', () => {
  const prose = proseFor({
    files: [{ after: 'Static source review only\nNo runtime tests\nx += fee;\n' }],
  });
  assert.equal(prose('Static source review only'), 'Static source review only');
  assert.equal(prose('Limitation: No runtime tests.'), 'Limitation: No runtime tests.');
  assert.match(prose('The code x += fee silently doubles fees.'), /\[redacted\]/);
});
