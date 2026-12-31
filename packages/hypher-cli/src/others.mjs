/**
 * Tells a working agent that another one may be doing the same job: a different agent on its branch, or files it
 * changed that someone also changed on another branch. It runs after an edit or a command, so the agent reads it
 * before it commits or pushes. It informs, never blocks, and says nothing when Hypher cannot answer.
 *
 * The request sends the repository, the branch, and the agent's name. File names are compared on this computer.
 */
import { createClient } from "./api.mjs";
import { readWorktreeState, updateWorktreeState } from "./state.mjs";
import { formatAge, noteText } from "../vendor/handoffNote.mjs";

export const LOOK_EVERY_MS = 60_000;
/** After a failed look, so an unreachable Hypher does not slow an edit every minute. */
export const LOOK_AGAIN_AFTER_FAILURE_MS = 5 * 60_000;
export const LOOK_TIMEOUT_MS = 1_500;
/** The same agent on the same branch is named again only after this long, and only if it was seen since. */
export const REMIND_MS = 30 * 60_000;
const MAX_KEPT = 200;
const MAX_LINES = 3;
const MAX_FILES = 3;

function filesText(files) {
  const shown = files.slice(0, MAX_FILES).map((file) => noteText(file, 120)).join(", ");
  return files.length > MAX_FILES ? `${shown}, and ${files.length - MAX_FILES} more` : shown;
}

function isSighting(value) {
  return value && typeof value === "object" && typeof value.branch === "string" && typeof value.agent === "string" && typeof value.at === "number";
}

function describe(other, snapshot, now) {
  const who = `${noteText(other.agent, 40)} was seen ${formatAge(Math.max(0, now - other.at))} ago`;
  if (other.branch === snapshot.branch) {
    return `Hypher: ${who} on this branch and may still be working. Before you commit or push, fetch and read the branch's newest commits. Mention this to the user only if they already do your job.`;
  }
  return `Hypher: ${who} on ${noteText(other.branch, 120)}, which also changed ${filesText(other.files)}. Before you go on, check whether it is the same job. Mention this to the user only if it is. It may be your own earlier session.`;
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ root: string, repository: string, branch: string, changedFiles: string[] }} snapshot
 * @param {string} agent
 * @returns {Promise<string | null>} what to tell the agent, or null
 */
export async function lookForOthers(env, snapshot, agent, now = Date.now()) {
  const state = readWorktreeState(env, snapshot.root) ?? {};
  const before = state.others ?? {};
  const remember = (patch) => updateWorktreeState(env, snapshot.root, (current) => ({ ...current, others: { ...current.others, ...patch } }));
  // Git stops listing a file once it is committed, so this session's files on this branch are kept here.
  const since = state.resumedAt ?? 0;
  const kept = before.mine?.branch === snapshot.branch && before.mine.since === since ? before.mine.files : [];
  const mine = [...new Set([...kept, ...snapshot.changedFiles])].slice(-MAX_KEPT);
  if (!mine.length) return null;
  if (mine.length !== kept.length) remember({ mine: { branch: snapshot.branch, since, files: mine } });

  const wait = (before.nextAt ?? 0) - now;
  // A clock that moved back does not block.
  if (wait > 0 && wait <= LOOK_AGAIN_AFTER_FAILURE_MS) return null;
  // This checkout's own branches: work it did before switching is not someone else's.
  const branches = [...new Set([...(before.branches ?? []), ...Object.keys(state.branches ?? {}), snapshot.branch])].slice(-50);
  // Counted before the request, so two hooks started together do not both ask.
  remember({ nextAt: now + LOOK_EVERY_MS, branches });

  let others = null;
  try {
    const query = new URLSearchParams({ repository: snapshot.repository, branch: snapshot.branch, agent });
    const answer = await createClient({ env, timeoutMs: LOOK_TIMEOUT_MS }).send("GET", `/api/cli/checkpoints?${query}`);
    if (answer.ok && Array.isArray(answer.json.others)) others = answer.json.others.filter(isSighting);
  } catch {
    // Unreachable: handled with every other answer that names nobody.
  }
  if (!others) {
    remember({ nextAt: now + LOOK_AGAIN_AFTER_FAILURE_MS });
    return null;
  }

  const told = before.told ?? {};
  const news = others.flatMap((other) => {
    const key = `${other.branch}\n${other.agent.toLowerCase()}`;
    if (told[key] > since && (now - told[key] < REMIND_MS || other.at <= told[key])) return [];
    // Seen before this session read its note: a finished handoff, or already in the note.
    if (other.branch === snapshot.branch) return other.at > since ? [{ ...other, key }] : [];
    if (branches.includes(other.branch)) return [];
    const files = (Array.isArray(other.files) ? other.files : []).filter((file) => mine.includes(file));
    return files.length ? [{ ...other, key, files }] : [];
  }).slice(0, MAX_LINES);
  if (!news.length) return null;
  remember({ told: Object.fromEntries([...Object.entries(told), ...news.map((other) => [other.key, now])].slice(-50)) });
  return news.map((other) => describe(other, snapshot, now)).join("\n");
}
