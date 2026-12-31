/**
 * The only code that talks to Hypher. Every request goes through `send`, which
 * appends what it sent (never the key) to a local log, so `hypher status --last`
 * can show exactly what left the machine.
 */
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { API_KEYS_URL, apiBase, CLI_VERSION, paths } from "./env.mjs";
import { readConfig } from "./config.mjs";
import { loadCredential } from "./credentials.mjs";
import { recordLatestVersionHeader } from "./versionCheck.mjs";

/**
 * Hypher could not be reached, or what answered is not Hypher: a timeout, a 5xx, or any answer that is not
 * Hypher's own JSON (a proxy's 403 in plain text, an HTML page, an empty body). `answer` says what came back,
 * as a status and a content type, never a body, so `hypher doctor` can name it.
 * @param {string} base
 * @param {unknown} cause
 * @param {{ status: number, contentType: string } | null} [answer]
 */
export class HypherUnavailable extends Error {
  constructor(base, cause, answer = null, timeoutMs = null) {
    super(`Hypher unavailable at ${base}`);
    this.name = "HypherUnavailable";
    this.base = base;
    this.causeText = cause instanceof Error ? cause.message : String(cause ?? "");
    this.answer = answer;
    // What `describeUnavailable` needs: the kind of failure and the limit that was hit, never a message or a body.
    this.causeName = cause instanceof Error ? cause.name : "";
    const code = cause?.cause?.code ?? cause?.code;
    this.causeCode = typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? code : "";
    this.timeoutMs = typeof timeoutMs === "number" ? timeoutMs : null;
  }
}

/**
 * Why Hypher was unavailable, as data a local record can keep: a timeout and the limit it hit, a connection error and
 * its code, or an answer that was not Hypher's, as a status and a content type. Never a body, never a message.
 * @param {HypherUnavailable} error
 * @returns {{ kind: "timeout", timeoutMs?: number } | { kind: "connection", code?: string } | { kind: "answer", status: number, contentType: string }}
 */
export function describeUnavailable(error) {
  if (error.causeName === "TimeoutError" || error.causeName === "AbortError") {
    return { kind: "timeout", ...(error.timeoutMs ? { timeoutMs: error.timeoutMs } : {}) };
  }
  if (error.answer) return { kind: "answer", status: error.answer.status, contentType: error.answer.contentType };
  return { kind: "connection", ...(error.causeCode ? { code: error.causeCode } : {}) };
}

export class HypherRejected extends Error {
  constructor(status, body) {
    super(typeof body?.error === "string" ? body.error : `Hypher answered ${status}`);
    this.name = "HypherRejected";
    this.status = status;
    this.body = body;
  }
}

const MAX_LOG_BYTES = 20_000;

/** The parsed body when it is a JSON object (Hypher's shape for every answer), else null. */
function ownJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** Past this size the log is cut back to its newest lines, so it cannot grow without end. */
const MAX_LOG_FILE_BYTES = 1_000_000;
const KEPT_LOG_LINES = 200;

const REDACTED_LOG_KEYS = /^(?:device_?code|user_?code)$/i;

function redactLogValue(value) {
  if (Array.isArray(value)) return value.map(redactLogValue);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (REDACTED_LOG_KEYS.test(key) && item !== null && item !== undefined) {
      out[key] = "[redacted]";
    } else {
      out[key] = redactLogValue(item);
    }
  }
  return out;
}

function redactSentEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
  if (entry.body === undefined || entry.body === null) return entry;
  return { ...entry, body: redactLogValue(entry.body) };
}

/**
 * One line of the sent log. Pairing codes (`deviceCode`, `userCode`) are always
 * redacted before serialization so they never appear in normal, failed, or
 * truncated log lines. A request too long to keep whole is not cut mid-string,
 * which would leave a line `hypher status --last` cannot read: it becomes a
 * shorter valid entry that keeps the route, how the body began, and how long
 * the whole entry was.
 */
export function sentLogLine(entry) {
  const safe = redactSentEntry(entry);
  const whole = JSON.stringify(safe);
  if (whole.length <= MAX_LOG_BYTES) return whole;
  const head = { at: safe.at, method: safe.method, route: safe.route, truncated: whole.length };
  const body = JSON.stringify(safe.body ?? null);
  // JSON-escaping can lengthen the text, so shorten until the whole line fits.
  let keep = MAX_LOG_BYTES - JSON.stringify({ ...head, bodyStart: "" }).length;
  let line = JSON.stringify({ ...head, bodyStart: body.slice(0, keep) });
  while (line.length > MAX_LOG_BYTES && keep > 0) {
    keep -= line.length - MAX_LOG_BYTES;
    line = JSON.stringify({ ...head, bodyStart: body.slice(0, Math.max(keep, 0)) });
  }
  return line;
}

/** Keep only the newest lines of a sent log that has passed its size limit. */
export function trimSentLog(file) {
  if (statSync(file).size <= MAX_LOG_FILE_BYTES) return;
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${lines.slice(-KEPT_LOG_LINES).join("\n")}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

function logSent(env, entry) {
  try {
    const file = paths(env).sentLog;
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${sentLogLine(entry)}\n`, { mode: 0o600 });
    trimSentLog(file);
  } catch {
    // The log is a convenience; never fail a request over it.
  }
}

/**
 * @param {{ env?: NodeJS.ProcessEnv, apiKey?: string | null, timeoutMs?: number }} [options]
 */
export function createClient({ env = process.env, apiKey, timeoutMs = 4_000 } = {}) {
  const config = readConfig(env);
  const base = apiBase(env, config);
  const credential = apiKey === undefined ? loadCredential(env) : { apiKey, source: "" };
  const key = credential.apiKey;
  // Why the last request found Hypher unavailable, for a caller that only learns "unavailable" from a helper (the outbox).
  let lastUnavailable = null;
  const unavailable = (error) => {
    lastUnavailable = describeUnavailable(error);
    return error;
  };

  /**
   * @param {string} method
   * @param {string} route
   * @param {{ body?: unknown, auth?: boolean, timeoutMs?: number }} [options]
   */
  async function send(method, route, { body, auth = true, timeoutMs: perCall } = {}) {
    const url = `${base}${route}`;
    const headers = { accept: "application/json", "user-agent": `hypher-cli/${CLI_VERSION}` };
    if (body?.params?.name === "prepare_handoff") headers["x-hypher-no-baseline"] = "1";
    if (body !== undefined) headers["content-type"] = "application/json";
    if (auth && key) headers.authorization = `Bearer ${key}`;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const at = Date.now();
    const limit = perCall ?? timeoutMs;
    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: payload,
        signal: AbortSignal.timeout(limit),
      });
    } catch (error) {
      const err = unavailable(new HypherUnavailable(base, error, null, limit));
      logSent(env, { at, method, route, body: body ?? null, status: null, error: describeUnavailable(err) });
      throw err;
    }
    const latestCli = response.headers.get("x-hypher-latest-cli");
    if (latestCli) recordLatestVersionHeader(latestCli, env, at);
    const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const answer = { status: response.status, contentType };
    let text;
    try {
      text = await response.text();
    } catch (error) {
      const err = unavailable(new HypherUnavailable(base, error, answer, limit));
      logSent(env, { at, method, route, body: body ?? null, status: response.status, error: describeUnavailable(err) });
      throw err;
    }
    logSent(env, { at, method, route, body: body ?? null, status: response.status });
    if (response.status >= 500) throw unavailable(new HypherUnavailable(base, `HTTP ${response.status}`, answer, limit));
    const json = ownJson(text);
    // The one rule: Hypher answers in JSON, every time, refusals included. Anything else came from something
    // between this computer and Hypher (a proxy, a captive portal), so Hypher is unavailable, not saying no.
    if (json === null) throw unavailable(new HypherUnavailable(base, `HTTP ${response.status} that is not Hypher's answer`, answer, limit));
    return { status: response.status, ok: response.ok, json };
  }

  let rpcId = 0;
  /** Raw JSON-RPC to /api/mcp; returns the parsed response body. */
  async function mcpRaw(message, options) {
    const { status, json } = await send("POST", "/api/mcp", { body: message, ...options });
    if (status === 401) {
      throw new HypherRejected(401, {
        error: credential.source === "HYPHER_API_KEY"
          ? `Hypher did not accept the key in HYPHER_API_KEY. Replace it with a new one from ${API_KEYS_URL}`
          : "Hypher did not accept this computer's key. Run `hypher init` again.",
      });
    }
    return json;
  }

  /** Call one MCP tool; returns structuredContent plus the text. */
  async function tool(name, args, options) {
    const json = await mcpRaw({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }, options);
    // `rpcCode` lets a caller tell "this server has no such tool" from a refusal; the message is what it always was.
    if (json?.error) throw new HypherRejected(400, { error: json.error.message ?? "tool call failed", rpcCode: json.error.code });
    const result = json?.result ?? {};
    return {
      structured: result.structuredContent ?? {},
      text: result.content?.map((item) => item.text).join("\n") ?? "",
    };
  }

  return { base, apiKey: key, send, mcpRaw, tool, get lastUnavailable() { return lastUnavailable; } };
}
