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
import { readJson, removeFile, writeJson } from "./fsutil.mjs";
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

export function oldestAgeMs(env = process.env, now = Date.now()) {
  const [oldest] = listOutbox(env);
  return oldest ? now - oldest.item.queuedAt : 0;
}

export function shouldFlush(env = process.env, now = Date.now()) {
  return oldestAgeMs(env, now) >= FLUSH_AGE_MS;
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
  for (const { file, item } of listOutbox(env)) {
    if (!force && item.nextAttemptAt > now) continue;
    try {
      const response = await client.send("POST", "/api/cli/checkpoints", { body: item.body });
      if (response.ok) {
        removeFile(file);
        sent += 1;
        continue;
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 401 && response.status !== 429) {
        // The server will never take this one; keep the queue moving.
        removeFile(file);
        dropped += 1;
        continue;
      }
      throw new HypherUnavailable(client.base ?? "", `HTTP ${response.status}`);
    } catch (error) {
      if (!(error instanceof HypherUnavailable)) throw error;
      unavailable = true;
      const attempts = item.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        removeFile(file);
        dropped += 1;
      } else {
        writeJson(file, { ...item, attempts, nextAttemptAt: now + Math.min(30 * 60_000, 15_000 * 2 ** attempts) }, { mode: 0o600 });
      }
      break;
    }
  }
  return { sent, dropped, remaining: listOutbox(env).length, unavailable };
}
