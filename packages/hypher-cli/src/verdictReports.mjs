/**
 * Best-effort queue for reporting truth-check verdicts back to Hypher on each
 * resume receipt. Keeps counts and flags only — never file names, repository
 * names, or agent text. Separate from the checkpoint outbox so status, doctor,
 * and session start are never affected by verdict reporting.
 */
import { mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, removeFile, sha256, writeJson } from "./fsutil.mjs";

const MAX_QUEUED = 50;
const MAX_ATTEMPTS = 5;
const MAX_AGE_MS = 7 * 24 * 60 * 60_000;

function verdictDir(env) {
  return path.join(paths(env).stateDir, "verdicts");
}

function listQueued(env) {
  let names = [];
  try {
    names = readdirSync(verdictDir(env)).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const dir = verdictDir(env);
  return names
    .map((name) => {
      const entryPath = path.join(dir, name);
      return { entryPath, item: readJson(entryPath, null) };
    })
    .filter((entry) => entry.item && typeof entry.item === "object" && typeof entry.item.receiptId === "string" && entry.item.report)
    .sort((a, b) => (a.item.queuedAt ?? 0) - (b.item.queuedAt ?? 0) || a.entryPath.localeCompare(b.entryPath));
}

/**
 * The report for one verdict: counts and flags, never a file name.
 * @param {Record<string, any> | null | undefined} verdict
 */
export function verdictReport(verdict) {
  if (!verdict || typeof verdict !== "object" || typeof verdict.kind !== "string" || !verdict.kind) {
    return null;
  }
  const report = {
    kind: verdict.kind,
    stop: Boolean(verdict.stop),
  };
  if (typeof verdict.ahead === "number" && Number.isInteger(verdict.ahead) && verdict.ahead >= 0) {
    report.ahead = verdict.ahead;
  }
  if (typeof verdict.behind === "number" && Number.isInteger(verdict.behind) && verdict.behind >= 0) {
    report.behind = verdict.behind;
  }
  if (Array.isArray(verdict.files)) {
    report.filesChanged = verdict.files.length;
  }
  if (verdict.filesUnavailable === true) report.filesUnavailable = true;
  if (verdict.commitMissing === true) report.commitMissing = true;
  if (verdict.shallow === true) report.shallow = true;
  return report;
}

/**
 * Keep a report until it can be sent. Never throws.
 * @param {NodeJS.ProcessEnv} env
 * @param {{ receiptId?: string | null, verdict?: Record<string, any> | null, now?: number }} input
 */
export function queueVerdict(env, { receiptId, verdict, now = Date.now() }) {
  try {
    if (typeof receiptId !== "string" || !receiptId.trim()) return;
    const report = verdictReport(verdict);
    if (!report) return;
    const dir = verdictDir(env);
    mkdirSync(dir, { recursive: true });
    const entryPath = path.join(dir, `${sha256(receiptId).slice(0, 20)}.json`);
    writeJson(entryPath, { receiptId, report, queuedAt: now, attempts: 0 }, { mode: 0o600 });
    const entries = listQueued(env);
    if (entries.length > MAX_QUEUED) {
      for (const stale of entries.slice(0, entries.length - MAX_QUEUED)) {
        removeFile(stale.entryPath);
      }
    }
  } catch {
    // Measurement must never fail a session start.
  }
}

/**
 * Send what is waiting, a few at a time. Never throws, and returns nothing a caller must act on.
 * @param {{ send: Function }} client
 * @param {{ env?: NodeJS.ProcessEnv, now?: number, limit?: number }} [options]
 */
export async function flushVerdicts(client, { env = process.env, now = Date.now(), limit = 5 } = {}) {
  try {
    if (!client || typeof client.send !== "function") return;
    const entries = listQueued(env);
    let sent = 0;
    for (const { entryPath, item } of entries) {
      if (sent >= limit) break;
      if (typeof item.queuedAt === "number" && now - item.queuedAt > MAX_AGE_MS) {
        removeFile(entryPath);
        continue;
      }
      sent += 1;
      try {
        const res = await client.send("POST", "/api/cli/verdicts", {
          body: { receiptId: item.receiptId, verdict: item.report },
        });
        if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 429)) {
          removeFile(entryPath);
          continue;
        }
      } catch {
        // Network error, timeout, or 5xx: fall through to attempt accounting and stop this flush.
      }
      const attempts = (Number.isInteger(item.attempts) ? item.attempts : 0) + 1;
      if (attempts >= MAX_ATTEMPTS || (typeof item.queuedAt === "number" && now - item.queuedAt > MAX_AGE_MS)) {
        removeFile(entryPath);
      } else {
        writeJson(entryPath, { ...item, attempts }, { mode: 0o600 });
      }
      break;
    }
  } catch {
    // Measurement must never fail a hook.
  }
}
