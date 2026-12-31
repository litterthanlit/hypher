/**
 * The repo kit (M3 slice 5): what `hypher init --repo` writes into a repository so a Claude Code cloud session runs
 * Hypher's hooks. A cloud session runs the repository's `.claude/settings.json` hooks, not the user's, and a fresh
 * container has no `hypher`, so the kit is three files a person commits:
 *
 * - `.claude/settings.json`: Hypher's hooks (the same events as the laptop's), each running `hypher.sh <Event>`,
 *   merged into whatever is there. They are found again by the script's path in their command.
 * - `.claude/hooks/hypher.sh`: does nothing outside a cloud session, installs the exact CLI version that wrote it when
 *   `hypher` is missing or reports any other version (`hypher --version`, compared exactly), says which variable to add when the key is missing, else runs `hypher hook claude-code`.
 * - `AGENTS.md`: the marked block `init` writes today.
 *
 * `init --repo` never commits or pushes, and never writes `.mcp.json`: a project-level `hypher` entry overrides the
 * user's own, and a container has no browser for the sign-in. What was there before is kept in the repository's git
 * directory (never committed), so `uninstall --repo` can give a file back byte for byte; without that record (a fresh
 * clone) it removes only Hypher's entries and deletes nothing it cannot prove it created.
 */
import { chmodSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { removeBlock } from "./agentsBlock.mjs";
import { CLAUDE_HOOKS } from "./claude.mjs";
import { installedEvents, installedSpecs, mergeHooks, removeHooks } from "./hookConfig.mjs";
import { readBytes, readJson, removeFile, sha256, writeAtomic, writeJson } from "./fsutil.mjs";
import { undoTrackedFile, writeTrackedFile } from "./manifest.mjs";
import { addRepositoryBlock } from "./repoBlock.mjs";
import { git } from "../vendor/hypher-git.mjs";

export const KIT_SCRIPT = ".claude/hooks/hypher.sh";
export const KIT_SETTINGS = ".claude/settings.json";
export const KIT_AGENTS = "AGENTS.md";
/** What marks a hook command as Hypher's: the script it runs. */
export const KIT_TAG = KIT_SCRIPT;
const SCRIPT_MARKER = "`hypher init --repo`";
/** SessionStart may install the CLI on a first run; the other hooks keep slice 3's timeouts. */
export const KIT_SESSION_START_TIMEOUT = 120;

export const REPO_HOOKS = CLAUDE_HOOKS.map((spec) => (spec.event === "SessionStart" ? { ...spec, timeout: KIT_SESSION_START_TIMEOUT } : spec));

/** The command a settings entry runs. CLAUDE_PROJECT_DIR is the repository root; `.` covers a version that does not set it. */
export function kitCommand(_shim, _tag, event) {
  return `"\${CLAUDE_PROJECT_DIR:-.}/${KIT_SCRIPT}" ${event}`;
}

const VERSION_SHAPE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;
const PACKAGE = "@litterthanlit/hypher-cli";

/** The script, pinned to one exact version. Never "latest": this file runs on every clone. */
export function kitScript(version) {
  if (!VERSION_SHAPE.test(String(version))) throw new Error(`not an exact version: ${version}`);
  const pinned = `${PACKAGE}@${version}`;
  return [
    "#!/bin/sh",
    `# Hypher project memory for Claude Code cloud sessions. Written by ${SCRIPT_MARKER}; removed by \`hypher uninstall --repo\`.`,
    "# It does nothing outside a cloud session, so a laptop with Hypher's user-level hooks never fires twice.",
    '[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0',
    'if [ -z "$HYPHER_API_KEY" ]; then',
    '  [ "$1" = "SessionStart" ] && echo "Hypher: add HYPHER_API_KEY (a Hypher API key) to this cloud environment to turn on project memory. Nothing is sent without it."',
    "  exit 0",
    "fi",
    `want="${version}"`,
    'if [ "$(hypher --version 2>/dev/null </dev/null)" != "$want" ]; then',
    "  # Missing, or an older install in a reused container. The exact version that wrote this file: a floating tag would run new code on every clone.",
    `  npm install -g --silent --no-audit --no-fund ${pinned} </dev/null >/dev/null 2>&1`,
    '  if [ "$(hypher --version 2>/dev/null </dev/null)" != "$want" ]; then',
    `    [ "$1" = "SessionStart" ] && echo "Hypher: could not install ${pinned} (npm install failed); starting without Hypher."`,
    "    exit 0",
    "  fi",
    "fi",
    'exec hypher hook claude-code "$1"',
    "",
  ].join("\n");
}

/** The version a script pins, or null when it is not Hypher's script. */
export function kitPinnedVersion(text) {
  return String(text ?? "").match(/npm install [^\n]*@litterthanlit\/hypher-cli@([0-9A-Za-z.+-]+)/)?.[1] ?? null;
}

// ---------------------------------------------------------------- settings.json

export function mergeRepoHooks(settings) {
  return mergeHooks(settings, REPO_HOOKS, "", KIT_TAG, kitCommand);
}

export function removeRepoHooks(settings) {
  return removeHooks(settings, KIT_TAG);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** True when every hook is there with exactly the command and timeout `init --repo` writes: nothing to change. */
export function repoHooksCurrent(settings) {
  return REPO_HOOKS.every((spec) =>
    (settings?.hooks?.[spec.event] ?? []).some((group) =>
      (group?.matcher ?? undefined) === (spec.matcher ?? undefined)
      && (group?.hooks ?? []).some((hook) => hook?.type === "command" && hook.command === kitCommand("", KIT_TAG, spec.event) && hook.timeout === spec.timeout)));
}

/** The events with a Hypher repo hook, each once. */
export function installedRepoEvents(settings) {
  return installedEvents(settings, REPO_HOOKS, KIT_TAG);
}

/** The hooks the kit needs that are not in these settings, by event (and matcher for an event with two). */
export function missingRepoHooks(settings) {
  const present = new Set(installedSpecs(settings, REPO_HOOKS, KIT_TAG));
  return REPO_HOOKS.filter((spec) => !present.has(spec)).map((spec) => (REPO_HOOKS.filter((other) => other.event === spec.event).length > 1 ? `${spec.event} (${spec.matcher})` : spec.event));
}

/** The indentation a JSON file uses, so a merge does not reformat the builder's file. */
export function detectIndent(text) {
  const match = String(text ?? "").match(/^([ \t]+)\S/m);
  return match ? match[1] : "  ";
}

/** Render settings the way the original was written: its indentation, and whether it ended with a newline. */
export function renderRepoSettings(value, original) {
  const endsWithNewline = original === undefined || original === null || original === "" || /\n$/.test(original);
  return `${JSON.stringify(value, null, detectIndent(original))}${endsWithNewline ? "\n" : ""}`;
}

/**
 * Settings text without Hypher's repo hooks, keeping everything else and its formatting. `""` when nothing else is
 * left and `created` says Hypher made the file (so it can be deleted); `null` when the text is not JSON we can
 * rewrite.
 */
export function cleanRepoSettingsText(text, { created = false } = {}) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const cleaned = removeRepoHooks(parsed);
  // Nothing of Hypher's in it: the text is not ours to reformat.
  if (JSON.stringify(cleaned) === JSON.stringify(parsed)) return text;
  if (Object.keys(cleaned).length === 0) return created ? "" : "{}\n";
  return renderRepoSettings(cleaned, text);
}

// ---------------------------------------------------------------- the record of what was there

/** Where the original bytes are kept: the repository's git directory, never committed or pushed. */
export function kitRecordFile(root) {
  const common = git(root, ["rev-parse", "--git-common-dir"]);
  return common ? path.resolve(root, common, "hypher-repo-kit.json") : null;
}

function readRecord(file) {
  const record = file ? readJson(file, null) : null;
  return record && Array.isArray(record.entries) ? record : { version: 1, entries: [] };
}

function saveRecord(file, record) {
  if (!file) return;
  if (record.entries.length > 0) writeJson(file, record, { mode: 0o600 });
  else removeFile(file);
}

// ---------------------------------------------------------------- install, uninstall, inspect

/**
 * Write the kit into the repository at `root`. Never commits, never pushes.
 * @param {string} root
 * @param {string} version the exact CLI version the script pins
 * @returns {{ ok: true, changes: [string, string][], files: string[] } | { ok: false, error: string }}
 */
export function installRepoKit(root, version) {
  const recordFile = kitRecordFile(root);
  const record = readRecord(recordFile);
  const changes = [];

  const settingsFile = path.join(root, KIT_SETTINGS);
  const original = readBytes(settingsFile)?.toString("utf8");
  let settings = {};
  if (original !== undefined && original.trim() !== "") {
    try {
      settings = JSON.parse(original);
    } catch {
      return { ok: false, error: `${KIT_SETTINGS} is not valid JSON, so Hypher left it alone. Fix it, then run \`hypher init --repo\` again.` };
    }
    if (!isPlainObject(settings)) return { ok: false, error: `${KIT_SETTINGS} is not a JSON object, so Hypher left it alone.` };
  }
  if (!repoHooksCurrent(settings)) {
    const change = writeTrackedFile(record, settingsFile, renderRepoSettings(mergeRepoHooks(settings), original), "repo-claude-settings");
    if (change !== "unchanged") changes.push([KIT_SETTINGS, `+ hooks ${installedRepoEvents(mergeRepoHooks(settings)).join(", ")}, each running ${KIT_SCRIPT}`]);
  }

  const scriptFile = path.join(root, KIT_SCRIPT);
  const script = writeTrackedFile(record, scriptFile, kitScript(version), "repo-script");
  try {
    chmodSync(scriptFile, 0o755);
  } catch {
    // Not fatal; doctor says when the script is not executable.
  }
  if (script !== "unchanged") changes.push([KIT_SCRIPT, `${script === "added" ? "+" : "updated:"} ${PACKAGE}@${version} pinned, runs only in a cloud session`]);

  const block = addRepositoryBlock(record, root);
  if (block.change !== "unchanged" && block.change !== "skipped") changes.push([KIT_AGENTS, "+ Hypher block (resume first, save at the end)"]);
  for (const item of block.claudeImports ?? []) {
    if (item.change !== "unchanged" && item.change !== "skipped") {
      changes.push([item.rel, "+ @AGENTS.md import so Claude loads Hypher's block"]);
    }
  }

  saveRecord(recordFile, record);
  const claudeFiles = (block.claudeImports ?? [])
    .filter((item) => item.change !== "skipped" && existsSync(item.file))
    .map((item) => item.rel);
  const files = [KIT_SETTINGS, KIT_SCRIPT, ...(existsSync(path.join(root, KIT_AGENTS)) ? [KIT_AGENTS] : []), ...claudeFiles];
  return { ok: true, changes, files, agents: block.change };
}

/**
 * Take the kit out. A file Hypher recorded, and nobody changed since, goes back byte for byte (or is deleted if Hypher
 * created it). A file changed since keeps those changes and loses only Hypher's entries. With no record, only
 * Hypher's entries come out and no file is deleted.
 * @returns {string[]} what was done, one line each
 */
export function uninstallRepoKit(root) {
  const recordFile = kitRecordFile(root);
  const record = readRecord(recordFile);
  const undone = [];
  // The reverse of the install order, so a folder is empty by the time its last file is gone.
  const targets = [
    ["CLAUDE.md", () => removeBlock],
    [".claude/CLAUDE.md", () => removeBlock],
    [KIT_AGENTS, () => removeBlock],
    // Edited since, and not Hypher's to delete if it was there before: leave it.
    [KIT_SCRIPT, (entry) => (text) => (entry?.originalBase64 === null && text.includes(SCRIPT_MARKER) ? "" : null)],
    [KIT_SETTINGS, (entry) => (text) => cleanRepoSettingsText(text, { created: entry?.originalBase64 === null })],
  ];
  for (const [rel, cleaner] of targets) {
    const file = path.join(root, rel);
    const entry = record.entries.find((item) => item.kind === "file" && item.path === file);
    const current = readBytes(file)?.toString("utf8");
    if (entry) {
      const result = undoTrackedFile(entry, cleaner(entry));
      record.entries = record.entries.filter((item) => item !== entry);
      undone.push(`${rel}: ${result === "cleaned" ? "kept your edits, removed Hypher's entries" : result}`);
    } else if (current !== undefined) {
      // Not recorded here (a fresh clone): take out Hypher's entries, delete nothing.
      if (rel === KIT_SCRIPT) {
        if (current.includes(SCRIPT_MARKER)) {
          removeFile(file);
          undone.push(`${rel}: removed`);
        }
        continue;
      }
      const cleaned = cleaner(null)(current);
      if (cleaned !== null && cleaned !== current) {
        writeAtomic(file, cleaned);
        undone.push(`${rel}: removed Hypher's entries`);
      }
    }
  }
  saveRecord(recordFile, record);
  return undone;
}

/**
 * True when the kit's script is known to hold only what Hypher wrote: the bytes recorded here, or this version's own
 * text for the pin. In a clone with no record, an older script can't be told from an edited one, so the answer is no.
 */
export function kitScriptUntouched(root) {
  const file = path.join(root, KIT_SCRIPT);
  const script = readBytes(file);
  if (!script) return false;
  const entry = readRecord(kitRecordFile(root)).entries.find((item) => item.kind === "file" && item.path === file);
  if (entry && !entry.editedSinceInstall && sha256(script) === entry.afterSha256) return true;
  const text = script.toString("utf8");
  return text === kitScript(kitPinnedVersion(text));
}

/**
 * What a repository has of the kit, for `hypher doctor`.
 * @returns {{ state: "none" | "present" | "partial", version: string | null, events: string[], problems: string[] }}
 */
export function inspectRepoKit(root) {
  const scriptFile = path.join(root, KIT_SCRIPT);
  const script = readBytes(scriptFile)?.toString("utf8");
  const settings = readJson(path.join(root, KIT_SETTINGS), {}) ?? {};
  const events = installedRepoEvents(settings);
  if (script === undefined && events.length === 0) return { state: "none", version: null, events, problems: [] };
  const problems = [];
  if (script === undefined) problems.push(`${KIT_SCRIPT} is missing`);
  else {
    if (!script.includes(SCRIPT_MARKER)) problems.push(`${KIT_SCRIPT} is not Hypher's script`);
    try {
      if ((statSync(scriptFile).mode & 0o111) === 0) problems.push(`${KIT_SCRIPT} is not executable (run chmod +x, then commit it)`);
    } catch {
      // Gone between the read and the stat.
    }
  }
  const missing = missingRepoHooks(settings);
  if (missing.length) problems.push(`hooks missing in ${KIT_SETTINGS}: ${missing.join(", ")}`);
  return { state: problems.length ? "partial" : "present", version: script === undefined ? null : kitPinnedVersion(script), events, problems };
}
