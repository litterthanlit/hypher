/**
 * What the person is shown. Nothing when Hypher works. A problem is shown in plain words, once: an unlinked repository
 * once ever, a failure once a day and again after Hypher worked in between. At a session start the agent is always told
 * too. When it stops with unsaved work and Hypher cannot take a save, only the person is told: the agent could do nothing.
 */
import path from "node:path";
import { API_KEYS_URL, paths } from "./env.mjs";
import { readJson, writeJson } from "./fsutil.mjs";

export const UNREACHABLE_NOTICE = "Hypher can't be reached right now, so this session started without your project notes.";
export const REJECTED_NOTICE = "Hypher couldn't load your project notes, so this session started without them. Run `hypher doctor` to see why.";
export const UNSAVED_UNREACHABLE_NOTICE = "Hypher can't be reached right now, so the latest notes on this work aren't saved. Your files are not affected.";
export const MISMATCH_NOTICE = "Hypher: this copy of the code doesn't match the last saved work. Your agent will explain before it continues.";

const DAY_MS = 24 * 60 * 60_000;
/** The problems a person is told about, and for how long one telling lasts. */
const LASTS = { unavailable: DAY_MS, "not-connected": DAY_MS, "key-refused": DAY_MS, rejected: DAY_MS, "unsaved-unreachable": DAY_MS, "unsaved-refused": DAY_MS, unlinked: Infinity };
const PLAIN = { unavailable: UNREACHABLE_NOTICE, rejected: REJECTED_NOTICE };

const noticeFile = (env) => path.join(paths(env).stateDir, "notices.json");
const readTold = (env) => readJson(noticeFile(env), null) ?? {};

function writeTold(env, told) {
  try {
    writeJson(noticeFile(env), told, { mode: 0o600 });
  } catch {
    // Told twice is better than not told.
  }
}

/** True the first time in a while that this problem comes up. `key` tells apart two problems of one kind. */
function firstTelling(env, problem, now, key = problem) {
  const told = readTold(env);
  if (!LASTS[problem] || now - told[key] < LASTS[problem]) return false;
  writeTold(env, { ...told, [key]: now });
  return true;
}

/** Hypher answered, so the next failure is a new one. An unlinked repository stays told. */
export function hypherWorked(env) {
  const told = readTold(env);
  const kept = Object.fromEntries(Object.entries(told).filter(([name]) => name.startsWith("unlinked ")));
  if (Object.keys(kept).length !== Object.keys(told).length) writeTold(env, kept);
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ status: string, note: string, verdict?: { stop?: boolean } | null }} result
 * @returns {string | null}
 */
export function noticeFor(env, result, now = Date.now()) {
  if (result.status === "ready" || result.status === "no-handoff") hypherWorked(env);
  if (result.verdict?.stop) return MISMATCH_NOTICE;
  // The note of an unlinked repository names it, and says whether it has no link or too many.
  const key = result.status === "unlinked" ? `unlinked ${result.note}` : result.status;
  return firstTelling(env, result.status, now, key) ? PLAIN[result.status] ?? result.note : null;
}

/**
 * The agent stopped with unsaved work and Hypher cannot take a save.
 * @param {"unreachable" | "refused"} why
 * @param {string} [keySource] where the refused key came from
 * @returns {string | null}
 */
export function unsavedNotice(env, why, keySource, now = Date.now()) {
  if (!firstTelling(env, `unsaved-${why}`, now)) return null;
  if (why === "unreachable") return UNSAVED_UNREACHABLE_NOTICE;
  const [key, fix] = keySource === "HYPHER_API_KEY"
    ? ["the key in HYPHER_API_KEY", `Replace it with a new one from ${API_KEYS_URL}`]
    : ["this computer's key", "Run `hypher init` again."];
  return `Hypher didn't accept ${key}, so the latest notes on this work aren't saved. ${fix}`;
}
