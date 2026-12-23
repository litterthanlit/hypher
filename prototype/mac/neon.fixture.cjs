#!/usr/bin/env node
// Offline fixture installed only in the smoke script's disposable HOME.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, basename } = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const root = process.env.HOME;
assert.equal(fs.readFileSync(join(root, 'fixture'), 'utf8'), 'neon-smoke');
const repo = join(root, 'repo');
const git = (...args) =>
  execFileSync(
    'git',
    ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', ...args],
    { cwd: repo, encoding: 'utf8' },
  ).trim();
const conversation = '11111111-2222-3333-4444-555555555555';
const project = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const command = basename(process.argv[1]);
const [action, ...args] = process.argv.slice(2);
const emit = (data) => console.log(JSON.stringify(data));
if (command === 'agentapi') {
  assert.equal(args[0], conversation);
  if (action === 'get-conversation-metadata') {
    emit({ response: { metadata: { projectId: project } } });
  } else {
    assert.equal(action, 'send-message');
    assert.equal(args.length, 2);
    assert.ok(
      args[1].includes(git('rev-parse', 'HEAD')) && args[1].includes('Guests see the wrong price.'),
    );
    assert.ok(!args[1].includes('Keep guests'));
    fs.writeFileSync(join(root, 'sent'), 'one', { flag: 'wx' });
    fs.writeFileSync(join(repo, 'price.txt'), '12\n');
    git('commit', '-qam', 'restore guest price');
    emit({ response: {} });
  }
} else if (command === 'gh') {
  const head = git('rev-parse', 'HEAD');
  if (action === 'pr' && args[0] === 'view') {
    emit({
      number: 4,
      state: 'OPEN',
      baseRefName: 'main',
      headRefName: 'demo',
      isCrossRepository: false,
      mergeable: 'CONFLICTING',
      headRefOid: head,
      baseRefOid: git('rev-parse', 'main'),
    });
  } else if (action === 'api' && args.includes('repos/demo/app')) console.log('main');
  else if (action === 'api' && args.some((a) => a.includes('check-runs?'))) {
    emit({
      total_count: 1,
      check_runs: [{ head_sha: head, name: 'Smoke', status: 'completed', conclusion: 'failure' }],
    });
  } else if (action === 'api' && args.some((a) => a.includes('status?')))
    emit({ total_count: 0, statuses: [], sha: head });
  else process.exit(1);
} else {
  assert.equal(action, 'seed');
  fs.mkdirSync(repo);
  git('init', '-qb', 'main');
  git('remote', 'add', 'origin', 'https://github.com/demo/app.git');
  git('commit', '--allow-empty', '-qm', 'base');
  git('checkout', '-qb', 'demo');
  fs.writeFileSync(join(repo, 'price.txt'), '10\n');
  git('add', 'price.txt');
  git('commit', '-qm', 'guest price');
  fs.mkdirSync(join(root, '.gemini/config'), { recursive: true });
  const data = join(root, '.gemini/antigravity');
  const logs = join(data, 'brain', conversation, '.system_generated/logs');
  fs.mkdirSync(logs, { recursive: true });
  const db = new (require('node:sqlite').DatabaseSync)(join(data, 'conversation_summaries.db'));
  db.exec(
    'CREATE TABLE conversation_summaries (conversation_id,project_id,workspace_uris,status,step_count,killed,not_fully_idle,nesting_depth)',
  );
  db.prepare(
    "INSERT INTO conversation_summaries VALUES (?,?,?,'CASCADE_RUN_STATUS_IDLE',3,0,0,0)",
  ).run(conversation, project, JSON.stringify([pathToFileURL(repo).href]));
  db.close();
  const response = {
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    source: 'MODEL',
    model: 'gemini-4-neon-high',
  };
  const steps = [
    {
      ...response,
      tool_calls: [
        {
          name: 'run_command',
          args: { CommandLine: 'git push origin demo && gh pr create --draft' },
        },
      ],
    },
    {
      type: 'GENERIC',
      source: 'MODEL',
      status: 'DONE',
      content: 'Command exited with code 0\nCommand output:\nhttps://github.com/demo/app/pull/4\n',
    },
    response,
  ];
  fs.writeFileSync(join(logs, 'transcript.jsonl'), steps.map((v) => JSON.stringify(v)).join('\n'));
}
