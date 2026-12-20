// Private one-request pipe from the menu bar. No listener or shell.
import { readFileSync, writeSync } from 'node:fs';
import { pilot } from './pilot.mjs';
import { ReviewScopeError } from '../pr-review/pages.mjs';

const parent = process.ppid;
const emit = (data) => writeSync(1, JSON.stringify(data) + '\n');
// The pre-existing Codex catalog helper logs process shutdown to stdout.
console.log = () => {};
try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const result = await pilot(input, {
    emit,
    parentAlive: () => parent !== 1 && parent === process.ppid,
  });
  emit({ ...result, done: true });
} catch (error) {
  // No command output or user content in errors.
  if (error instanceof ReviewScopeError) emit({ done: true, problem: error.message });
  process.exitCode = 1;
}
