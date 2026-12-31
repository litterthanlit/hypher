/**
 * Hook input, a shell command and an MCP call can belong to the same conversation.
 * Scope their private files together without changing process.env or a tool schema.
 * A folder, an agent name or identical Git trees alone never identify a reader.
 */
import { randomUUID } from "node:crypto";
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, sha256, writeJson } from "./fsutil.mjs";

const SESSION = Symbol("local Hypher session");
const valid = (id) => typeof id === "string" && id.trim().length > 0;

const hostIds = (env) => ({
  cursor: env.HYPHER_HOOK_SESSION_ID,
  "claude-code": env.CLAUDE_CODE_SESSION_ID,
  codex: env.CODEX_THREAD_ID,
});

export function localSession(env) {
  if (env[SESSION]) return env[SESSION];
  const ids = Object.entries(hostIds(env)).filter(([, id]) => valid(id));
  // A nested shell can inherit multiple IDs. Keep its own read instead of guessing the parent.
  return ids.length > 1 ? ["shell", JSON.stringify(ids)] : ids[0] ?? null;
}

export function hookEnv(env, agent, id) {
  const own = valid(id) ? id : hostIds(env)[agent];
  if (valid(own)) return { ...env, [SESSION]: [agent, own] };
  return localSession(env) ? { ...env, [SESSION]: [agent, null] } : env;
}

// Claude's long-lived stdio process keeps its launch ID after /clear and interactive /resume.
// A fresh connection records the current marker. An older one must use the current shell instead.
const SWITCH = Symbol("Claude switch marker");
const switchFile = (env, id) => path.join(paths(env).stateDir, "switches", sha256(id) + ".json");

export function noteSessionSwitch(env, id) {
  if (valid(id)) writeJson(switchFile(env, id), randomUUID(), { mode: 0o600 });
}

// /clear starts a new ID without telling us its predecessor. Carry only evidence
// of *unsaved* work for this checkout, never a save, receipt or reminder. If two
// clears overlap the worst outcome should be an extra request to save.
const clearFile = (env, snapshot, kind) => switchFile(env, JSON.stringify([kind, snapshot.root, snapshot.repository, snapshot.branch]));

export function notePendingClear(env, snapshot, base, now) {
  const { tree, commit, move } = base;
  writeJson(clearFile(env, snapshot, "clear"), { at: now, token: randomUUID(), base: { tree, commit, move } }, { mode: 0o600 });
}

export function finishClear(env, snapshot, token) {
  // A later clean clear in the same chain retires only the marker it picked
  // up. A clean session beside it must never discharge another pending edit.
  if (token) writeJson(clearFile(env, snapshot, "finished-clear"), token, { mode: 0o600 });
}

export function pendingClear(env, snapshot, now) {
  const marker = readJson(clearFile(env, snapshot, "clear"));
  // The two hooks run back to back. Give a slow start the hook timeout.
  if (!marker?.base?.tree || now < marker.at || now - marker.at >= 120_000) return null;
  return marker.token === readJson(clearFile(env, snapshot, "finished-clear")) ? null : marker;
}

export function bridgeEnv(connection, host, meta) {
  // A nested tool can inherit its parent's environment. Only use IDs from its own host.
  const env = connection.env;
  const id = host === "codex" && valid(meta?.threadId) ? meta.threadId : hostIds(env)[host];
  if (host === "claude-code" && valid(id)) {
    const marker = readJson(switchFile(env, id), "");
    connection[SWITCH] ??= marker;
    if (marker !== connection[SWITCH]) return null;
  }
  if (valid(id)) return hookEnv(env, host, id);
  connection[SESSION] ??= ["bridge", randomUUID()];
  return { ...env, [SESSION]: connection[SESSION] };
}

/** The Cursor plugin uses this same file name for an accepted save in its chat. */
export function localKey(env, root) {
  const session = localSession(env);
  return sha256(session ? JSON.stringify([root, ...session]) : String(root)).slice(0, 20);
}

/** A retry keeps its key. Different sessions can send the same words at the same revision. */
export function saveKey(env, request) {
  const session = localSession(env);
  return `seal-${sha256(session ? JSON.stringify([session, request]) : request).slice(0, 40)}`;
}
