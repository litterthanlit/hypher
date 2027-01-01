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

// /clear starts a new ID without telling us its predecessor, and its two hooks run back to back. So every clear
// leaves a note for the next start here: the edits it has not saved and when it was last asked, or that there are
// none. That start takes the note, so no later one can. Never a save or a receipt. Only two clears in the same
// moment can mix up whose edits they were.
const clearFile = (env, snapshot) => switchFile(env, JSON.stringify(["clear", snapshot.root, snapshot.repository, snapshot.branch]));

export function noteClear(env, snapshot, edited, { askedAt, askedTree }, now) {
  writeJson(clearFile(env, snapshot), edited ? { at: now, edited, asked: { askedAt, askedTree } } : null, { mode: 0o600 });
}

export function takeClear(env, snapshot, now) {
  const note = readJson(clearFile(env, snapshot));
  if (!note) return null;
  noteClear(env, snapshot, null, {}, now);
  // Give a slow start the hook timeout.
  return note.edited?.tree && now >= note.at && now - note.at < 120_000 ? note : null;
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

/** This conversation in a folder, or undefined when its app did not say which one it is. */
export function sessionKey(env, root) {
  const [host, id] = localSession(env) ?? [];
  return id && Object.hasOwn(hostIds(env), host) ? localKey(env, root) : undefined;
}

/** A retry keeps its key. Different sessions can send the same words at the same revision. */
export function saveKey(env, request) {
  const session = localSession(env);
  return `seal-${sha256(session ? JSON.stringify([session, request]) : request).slice(0, 40)}`;
}
