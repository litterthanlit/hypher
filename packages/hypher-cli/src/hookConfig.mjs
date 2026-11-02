/**
 * Hook lists in the shape Claude Code and Codex share:
 * { hooks: { <Event>: [{ matcher?, hooks: [{ type: "command", command, timeout }] }] } }.
 * Hypher's entries carry a tag in their command, so they can be found again,
 * and are appended after the builder's own, so removing them never shifts
 * the position of anything the builder added. An event can have several specs
 * (Claude Code's PostToolUse has one per tool matcher); each is one group.
 */

/** @param {string} tag e.g. "hook claude-code" */
export function hookCommand(shim, tag, event) {
  return `"${shim}" ${tag} ${event}`;
}

export function isTaggedCommand(command, tag) {
  return typeof command === "string" && command.includes(tag) && /hypher/.test(command);
}

function withoutTagged(groups, tag) {
  const kept = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!group || typeof group !== "object" || !Array.isArray(group.hooks)) {
      kept.push(group);
      continue;
    }
    const hooks = group.hooks.filter((hook) => !isTaggedCommand(hook?.command, tag));
    if (hooks.length === group.hooks.length) kept.push(group);
    else if (hooks.length > 0) kept.push({ ...group, hooks });
  }
  return kept;
}

/**
 * @param {Record<string, any>} config the parsed file
 * @param {{ event: string, matcher?: string, timeout: number }[]} specs
 * @param {string} shim absolute path of the `hypher` shim
 * @param {string} tag
 * @param {(shim: string, tag: string, event: string) => string} [build] how a spec becomes a command; the repo kit's differs
 */
export function mergeHooks(config, specs, shim, tag, build = hookCommand) {
  const next = { ...config, hooks: { ...(config.hooks ?? {}) } };
  // Hypher's old groups for an event all go first, so two specs of one event never remove each other.
  for (const event of new Set(specs.map((spec) => spec.event))) {
    next.hooks[event] = withoutTagged(next.hooks[event], tag);
  }
  for (const spec of specs) {
    next.hooks[spec.event].push({
      ...(spec.matcher ? { matcher: spec.matcher } : {}),
      hooks: [{ type: "command", command: build(shim, tag, spec.event), timeout: spec.timeout }],
    });
  }
  return next;
}

export function removeHooks(config, tag) {
  if (!config?.hooks || typeof config.hooks !== "object") return config;
  const hooks = {};
  for (const [event, groups] of Object.entries(config.hooks)) {
    const kept = withoutTagged(groups, tag);
    if (kept.length > 0) hooks[event] = kept;
  }
  const next = { ...config };
  if (Object.keys(hooks).length > 0) next.hooks = hooks;
  else delete next.hooks;
  return next;
}

/** The specs whose hook is in the file: a tagged command in a group of the spec's event (with the spec's matcher, when it has one). */
export function installedSpecs(config, specs, tag) {
  return specs.filter((spec) =>
    (config?.hooks?.[spec.event] ?? []).some((group) =>
      (!spec.matcher || group?.matcher === spec.matcher)
      && (group?.hooks ?? []).some((hook) => isTaggedCommand(hook?.command, tag))));
}

/** The events with at least one spec installed, each once, in the specs' order. */
export function installedEvents(config, specs, tag) {
  return [...new Set(installedSpecs(config, specs, tag).map((spec) => spec.event))];
}

/** Where each tagged hook sits: [event, groupIndex, hookIndex]. Codex keys its trust by this position. */
export function taggedPositions(config, tag) {
  const found = [];
  for (const [event, groups] of Object.entries(config?.hooks ?? {})) {
    (Array.isArray(groups) ? groups : []).forEach((group, groupIndex) => {
      (group?.hooks ?? []).forEach((hook, hookIndex) => {
        if (isTaggedCommand(hook?.command, tag)) found.push([event, groupIndex, hookIndex]);
      });
    });
  }
  return found;
}

export function renderJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}
