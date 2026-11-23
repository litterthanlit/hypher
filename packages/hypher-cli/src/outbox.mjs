/**
 * The outbox: a durable queue of checkpoints waiting to upload. It is not a
 * store. Each item is dropped once Hypher accepts it; a newer checkpoint for
 * the same repository and branch replaces an unsent older one but keeps its
 * queue time, so the five-minute upload rule still fires.
 */
import { mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { paths } from "./env.mjs";
import { readJson, removeFile, sha256, writeJson } from "./fsutil.mjs";
import { HypherUnavailable } from "./api.mjs";

export const FLUSH_AGE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 20;

function dir(env) {
  return paths(env).outboxDir;
}

/** @returns {{ file: string, item: any }[]} oldest first */
export function listOutbox(env = process.env) {
  let names = [];
  try {
    names = readdirSync(dir(env)).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  return names
    .map((name) => ({ file: path.join(dir(env), name), item: readJson(path.join(dir(env), name)) }))
    .filter((entry) => entry.item && typeof entry.item === "object")
    .sort((a, b) => a.item.queuedAt - b.item.queuedAt || a.file.localeCompare(b.file));
}

/**
 * @param {{ kind: "checkpoint", key: string, body: object }} input
 * @param {{ env?: NodeJS.ProcessEnv, now?: number }} [options]
 */
export function enqueue(input, { env = process.env, now = Date.now() } = {}) {
  mkdirSync(dir(env), { recursive: true });
  let queuedAt = now;
  for (const entry of listOutbox(env)) {
    if (entry.item.kind === input.kind && entry.item.key === input.key) {
      queuedAt = Math.min(queuedAt, entry.item.queuedAt);
      removeFile(entry.file);
    }
  }
  const id = `${now}-${randomBytes(4).toString("hex")}`;
  const item = { id, kind: input.kind, key: input.key, body: input.body, queuedAt, attempts: 0, nextAttemptAt: 0 };
  writeJson(path.join(dir(env), `${id}.json`), item, { mode: 0o600 });
  return item;
}

function uploadedFile(env, key) {
  return path.join(paths(env).stateDir, "uploaded", `${sha256(String(key)).slice(0, 20)}.json`);
}

/** The newest checkpoint Hypher accepted for a key, kept so `hypher status` can say it was uploaded. Never throws. */
function rememberUploaded(env, item, now) {
  try {
    const file = uploadedFile(env, item.key);
    const before = readJson(file, null);
    if (typeof before?.body?.capturedAt === "number" && before.body.capturedAt > item.body?.capturedAt) return;
    writeJson(file, { key: item.key, uploadedAt: now, body: item.body }, { mode: 0o600 });
  } catch {
    // Only a convenience for `hypher status`.
  }
}

/**
 * The newest checkpoint on this computer for a repository and branch: waiting in the outbox, or the last one
 * Hypher accepted. `null` when there is none.
 * @returns {{ state: "queued" | "uploaded", body: any, queuedAt?: number, uploadedAt?: number } | null}
 */
export function newestCheckpoint(env, repository, branch) {
  const key = `${String(repository).toLowerCase()}#${branch}`;
  const queued = listOutbox(env)
    .filter((entry) => entry.item.kind === "checkpoint" && entry.item.key === key)
    .map((entry) => ({ state: "queued", body: entry.item.body, queuedAt: entry.item.queuedAt }))
    .sort((a, b) => (b.body?.capturedAt ?? 0) - (a.body?.capturedAt ?? 0))[0];
  const saved = readJson(uploadedFile(env, key), null);
  const uploaded = typeof saved?.body?.capturedAt === "number"
    ? { state: "uploaded", body: saved.body, uploadedAt: saved.uploadedAt }
    : null;
  if (queued && (!uploaded || (queued.body?.capturedAt ?? 0) >= uploaded.body.capturedAt)) return queued;
  return uploaded ?? queued ?? null;
}

export function oldestAgeMs(env = process.env, now = Date.now()) {
  const [oldest] = listOutbox(env);
  return oldest ? now - oldest.item.queuedAt : 0;
}

export function shouldFlush(env = process.env, now = Date.now()) {
  return oldestAgeMs(env, now) >= FLUSH_AGE_MS;
}

function metaFile(env) {
  return path.join(paths(env).stateDir, "outbox-meta.json");
}

function recordDropped(env, now) {
  try {
    const file = metaFile(env);
    const current = readJson(file, null);
    const droppedTotal = (typeof current?.droppedTotal === "number" ? current.droppedTotal : 0) + 1;
    writeJson(file, { droppedTotal, lastDroppedAt: now }, { mode: 0o600 });
  } catch {
    // Only a convenience for `hypher status`.
  }
}

/** Total checkpoints dropped after permanent 4xx or max retries. */
export function outboxDroppedCount(env = process.env) {
  const current = readJson(metaFile(env), null);
  return typeof current?.droppedTotal === "number" ? current.droppedTotal : 0;
}

/** Events an older server may not know, and the event it does know for each. */
const OLDER_EVENTS = { PostToolUseFailure: "PostToolUse", SubagentStop: "Stop" };
/** At most one retry per newer field: `openTasks`, `evidence`, and the event. */
const OLDER_SERVER_FALLBACKS = 3;

/**
 * The checkpoint without the newer fields an older server's refusal names, and nothing else, or null when the
 * refusal names none of them (a real refusal, which the caller handles as before).
 */
export function olderServerBody(body, errorText) {
  const next = { ...body };
  let changed = false;
  if (next.openTasks && /\bopenTasks\b/i.test(errorText)) {
    delete next.openTasks;
    changed = true;
  }
  if (next.evidence && /\bevidence\b/i.test(errorText)) {
    delete next.evidence;
    changed = true;
  }
  if (OLDER_EVENTS[next.event] && /\bevent\b/i.test(errorText)) {
    next.event = OLDER_EVENTS[next.event];
    changed = true;
  }
  return changed ? next : null;
}

/**
 * Upload what is due. Stops at the first network failure; retries back off.
 * @param {{ send: Function }} client
 * @param {{ env?: NodeJS.ProcessEnv, now?: number, force?: boolean }} [options]
 * @returns {Promise<{ sent: number, dropped: number, remaining: number, unavailable: boolean }>}
 */
export async function flushOutbox(client, { env = process.env, now = Date.now(), force = false } = {}) {
  let sent = 0;
  let dropped = 0;
  let unavailable = false;
  const stillSameItem = (file, id) => readJson(file, null)?.id === id;
  for (const { file, item } of listOutbox(env)) {
    if (!force && item.nextAttemptAt > now) continue;
    try {
      let body = item.body;
      let response = await client.send("POST", "/api/cli/checkpoints", { body });
      // An older server refuses newer fields one at a time, by name. Each retry removes only what it named,
      // so a server that takes `evidence` but not `openTasks` still gets the hook-captured checks.
      for (let step = 0; step < OLDER_SERVER_FALLBACKS && response.status === 400; step += 1) {
        const older = olderServerBody(body, String(response.json?.error ?? response.text ?? ""));
        if (!older) break;
        body = older;
        response = await client.send("POST", "/api/cli/checkpoints", { body });
      }
      if (response.ok) {
        rememberUploaded(env, item, now);
        if (stillSameItem(file, item.id)) removeFile(file);
        sent += 1;
        continue;
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 401 && response.status !== 429) {
        // The server will never take this one; keep the queue moving.
        if (stillSameItem(file, item.id)) removeFile(file);
        recordDropped(env, now);
        dropped += 1;
        continue;
      }
      throw new HypherUnavailable(client.base ?? "", `HTTP ${response.status}`);
    } catch (error) {
      if (!(error instanceof HypherUnavailable)) throw error;
      unavailable = true;
      if (stillSameItem(file, item.id)) {
        const attempts = item.attempts + 1;
        if (attempts >= MAX_ATTEMPTS) {
          removeFile(file);
          recordDropped(env, now);
          dropped += 1;
        } else {
          writeJson(file, { ...item, attempts, nextAttemptAt: now + Math.min(30 * 60_000, 15_000 * 2 ** attempts) }, { mode: 0o600 });
        }
      }
      break;
    }
  }
  return { sent, dropped, remaining: listOutbox(env).length, unavailable };
}
