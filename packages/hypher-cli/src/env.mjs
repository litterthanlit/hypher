/**
 * Where everything lives. Every path honors HOME, HYPHER_HOME,
 * CLAUDE_CONFIG_DIR, and CODEX_HOME, so tests and the rehearsal never touch
 * the builder's real configuration.
 */
import os from "node:os";
import path from "node:path";

// Keep equal to package.json; a test checks it.
export const CLI_VERSION = "0.6.1";
export const DEFAULT_API_BASE = "https://www.hypher.app";
export const INTEGRATIONS_URL = "https://hypher.app/app/settings/integrations";
export const API_KEYS_URL = "https://hypher.app/app/settings/api-keys";

/** @param {NodeJS.ProcessEnv} [env] */
export function paths(env = process.env) {
  const home = env.HOME || os.homedir();
  const hypherHome = env.HYPHER_HOME || path.join(home, ".hypher");
  const claudeDir = env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  const codexHome = env.CODEX_HOME || path.join(home, ".codex");
  return {
    home,
    hypherHome,
    binDir: path.join(hypherHome, "bin"),
    shim: path.join(hypherHome, "bin", "hypher"),
    libDir: path.join(hypherHome, "lib"),
    config: path.join(hypherHome, "config.json"),
    links: path.join(hypherHome, "links.json"),
    manifest: path.join(hypherHome, "manifest.json"),
    credentials: path.join(hypherHome, "credentials"),
    stateDir: path.join(hypherHome, "state"),
    outboxDir: path.join(hypherHome, "state", "outbox"),
    sessionsDir: path.join(hypherHome, "state", "sessions"),
    repoStateDir: path.join(hypherHome, "state", "repos"),
    sentLog: path.join(hypherHome, "state", "sent.jsonl"),
    // One marker per Cursor chat, written by the Cursor plugin's start hook (cursor.mjs).
    cursorChats: path.join(hypherHome, "state", "cursor"),
    savesDir: path.join(hypherHome, "state", "saves"),
    lastStart: path.join(hypherHome, "state", "last-start.json"),
    versionCheck: path.join(hypherHome, "state", "version-check.json"),
    claudeDir,
    claudeSettings: path.join(claudeDir, "settings.json"),
    claudeSkills: path.join(claudeDir, "skills"),
    // Claude Code keeps user-scope MCP servers in ~/.claude.json, or inside CLAUDE_CONFIG_DIR when set.
    claudeJson: env.CLAUDE_CONFIG_DIR
      ? path.join(env.CLAUDE_CONFIG_DIR, ".claude.json")
      : path.join(home, ".claude.json"),
    codexHome,
    codexConfig: path.join(codexHome, "config.toml"),
    codexHooks: path.join(codexHome, "hooks.json"),
    codexAgents: path.join(codexHome, "AGENTS.md"),
    cursorMcp: path.join(home, ".cursor", "mcp.json"),
    // Cursor loads a plugin from a real folder here. A link to a folder elsewhere is skipped.
    cursorPlugin: path.join(home, ".cursor", "plugins", "local", "hypher"),
    // Codex reads a person's own skills from here, not from CODEX_HOME.
    codexSkills: path.join(home, ".agents", "skills"),
  };
}

/** True for http URLs on this machine; everything else must be https. */
export function isLoopbackUrl(value) {
  try {
    const url = new URL(value);
    return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * The Hypher API base. HYPHER_API_URL wins, then the value `init` stored.
 * Plain http is refused except on loopback, so the key never crosses a network in the clear.
 * @param {NodeJS.ProcessEnv} env
 * @param {{ apiBase?: string } | null} config
 */
export function apiBase(env, config) {
  const raw = String(env.HYPHER_API_URL || config?.apiBase || DEFAULT_API_BASE).trim().replace(/\/+$/, "");
  if (raw.startsWith("https://")) return raw;
  if (raw.startsWith("http://") && isLoopbackUrl(raw)) return raw;
  return DEFAULT_API_BASE;
}

/** A short, stable machine label for the key name. No user names. */
export function machineName(env = process.env) {
  const host = (env.HYPHER_MACHINE_NAME || os.hostname() || "this computer").replace(/\.local$/i, "");
  return host.replace(/[^\w.-]+/g, "-").slice(0, 60) || "this-computer";
}

/**
 * True inside a command Codex runs in its sandbox. Codex sets CODEX_SANDBOX
 * ("seatbelt" on macOS) there, and CODEX_SANDBOX_NETWORK_DISABLED=1 when the
 * network is off. The sandbox blocks the Keychain and the network, so a
 * missing key or an unreachable Hypher there says nothing about this computer.
 * Hooks and MCP servers Codex starts itself run outside it.
 */
export function inCodexSandbox(env = process.env) {
  return Boolean(env.CODEX_SANDBOX) || env.CODEX_SANDBOX_NETWORK_DISABLED === "1";
}

export const SANDBOX_LINE =
  "Hypher: this ran inside Codex's sandbox, which blocks the Keychain and the network, so it could not reach your Hypher key. Nothing is wrong with the setup: run the command outside the sandbox (approve running it outside, or use a normal terminal). Hypher's hooks and its MCP tools are not affected.";
