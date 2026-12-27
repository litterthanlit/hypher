import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { reviewMessage } from './cloud-review-preview.mjs';

const repo = 'litterthanlit/hypher';
const repoId = 1197688407;
const ownerId = 168454763;
const owner = 'litterthanlit';
const api = 'https://api.github.com/repos/' + repo;
const file = 'practice/trial-card.mjs';
export const target = Object.freeze({
  repo, number: 244, branch: 'practice/codex-card-d2ae1de',
  base: 'd2ae1de5a9e3e224d0cb84468147168a63097c1c',
  head: 'e7e9120b977906ea19e045e9ee370d983dfd93a7',
});
const draft = '/pulls/' + target.number;
const thread = '/issues/' + target.number + '/comments';
const url = 'https://github.com/' + repo + '/pull/' + target.number;
const minute = 60_000;
// GitHub timestamps can differ slightly from the runner's clock. This
// tolerance only applies after sending, never to the approval window.
const clockSlack = 5_000;
class MissedRead extends Error {}

export function requestText(runId) {
  return reviewMessage(target, [file]) +
    '\nPlease include hypher-' + runId + ' in the top-level review summary to identify this request.';
}

const check = ok => { if (!ok) throw new Error('Cannot confirm this run.'); };
const bot = (user, login, id) => user?.login === login && user.id === id && user.type === 'Bot';
const reviewer = user => bot(user, 'chatgpt-codex-connector[bot]', 199175422);
const own = r => r?.id === repoId && r.full_name === repo;

function checkDraft(p, sha) {
  check(p.number === target.number && p.state === 'open' && p.draft === true && p.merged === false &&
    p.user.id === ownerId && p.user.login === owner && own(p.base.repo) && own(p.head.repo) &&
    p.base.ref === 'main' && [target.base, sha].includes(p.base.sha) &&
    p.head.ref === target.branch && p.head.sha === target.head && p.commits === 1 && p.changed_files === 1);
}

function checkReceipt(c, runId) {
  check(Number.isSafeInteger(c.id) && c.id > 0 && bot(c.user, 'github-actions[bot]', 41898282) &&
    c.body === requestText(runId) && c.issue_url === api + '/issues/' + target.number &&
    c.html_url === url + '#issuecomment-' + c.id && c.updated_at === c.created_at);
}

// The draft predates the workflow. Only the single installation merge (or
// squash) may advance main from that parent. Never check out the PR branch.
const install = [
  '.github/workflows/codex-wake.yml', 'prototype/pr-review/cloud-wake.mjs',
  'prototype/pr-review/cloud-wake.test.mjs', 'prototype/pr-review/first-cloud-review.md',
  'prototype/pr-review/cloud-review-preview.mjs', 'docs/PLAN.md',
];
async function send({ read, post, sha, runId, now }) {
  const change = await read('/commits/' + sha);
  check(change.sha === sha && change.parents[0].sha === target.base &&
    change.files.length === install.length &&
    change.files.every(f => install.includes(f.filename) && ['added', 'modified'].includes(f.status)) &&
    install.every(name => change.files.some(f => f.filename === name)));
  const card = await read('/commits/' + target.head);
  check(card.sha === target.head && card.parents.length === 1 && card.parents[0].sha === target.base);
  const files = await read(draft + '/files');
  check(files.length === 1 && files[0].filename === file && files[0].status === 'added');
  check((await read(draft + '/reviews')).length === 0 && (await read(draft + '/comments')).length === 0);
  const comments = await read(thread);
  check(comments.every(c => bot(c.user, 'vercel[bot]', 35613825) && !/@codex\b/i.test(c.body)));

  const workflow = await read('/actions/workflows/codex-wake.yml');
  const run = await read('/actions/runs/' + runId);
  const approved = Date.parse(run.created_at);
  check(workflow.state === 'active' && run.workflow_id === workflow.id && String(run.id) === runId &&
    run.actor.id === ownerId && run.event === 'workflow_dispatch' && run.status === 'in_progress' &&
    run.head_sha === sha && run.run_number === 1 && run.run_attempt === 1);
  check((await read('/git/ref/heads/main')).object.sha === sha);
  checkDraft(await read(draft), sha);
  const start = now();
  check(approved <= start && start < approved + 5 * minute);

  // The only write. GitHub allocates run #1 once. Even an ambiguous
  // response spends it. Never follow redirects, retry, or post a report.
  const comment = await post(requestText(runId));
  checkReceipt(comment, runId);
  const sentAt = Date.parse(comment.created_at);
  check(sentAt >= approved && sentAt >= start - clockSlack && sentAt <= now() + clockSlack &&
    sentAt < approved + 30 * minute);
  return { id: comment.id, sentAt };
}

async function observe({ read, env, runId, now, wait, sha }) {
  const id = env.REQUEST_ID;
  const sent = Number(env.SENT_AT);
  check(/^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) && Number.isSafeInteger(sent) &&
    sent <= now() + clockSlack);
  const receipt = '/issues/comments/' + id;
  const end = sent + 10 * minute;
  const inWindow = (user, timestamp) => reviewer(user) && Date.parse(timestamp) >= sent &&
    Date.parse(timestamp) < end && Date.parse(timestamp) <= now();
  const marker = new RegExp('\\bhypher-' + runId + '\\b');
  let answered = false, acknowledged = false, reviewed = false;
  async function poll() {
    const comment = await read(receipt);
    checkReceipt(comment, runId);
    check(String(comment.id) === id && Date.parse(comment.created_at) === sent);
    const reviews = await read(draft + '/reviews');
    const onHead = reviews.filter(r => r.commit_id === target.head && inWindow(r.user, r.submitted_at));
    const linked = onHead.find(r => ['COMMENTED', 'APPROVED', 'CHANGES_REQUESTED'].includes(r.state) &&
      marker.test(r.body) && Number.isSafeInteger(r.id) && r.id > 0);
    const replies = await read(thread);
    const reactions = await read(receipt + '/reactions');
    check((await read('/git/ref/heads/main')).object.sha === sha);
    checkDraft(await read(draft), sha);
    if (linked) return { result: 'linked', review: linked.id };
    reviewed ||= onHead.length > 0;
    answered ||= replies.some(c => inWindow(c.user, c.created_at));
    acknowledged ||= reactions.some(r => ['eyes', '+1'].includes(r.content) && inWindow(r.user, r.created_at));
  }
  let missed = 0;
  do {
    try {
      const linked = await poll();
      if (linked) return { ...linked, missed };
    } catch (error) {
      if (!(error instanceof MissedRead)) throw error;
      missed++;
    }
    const remaining = end - now();
    if (remaining <= 0) return {
      result: reviewed ? 'unlinked' : answered ? 'activity' : acknowledged ? 'acknowledged' :
        missed ? 'unavailable' : 'silence',
      missed,
    };
    await wait(Math.min(30_000, remaining));
  } while (true);
}

export async function probe(mode, { env, fetch, now, wait }) {
  const { GITHUB_RUN_ID: runId, GITHUB_SHA: sha } = env;
  check(env.GITHUB_REPOSITORY === repo && env.GITHUB_REPOSITORY_ID === String(repoId) &&
    env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_ACTOR_ID === String(ownerId) && env.GITHUB_TRIGGERING_ACTOR === owner &&
    env.GITHUB_RUN_NUMBER === '1' && env.GITHUB_RUN_ATTEMPT === '1' && env.APPROVE === 'true' &&
    /^[1-9]\d*$/.test(runId) && /^[a-f0-9]{40}$/.test(sha) && env.GITHUB_TOKEN);
  const request = async (path, body) => {
    const observing = mode === 'observe' && !body;
    try {
      const response = await fetch(api + path, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { authorization: 'Bearer ' + env.GITHUB_TOKEN, 'content-type': 'application/json',
          accept: 'application/vnd.github+json' },
        body: body && JSON.stringify({ body }),
      });
      if (observing && response.status >= 500 && response.status < 600) throw new MissedRead();
      check(response.status === (body ? 201 : 200) && !response.headers.get('link')?.includes('rel="next"'));
      return await response.json();
    } catch (error) {
      if (observing && (error instanceof TypeError || ['AbortError', 'TimeoutError'].includes(error.name))) {
        throw new MissedRead();
      }
      throw error;
    }
  };
  const read = path => request(path);
  if (mode === 'send') return send({ read, post: text => request(thread, text), now, sha, runId });
  check(mode === 'observe');
  return observe({ read, env, now, wait, runId, sha });
}

const outcomes = {
  linked: 'Codex reviewed the exact commit and echoed the request reference.',
  unlinked: 'Codex reviewed this commit without the request reference. We cannot confirm what started it.',
  activity: 'Codex commented on the draft. This could be a review with no findings, a status update or an access or usage message. Read the reply on GitHub.',
  acknowledged: 'Codex acknowledged this comment. No linked review was confirmed.',
  unavailable: 'Observation was incomplete. No linked review was confirmed.',
  silence: 'No matching Codex response observed in ten minutes. The reason is unknown.',
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  const env = process.env;
  const summary = message => appendFileSync(env.GITHUB_STEP_SUMMARY, message + '\n');
  let attempted = false;
  const transport = (address, options) => {
    if (options.method === 'POST') attempted = true;
    return fetch(address, options);
  };
  try {
    const out = await probe(mode, { env, fetch: transport, now: Date.now, wait: sleep });
    if (mode === 'send') {
      appendFileSync(env.GITHUB_OUTPUT, 'id=' + out.id + '\nsent=' + out.sentAt + '\n');
      summary('[One request delivered](' + url + '#issuecomment-' + out.id + '). Awaiting the read-only check.');
    } else {
      const details = out.review ? '[Open review](' + url + '#pullrequestreview-' + out.review + ')' :
        '[Open draft](' + url + ')';
      summary('### ' + (out.review ? 'Review observed' : 'Inconclusive') + '\n\n' +
        outcomes[out.result] + ' ' + details +
        (out.missed ? '\n\nMissed checks due to temporary read errors — ' + out.missed + '.' : '') +
        '\n\nNo fixes verified. Do not retry.');
    }
  } catch {
    const status = mode === 'observe' ? 'Observation stopped after delivery.' :
      attempted ? 'Delivery is uncertain.' : 'Pre-send checks stopped the request. Nothing was sent.';
    summary('### Stopped · inconclusive\n\n' + status + ' [Check the draft](' + url + '). Do not retry.');
    process.exitCode = 1;
  }
}
