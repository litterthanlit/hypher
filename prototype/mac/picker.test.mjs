import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listPulls } from './picker.mjs';

const origin = 'https://github.com/acme/project.git\n';
const pr = {
  number: 42,
  state: 'OPEN',
  isCrossRepository: false,
  headRefName: 'feature/test',
  title: 'Improve things',
};
function runner(remote = origin, pulls = [pr]) {
  const calls = [];
  return {
    calls,
    run(program, args) {
      calls.push([program, args]);
      return program === 'git' ? remote : JSON.stringify(pulls);
    },
  };
}

test('pins the list to the exact origin repository and builds canonical choices', () => {
  const mock = runner();
  assert.deepEqual(listPulls(mock.run), [
    { url: 'https://github.com/acme/project/pull/42', label: '#42 feature/test — Improve things' },
  ]);
  assert.deepEqual(mock.calls, [
    ['git', ['--no-replace-objects', 'config', '--get', 'remote.origin.url']],
    [
      'gh',
      [
        'pr',
        'list',
        '--repo',
        'acme/project',
        '--state',
        'open',
        '--limit',
        '50',
        '--json',
        'number,state,isCrossRepository,headRefName,title',
      ],
    ],
  ]);
});

test('accepts supported origins and rejects lookalikes before invoking gh', () => {
  for (const remote of [
    'git@github.com:acme/project',
    'git@github.com:acme/project.git',
    'https://github.com/acme/project',
  ]) {
    assert.equal(listPulls(runner(remote).run).length, 1);
  }
  for (const remote of [
    'https://github.com.evil/acme/project',
    'https://github.com/acme/project/extra',
    'git@github.com:acme/project.git.git',
    'https://github.com/acme/../project',
  ]) {
    const mock = runner(remote);
    assert.throws(() => listPulls(mock.run), /^Error: Unable to list PRs safely$/);
    assert.equal(mock.calls.length, 1);
  }
});

test('only returns valid same-repository open PRs with safe bounded labels', () => {
  const pulls = [
    pr,
    { ...pr, number: 2, isCrossRepository: true },
    { ...pr, number: 3, state: 'CLOSED' },
    { ...pr, number: 0 },
    { ...pr, number: 4, title: 'a\n\u202eb\u0000' + 'x'.repeat(500) },
  ];
  const result = listPulls(runner(origin, pulls).run);
  assert.deepEqual(
    result.map((x) => x.url),
    ['https://github.com/acme/project/pull/42', 'https://github.com/acme/project/pull/4'],
  );
  assert.doesNotMatch(result[1].label, /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/);
  assert.ok(result[1].label.length <= 200);
});

test('fails safely on malformed output or command errors', () => {
  for (const run of [
    () => {
      throw new Error('sensitive output');
    },
    (program) => (program === 'git' ? origin : 'not json'),
    (program) => (program === 'git' ? origin : '{}'),
    (program) => (program === 'git' ? origin : JSON.stringify(Array(51).fill(pr))),
  ]) {
    assert.throws(() => listPulls(run), /^Error: Unable to list PRs safely$/);
  }
});
