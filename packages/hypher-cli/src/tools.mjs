/**
 * Find the agent tools on this machine. Only config commands (`--version`,
 * `mcp add`, `mcp remove`) ever run; never a model turn.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson } from "./fsutil.mjs";

function run(bin, args, env, timeout = 15_000) {
  const result = spawnSync(bin, args, { env, encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", error: result.error };
}

function version(bin, env) {
  const result = run(bin, ["--version"], env);
  if (result.error || result.status !== 0) return null;
  return result.stdout.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0] ?? (result.stdout.trim().slice(0, 40) || "unknown");
}

/** @param {NodeJS.ProcessEnv} env */
export function detectTools(env = process.env) {
  const p = paths(env);
  const claude = version("claude", env);
  const codex = version("codex", env);
  const cursor = version("cursor", env) ?? (existsSync(path.join(p.home, ".cursor")) ? "installed" : null);
  return {
    claude: { found: Boolean(claude), version: claude },
    codex: { found: Boolean(codex), version: codex },
    cursor: { found: Boolean(cursor), version: cursor },
  };
}

/** The user-scope `hypher` MCP entry Claude Code has, if any. */
export function claudeHypherServer(env = process.env) {
  const config = readJson(paths(env).claudeJson, {});
  return config?.mcpServers?.hypher ?? null;
}

/** True when the entry is M0a's hosted sign-in (an http server), not the local bridge. */
export function isSignInEntry(entry) {
  return Boolean(entry && (entry.type === "http" || entry.type === "sse" || typeof entry.url === "string"));
}

export function claudeMcpAdd(env, shim) {
  return run("claude", ["mcp", "add", "--scope", "user", "hypher", "--", shim, "mcp"], env);
}

export function claudeMcpRemove(env) {
  return run("claude", ["mcp", "remove", "hypher", "--scope", "user"], env);
}

/** A project-level `hypher` entry in this repository overrides the user-level one inside it. */
export function projectLevelHypherEntry(repoRoot) {
  if (!repoRoot) return null;
  const file = path.join(repoRoot, ".mcp.json");
  const entry = readJson(file, {})?.mcpServers?.hypher;
  return entry ? { file, entry } : null;
}
