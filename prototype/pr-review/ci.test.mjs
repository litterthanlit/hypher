import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('the main CI checks job runs the complete offline prototype suite', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const checks = workflow.split(/^  checks:$/m)[1].split(/^  [\w-]+:$/m)[0];
  assert.match(checks, /^ +run: node --test prototype\/\*\/\*\.test\.mjs$/m);
});
