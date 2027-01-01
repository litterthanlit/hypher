/**
 * The outbox: a durable queue of checkpoints waiting to upload. It is not a
 * store. Each item is dropped once Hypher accepts it; a newer checkpoint for
 * the same repository, branch, checkout and session replaces an unsent older one but
 * keeps its queue time, so the five-minute upload rule still fires.
 */
import { mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { paths } from "./env.mjs";
import { localKey, localSession } from "./localSession.mjs";
import { filterSafeCheckpointEvidence } from "./evidence.mjs";
import { readJson, removeFile, sha256, writeJson } from "./fsutil.mjs";
import { HypherUnavailable } from "./api.mjs";

export const FLUSH_AGE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 20;
const MAX_BACKOFF_MS = 30 * 60_000;

/**
 * Revalidate checkpoint evidence before queuing or sending so previously queued
 * unsafe or ambiguous entries are dropped outright (never rewritten).
 */
function sanitizeCheckpointBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || body.evidence === undefined) return body;
  const safe = filterSafeCheckpointEvidence(body.evidence, 8);
  const { evidence: _old, ...rest } = body;
  return safe.length > 0 ? { ...rest, evidence: safe } : rest;
}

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
    // A damaged file is left alone: counted, it would stop the whole queue from ever looking old enough to send.
    .filter((entry) => entry.item && typeof entry.item === "object" && Number.isFinite(entry.item.queuedAt))
    .sort((a, b) => a.item.queuedAt - b.item.queuedAt || a.file.localeCompare(b.file));
}

/**
 * `root` is the local copy the item is about. It stays on this computer: only `body` is sent.
 * @param {{ kind: "checkpoint", key: string, body: object, root?: string }} input
 * @param {{ env?: NodeJS.ProcessEnv, now?: number }} [options]
 */
export function enqueue(input, { env = process.env, now = Date.now() } = {}) {
  mkdirSync(dir(env), { recursive: true });
  const owner = localSession(env) ? localKey(env, input.root) : undefined;
  let queuedAt = now;
  for (const entry of listOutbox(env)) {
    if (entry.item.kind === input.kind && entry.item.key === input.key && entry.item.root === input.root && entry.item.owner === owner) {
      queuedAt = Math.min(queuedAt, entry.item.queuedAt);
      removeFile(entry.file);
    }
  }
  const id = `${now}-${randomBytes(4).toString("hex")}`;
  const body = input.kind === "checkpoint" ? sanitizeCheckpointBody(input.body) : input.body;
  const item = { id, kind: input.kind, key: input.key, root: input.root, owner, body, queuedAt, attempts: 0, nextAttemptAt: 0 };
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

/**
 * A save covers what was captured before it in the same local session. Sent afterwards, such a checkpoint would read as
 * unsaved work. One from another copy, or from a CLI that did not say which, may be about work this save does not hold.
 */
export function dropCheckpoints(env, { repository, branch, root }, savedAt) {
  const owner = localSession(env) ? localKey(env, root) : undefined;
  const key = `${String(repository).toLowerCase()}#${branch}`;
  for (const { file, item } of listOutbox(env)) {
    if (item.kind === "checkpoint" && item.key === key && item.root === root && item.owner === owner && item.body?.capturedAt <= savedAt) removeFile(file);
  }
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

/**
 * Upload what is due. Stops at the first network failure; retries back off.
 * @param {{ send: Function }} client
 * `repository` sends only that repository's.
 * @param {{ env?: NodeJS.ProcessEnv, now?: number, force?: boolean, repository?: string }} [options]
 * @returns {Promise<{ sent: number, dropped: number, remaining: number, unavailable: boolean }>}
 */
export async function flushOutbox(client, { env = process.env, now = Date.now(), force = false, repository } = {}) {
  let sent = 0;
  let dropped = 0;
  let unavailable = false;
  const stillSameItem = (file, id) => readJson(file, null)?.id === id;
  for (const { file, item } of listOutbox(env)) {
    if (repository && !String(item.key).startsWith(`${repository.toLowerCase()}#`)) continue;
    // A wait longer than the longest one was set by a clock that has since moved back.
    if (!force && item.nextAttemptAt > now && item.nextAttemptAt - now <= MAX_BACKOFF_MS) continue;
    let refusedKey = false;
    const safeBody = item.kind === "checkpoint" ? sanitizeCheckpointBody(item.body) : item.body;
    const safeItem = safeBody === item.body ? item : { ...item, body: safeBody };
    try {
      let sentBody = safeBody;
      let response = await client.send("POST", "/api/cli/checkpoints", { body: sentBody });
      if (response.status === 400 && (sentBody?.evidence || sentBody?.event === "PostToolUseFailure")) {
        const errText = String(response.json?.error ?? response.text ?? "");
        const rejectsNewField = (sentBody?.evidence && /\bevidence\b/i.test(errText))
          || (sentBody?.event === "PostToolUseFailure" && /\bevent\b/i.test(errText));
        if (rejectsNewField) {
          const { evidence: _evidence, ...rest } = sentBody;
          sentBody = {
            ...rest,
            ...(rest.event === "PostToolUseFailure" ? { event: "PostToolUse" } : {}),
          };
          response = await client.send("POST", "/api/cli/checkpoints", { body: sentBody });
        }
      }
      if (response.ok) {
        rememberUploaded(env, { ...safeItem, body: sentBody }, now);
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
      // The checkpoint is fine and the key or the pace is not, so this does not count towards giving up on it.
      refusedKey = true;
      throw new HypherUnavailable(client.base ?? "", `HTTP ${response.status}`);
    } catch (error) {
      if (!(error instanceof HypherUnavailable)) throw error;
      unavailable = true;
      if (stillSameItem(file, item.id)) {
        const attempts = refusedKey ? Math.min(item.attempts + 1, MAX_ATTEMPTS - 1) : item.attempts + 1;
        if (attempts >= MAX_ATTEMPTS) {
          removeFile(file);
          recordDropped(env, now);
          dropped += 1;
        } else {
          writeJson(file, { ...safeItem, attempts, nextAttemptAt: now + Math.min(MAX_BACKOFF_MS, 15_000 * 2 ** attempts) }, { mode: 0o600 });
        }
      }
      break;
    }
  }
  return { sent, dropped, remaining: listOutbox(env).length, unavailable };
}
