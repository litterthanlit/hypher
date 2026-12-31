/**
 * What the person is shown at a session start. Nothing when Hypher works. A problem only they can settle is shown in
 * plain words, once: an unlinked repository once ever, a failure once a day and again after Hypher worked in between.
 * The agent is always told; this decides only what reaches the person.
 */
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, writeJson } from "./fsutil.mjs";

export const UNREACHABLE_NOTICE = "Hypher can't be reached right now, so this session started without your project notes.";
export const MISMATCH_NOTICE = "Hypher: this copy of the code doesn't match the last saved work. Your agent will explain before it continues.";

const DAY_MS = 24 * 60 * 60_000;
/** The statuses a person is told about, and for how long one telling lasts. */
const LASTS = { unavailable: DAY_MS, "not-connected": DAY_MS, "key-refused": DAY_MS, unlinked: Infinity };

const noticeFile = (env) => path.join(paths(env).stateDir, "notices.json");

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ status: string, note: string, verdict?: { stop?: boolean } | null }} result
 * @returns {string | null}
 */
export function noticeFor(env, result, now = Date.now()) {
  if (result.verdict?.stop) return MISMATCH_NOTICE;
  const file = noticeFile(env);
  const told = readJson(file, null) ?? {};
  // The note of an unlinked repository names it, and says whether it has no link or too many.
  const key = result.status === "unlinked" ? `unlinked ${result.note}` : result.status;
  const works = result.status === "ready" || result.status === "no-handoff";
  const lasts = LASTS[result.status];
  if (!works && (!lasts || now - told[key] < lasts)) return null;
  try {
    const kept = works ? Object.fromEntries(Object.entries(told).filter(([name]) => name.startsWith("unlinked "))) : { ...told, [key]: now };
    if (!works || Object.keys(kept).length !== Object.keys(told).length) writeJson(file, kept, { mode: 0o600 });
  } catch {
    // Told twice is better than not told.
  }
  if (works) return null;
  return result.status === "unavailable" ? UNREACHABLE_NOTICE : result.note;
}
