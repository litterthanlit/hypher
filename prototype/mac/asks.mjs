// What an agent asked for, and what it hears back. An agent can only ask.
// Every review still starts with a click in the app.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rejectScope } from '../pr-review/pages.mjs';
import { plain } from '../pr-review/prose.mjs';
import { briefFor } from '../pr-review/review.mjs';
import { openStore } from '../pr-review/store.mjs';
import { receipt } from './receipt.mjs';

export const askLife = 24 * 3600000;
const script = fileURLToPath(new URL('./ask.mjs', import.meta.url));
export const quote = (path) => "'" + path.replaceAll("'", "'\\''") + "'";
// The real path of a Homebrew Node changes with every update. The name does not.
export const node = isAbsolute(process.argv0) ? process.argv0 : process.execPath;
export const command = [node, script].map(quote).join(' ');

const words = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value);
export const optionalLimits = (value) =>
  value === undefined || words(value) === '' ? 'none' : value;

// Agents and people both write line breaks. Codex gets one line of each.
export function checkedBrief({ request, constraints, agent }) {
  for (const [name, value, limit] of [
    ['request', request, 1200],
    ['constraints', constraints, 1200],
    ['agent name', agent, 80],
  ])
    try {
      plain(words(value), limit);
    } catch {
      rejectScope(
        `Check the ${name}. It needs 1 to ${limit} characters and must not contain anything that looks like a secret.`,
      );
    }
  return briefFor(words(request), words(constraints), words(agent));
}

export function readAll(root, read) {
  const rows = [];
  let unreadable = 0;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!/^[a-f0-9]{32}\.json$/.test(entry.name)) continue;
    try {
      assert.ok(entry.isFile());
      rows.push(read(entry.name.slice(0, 32)));
    } catch {
      unreadable++;
    }
  }
  return { rows, unreadable };
}

export const found = (read) => {
  try {
    return read();
  } catch (error) {
    if (error.code === 'ENOENT' || error.message === 'Invalid id') return null;
    throw error;
  }
};

// Claude Code names the chat that runs a command. Other agents do not.
export const chatOf = (env) =>
  /^[0-9a-f-]{36}$/.test(env.CLAUDE_CODE_SESSION_ID) ? env.CLAUDE_CODE_SESSION_ID : undefined;

export const reviewRoot = (home) => join(home, '.hypher', 'pilot-reviews');

export function openAsks(home) {
  const root = join(home, '.hypher', 'pilot-requests');
  const store = openStore(root);
  return {
    ...store,
    // Oldest first. A request holds the user's words, so one that led nowhere
    // is deleted after a day. The rest go when their review is deleted.
    open(now = Date.now()) {
      const { rows } = readAll(root, store.get);
      for (const row of rows) {
        if (row.review || now < row.expires) continue;
        if (row.status === 'requested') store.cancel(row.id);
        store.remove(row.id);
      }
      return rows
        .filter((row) => row.status === 'requested' && now < row.expires)
        .sort((a, b) => a.expires - b.expires);
    },
    of: (chat) => readAll(root, store.get).rows.filter((row) => chat && row.chat === chat),
  };
}

// Binds a click to exactly what the app showed.
export const seal = ({ id, url, folder, brief, preview, neon, expires }) =>
  createHash('sha256')
    .update(JSON.stringify([url, folder, brief, preview, ...(neon ? ['neon', id, expires] : [])]))
    .digest('hex');

export function neonInvite() {
  return `When you open a PR in this local Neon chat, prepare an independent review from the same checkout. Use the user's request and limits only. Leave out your solution, chat history, code and secrets. Replace the placeholders with JSON-escaped values on one line and run this once:

${command} neon <<'JSON'
{"pr":"https://github.com/OWNER/REPO/pull/NUMBER","request":"what the user asked for","constraints":"limits or none"}
JSON

If the request is unclear, ask the user first. Report a setup error once. On success end your turn and leave this chat idle. Never approve for the user, poll, merge or resubmit after a fix. Wait for a separately approved Hypher message before repairing anything. Check the findings independently. Stop and flag disagreements.`;
}

export function invite() {
  return `When you finish a change and have pushed it to an open GitHub pull request, ask Hypher for a second opinion before you tell me it is done. Run this from the repository folder:

${command} <<'JSON'
{"pr": "https://github.com/OWNER/REPO/pull/NUMBER", "request": "what I asked for", "constraints": "any limits I gave, or none", "agent": "your name"}
JSON

Then follow what it prints. Use my own words for the request. Do not describe your solution. I approve each review in the Hypher menu bar app. Never approve one for me.`;
}

const finish =
  'This review is finished. Tell the user the result in plain words. Do not push again for it, merge, or ask for another review unless they tell you to.';

// say is final or needs the agent. still means there is nothing new yet.
// With wakes, Hypher can wake this chat, so the agent does not have to wait.
export function reply(ask, row, { fixed = false, wakes = false, now = Date.now() } = {}) {
  if (!ask) return { say: 'Hypher no longer has this request. Tell the user there is no result.' };
  if (ask.neon)
    return {
      say: 'End this turn. Only Hypher can send separately approved findings to the original Neon.',
    };
  const again = (word) =>
    wakes
      ? 'Do not wait in a loop. Tell the user where this stands and end your turn. Hypher wakes this chat when there is news.'
      : `Run this to keep waiting:\n${command} ${word} ${ask.id}`;
  if (ask.status === 'declined')
    return {
      say: 'The user chose Not now. Do not ask again for this change unless they tell you to.',
    };
  if (ask.status === 'cancelled') return { say: ask.reason || 'This request was withdrawn.' };
  if (ask.status === 'requested')
    return now >= ask.expires
      ? { say: 'Nobody approved this within a day, so the request expired. Tell the user.' }
      : {
          still:
            'Not approved yet. The user approves it in the Hypher menu bar app on this Mac, which has to be open.' +
            (wakes
              ? ''
              : ' If you have waited several minutes, tell them it is ready and stop. They can tell you to check Hypher later.') +
            '\n' +
            again('wait'),
        };
  if (!row) return { say: 'The user deleted this review. Tell them there is no result.' };
  const lost = row.status === 'waiting' && row.reason;
  const seen = receipt(
    row,
    lost ? 'retrying' : row.candidate && !row.recheck ? 'unknown' : row.revision,
    now,
  );
  const place = `${row.pin.repo} #${row.pin.number}`;
  if (row.status === 'cancelled') return { say: `The user stopped this review.\n${finish}` };
  if (!seen.pending || (row.status === 'awaiting-ci' && now >= row.expires))
    return {
      say: [
        `Result for ${place} at commit ${seen.head}:`,
        seen.status,
        ...(row.status === 'paused' ? [seen.action] : []),
        ...(seen.findingsText ? [seen.findingsText] : []),
        finish,
      ].join('\n'),
    };
  if (now >= row.expires)
    return { say: `The review of ${place} ran out of time without a result. Tell the user.` };
  if (row.status !== 'waiting')
    return {
      still:
        (row.status === 'awaiting-ci'
          ? 'Codex is done. Hypher is waiting for the GitHub checks to finish.'
          : 'Codex is reading the change.') +
        '\n' +
        again(row.candidate ? 'fixed' : 'wait'),
    };
  if (lost)
    return { still: 'Hypher cannot reach GitHub right now.\n' + again(fixed ? 'fixed' : 'wait') };
  if (fixed)
    return {
      still:
        `No new commit on ${row.pin.headBranch} yet. Check that your push went through and that Hypher is still open.\n` +
        again('fixed'),
    };
  if (!seen.findingsText)
    return {
      say: 'Codex found problems, but they could not be passed on safely. Ask the user to open View evidence in Hypher.',
    };
  const changed = ['request', 'constraints'].some((key) => row.brief[key] !== ask.brief[key]);
  return {
    findings: true,
    say: [
      ...(changed
        ? [
            `The user corrected what you sent. The request is: ${row.brief.request}`,
            `The constraints are: ${row.brief.constraints}`,
            '',
          ]
        : []),
      seen.findingsText,
      '',
      'What to do now:',
      '1. Check each finding yourself. Fix only what is real.',
      '2. Change only these files. Hypher cannot recheck a fix that touches any other: ' +
        row.files.map((path) => JSON.stringify(path)).join(', '),
      `3. Commit and push once to ${row.pin.headBranch}. You have ${Math.max(1, Math.floor((row.expires - now) / 60000))} minutes. Do not merge, rebase or force push. Hypher rechecks the first push only.`,
      `4. Then run: ${command} fixed ${ask.id}`,
      'If no finding is real, push nothing and tell the user why.',
    ].join('\n'),
  };
}

// What the chat that asked has not heard yet. 'later' means keep listening.
// Null means that Hypher has nothing more to say to it.
export function news(ask, row, now = Date.now()) {
  if (now - (row ?? ask).lastEvent >= askLife) return null;
  if (ask.status === 'requested') return 'later';
  if (ask.status === 'cancelled') return ask.reason && ask.told !== ask.status ? ask.status : null;
  // The user knows about their own Not now, Stop and Delete.
  if (ask.status !== 'approved' || !row || row.status === 'cancelled') return null;
  const { say, findings } = reply(ask, row, { fixed: !!row.returned, now });
  if (!say) return 'later';
  if (findings) return 'findings';
  // The agent had the findings and chose not to push. It has said why.
  if (row.returned && !row.candidate) return null;
  return ask.told === row.status ? null : row.status;
}
