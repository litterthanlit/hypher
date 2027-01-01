/**
 * How often a PostToolUse hook may record a checkpoint (M3 slice 3). One small file per session and working directory
 * holds the time of the last checkpoint for each kind of tool, so a call that is too soon answers from that
 * file alone, with no git call. A file edit may record every 10 seconds, a command every 60, each counted
 * on its own: a command does not wait for an edit, nor an edit for a command.
 */
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, writeJson } from "./fsutil.mjs";
import { localKey } from "./localSession.mjs";

export const EDIT_WINDOW_MS = 10_000;
export const BASH_WINDOW_MS = 60_000;

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/** "edit" for a tool that changes files, "bash" for a command, else null (no checkpoint). */
export function toolKind(toolName) {
  if (typeof toolName !== "string") return null;
  if (EDIT_TOOLS.has(toolName)) return "edit";
  return toolName === "Bash" ? "bash" : null;
}

const WINDOWS = { edit: EDIT_WINDOW_MS, bash: BASH_WINDOW_MS };

function throttleFile(env, cwd) {
  return path.join(paths(env).stateDir, "throttle", `${localKey(env, cwd)}.json`);
}

/**
 * True, and counted, when a checkpoint of this kind may be recorded now; false when the last one is too
 * recent. A last time in the future (a clock that moved back) does not block.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} cwd
 * @param {"edit" | "bash"} kind
 * @param {number} now
 */
export function claimCheckpoint(env, cwd, kind, now) {
  const file = throttleFile(env, cwd);
  const saved = readJson(file, null);
  const last = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const at = last[kind];
  if (typeof at === "number" && now >= at && now - at < WINDOWS[kind]) return false;
  // Counted before the git work, so two hooks started together do not both record.
  writeJson(file, { ...last, [kind]: now }, { mode: 0o600 });
  return true;
}
