/**
 * Claude Code user settings. No Claude Code command adds hooks, so `init`
 * merges them into ~/.claude/settings.json without touching the builder's
 * own entries, and `uninstall` takes out only these.
 */

/** Every Hypher hook command carries this, so it can be found again. */
export const HOOK_TAG = "hook claude-code";

export const CLAUDE_HOOKS = [
  { event: "SessionStart", matcher: "startup|resume|clear|compact", timeout: 10 },
  { event: "Stop", timeout: 10 },
  { event: "PreCompact", timeout: 15 },
  { event: "SessionEnd", timeout: 15 },
];

export function hookCommand(shim, event) {
  return `"${shim}" ${HOOK_TAG} ${event}`;
}

export function isHypherHookCommand(command) {
  return typeof command === "string" && command.includes(HOOK_TAG) && /hypher/.test(command);
}

function withoutHypher(groups) {
  const kept = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!group || typeof group !== "object" || !Array.isArray(group.hooks)) {
      kept.push(group);
      continue;
    }
    const hooks = group.hooks.filter((hook) => !isHypherHookCommand(hook?.command));
    if (hooks.length === group.hooks.length) kept.push(group);
    else if (hooks.length > 0) kept.push({ ...group, hooks });
  }
  return kept;
}

/**
 * @param {Record<string, any>} settings parsed settings.json
 * @param {string} shim absolute path of the `hypher` shim
 */
export function mergeClaudeHooks(settings, shim) {
  const next = { ...settings, hooks: { ...(settings.hooks ?? {}) } };
  for (const spec of CLAUDE_HOOKS) {
    const groups = withoutHypher(next.hooks[spec.event]);
    groups.push({
      ...(spec.matcher ? { matcher: spec.matcher } : {}),
      hooks: [{ type: "command", command: hookCommand(shim, spec.event), timeout: spec.timeout }],
    });
    next.hooks[spec.event] = groups;
  }
  return next;
}

export function removeClaudeHooks(settings) {
  if (!settings?.hooks || typeof settings.hooks !== "object") return settings;
  const hooks = {};
  for (const [event, groups] of Object.entries(settings.hooks)) {
    const kept = withoutHypher(groups);
    if (kept.length > 0) hooks[event] = kept;
  }
  const next = { ...settings };
  if (Object.keys(hooks).length > 0) next.hooks = hooks;
  else delete next.hooks;
  return next;
}

export function installedHookEvents(settings) {
  return CLAUDE_HOOKS.filter((spec) =>
    (settings?.hooks?.[spec.event] ?? []).some((group) =>
      (group?.hooks ?? []).some((hook) => isHypherHookCommand(hook?.command))))
    .map((spec) => spec.event);
}

export function renderSettings(settings) {
  return `${JSON.stringify(settings, null, 2)}\n`;
}

/** Clean edited settings text; null when it is not JSON we can safely rewrite. */
export function cleanSettingsText(text) {
  try {
    return renderSettings(removeClaudeHooks(JSON.parse(text)));
  } catch {
    return null;
  }
}
