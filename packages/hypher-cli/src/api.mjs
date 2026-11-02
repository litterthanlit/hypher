/**
 * The only code that talks to Hypher. Every request goes through `send`, which
 * appends what it sent (never the key) to a local log, so `hypher status --last`
 * can show exactly what left the machine.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { apiBase, CLI_VERSION, paths } from "./env.mjs";
import { readConfig } from "./config.mjs";
import { loadCredential } from "./credentials.mjs";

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

function logSent(env, entry) {
  try {
    const file = paths(env).sentLog;
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify(entry).slice(0, MAX_LOG_BYTES)}\n`, { mode: 0o600 });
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
  const key = apiKey === undefined ? loadCredential(env).apiKey : apiKey;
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
    if (body !== undefined) headers["content-type"] = "application/json";
    if (auth && key) headers.authorization = `Bearer ${key}`;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    logSent(env, { at: Date.now(), method, route, body: body ?? null });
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
      throw unavailable(new HypherUnavailable(base, error, null, limit));
    }
    const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const answer = { status: response.status, contentType };
    let text;
    try {
      text = await response.text();
    } catch (error) {
      throw unavailable(new HypherUnavailable(base, error, answer, limit));
    }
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
    if (status === 401) throw new HypherRejected(401, { error: "Hypher did not accept this computer's key. Run `hypher init` again." });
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
