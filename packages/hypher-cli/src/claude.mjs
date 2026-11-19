/**
 * Claude Code user settings. No Claude Code command adds hooks, so `init`
 * merges them into ~/.claude/settings.json without touching the builder's
 * own entries, and `uninstall` takes out only these.
 */
import { hookCommand as taggedCommand, installedEvents, installedSpecs, isTaggedCommand, mergeHooks, removeHooks, renderJson } from "./hookConfig.mjs";

/** Every Hypher hook command carries this, so it can be found again. */
export const HOOK_TAG = "hook claude-code";

/**
 * PostToolUse is two entries, one per tool matcher: a file edit (a checkpoint at most every 10 seconds) and a
 * command (at most every 60, bypassed when an allowlisted check command ran so its exit code is recorded).
 * PostToolUseFailure captures failed allowlisted Bash checks (exit code 1..255) without reading stdout, stderr,
 * or raw error text. The 5-second timeout is a ceiling; a throttled call answers in well under a quarter of a
 * second. Codex has no PostToolUse / PostToolUseFailure hook (M4).
 */
export const EDIT_TOOLS_MATCHER = "Edit|Write|MultiEdit|NotebookEdit";
export const TASK_TOOLS_MATCHER = "TodoWrite|TaskCreate|TaskUpdate";
export const CLAUDE_HOOKS = [
  { event: "SessionStart", matcher: "startup|resume|clear|compact", timeout: 10 },
  { event: "Stop", timeout: 10 },
  { event: "PreCompact", timeout: 15 },
  { event: "SessionEnd", timeout: 15 },
  { event: "PostToolUse", matcher: EDIT_TOOLS_MATCHER, timeout: 5 },
  { event: "PostToolUse", matcher: "Bash", timeout: 5 },
  { event: "PostToolUse", matcher: TASK_TOOLS_MATCHER, timeout: 5 },
  { event: "PostToolUseFailure", matcher: "Bash", timeout: 5 },
  { event: "UserPromptSubmit", timeout: 5 },
  { event: "SubagentStop", timeout: 5 },
];

/** A spec's name for a person: its event, and for an event with several entries, its matcher too. */
export function hookLabel(spec) {
  const shared = CLAUDE_HOOKS.filter((other) => other.event === spec.event).length > 1;
  return shared ? `${spec.event} (${spec.matcher})` : spec.event;
}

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

/** The events Hypher has a hook for, each once. */
export function installedHookEvents(settings) {
  return installedEvents(settings, CLAUDE_HOOKS, HOOK_TAG);
}

/** The hooks `init` would add that are not in these settings, by name. Empty when everything is there. */
export function missingHooks(settings) {
  const present = new Set(installedSpecs(settings, CLAUDE_HOOKS, HOOK_TAG));
  return CLAUDE_HOOKS.filter((spec) => !present.has(spec)).map(hookLabel);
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
