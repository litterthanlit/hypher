/**
 * Codex. `init` adds the bridge to ~/.codex/config.toml unless M0a's
 * `hypher` sign-in entry is there, SessionStart, Stop and local edit/save hooks to
 * ~/.codex/hooks.json when this Codex supports hooks, and a marked fallback
 * block to ~/.codex/AGENTS.md for when the hooks are not trusted yet.
 *
 * Codex asks the builder once to trust new hooks (/hooks). Hypher never
 * bypasses that: it prints the one line, and `doctor` asks Codex itself
 * (`codex app-server`, `hooks/list`) whether the hooks are trusted.
 *
 * config.toml is edited a table at a time, as text, so every other byte the
 * builder or Codex wrote stays as it was.
 */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { CLI_VERSION, paths } from "./env.mjs";
import { hookCommand as taggedCommand, installedEvents, isTaggedCommand, mergeHooks, removeHooks, renderJson, taggedPositions } from "./hookConfig.mjs";
import { readBytes } from "./fsutil.mjs";

export const CODEX_HOOK_TAG = "hook codex";

// Codex 0.159 sends SessionStart for startup, resume, clear, compact, and fork; the note fits every one.
export const CODEX_HOOKS = [
  { event: "SessionStart", timeout: 10 },
  { event: "Stop", timeout: 10 },
  { event: "PostToolUse", matcher: "^(apply_patch|Bash|mcp__hypher__seal|mcp__hypher__post_agent_event|mcp__hypher__record_ops)$", timeout: 5 },
];

/** Bridge tools that never prompt: reading a note, acknowledging it, and a save that carries no code. */
export const AUTO_APPROVED_TOOLS = ["resume", "seal", "acknowledge"];

export const CODEX_TRUST_LINE = "Codex asks once to trust these hooks: run /hooks in Codex and approve Hypher.";

// ---------------------------------------------------------------- TOML, a table at a time

/** Parse a dotted TOML key such as `hooks.state."/a/hooks.json:stop:0:0"` into its parts. */
export function parseKeyPath(source) {
  const parts = [];
  let index = 0;
  const text = String(source);
  const skip = () => { while (text[index] === " " || text[index] === "\t") index += 1; };
  while (index < text.length) {
    skip();
    if (text[index] === '"') {
      let end = index + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      try {
        parts.push(JSON.parse(text.slice(index, end + 1)));
      } catch {
        return null;
      }
      index = end + 1;
    } else if (text[index] === "'") {
      const end = text.indexOf("'", index + 1);
      if (end < 0) return null;
      parts.push(text.slice(index + 1, end));
      index = end + 1;
    } else {
      const bare = text.slice(index).match(/^[A-Za-z0-9_-]+/);
      if (!bare) return null;
      parts.push(bare[0]);
      index += bare[0].length;
    }
    skip();
    if (index >= text.length) break;
    if (text[index] !== ".") return null;
    index += 1;
  }
  return parts.length ? parts : null;
}

function headerOf(line) {
  const match = line.trim().match(/^\[\[?(.+?)\]\]?\s*(?:#.*)?$/);
  return match ? parseKeyPath(match[1]) : null;
}

/** Split TOML text into the preamble and one chunk per table header, keeping every byte. */
export function tomlChunks(text) {
  const chunks = [{ name: null, text: "" }];
  for (const line of String(text).split(/(?<=\n)/)) {
    const name = line.trimStart().startsWith("[") ? headerOf(line) : null;
    if (name) chunks.push({ name, text: line });
    else chunks[chunks.length - 1].text += line;
  }
  return chunks;
}

function startsWith(name, prefix) {
  return Array.isArray(name) && prefix.every((part, index) => name[index] === part);
}

/** A simple `key = value` in a chunk: a basic string or a one-line array of strings. */
function readValue(chunkText, key) {
  const line = chunkText.split("\n").find((item) => new RegExp(`^\\s*${key}\\s*=`).test(item));
  if (!line) return undefined;
  const raw = line.slice(line.indexOf("=") + 1).replace(/\s+#[^"\]]*$/, "").trim();
  try {
    return JSON.parse(raw.replace(/,\s*]$/, "]"));
  } catch {
    return raw;
  }
}

/**
 * The `hypher` MCP entry in config.toml, if any.
 * @returns {null | { kind: "sign-in" | "bridge" | "conflict" | "other", url?: string, command?: string, args?: string[] }}
 */
export function codexHypherEntry(text) {
  if (!text) return null;
  for (const chunk of tomlChunks(text)) {
    if (chunk.name && chunk.name.length === 2 && startsWith(chunk.name, ["mcp_servers", "hypher"])) {
      const url = readValue(chunk.text, "url");
      const command = readValue(chunk.text, "command");
      const args = readValue(chunk.text, "args");
      if (typeof url === "string" && typeof command === "string") return { kind: "conflict", url, command, args };
      if (typeof url === "string") return { kind: "sign-in", url };
      if (typeof command === "string") return { kind: /hypher/.test(command) && Array.isArray(args) && args[0] === "mcp" ? "bridge" : "other", command, args };
      return { kind: "other" };
    }
    // `[mcp_servers]` with an inline `hypher = { … }`, or a dotted key at the top level.
    if ((chunk.name && chunk.name.length === 1 && chunk.name[0] === "mcp_servers" && /^\s*hypher\s*=/m.test(chunk.text))
      || (!chunk.name && /^\s*mcp_servers\.hypher[.\s=]/m.test(chunk.text))) {
      const url = chunk.text.match(/\burl\s*=\s*"([^"]+)"/)?.[1];
      const command = chunk.text.match(/\bcommand\s*=\s*"([^"]+)"/)?.[1];
      if (url && command) return { kind: "conflict", url, command };
      if (url) return { kind: "sign-in", url };
      if (command) return { kind: /hypher/.test(command) ? "bridge" : "other", command };
      return { kind: "other" };
    }
  }
  return null;
}

/** Whether two Codex `[mcp_servers.hypher]` entries mix `url` (HTTP) and `command` (stdio). */
export function codexEntriesConflict(userEntry, projectEntry) {
  if (!userEntry || !projectEntry) return false;
  if (userEntry.kind === "conflict" || projectEntry.kind === "conflict") return true;
  const userHasUrl = typeof userEntry.url === "string";
  const userHasCmd = typeof userEntry.command === "string";
  const projHasUrl = typeof projectEntry.url === "string";
  const projHasCmd = typeof projectEntry.command === "string";
  return (userHasUrl && projHasCmd) || (userHasCmd && projHasUrl);
}

/** A project-level `.codex/config.toml` `hypher` entry in this repository, if any. */
export function projectLevelCodexHypherEntry(repoRoot) {
  if (!repoRoot) return null;
  const file = path.join(repoRoot, ".codex", "config.toml");
  const text = readBytes(file)?.toString("utf8");
  if (!text) return null;
  const entry = codexHypherEntry(text);
  return entry ? { file, entry } : null;
}

/** The tables `init` adds for the bridge. The comment sits inside the table, so it leaves with it. */
export function bridgeTables(shim) {
  const lines = [
    "[mcp_servers.hypher]",
    "# Hypher bridge: added by `hypher init`, removed by `hypher uninstall`. Resume and acknowledge never prompt;",
    "# a save carries only handoff text, file names, and commit identity, is scanned for secrets, and `hypher status --last` shows it.",
    `command = ${JSON.stringify(shim)}`,
    'args = ["mcp"]',
    "startup_timeout_sec = 20",
  ];
  for (const tool of AUTO_APPROVED_TOOLS) lines.push("", `[mcp_servers.hypher.tools.${tool}]`, 'approval_mode = "approve"');
  return `${lines.join("\n")}\n`;
}

function withTrailingBlank(text) {
  if (!text) return "";
  const trimmed = text.replace(/\n*$/, "\n");
  return `${trimmed}\n`;
}

export function addBridge(text, shim) {
  return `${withTrailingBlank(text ?? "")}${bridgeTables(shim)}`;
}

/** Codex's trust key for a hook: `<hooks.json>:<event_snake>:<group>:<hook>`. */
export function trustKey(hooksFile, event, groupIndex, hookIndex) {
  const snake = event.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  return `${hooksFile}:${snake}:${groupIndex}:${hookIndex}`;
}

/** Trust keys for the Hypher hooks currently in hooks.json. */
export function hypherTrustKeys(hooksFile, hooksConfig) {
  return taggedPositions(hooksConfig, CODEX_HOOK_TAG).map(([event, group, hook]) => trustKey(hooksFile, event, group, hook));
}

/**
 * Remove Hypher's tables: the bridge (only when it still runs this shim) and
 * the trust records Codex wrote for Hypher's hooks. Everything else stays.
 * @param {string} text
 * @param {{ shim?: string, trustKeys?: string[] }} options
 */
export function removeHypherTables(text, { shim, trustKeys = [] } = {}) {
  const entry = codexHypherEntry(text);
  const dropBridge = Boolean(shim && entry?.kind === "bridge" && entry.command === shim);
  const keys = new Set(trustKeys);
  let removed = false;
  const kept = tomlChunks(text).filter((chunk) => {
    const drop = (dropBridge && startsWith(chunk.name, ["mcp_servers", "hypher"]))
      || (chunk.name?.length === 3 && startsWith(chunk.name, ["hooks", "state"]) && keys.has(chunk.name[2]));
    if (drop) removed = true;
    return !drop;
  });
  if (!removed) return text;
  const joined = kept.map((chunk) => chunk.text).join("");
  return joined.trim() ? joined.replace(/\n*$/, "\n") : "";
}

// ---------------------------------------------------------------- hooks.json

export function codexHookCommand(shim, event) {
  return taggedCommand(shim, CODEX_HOOK_TAG, event);
}

export function isCodexHookCommand(command) {
  return isTaggedCommand(command, CODEX_HOOK_TAG);
}

export function mergeCodexHooks(config, shim) {
  return mergeHooks(config, CODEX_HOOKS, shim, CODEX_HOOK_TAG);
}

export function removeCodexHooks(config) {
  return removeHooks(config, CODEX_HOOK_TAG);
}

export function installedCodexHookEvents(config) {
  return installedEvents(config, CODEX_HOOKS, CODEX_HOOK_TAG);
}

export function cleanCodexHooksText(text) {
  try {
    const cleaned = removeCodexHooks(JSON.parse(text));
    return Object.keys(cleaned).length ? renderJson(cleaned) : "";
  } catch {
    return null;
  }
}

export function readCodexHooks(env) {
  const bytes = readBytes(paths(env).codexHooks);
  if (!bytes) return {};
  try {
    const parsed = JSON.parse(bytes.toString("utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------- asking Codex itself

/** True when this Codex reports the hooks feature as enabled (`codex features list`). */
export function codexSupportsHooks(env) {
  const result = spawnSync("codex", ["features", "list"], { env, encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] });
  if (result.status !== 0) return false;
  return /^hooks\s+\S+\s+true\b/m.test(result.stdout ?? "");
}

/**
 * Ask Codex which hooks it will run: `codex app-server`, `initialize`, then
 * `hooks/list`. A config read, never a model turn.
 * @returns {Promise<null | { key: string, command: string, eventName: string, currentHash: string, trustStatus: string }[]>}
 */
export function codexHookList(env, cwd, { timeoutMs = 15_000 } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn("codex", ["app-server"], { env, cwd, stdio: ["pipe", "pipe", "ignore"] });
    } catch {
      resolve(null);
      return;
    }
    let buffer = "";
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.stdin.end();
        child.kill();
      } catch {
        // Already gone.
      }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    child.on("error", () => finish(null));
    child.on("exit", () => finish(null));
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id === 1) {
          child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "initialized" })}\n`);
          child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "hooks/list", params: { cwds: [cwd] } })}\n`);
        } else if (message.id === 2) {
          const hooks = (message.result?.data ?? []).flatMap((item) => item.hooks ?? []);
          finish(hooks.map((hook) => ({ key: hook.key, command: hook.command, eventName: hook.eventName,
            currentHash: hook.currentHash, trustStatus: hook.trustStatus })));
        }
      }
    });
    child.stdin.on("error", () => finish(null));
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "hypher", version: CLI_VERSION } } })}\n`);
  });
}

/** Hypher's hooks as Codex sees them: trusted, untrusted, or unknown when Codex could not say. */
export async function codexHookTrust(env, cwd) {
  const list = await codexHookList(env, cwd);
  if (!list) return { known: false, hooks: [] };
  const ours = list.filter((hook) => isCodexHookCommand(hook.command));
  return { known: true, hooks: ours, trusted: ours.length > 0 && ours.every((hook) => hook.trustStatus === "trusted") };
}

export function codexPaths(env) {
  const p = paths(env);
  return { config: p.codexConfig, hooks: p.codexHooks, agents: p.codexAgents, home: path.dirname(p.codexConfig) };
}
