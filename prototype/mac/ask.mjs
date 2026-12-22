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
import { askLife, checkedBrief, openAsks, reply, reviewRoot } from './asks.mjs';
import { agentScope, previewOf } from './pilot.mjs';

function parse(text) {
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    rejectScope('Send one JSON object with pr, request, constraints and agent.');
  }
  const brief = checkedBrief(input ?? {});
  try {
    parsePr(input.pr);
  } catch {
    rejectScope('Check "pr". Use the full address of an open GitHub pull request.');
  }
  return { url: input.pr, brief };
}

export async function request(text, { home, select: choose = select }) {
  const { url, brief } = parse(text);
  let folder;
  try {
    folder = realpathSync(run('git', ['rev-parse', '--show-toplevel']).trim());
  } catch {
    rejectScope('Run this from the folder of the repository.');
  }
  process.chdir(folder);
  // Problems the agent can solve come back here, before the user hears about it.
  const preview = previewOf(await agentScope(choose, url), brief, true);
  const asks = openAsks(home);
  for (const old of asks.open()) if (old.url === url) asks.cancel(old.id);
  return asks.create({ url, folder, brief, preview, expires: Date.now() + askLife }).id;
}

const found = (read) => {
  try {
    return read();
  } catch (error) {
    if (error.code === 'ENOENT' || error.message === 'Invalid id') return null;
    throw error;
  }
};

// Agents stop commands that run too long, often after two minutes. Come back
// well before that and say how to keep waiting.
export async function answer(id, fixed, { home, patience = 100000 }) {
  const asks = openAsks(home);
  const reviews = openStore(reviewRoot(home));
  const end = Date.now() + patience;
  for (;;) {
    const ask = found(() => asks.get(id));
    const row = ask?.review ? found(() => reviews.get(ask.review)) : null;
    const { say, still, findings } = reply(ask, row, { fixed });
    if (say) return { text: say, ...(findings && { returned: () => handedOver(reviews, row) }) };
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

async function main([word, id, extra]) {
  const home = homedir();
  // Find the same tools as the app, or the two could disagree about the review.
  const folders = [home + '/.local/bin', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
  process.env.PATH = [...folders, process.env.PATH].filter(Boolean).join(':');
  if (extra !== undefined || (word !== undefined && !(['wait', 'fixed'].includes(word) && id)))
    rejectScope('Send the request as JSON on standard input, or use wait ID or fixed ID.');
  const asked = word ? id : await request(readFileSync(0, 'utf8'), { home });
  const { text, returned } = await answer(asked, word === 'fixed', {
    home,
    patience: 100000 - process.uptime() * 1000,
  });
  // Count the findings as handed over only once they have been written.
  process.stdout.write(text + '\n', () => returned?.());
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
