/**
 * The outcome of the last session start, kept on this computer (`~/.hypher/state/last-start.json`) and printed as one
 * line by `hypher status`. It answers "did Hypher load at the start of my last session, and if not, why?" without
 * anyone reading a log. Local only: nothing here is ever sent.
 *
 * What it holds: the time, the result, how long the start took, whether it was tried again, and for a failure the
 * kind of cause as data (a timeout and its limit, a connection error and its code, a status and a content type).
 * Never a body, never a message, never the key.
 */
import { paths } from "./env.mjs";
import { readJson, writeJson } from "./fsutil.mjs";

const pad2 = (n) => String(n).padStart(2, "0");

/** Seconds with one decimal and no trailing zero: 1230 → "1.2 s", 10000 → "10 s". */
function seconds(ms) {
  return `${(ms / 1000).toFixed(1).replace(/\.0$/, "")} s`;
}

/** Keep only the fields a cause is allowed to have, with the shapes it is allowed to have. */
function cleanCause(cause) {
  if (!cause || typeof cause !== "object") return undefined;
  if (cause.kind === "timeout") return { kind: "timeout", ...(Number.isFinite(cause.timeoutMs) ? { timeoutMs: cause.timeoutMs } : {}) };
  if (cause.kind === "connection") return { kind: "connection", ...(typeof cause.code === "string" && /^[A-Z0-9_]{1,40}$/.test(cause.code) ? { code: cause.code } : {}) };
  if (cause.kind === "answer") {
    const type = typeof cause.contentType === "string" ? cause.contentType.slice(0, 80) : "";
    return { kind: "answer", status: Number.isFinite(cause.status) ? cause.status : 0, contentType: type };
  }
  return undefined;
}

/** A resume status as the result of a start: Hypher answered, Hypher was unavailable, or there was no note to ask for. */
export function resultOf(status) {
  if (status === "ready" || status === "no-handoff") return "ok";
  return status === "unavailable" ? "unavailable" : "no-note";
}

/**
 * Keep the outcome of this start. Never throws: a record that cannot be written is not worth a failed session start.
 * @param {NodeJS.ProcessEnv} env
 * @param {{ at: number, status: string, elapsedMs: number, retried: boolean, cause?: object, firstCause?: object }} outcome
 */
export function recordStartOutcome(env, { at, status, elapsedMs, retried, cause, firstCause }) {
  try {
    const result = resultOf(status);
    writeJson(paths(env).lastStart, {
      at,
      result,
      status: String(status).slice(0, 40),
      elapsedMs: Math.max(0, Math.round(elapsedMs)),
      retried: Boolean(retried),
      ...(result === "unavailable" && cleanCause(cause) ? { cause: cleanCause(cause) } : {}),
      ...(retried && cleanCause(firstCause) ? { firstCause: cleanCause(firstCause) } : {}),
    }, { mode: 0o600 });
  } catch {
    // Only a convenience for `hypher status`.
  }
}

/** The last recorded outcome, or null when there is none. */
export function readStartOutcome(env) {
  const saved = readJson(paths(env).lastStart, null);
  return saved && typeof saved === "object" && !Array.isArray(saved) && typeof saved.at === "number" ? saved : null;
}

/** What went wrong, in a few words. */
export function describeCause(cause) {
  if (cause?.kind === "timeout") return Number.isFinite(cause.timeoutMs) ? `timeout after ${seconds(cause.timeoutMs)}` : "timeout";
  if (cause?.kind === "connection") return `connection error${cause.code ? ` ${cause.code}` : ""}`;
  if (cause?.kind === "answer") return `answered HTTP ${cause.status} (${cause.contentType || "no content type"})`;
  return "no detail";
}

/** The UTC clock time of a start, with the date only when it was not today (UTC). */
function when(at, now) {
  const time = new Date(at);
  const clock = `${pad2(time.getUTCHours())}:${pad2(time.getUTCMinutes())} UTC`;
  const sameDay = new Date(now).toISOString().slice(0, 10) === time.toISOString().slice(0, 10);
  return sameDay ? clock : `${clock}, ${time.toISOString().slice(0, 10)}`;
}

/**
 * The text after "Last session start: ".
 * @param {{ at: number, result: string, status?: string, elapsedMs?: number, retried?: boolean, cause?: object, firstCause?: object }} outcome
 */
export function startOutcomeLine(outcome, now = Date.now()) {
  const retried = outcome.retried === true;
  if (outcome.result === "unavailable") {
    return `unavailable · ${describeCause(outcome.cause)} · retried: ${retried ? "yes" : "no"}`;
  }
  if (outcome.result === "ok") {
    const took = Number.isFinite(outcome.elapsedMs) ? ` · ${seconds(outcome.elapsedMs)}` : "";
    const again = retried ? ` · retried: yes (first try: ${describeCause(outcome.firstCause)})` : "";
    return `ok · ${when(outcome.at, now)}${took}${again}`;
  }
  return `no note (${String(outcome.status ?? "unknown").replaceAll("-", " ")}) · ${when(outcome.at, now)}`;
}
