/**
 * Claude Code user settings. No Claude Code command adds hooks, so `init`
 * merges them into ~/.claude/settings.json without touching the builder's
 * own entries, and `uninstall` takes out only these.
 */
import { hookCommand as taggedCommand, installedEvents, isTaggedCommand, mergeHooks, removeHooks, renderJson } from "./hookConfig.mjs";

/** Every Hypher hook command carries this, so it can be found again. */
export const HOOK_TAG = "hook claude-code";

export const CLAUDE_HOOKS = [
  { event: "SessionStart", matcher: "startup|resume|clear|compact", timeout: 10 },
  { event: "Stop", timeout: 10 },
  { event: "PreCompact", timeout: 15 },
  { event: "SessionEnd", timeout: 15 },
];

export function hookCommand(shim, event) {
  return taggedCommand(shim, HOOK_TAG, event);
}

export function isHypherHookCommand(command) {
  return isTaggedCommand(command, HOOK_TAG);
}

/**
 * @param {Record<string, any>} settings parsed settings.json
 * @param {string} shim absolute path of the `hypher` shim
 */
export function mergeClaudeHooks(settings, shim) {
  return mergeHooks(settings, CLAUDE_HOOKS, shim, HOOK_TAG);
}

export function removeClaudeHooks(settings) {
  return removeHooks(settings, HOOK_TAG);
}

export function installedHookEvents(settings) {
  return installedEvents(settings, CLAUDE_HOOKS, HOOK_TAG);
}

export const renderSettings = renderJson;

/** Clean edited settings text; null when it is not JSON we can safely rewrite. */
export function cleanSettingsText(text) {
  try {
    return renderSettings(removeClaudeHooks(JSON.parse(text)));
  } catch {
    return null;
  }
}
