/**
 * Hook-captured evidence (M3b / Plan 013 + D1): allowlist of check commands,
 * secret/credential drop, Claude Code PostToolUse / PostToolUseFailure
 * extraction, and bounded per-session local storage.
 *
 * Privacy invariant: stdout, stderr, and raw error text are NEVER read, stored,
 * or returned. Only the allowlisted, secret-scanned command line, integer exit
 * code, working-tree hash, and timestamp are kept.
 */
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, writeJson } from "./fsutil.mjs";
import { localKey } from "./localSession.mjs";
import { EVIDENCE_MAX_COMMAND, isCheckCommand, parseCheckCommand } from "../vendor/checkCommand.mjs";

export { EVIDENCE_MAX_COMMAND, isCheckCommand, parseCheckCommand };

export const EVIDENCE_MAX_LOCAL = 20;
export const EVIDENCE_MAX_AGE_MS = 7 * 86_400_000;
export const CHECKPOINT_MAX_EVIDENCE = 3;

const TREE_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * Revalidate one checkpoint evidence entry before queuing or sending.
 * Drops unsafe/ambiguous entries outright; never rewrites a command string.
 */
export function isSafeCheckpointEvidence(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  if (typeof entry.command !== "string") return false;
  const trimmed = entry.command.trim();
  if (!trimmed || trimmed !== entry.command || !isCheckCommand(trimmed)) return false;
  if (typeof entry.exitCode !== "number" || !Number.isInteger(entry.exitCode) || entry.exitCode < 0 || entry.exitCode > 255) return false;
  if (typeof entry.tree !== "string" || !TREE_HASH.test(entry.tree)) return false;
  if (entry.capturedBy !== "hook" && entry.capturedBy !== "agent") return false;
  if (typeof entry.capturedAt !== "number" || !Number.isInteger(entry.capturedAt) || entry.capturedAt < 1) return false;
  return true;
}

/**
 * Filter a list of checkpoint evidence items, keeping only explicitly safe entries
 * up to `limit` without mutating or rewriting any command string.
 */
export function filterSafeCheckpointEvidence(items, limit = 8) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const item of items) {
    if (!isSafeCheckpointEvidence(item)) continue;
    out.push({
      command: item.command,
      exitCode: item.exitCode,
      tree: item.tree,
      capturedBy: item.capturedBy,
      capturedAt: item.capturedAt,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Parse an integer exit code (1..255) from a Claude Code PostToolUseFailure `error` string.
 * Never returns or retains the error text itself.
 */
export function parseFailureExitCode(errorText) {
  if (typeof errorText !== "string") return 1;
  const match = /\bexit(?:ed with)?(?: status| code)?[:\s]+(\d{1,3})\b/i.exec(errorText)
    ?? /\bcode\s+(\d{1,3})\b/i.exec(errorText);
  if (!match) return 1;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 255 ? parsed : 1;
}

/**
 * Extract an allowlisted, secret-free Bash check from a Claude Code hook payload.
 * Never reads or returns `stdout`, `stderr`, or raw `error` text.
 *
 * @param {"PostToolUse" | "PostToolUseFailure"} event
 * @param {Record<string, any>} input
 * @returns {{ command: string, exitCode: number } | null}
 */
export function extractBashEvidence(event, input) {
  if (!input || typeof input !== "object") return null;
  if (input.tool_name !== "Bash") return null;
  const rawCommand = input.tool_input?.command;
  if (typeof rawCommand !== "string") return null;
  const command = rawCommand.trim();
  if (!isCheckCommand(command)) return null;

  if (event === "PostToolUse") {
    if (input.tool_response?.interrupted === true) return null;
    return { command, exitCode: 0 };
  }
  if (event === "PostToolUseFailure") {
    if (input.is_interrupt === true) return null;
    return { command, exitCode: parseFailureExitCode(input.error) };
  }
  return null;
}

// ---------------------------------------------------------------- local per-session evidence store

function evidenceFile(env, root) {
  return path.join(paths(env).stateDir, "evidence", `${localKey(env, root)}.json`);
}

function isValidStoredEntry(entry, now) {
  if (!entry || typeof entry !== "object") return false;
  if (typeof entry.command !== "string" || !isCheckCommand(entry.command)) return false;
  if (typeof entry.exitCode !== "number" || !Number.isInteger(entry.exitCode) || entry.exitCode < 0 || entry.exitCode > 255) return false;
  if (typeof entry.tree !== "string" || !TREE_HASH.test(entry.tree)) return false;
  if (typeof entry.capturedAt !== "number" || !Number.isInteger(entry.capturedAt) || entry.capturedAt < 1) return false;
  if (now - entry.capturedAt > EVIDENCE_MAX_AGE_MS) return false;
  if (typeof entry.branch !== "string" || !entry.branch) return false;
  return true;
}

/**
 * Record one hook-captured check in the local per-session buffer (mode 0600, max 20 entries, 7-day TTL).
 * Deduplicates by command on the same branch (newest wins). Never stores command output.
 */
export function recordLocalEvidence(env, root, branch, item, now = Date.now()) {
  if (!root || !branch || !item) return null;
  const command = typeof item.command === "string" ? item.command.trim() : "";
  if (!isCheckCommand(command)) return null;
  if (typeof item.exitCode !== "number" || !Number.isInteger(item.exitCode) || item.exitCode < 0 || item.exitCode > 255) return null;
  if (typeof item.tree !== "string" || !TREE_HASH.test(item.tree)) return null;

  const capturedAt = Number.isInteger(item.capturedAt) && item.capturedAt > 0 ? item.capturedAt : Math.floor(now);
  const entry = { command, exitCode: item.exitCode, tree: item.tree, capturedBy: "hook", capturedAt, branch };
  const file = evidenceFile(env, root);
  const saved = readJson(file, null);
  const existing = Array.isArray(saved?.entries) ? saved.entries.filter((e) => isValidStoredEntry(e, now)) : [];
  const filtered = existing.filter((e) => !(e.branch === branch && e.command === command));
  const next = [entry, ...filtered].slice(0, EVIDENCE_MAX_LOCAL);
  writeJson(file, { version: 1, entries: next }, { mode: 0o600 });
  return { command, exitCode: entry.exitCode, tree: entry.tree, capturedBy: "hook", capturedAt: entry.capturedAt };
}

/**
 * Read newest hook-captured checks for a worktree + branch, newest first, bounded by `limit`.
 */
export function readLocalEvidence(env, root, branch, { now = Date.now(), limit = 8 } = {}) {
  if (!root || !branch) return [];
  const saved = readJson(evidenceFile(env, root), null);
  if (!Array.isArray(saved?.entries)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of saved.entries) {
    if (!isValidStoredEntry(entry, now)) continue;
    if (entry.branch !== branch) continue;
    if (seen.has(entry.command)) continue;
    seen.add(entry.command);
    out.push({
      command: entry.command,
      exitCode: entry.exitCode,
      tree: entry.tree,
      capturedBy: "hook",
      capturedAt: entry.capturedAt,
    });
    if (out.length >= limit) break;
  }
  return out;
}
