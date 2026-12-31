/**
 * Cursor. Cursor loads a plugin from a folder in ~/.cursor/plugins/local, so `init` writes Hypher's own folder there
 * and edits none of the person's Cursor files. The folder is extensions/cursor (vendor/cursor-plugin) with two files
 * written for this computer:
 *
 * - `mcp.json` runs the local bridge, which uses the key `init` stored, so Cursor needs no second sign-in.
 * - `scripts/hook.sh`, which `hooks/hooks.json` runs, uses the Node that ran `init`. A Mac app opened from the Dock
 *   often has no `node` on PATH.
 */
import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { paths } from "./env.mjs";
import { readJson } from "./fsutil.mjs";
import { renderJson } from "./hookConfig.mjs";
import { writeTrackedFile } from "./manifest.mjs";
import { canInstall } from "./skills.mjs";

export const CURSOR_ROLE = "cursor-plugin";
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_SOURCE = path.join(PACKAGE_ROOT, "vendor", "cursor-plugin");
/** Modules the plugin's scripts import, from the CLI's own copies. */
const SCRIPT_MODULES = {
  "scripts/vendor/hypher-credentials.mjs": "src/credentials.mjs",
  "scripts/vendor/hypher-git.mjs": "vendor/hypher-git.mjs",
  "scripts/vendor/secretScan.mjs": "vendor/secretScan.mjs",
};

const HOOK_SCRIPT = [
  "#!/bin/sh",
  "# Runs one of Hypher's Cursor hooks. Installed by `hypher init`; removed by `hypher uninstall`.",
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
  files["scripts/hook.sh"] = HOOK_SCRIPT;
  files["hooks/hooks.json"] = renderJson({ version: 1, hooks: { sessionStart: hook("session-start"), sessionEnd: hook("session-end") } });
  // A `hypher` server the person already added to Cursor stays the only one.
  if (!cursorHypherServer(env)) {
    files["mcp.json"] = renderJson({ mcpServers: { hypher: { type: "stdio", command: paths(env).shim, args: ["mcp"] } } });
  }
  return files;
}

/** The `hypher` server in the person's own ~/.cursor/mcp.json, if any. */
export function cursorHypherServer(env = process.env) {
  return readJson(paths(env).cursorMcp, null)?.mcpServers?.hypher ?? null;
}

/**
 * What is at the plugin's path. `skipped-link` is a link out of Cursor's plugin folder, as Hypher's old instructions
 * made: Cursor no longer loads those.
 * @returns {"none" | "folder" | "skipped-link"}
 */
export function cursorPluginState(env = process.env) {
  const dir = paths(env).cursorPlugin;
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return "none";
  if (stat.isDirectory()) return "folder";
  return "skipped-link";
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
  for (const [rel, bytes] of Object.entries(pluginFiles(env))) {
    const file = path.join(dir, rel);
    if (!canInstall(manifest, file, CURSOR_ROLE)) kept.push(file);
    else if (writeTrackedFile(manifest, file, bytes, CURSOR_ROLE) !== "unchanged") changed = true;
  }
  return { status: changed ? (state === "none" ? "installed" : "updated") : "unchanged", kept };
}

/**
 * True when Cursor, not Claude Code, is running a Claude Code hook. Cursor imports the hooks in
 * ~/.claude/settings.json, and names itself in every payload. With the plugin there too, one chat would load the note
 * twice and record Cursor's work as Claude Code's.
 */
export function cursorPluginCovers(payload, env = process.env) {
  if (typeof payload?.cursor_version !== "string") return false;
  return statSync(path.join(paths(env).cursorPlugin, "hooks", "hooks.json"), { throwIfNoEntry: false })?.isFile() ?? false;
}
