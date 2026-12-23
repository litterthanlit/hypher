// Wakes a Claude Code chat when Hypher has an answer for it. Claude Code runs
// this file itself, through its own hooks, when a turn ends and when a chat is
// reopened. So the answer survives a closed app, and nothing here can write to
// a chat that did not ask. The user turns it on in the menu bar app.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { readJsonObject, writeJson } from '../../packages/hypher-cli/src/fsutil.mjs';
import { removeHooks } from '../../packages/hypher-cli/src/hookConfig.mjs';
import { rejectScope } from '../pr-review/pages.mjs';
import { openStore } from '../pr-review/store.mjs';
import { askLife, command, found, news, node, openAsks, quote, reviewRoot } from './asks.mjs';

const script = fileURLToPath(import.meta.url);
const tag = 'hypher-pilot-pickup';
// A deleted or moved app must not leave an error behind in every chat.
const hook = `[ ! -f ${quote(script)} ] || exec ${quote(node)} ${quote(script)} ${tag}`;
// Exit code 2 of an asyncRewake hook wakes an idle chat. Claude Code stops
// the hook at its timeout, so it gets as long as a request lives.
const entry = {
  hooks: [{ type: 'command', command: hook, asyncRewake: true, timeout: askLife / 1000 }],
};
const groups = { SessionStart: { matcher: 'resume', ...entry }, Stop: entry };

const settingsFile = (home, env) =>
  join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'settings.json');

export function pickupOn(home, env = {}) {
  const { ok, value } = readJsonObject(settingsFile(home, env));
  return (
    ok &&
    value.disableAllHooks !== true &&
    Object.keys(groups).every((event) =>
      [value.hooks?.[event]].flat().some((group) => group?.hooks?.[0]?.command === hook),
    )
  );
}

export function setPickup(home, on) {
  const file = settingsFile(home, {});
  if (on && !existsSync(dirname(file)))
    rejectScope('Claude Code has no settings on this Mac yet. Open it once, then try again.');
  const { ok, value } = readJsonObject(file);
  if (!ok)
    rejectScope('Your Claude Code settings are not valid JSON, so Hypher left them unchanged.');
  const next = { ...removeHooks(value, tag) };
  if (on) {
    next.hooks = { ...next.hooks };
    for (const [event, group] of Object.entries(groups))
      next.hooks[event] = [...(next.hooks[event] ?? []), group];
  }
  if (JSON.stringify(next) !== JSON.stringify(value)) writeJson(file, next);
  return pickupOn(home);
}

// Returns what to tell the chat, or null when there is nothing to wait for.
export async function listen(
  { chat, reopened = false },
  { home, alive = () => true, grace = 10000, every = 1000 },
) {
  const asks = openAsks(home);
  const reviews = openStore(reviewRoot(home));
  const mine = asks.of(chat).map((ask) => ask.id);
  // Every turn that ends starts another listener. The newest one takes over.
  const claim = join(home, '.hypher', 'pilot-requests', chat + '.listener');
  const me = randomBytes(8).toString('hex');
  const owner = () => found(() => readFileSync(claim, 'utf8'));
  let claimed = false;
  const since = new Map();
  try {
    while (alive()) {
      let open = false;
      for (const id of mine) {
        const ask = found(() => asks.get(id));
        const row = ask?.review ? found(() => reviews.get(ask.review)) : null;
        const what = ask && news(ask, row);
        if (!what) continue;
        open = true;
        // Once is enough. A chat that was closed may have missed it.
        if (what === 'later' || (ask.nudged === what && !reopened)) continue;
        // The agent may still be waiting by itself. Let it go first.
        const key = id + what;
        if (!since.has(key)) since.set(key, Date.now());
        if (!claimed || Date.now() - since.get(key) < grace) continue;
        asks.update(id, ask.status, { nudged: what });
        return `Hypher has news about the review you asked for in this chat: ${ask.url}\nRun this, then follow what it prints:\n${command} ${row?.returned ? 'fixed' : 'wait'} ${id}`;
      }
      if (!open) return null;
      if (!claimed) writeFileSync(claim, me, { mode: 0o600 });
      claimed = true;
      await delay(every);
      if (owner() !== me) return null;
    }
    return null;
  } finally {
    if (claimed && owner() === me) rmSync(claim, { force: true });
  }
}

async function main() {
  const { session_id: chat, source } = JSON.parse(readFileSync(0, 'utf8'));
  const parent = process.ppid;
  const text = await listen(
    { chat, reopened: source === 'resume' },
    // Claude Code can be killed without stopping its hooks.
    { home: homedir(), alive: () => parent !== 1 && process.ppid === parent },
  );
  if (!text) return;
  console.error(text);
  process.exitCode = 2;
}

// Never disturb a chat because of a problem in Hypher.
if (process.argv[1] && realpathSync(process.argv[1]) === script) main().catch(() => {});
