// The command an agent runs. It asks for a review, then waits for the answer.
// It cannot approve, stop or change a review.
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { run, select } from '../pr-review/local.mjs';
import { ReviewScopeError, rejectScope } from '../pr-review/pages.mjs';
import { parsePr } from '../pr-review/source.mjs';
import { openStore } from '../pr-review/store.mjs';
import {
  askLife,
  chatOf,
  checkedBrief,
  found,
  openAsks,
  optionalLimits,
  reply,
  reviewRoot,
} from './asks.mjs';
import { pickupOn } from './pickup.mjs';
import { agentScope, previewOf } from './pilot.mjs';

function parse(text, neon) {
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    rejectScope(
      neon
        ? 'Send one JSON object with pr, request and optional constraints.'
        : 'Send one JSON object with pr, request, constraints and agent.',
    );
  }
  const brief = checkedBrief(
    neon
      ? {
          request: input?.request,
          constraints: optionalLimits(input?.constraints),
          agent: 'Neon',
        }
      : (input ?? {}),
  );
  try {
    parsePr(input.pr);
  } catch {
    rejectScope('Check "pr". Use the full address of an open GitHub pull request.');
  }
  return { url: input.pr, brief };
}

export async function request(text, { home, chat, select: choose = select, neon = false }) {
  const { url, brief } = parse(text, neon);
  let folder;
  try {
    folder = realpathSync(run('git', ['rev-parse', '--show-toplevel']).trim());
  } catch {
    rejectScope('Run this from the folder of the repository.');
  }
  process.chdir(folder);
  // In Neon mode this command must end before the app can identify
  // an idle PR creator. Store no chat identity or source in the draft.
  const selection = await agentScope(choose, url, neon);
  const { pin, source } = selection;
  const preview = neon
    ? {
        pin,
        paths: source.files.map((file) => file.path),
        summary: `Codex will check ${source.files.length} changed file${source.files.length === 1 ? '' : 's'}. Preview first. You approve any message to Neon separately.`,
        disclosure: 'Hypher checks who opened the PR when you preview access.',
        text: [pin.headBranch, pin.head, ...source.files.map((file) => file.path)].join('\n'),
      }
    : previewOf(selection, brief, true);
  const asks = openAsks(home);
  for (const old of asks.open()) if (old.url === url && !!old.neon === neon) asks.cancel(old.id);
  return asks.create({
    url,
    folder,
    brief,
    preview,
    ...(neon ? { neon: true } : { chat }),
    expires: Date.now() + askLife,
  }).id;
}

// The user can send a different chat to check Hypher. News then goes there.
export function adopt(id, chat, { home }) {
  const asks = openAsks(home);
  const ask = found(() => asks.get(id));
  if (ask && !ask.neon && chat && ask.chat !== chat)
    asks.update(id, ask.status, { chat, nudged: undefined });
}

// Agents stop commands that run too long, often after two minutes. Come back
// well before that and say how to keep waiting.
export async function answer(id, fixed, { home, wakes = false, patience = 100000 }) {
  const asks = openAsks(home);
  const reviews = openStore(reviewRoot(home));
  const end = Date.now() + patience;
  for (;;) {
    const ask = found(() => asks.get(id));
    const row = ask?.review ? found(() => reviews.get(ask.review)) : null;
    const { say, still, findings } = reply(ask, row, { fixed, wakes });
    if (say)
      return {
        text: say,
        returned: () => (findings ? handedOver(reviews, row) : told(asks, ask, row)),
      };
    if (Date.now() >= end) return { text: still };
    await delay(Math.min(500, end - Date.now()));
  }
}

function handedOver(reviews, row) {
  try {
    if (!row.returned) reviews.update(row.id, 'waiting', { returned: Date.now() });
  } catch {
    /* The review moved on. Its own state says more. */
  }
}

// The chat has the final answer, so nothing has to wake it for that.
function told(asks, ask, row) {
  try {
    if (ask) asks.update(ask.id, ask.status, { told: (row ?? ask).status });
  } catch {
    /* The request is gone or changed. There is nothing left to say about it. */
  }
}

// A crash of Claude Code leaves this command running with nobody to read it.
function unheard({ CLAUDE_PID: pid }) {
  if (!/^[1-9]\d*$/.test(pid)) return false;
  try {
    process.kill(Number(pid), 0);
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}

async function main([word, id, extra]) {
  const home = homedir();
  const { env } = process;
  // A one-off "claude -p" run ends with its turn, so nothing could wake it.
  const chat = env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli' ? undefined : chatOf(env);
  const wakes = !!chat && pickupOn(home, env);
  // Find the same tools as the app, or the two could disagree about the review.
  const folders = [home + '/.local/bin', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
  env.PATH = [...folders, env.PATH].filter(Boolean).join(':');
  // Like the app, use the saved GitHub sign-in. A stale token in one shell
  // would otherwise make every lookup fail.
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) delete env[name];
  if (word === 'neon' && id === undefined) {
    await request(readFileSync(0, 'utf8'), { home, neon: true });
    process.stdout.write(
      'Hypher has the review request. End this turn now. Do not wait, push again, or approve it yourself.\n',
    );
    return;
  }
  if (extra !== undefined || (word !== undefined && !(['wait', 'fixed'].includes(word) && id)))
    rejectScope('Send the request as JSON on standard input, or use wait ID or fixed ID.');
  const asked = word ? id : await request(readFileSync(0, 'utf8'), { home, chat });
  if (word) adopt(id, chat, { home });
  const { text, returned } = await answer(asked, word === 'fixed', {
    home,
    wakes,
    patience: 100000 - process.uptime() * 1000,
  });
  if (unheard(env)) return;
  // Count the findings as handed over only once they have been written.
  process.stdout.write(text + '\n', (error) => error || returned?.());
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  // The catalog helper logs process shutdown to stdout. The agent reads that.
  ((console.log = () => {}),
    main(process.argv.slice(2)).catch((error) => {
      console.error(
        error instanceof ReviewScopeError
          ? error.message
          : 'Hypher could not prepare this review. Check that GitHub CLI and Codex are signed in. If you run in a sandbox, this command needs the network and ~/.hypher.',
      );
      process.exitCode = 1;
    }));
