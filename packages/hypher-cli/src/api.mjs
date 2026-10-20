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

export class HypherUnavailable extends Error {
  constructor(base, cause) {
    super(`Hypher unavailable at ${base}`);
    this.name = "HypherUnavailable";
    this.base = base;
    this.causeText = cause instanceof Error ? cause.message : String(cause ?? "");
  }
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
    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: payload,
        signal: AbortSignal.timeout(perCall ?? timeoutMs),
      });
    } catch (error) {
      throw new HypherUnavailable(base, error);
    }
    let json = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    if (response.status >= 500) throw new HypherUnavailable(base, `HTTP ${response.status}`);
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

  return { base, apiKey: key, send, mcpRaw, tool };
}
