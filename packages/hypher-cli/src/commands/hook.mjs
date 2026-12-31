/**
 * `hypher hook <agent> <event>`: the command every hook runs. It reads the
 * payload on stdin, prints hook JSON when it has something to say, and always
 * exits 0: a hook never breaks a session. Errors go to a local log.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { paths } from "../env.mjs";
import { cursorPluginCovers } from "../cursor.mjs";
import { HOOK_AGENTS, handleAgentHook } from "../hooks/index.mjs";
import { UNREACHABLE_NOTICE } from "../notices.mjs";
import { HYPHER_UNAVAILABLE_LINE } from "../../vendor/handoffNote.mjs";

const STDIN_TIMEOUT_MS = 2_000;

async function readPayload(stream) {
  const chunks = [];
  const read = (async () => {
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  })();
  let timer;
  await Promise.race([read, new Promise((resolve) => { timer = setTimeout(resolve, STDIN_TIMEOUT_MS); })]);
  clearTimeout(timer);
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function logError(env, event, error) {
  try {
    const file = path.join(paths(env).stateDir, "hook-errors.log");
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${new Date().toISOString()} ${event} ${error instanceof Error ? error.stack : String(error)}\n`);
  } catch {
    // Nothing else to do; the session must go on.
  }
}

export async function run({ args, io }) {
  const [agent, event] = args;
  const payload = await readPayload(io.stdin);
  try {
    if (!HOOK_AGENTS.includes(agent)) return 0;
    if (agent === "claude-code" && (await cursorPluginCovers(event, payload, io.env))) return 0;
    const output = await handleAgentHook(agent, event, payload, io.env);
    if (output) io.stdout.write(`${JSON.stringify(output)}\n`);
  } catch (error) {
    logError(io.env, event, error);
    if (event === "SessionStart") {
      io.stdout.write(`${JSON.stringify({ systemMessage: UNREACHABLE_NOTICE, hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: HYPHER_UNAVAILABLE_LINE } })}\n`);
    }
  } finally {
    // A client that keeps stdin open must not keep this hook alive.
    io.stdin.destroy?.();
  }
  return 0;
}
