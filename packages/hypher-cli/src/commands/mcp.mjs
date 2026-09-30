/**
 * `hypher mcp`: a stdio MCP server for any MCP client. It proxies each
 * request to Hypher's /api/mcp with this computer's stored key, so the client
 * needs no key, URL, or sign-in of its own.
 */
import { createInterface } from "node:readline";
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";

function reply(io, message) {
  io.stdout.write(`${JSON.stringify(message)}\n`);
}

export async function handleMessage(client, message) {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") {
    return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } };
  }
  // Notifications (no id) need no answer and stay local.
  if (message.id === undefined || message.id === null) return null;
  if (message.method === "ping") return { jsonrpc: "2.0", id: message.id, result: {} };
  if (!client.apiKey) {
    return { jsonrpc: "2.0", id: message.id, error: { code: -32001, message: "This computer is not connected to Hypher. Run `hypher init` in a terminal." } };
  }
  try {
    const response = await client.mcpRaw({ jsonrpc: "2.0", id: message.id, method: message.method, params: message.params }, { timeoutMs: 20_000 });
    if (response && typeof response === "object") return { ...response, id: message.id };
    return { jsonrpc: "2.0", id: message.id, error: { code: -32603, message: "Empty answer from Hypher" } };
  } catch (error) {
    if (error instanceof HypherUnavailable) {
      return { jsonrpc: "2.0", id: message.id, error: { code: -32002, message: "Hypher unavailable. Run `hypher doctor`." } };
    }
    if (error instanceof HypherRejected) {
      return { jsonrpc: "2.0", id: message.id, error: { code: -32001, message: error.message } };
    }
    throw error;
  }
}

export async function run({ io }) {
  const client = createClient({ env: io.env, timeoutMs: 20_000 });
  const lines = createInterface({ input: io.stdin, crlfDelay: Infinity });
  const pending = [];
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      reply(io, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      continue;
    }
    pending.push(handleMessage(client, message).then((answer) => { if (answer) reply(io, answer); }));
  }
  await Promise.all(pending);
  return 0;
}
