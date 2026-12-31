/**
 * Cursor. Cursor loads a plugin from a folder in ~/.cursor/plugins/local, so `init` writes Hypher's own folder there
 * and edits none of the person's Cursor files. The folder is extensions/cursor (vendor/cursor-plugin) with two files
 * written for this computer:
 *
 * - `mcp.json` runs the local bridge, which uses the key `init` stored, so Cursor needs no second sign-in.
 * - `scripts/hook.sh`, which `hooks/hooks.json` runs, uses the Node that ran `init`. A Mac app opened from the Dock
 *   often has no `node` on PATH.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, statSync, utimesSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readConfig } from "./config.mjs";
import { apiBase, paths } from "./env.mjs";
import { readJson } from "./fsutil.mjs";
import { renderJson } from "./hookConfig.mjs";
import { undoTrackedFile, writeTrackedFile } from "./manifest.mjs";
import { canInstall } from "./skills.mjs";

export const CURSOR_ROLE = "cursor-plugin";
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_SOURCE = path.join(PACKAGE_ROOT, "vendor", "cursor-plugin");
/** How long an imported Claude Code start hook waits for the plugin's start hook, and how old that hook's marker may be. */
const PLUGIN_START_WAIT_MS = 1_500;
const PLUGIN_START_FRESH_MS = 30_000;
/** Modules the plugin's scripts import, from the CLI's own copies. */
const SCRIPT_MODULES = {
  "scripts/vendor/hypher-credentials.mjs": "src/credentials.mjs",
  "scripts/vendor/hypher-git.mjs": "vendor/hypher-git.mjs",
  "scripts/vendor/secretScan.mjs": "vendor/secretScan.mjs",
};

const quote = (text) => `'${text.replaceAll("'", `'\\''`)}'`;

/** A Cursor opened from the Dock has none of the variables `init` saw, so the script carries what they led to. */
const hookScript = (env) => [
  "#!/bin/sh",
  "# Runs one of Hypher's Cursor hooks. Installed by `hypher init`; removed by `hypher uninstall`.",
  `export HYPHER_HOOK_MARKER_DIR=${quote(paths(env).cursorChats)} HYPHER_HOOK_SAVES_DIR=${quote(paths(env).savesDir)}`,
  `export HYPHER_HOME=${quote(path.resolve(paths(env).hypherHome))}`,
  `[ -n "$HYPHER_MCP_URL" ] || export HYPHER_MCP_URL=${quote(`${apiBase(env, readConfig(env))}/api/mcp`)}`,
  `[ -n "$HYPHER_ENDPOINT" ] || export HYPHER_ENDPOINT=${quote(`${apiBase(env, readConfig(env))}/api/agent/events`)}`,
  `node_bin="${process.execPath}"`,
  '[ -x "$node_bin" ] || node_bin=node',
  'exec "$node_bin" "$(dirname "$0")/$1.mjs"',
  "",
].join("\n");

/** @returns {Record<string, string | Buffer>} every file of the installed plugin, by its path in the plugin folder */
function pluginFiles(env) {
  const files = {};
  for (const file of readdirSync(PLUGIN_SOURCE, { recursive: true })) {
    const source = path.join(PLUGIN_SOURCE, file);
    if (statSync(source).isFile()) files[file] = readFileSync(source);
  }
  for (const [file, source] of Object.entries(SCRIPT_MODULES)) files[file] = readFileSync(path.join(PACKAGE_ROOT, source));
  const hook = (script) => [{ command: `sh "${path.join(paths(env).cursorPlugin, "scripts", "hook.sh")}" ${script}`, timeout: 20 }];
  files["scripts/hook.sh"] = hookScript(env);
  files["hooks/hooks.json"] = renderJson({ version: 1, hooks: { sessionStart: hook("session-start"), sessionEnd: hook("session-end") } });
  // A `hypher` server the person already added to Cursor stays the only one.
  if (!cursorHypherServer(env)) {
    const home = env.HYPHER_HOME ? { env: { HYPHER_HOME: path.resolve(env.HYPHER_HOME) } } : {};
    files["mcp.json"] = renderJson({ mcpServers: { hypher: { type: "stdio", command: paths(env).shim, args: ["mcp"], ...home } } });
  }
  return files;
}

/** The `hypher` server in the person's own ~/.cursor/mcp.json, if any. */
export function cursorHypherServer(env = process.env) {
  return readJson(paths(env).cursorMcp, null)?.mcpServers?.hypher ?? null;
}

/**
 * What is at the plugin's path. `skipped-link` is a link out of Cursor's plugin folder, as Hypher's old instructions
 * made: Cursor no longer loads those. `leftover` holds only files Hypher installs but no working plugin, as after an
 * uninstall that kept a file the person had edited.
 * @returns {"none" | "folder" | "leftover" | "skipped-link"}
 */
export function cursorPluginState(env = process.env) {
  const dir = paths(env).cursorPlugin;
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return "none";
  if (!stat.isDirectory()) return "skipped-link";
  if ([".cursor-plugin/plugin.json", "hooks/hooks.json"].every((file) => existsSync(path.join(dir, file)))) return "folder";
  const known = new Set([...Object.keys(pluginFiles(env)), "mcp.json"]);
  const inside = readdirSync(dir, { recursive: true }).filter((file) => !lstatSync(path.join(dir, file)).isDirectory());
  return inside.every((file) => known.has(file)) ? "leftover" : "folder";
}

/**
 * True when a plugin file's path goes through a link inside the plugin folder, or the folder is one itself. What it
 * reaches is the person's, even when the bytes are the ones Hypher wrote: never write or delete there.
 */
export function throughCursorLink(file, env = process.env) {
  const root = path.dirname(paths(env).cursorPlugin);
  for (let at = file; at !== root && at !== path.dirname(at); at = path.dirname(at)) {
    if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) return true;
  }
  return false;
}

/** Remove what an earlier install wrote and this one no longer includes. An edited file stays, and stays recorded. */
function dropUnwanted(manifest, wanted, env, kept) {
  const dir = paths(env).cursorPlugin;
  const gone = [];
  for (const entry of manifest.entries.filter((item) => item.role === CURSOR_ROLE && !wanted.has(path.relative(dir, item.path)))) {
    if (throughCursorLink(entry.path, env) || undoTrackedFile(entry, () => null) === "cleaned") kept.push(entry.path);
    else gone.push(entry);
  }
  manifest.entries = manifest.entries.filter((entry) => !gone.includes(entry));
  // Uninstall still has to remove the folders those files were the first in.
  const first = manifest.entries.find((entry) => entry.role === CURSOR_ROLE);
  if (first) first.createdDirs = [...new Set([...(first.createdDirs ?? []), ...gone.flatMap((entry) => entry.createdDirs ?? [])])].sort((a, b) => b.length - a.length);
  return gone.length > 0;
}

/**
 * Install or update the plugin. A folder or link Hypher did not make is left alone, and so is a file edited since.
 * @param {{ entries: any[] }} manifest
 * @returns {{ status: "installed" | "updated" | "unchanged" | "foreign" | "skipped-link", kept: string[] }}
 */
export function installCursorPlugin(manifest, env = process.env) {
  const dir = paths(env).cursorPlugin;
  const state = cursorPluginState(env);
  const ours = manifest.entries.some((entry) => entry.role === CURSOR_ROLE);
  if (state === "skipped-link") return { status: state, kept: [] };
  if (state === "folder" && !ours) return { status: "foreign", kept: [] };
  const kept = [];
  let changed = false;
  const wanted = pluginFiles(env);
  if (dropUnwanted(manifest, new Set(Object.keys(wanted)), env, kept)) changed = true;
  for (const [rel, bytes] of Object.entries(wanted)) {
    const file = path.join(dir, rel);
    if (throughCursorLink(file, env) || !canInstall(manifest, file, CURSOR_ROLE)) kept.push(file);
    else if (writeTrackedFile(manifest, file, bytes, CURSOR_ROLE) !== "unchanged") changed = true;
  }
  return { status: changed ? (state === "folder" ? "updated" : "installed") : "unchanged", kept };
}

/** True when the plugin there is the one `init` writes, not a copy someone made by hand. */
export function cursorPluginFromInit(env = process.env) {
  return existsSync(path.join(paths(env).cursorPlugin, "scripts", "hook.sh"));
}

/** When the plugin's hooks last ran, from the newest chat marker, or null when they never have. */
export function cursorPluginLastRan(env = process.env) {
  const dir = paths(env).cursorChats;
  if (!existsSync(dir)) return null;
  const times = readdirSync(dir).filter((file) => file.endsWith(".json")).map((file) => statSync(path.join(dir, file)).mtimeMs);
  return times.length ? Math.max(...times) : null;
}

/**
 * True when Cursor, not Claude Code, runs a Claude Code hook in a chat the plugin already has. Cursor imports the
 * hooks in ~/.claude/settings.json and names itself in every payload, so one chat would load the note twice.
 *
 * An installed plugin proves nothing: Cursor may not have restarted, or may have plugins turned off. So this asks for
 * the marker the plugin's start hook wrote for this very chat. Cursor doesn't say in which order it runs hooks, so a
 * start waits a moment for it. Without the marker the hook speaks: a note twice is better than none.
 * @returns {Promise<boolean>}
 */
export async function cursorPluginCovers(event, payload, env = process.env) {
  if (typeof payload?.cursor_version !== "string" || cursorPluginState(env) !== "folder") return false;
  const chat = String(payload.conversation_id ?? payload.session_id ?? "").trim();
  if (!chat) return false;
  // The same file name as markerPath in the plugin's hypher-session.mjs.
  const marker = path.join(paths(env).cursorChats, `${chat.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120)}.json`);
  const starting = event === "SessionStart";
  const deadline = Date.now() + (starting ? PLUGIN_START_WAIT_MS : 0);
  for (;;) {
    const ranAt = statSync(marker, { throwIfNoEntry: false })?.mtimeMs;
    if (ranAt !== undefined && (!starting || Date.now() - ranAt < PLUGIN_START_FRESH_MS)) {
      // The plugin drops markers after a day. A chat still in use keeps its own.
      if (!starting) utimesSync(marker, new Date(), new Date());
      return true;
    }
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
