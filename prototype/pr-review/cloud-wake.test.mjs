import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { probe, target, requestText } from './cloud-wake.mjs';

const root = 'https://api.github.com/repos/litterthanlit/hypher';
const main = 'e'.repeat(40);
const time = Date.parse('2026-12-29T11:00:00Z');
const iso = ms => new Date(ms).toISOString();
const owner = { id: 168454763, login: 'litterthanlit' };
const sender = { id: 41898282, login: 'github-actions[bot]', type: 'Bot' };
const codex = { id: 199175422, login: 'chatgpt-codex-connector[bot]', type: 'Bot' };
const repo = { id: 1197688407, full_name: 'litterthanlit/hypher' };
const pr = '/pulls/' + target.number;
const thread = '/issues/' + target.number + '/comments';
const run = '/actions/runs/6001';
const receipt = '/issues/comments/701';

function fixture() {
  let clock = time;
  const env = {
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
    GITHUB_REPOSITORY: repo.full_name, GITHUB_REPOSITORY_ID: String(repo.id),
    GITHUB_RUN_ID: '6001', GITHUB_RUN_NUMBER: '1', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_ACTOR_ID: String(owner.id), GITHUB_TRIGGERING_ACTOR: owner.login,
    GITHUB_SHA: main, APPROVE: 'true', GITHUB_TOKEN: 'offline',
    REQUEST_ID: '701', SENT_AT: String(time),
  };
  const comment = {
    user: sender, id: 701, created_at: iso(time), updated_at: iso(time),
    issue_url: root + '/issues/' + target.number, body: requestText('6001'),
    html_url: 'https://github.com/litterthanlit/hypher/pull/' + target.number + '#issuecomment-701',
  };
  const data = {
    [pr]: { number: target.number, user: owner, state: 'open', draft: true, merged: false,
      base: { ref: 'main', repo, sha: main }, head: { ref: target.branch, sha: target.head, repo },
      changed_files: 1, commits: 1 },
    [pr + '/files']: [{ filename: 'practice/trial-card.mjs', status: 'added' }],
    [pr + '/comments']: [], [pr + '/reviews']: [], [thread]: [], [receipt]: comment,
    [receipt + '/reactions']: [], '/git/ref/heads/main': { object: { sha: main } },
    ['/commits/' + main]: { sha: main, parents: [{ sha: target.base }], files: [
      '.github/workflows/codex-wake.yml', 'prototype/pr-review/cloud-wake.mjs',
      'prototype/pr-review/cloud-wake.test.mjs', 'prototype/pr-review/first-cloud-review.md',
      'prototype/pr-review/cloud-review-preview.mjs', 'docs/PLAN.md',
    ].map(filename => ({ filename, status: 'modified' })) },
    ['/commits/' + target.head]: { sha: target.head, parents: [{ sha: target.base }] },
    '/actions/workflows/codex-wake.yml': { state: 'active', id: 801 },
    [run]: { id: 6001, workflow_id: 801, event: 'workflow_dispatch', run_number: 1, run_attempt: 1,
      head_sha: main, status: 'in_progress', actor: owner, created_at: iso(time) },
  };
  const posts = [];
  const replies = [];
  const deps = {
    env, now: () => clock, wait: async ms => { clock += ms; },
    fetch: async (url, opts) => {
      assert.ok(url.startsWith(root + '/'));
      assert.equal(opts.redirect, 'error');
      const path = url.slice(root.length).split('?')[0];
      if (opts.method === 'POST') {
        posts.push([path, JSON.parse(opts.body)]);
        if (replies[0] === 'lost') throw Error('private provider text');
        return Response.json(comment, {status: 201});
      }
      assert.ok(Object.hasOwn(data, path), path);
      return Response.json(data[path]);
    },
  };
  return { data, comment, posts, env, deps, replies, run: mode => probe(mode, deps) };
}

test('one fixed request from the owner, with a matching bot receipt only', async () => {
  const f = fixture();
  f.data[thread].push({ user: { login: 'vercel[bot]', id: 35613825, type: 'Bot' } });
  const result = await f.run('send');
  assert.deepEqual(f.posts, [[thread, { body: requestText('6001') }]]);
  assert.ok(f.posts[0][1].body.startsWith('@codex review litterthanlit/hypher#' + target.number + ' at ' + target.head));
  assert.match(f.posts[0][1].body, /hypher-6001/);
  assert.equal(result.id, 701);
  assert.equal(result.sentAt, time);
});

test('wrong actor, repeat, changed PR, prior review or disabled workflow sends nothing', async () => {
  const cases = [
    f => f.env.GITHUB_ACTOR_ID = '123', f => f.env.GITHUB_TRIGGERING_ACTOR = 'other',
    f => f.env.GITHUB_REPOSITORY = 'another/repo', f => f.env.GITHUB_RUN_ATTEMPT = '2',
    f => f.env.GITHUB_RUN_NUMBER = '2', f => f.env.GITHUB_REF = 'refs/heads/test',
    f => f.env.APPROVE = 'false', f => f.env.GITHUB_EVENT_NAME = 'push',
    f => f.data[pr].head.sha = main, f => f.data[pr].head.ref = 'elsewhere',
    f => f.data[pr].draft = false, f => f.data[pr].state = 'closed',
    f => f.data[pr].head.repo = { ...repo, id: 75 }, f => f.data[pr].user = codex,
    f => f.data[pr + '/files'][0].filename = 'other.mjs',
    f => f.data[pr + '/reviews'].push({user:codex}), f => f.data[pr + '/comments'].push({}),
    f => f.data[thread].push({ user: sender }), f => f.data[thread].push({ user: codex }),
    f => f.data['/commits/' + main].files.push({filename:'other'}),
    f => f.data['/commits/' + main].parents[0].sha = main,
    f => f.data['/commits/' + target.head].parents.push({ sha: main }),
    f => f.data['/git/ref/heads/main'].object.sha = target.base,
    f => f.data[run].created_at = iso(time - 5 * 60_000),
    f => f.data[run].run_number = 2, f => f.data[run].status = 'cancelled',
    f => f.data['/actions/workflows/codex-wake.yml'].state = 'disabled_manually',
  ];
  for (const change of cases) {
    const f = fixture();
    change(f);
    await assert.rejects(f.run('send'), String(change));
    assert.deepEqual(f.posts, [], String(change));
  }
});

test('uncertain delivery never retries or hands out a usable receipt', async () => {
  for (const change of [f => f.replies.push('lost'), f => f.comment.body = 'edited',
    f => f.comment.user = owner, f => f.comment.id = 0, f => f.comment.issue_url += '1']) {
    const f = fixture();
    change(f);
    await assert.rejects(f.run('send'));
    assert.equal(f.posts.length, 1);
  }
});

test('observation cannot write and separates a linked review, reaction, other activity and silence', async () => {
  const review = { id: 401, user: codex, submitted_at: iso(time), commit_id: target.head,
    state: 'COMMENTED', body: 'Review hypher-6001' };
  const reply = { user: codex, id: 888, created_at: iso(time), body: 'Connect your GitHub account.' };
  for (const [result, path, item] of [
    ['linked', pr + '/reviews', review],
    ['unlinked', pr + '/reviews', { ...review, body: 'Nice work!' }],
    ['unlinked', pr + '/reviews', { ...review, body: 'hypher-60010' }],
    ['activity', thread, reply], ['activity', thread, { ...reply, body: 'Bots cannot trigger a review until you link GitHub.' }],
    ['acknowledged', receipt + '/reactions', { user: codex, content: 'eyes', created_at: iso(time) }],
    ['acknowledged', receipt + '/reactions', { user: codex, content: '+1', created_at: iso(time) }],
    ['silence', pr + '/reviews', { ...review, commit_id: main }],
    ['silence', pr + '/reviews', { ...review, user: { ...codex, id: 1 } }],
    ['silence', pr + '/reviews', { ...review, submitted_at: iso(time - 1000) }],
    ['silence', pr + '/reviews', { ...review, submitted_at: iso(time + 600_000) }],
    ['silence', thread, { ...reply, user: owner }],
  ]) {
    const f = fixture();
    f.data[path].push(item);
    const observed = await f.run('observe');
    assert.equal(observed.result, result);
    assert.deepEqual(f.posts, []);
    if (result !== 'linked') assert.equal(f.deps.now(), time + 600_000);
    assert.doesNotMatch(JSON.stringify(observed), /Nice work|Bots cannot|Connect your/);
  }
  for (const change of [f => f.data[pr].state = 'closed', f => f.data[pr].head.sha = main,
    f => f.comment.body += '!', f => f.env.REQUEST_ID = '../other']) {
    const f = fixture();
    change(f);
    await assert.rejects(f.run('observe'));
    assert.equal(f.posts.length, 0);
  }
});

test('a missed read does not erase a reply or prevent a later linked review', async () => {
  for (const fault of ['502', 'network', 'timeout']) {
    const f = fixture();
    const get = f.deps.fetch;
    let reads = 0;
    f.data[thread].push({ user: codex, created_at: iso(time), body: 'No major issues.' });
    f.deps.fetch = async (...args) => {
      if (++reads === 60) {
        f.data[thread] = [];
        if (fault === '502') return new Response(null, {status: 502});
        if (fault === 'network') throw new TypeError('fetch failed');
        throw new DOMException('timeout', 'TimeoutError');
      }
      return get(...args);
    };
    const out = await f.run('observe');
    assert.equal(out.result, 'activity');
    assert.equal(out.missed, 1);
    assert.equal(f.deps.now(), time + 600_000);
    assert.equal(f.posts.length, 0);
  }
  const f = fixture();
  const get = f.deps.fetch;
  f.data[pr + '/reviews'] = [{ id: 401, user: codex, submitted_at: iso(time), commit_id: target.head,
    state: 'COMMENTED', body: 'Review hypher-6001' }];
  f.deps.fetch = (...args) => f.deps.now() === time ? new Response(null, {status:503}) : get(...args);
  const out = await f.run('observe');
  assert.equal(out.result, 'linked');
  assert.equal(out.missed, 1);
  assert.equal(f.posts.length, 0);
});

test('lost observation is inconclusive, forbidden reads and changed receipts remain fatal', async () => {
  const f = fixture();
  f.deps.fetch = () => new Response(null, {status: 503});
  assert.equal((await f.run('observe')).result, 'unavailable');
  assert.equal(f.deps.now(), time + 600_000);
  const denied = fixture();
  denied.deps.fetch = () => new Response(null, {status: 403});
  await assert.rejects(denied.run('observe'));
  assert.equal(denied.deps.now(), time);
  const edited = fixture();
  edited.comment.user = owner;
  await assert.rejects(edited.run('observe'));
  assert.equal(edited.deps.now(), time);
});

test('small clock differences preserve verified delivery without extending the grant', async () => {
  for (const seconds of [-2, 2]) {
    const f = fixture();
    f.data[run].created_at = iso(time - 20_000);
    const created = time + seconds * 1000;
    f.comment.created_at = f.comment.updated_at = iso(created);
    const sent = await f.run('send');
    assert.equal(sent.sentAt, created);
    f.env.SENT_AT = String(sent.sentAt);
    assert.equal((await f.run('observe')).result, 'silence');
    assert.equal(f.posts.length, 1);
  }
  for (const seconds of [-60, -2, 60]) {
    const f = fixture();
    f.comment.created_at = f.comment.updated_at = iso(time + seconds * 1000);
    await assert.rejects(f.run('send'));
    assert.equal(f.posts.length, 1);
  }
});

test('manual-only first run, trusted checkout, separate read-only observer', () => {
  const yaml = readFileSync(new URL('../../.github/workflows/codex-wake.yml', import.meta.url), 'utf8');
  assert.match(yaml, /\non:\n  workflow_dispatch:\n/);
  assert.deepEqual(yaml.split('\n').filter(l => /^  [a-z-]+_?[a-z]*:/.test(l)),
    ['  workflow_dispatch:', '  send:', '  observe:']);
  for (const check of ["github.ref == 'refs/heads/main'", "github.run_attempt == '1'",
    "github.run_number == '1'", "github.actor_id == '168454763'", "inputs.approve"]) assert.ok(yaml.includes(check), check);
  assert.ok(yaml.includes('permissions: {}'));
  assert.equal((yaml.match(/: write/g) ?? []).length, 1);
  assert.match(yaml.split('\n  observe:')[0], /pull-requests: write/);
  assert.doesNotMatch(yaml, /secrets\.|pull_request_target|workflow_run|id-token|actions\/cache/);
  assert.equal((yaml.match(/persist-credentials: false/g) ?? []).length, 2);
  assert.equal((yaml.match(/ref: \$\{\{ github\.sha \}\}/g) ?? []).length, 2);
  assert.equal((yaml.match(/uses: actions\/checkout@[a-f0-9]{40}\b/g) ?? []).length, 2);
  assert.equal((yaml.match(/uses:/g) ?? []).length, 2);
});

test('the phone approval names this exact draft, revision and public message', () => {
  const yaml = readFileSync(new URL('../../.github/workflows/codex-wake.yml', import.meta.url), 'utf8');
  const guide = readFileSync(new URL('first-cloud-review.md', import.meta.url), 'utf8');
  assert.ok(yaml.includes('draft ' + target.number + ' (' + target.head.slice(0, 7) + ')'));
  assert.ok(guide.includes(requestText('<run-id>')));
});
