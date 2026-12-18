// One repair and independent recheck of the four existing PR 181 findings.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { openReceiver, startTunnel, sendOnce } from './backend.mjs';
import { create, matches } from './ping.mjs';
import { prepareReviewer, snapshot, head } from './review.mjs';

const repo = 'litterthanlit/hypher';
const branch = 'prototype/supervision-pr-179-demo';
const dir = 'prototype/pr-179-demo/';
const allowed = ['app.js', 'data.js', 'demo.test.mjs'];
const issues = {
  F1: 'Unconfirmed background launch distinguished from legacy false pass',
  F2: 'Published version dated to December 14 2026 and CI distinct from merge',
  F3: 'Keyboard focus preserved on expand and collapse',
  F4: 'Copy confirmation and fallback limited to the originating revision and attempt',
};
const keys = Object.keys(issues);
const execute = (program, args) =>
  execFileSync(program, args, {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' },
  });
const git = (...args) => execute('git', args);

export function validateHead(info) {
  assert.ok(
    info.number === 181 &&
      info.state === 'OPEN' &&
      info.headRefName === branch &&
      info.baseRefName === 'main' &&
      info.isCrossRepository === false &&
      info.autoMergeRequest === null,
    'Unexpected PR identity, state or auto-merge',
  );
  assert.match(info.headRefOid, /^[0-9a-f]{40}$/);
  return info.headRefOid;
}

function current() {
  return validateHead(
    JSON.parse(
      execute('gh', [
        'pr',
        'view',
        '181',
        '--repo',
        repo,
        '--json',
        'number,state,headRefName,headRefOid,baseRefName,autoMergeRequest,isCrossRepository',
      ]),
    ),
  );
}

function readCandidate(revision) {
  assert.notEqual(revision, head);
  assert.equal(current(), revision);
  assert.equal(git('remote', 'get-url', 'origin').trim(), 'https://github.com/' + repo + '.git');
  git(
    'fetch',
    '--no-write-fetch-head',
    '--no-tags',
    '--no-auto-maintenance',
    'origin',
    'refs/pull/181/head',
  );
  assert.equal(
    git('show', '-s', '--format=%P', revision).trim(),
    head,
    'Expected a single new commit',
  );
  const paths = git('diff', '--name-status', head, revision).trim().split('\n');
  assert.ok(
    paths.length && paths.every((line) => allowed.some((n) => line === 'M\t' + dir + n)),
    'Change outside the three demo files',
  );
  const files = snapshot();
  for (const name of allowed) {
    assert.match(git('ls-tree', revision, '--', dir + name), /^100644 blob /);
    files[name] = git('show', revision + ':' + dir + name);
  }
  assert.equal(current(), revision);
  return files;
}

const item = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'file', 'line', 'reason'],
  properties: {
    status: { type: 'string', enum: ['fixed', 'open', 'unclear'] },
    file: { type: 'string', enum: allowed },
    line: { type: 'integer' },
    reason: { type: 'string' },
  },
};
const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['marker', ...keys],
  properties: { marker: { type: 'string' }, ...Object.fromEntries(keys.map((k) => [k, item])) },
};

// Only known labels, evidence locations and fixed issue descriptions cross the app boundary.
export function formatVerdict(review, revision, files) {
  assert.equal(review.marker, revision.slice(0, 8));
  return keys
    .map((k) => {
      const { status, file, line, reason } = review[k];
      assert.ok(item.properties.status.enum.includes(status) && allowed.includes(file));
      assert.ok(
        Number.isInteger(line) && line > 0 && line <= files[file].trimEnd().split('\n').length,
      );
      assert.ok(typeof reason === 'string' && reason.trim().length > 8);
      return k + ' ' + status.toUpperCase() + ' ' + file + ':' + line + ' - ' + issues[k];
    })
    .join('\n');
}

function task(revision, files, marker) {
  assert.equal(marker, revision.slice(0, 8));
  const required = ['assignment.md', ...allowed];
  const prompt =
    'Verify Hypher PR #181 at ' +
    revision +
    '. Return marker ' +
    marker +
    '. Independently re-evaluate all four previous findings. You have the exact new demo files plus the original assignment. No author conclusions. ' +
    'Read assignment.md, data.js, app.js, demo.test.mjs with explicit file names using nl -ba, cat, sed or grep. Read index.html or styles.css if needed. No execution of the project, UI, internet or edits. ' +
    'F1: distinguish legacy potential false passes from the required Unknown for incomplete launches. F2: date the npm observation to December 14 2026, avoid live claims and distinguish PR head CI from merge. ' +
    'F3: trace focus for expanding AND collapsing the same finding using keyboard. F4: trace delayed clipboard success and failure across revision switches, switching back and competing attempts. Check visible fallback. ' +
    'Look for regressions and whether tests would fail before the fix. For each F1-F4 independently choose fixed, open or unclear. Point to a specific current implementation line and explain the evidence or exact remaining failure in one plain English sentence. Do not equate static inspection with test execution. Return only the structured result.';
  return {
    files,
    required,
    prompt,
    schema,
    format: (data) => formatVerdict(data, revision, files),
  };
}

async function run(binary, project, conversation) {
  assert.equal(current(), head, 'The original PR changed. No request sent.');
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-recheck181-')));
  console.log('Recheck folder', work);
  const packet = create(project, conversation);
  let accept, tunnel, revision, files;
  const box = await openReceiver(packet, 750, (line) => {
    if (!accept || !matches(packet, conversation, line)) return null;
    accept(line);
    accept = undefined;
    return '';
  });
  async function send(topic, extra, ttl) {
    Object.assign(packet, create(project, conversation), extra, {
      topic,
      origin: tunnel.origin,
      expires: Date.now() + ttl,
      path: '/reply/' + randomBytes(24).toString('hex'),
    });
    const result = new Promise((resolve) => {
      accept = resolve;
    });
    console.log('Sending', topic, packet.id);
    await sendOnce(packet, mkdtempSync(join(work, topic + '-')));
    return { result };
  }
  try {
    tunnel = await startTunnel(binary, work, box.address);
    const wake = await prepareReviewer(work, (marker) => task(revision, files, marker));
    assert.equal(current(), head);
    const start = Date.now();
    const { result } = await send('fix181', {}, 1800000);
    let response, noticed;
    // The branch can update even if the notification gets lost. Never retry a write.
    while (Date.now() < packet.expires) {
      response = await Promise.race([result, wait(30000, null, { ref: false })]);
      if (response) {
        console.log('Neon signal', response);
        if (response.startsWith('NEON-FIXED ')) {
          revision = response.split(' ').at(-1);
          break;
        }
        console.log('Blocked. Watching only the pinned branch for a verified recovery.');
      }
      const observed = current();
      if (observed !== head) {
        if (noticed === observed || response) {
          revision = observed;
          break;
        }
        noticed = observed;
      }
      if (response) {
        // Keep the dormant reviewer available for a resolved permission problem.
        await wait(30000);
        if (current() !== head) {
          revision = current();
          break;
        }
        while (Date.now() < packet.expires) {
          await wait(30000);
          const candidate = current();
          if (candidate !== head) {
            revision = candidate;
            break;
          }
        }
        break;
      }
    }
    accept = undefined;
    assert.ok(revision, 'No verified commit arrived. Do not resend automatically.');
    files = readCandidate(revision);
    console.log('Confirmed PR 181 revision', revision, 'after ms', Date.now() - start);
    const { report } = await wake(revision.slice(0, 8));
    assert.equal(current(), revision, 'PR moved. Withholding stale verdict.');
    console.log('Independent static verdict\n' + report);
    const delivery = await send(
      'verdict181',
      { revision, verdict: report, receipt: randomBytes(6).toString('hex') },
      300000,
    );
    const ack = await Promise.race([delivery.result, wait(300000, null, { ref: false })]);
    assert.ok(ack, 'No receipt. Do not resend automatically.');
    writeFileSync(join(work, 'verified.json'), JSON.stringify({ revision, report, ack }), {
      flag: 'wx',
      mode: 0o600,
    });
    console.log('Neon confirmation', ack, 'Total ms', Date.now() - start);
    await wait(1000);
  } finally {
    box.close();
    tunnel?.stop();
    console.log('Recheck listener closed.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [flag, binary, project, conversation] = process.argv.slice(2);
  if (flag !== '--fix-181' || process.argv.length !== 6)
    throw Error('Requires --fix-181 CLOUDFLARED PROJECT_UUID CONVERSATION_UUID');
  await run(binary, project, conversation);
}
