/**
 * Hook-captured evidence (M3b / Plan 013 + D1): allowlist of check commands,
 * secret/credential drop, Claude Code PostToolUse / PostToolUseFailure
 * extraction, and bounded per-worktree local storage.
 *
 * Privacy invariant: stdout, stderr, and raw error text are NEVER read, stored,
 * or returned. Only the allowlisted, secret-scanned command line, integer exit
 * code, working-tree hash, and timestamp are kept.
 */
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, sha256, writeJson } from "./fsutil.mjs";
import { findSecret } from "./secrets.mjs";

export const EVIDENCE_MAX_LOCAL = 20;
export const EVIDENCE_MAX_AGE_MS = 7 * 86_400_000;
export const EVIDENCE_MAX_COMMAND = 300;
export const CHECKPOINT_MAX_EVIDENCE = 3;

const TREE_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Reject shell metacharacters that can hide arbitrary pipelines, redirections, subshells, or command substitution. */
const UNSAFE_SHELL = /[`$|;<>()\r\n\u2028\u2029\0]/;

/** Reject inline credentials even if a value is too short for a general token regex. */
const INLINE_CREDENTIAL = /(?:^|\s)--?(?:token|password|passwd|secret|api[-_]?key|auth|bearer)(?:=|\s|$)|\bAuthorization\s*:|\b(?:TOKEN|PASSWORD|PASSWD|SECRET|API_KEY|PRIVATE_KEY|ACCESS_KEY|AUTH_TOKEN|COOKIE)\s*=/i;

/** Leading KEY=value env assignment (unquoted simple value). */
const LEADING_ENV = /^([A-Za-z_][A-Za-z0-9_]*)=([^\s"'`]+)\s+(.*)$/;
const SECRET_ENV_KEY = /(?:TOKEN|SECRET|PASS|KEY|AUTH|CREDENTIAL|COOKIE|PRIVATE)/i;

/** Script names allowed after `npm run`, `pnpm run`, `yarn`, `bun run`, or `make`. */
const CHECK_SCRIPT = /^(?:test|tests|lint|typecheck|type-check|types|check|checks|build|verify|ci|e2e|spec|unit|integration|format:check|fmt:check|baton|vet|clippy|doctest)(?:[:._-][a-z0-9:._-]+)?$/i;

const DIRECT_RUNNERS = new Set([
  "vitest",
  "jest",
  "mocha",
  "ava",
  "tap",
  "tsc",
  "eslint",
  "biome",
  "oxlint",
  "ruff",
  "mypy",
  "pyright",
  "flake8",
  "pylint",
  "pytest",
  "phpunit",
  "rspec",
  "rubocop",
  "golangci-lint",
  "shellcheck",
  "hadolint",
  "svelte-check",
]);

const EXEC_WRAPPERS = new Set(["npx", "pnpx", "bunx"]);
const PKG_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const CARGO_VERBS = new Set(["test", "check", "clippy", "build", "doc"]);
const GO_VERBS = new Set(["test", "vet", "build"]);
const GRADLE_VERBS = new Set(["test", "check", "build", "verify", "lint"]);
const MAVEN_VERBS = new Set(["test", "verify", "check", "compile"]);
const MIX_VERBS = new Set(["test", "compile", "credo", "dialyzer"]);
const DOTNET_VERBS = new Set(["test", "build"]);

/** Normalize whitespace and strip safe leading env assignments; returns null if secret or unsafe. */
function stripLeadingEnv(segment) {
  let rest = segment.trim();
  while (true) {
    const match = LEADING_ENV.exec(rest);
    if (!match) break;
    const [, key, , tail] = match;
    if (SECRET_ENV_KEY.test(key)) return null;
    rest = tail.trim();
  }
  return rest;
}

/** True when a single shell segment (no `&&`) is a recognized check/build/lint/test verb. */
function isCheckSegment(rawSegment) {
  const segment = stripLeadingEnv(rawSegment);
  if (!segment) return false;
  const tokens = segment.split(/\s+/);
  const head = tokens[0];
  const base = path.basename(head);

  // Explicit `cd <dir>` prefix segments are handled in `isCheckCommand`; not a check on their own.
  if (DIRECT_RUNNERS.has(base)) return true;

  if (EXEC_WRAPPERS.has(base)) {
    let idx = 1;
    // Allow `--prefix <dir>` / `--yes` / `-y` / `--no-install`
    while (idx < tokens.length && tokens[idx].startsWith("-")) {
      if (tokens[idx] === "--prefix" || tokens[idx] === "-C") idx += 2;
      else idx += 1;
    }
    const tool = tokens[idx];
    if (!tool) return false;
    if (DIRECT_RUNNERS.has(path.basename(tool))) return true;
    if (tool === "prettier" && tokens.includes("--check")) return true;
    if (tool === "playwright" && tokens[idx + 1] === "test") return true;
    if (tool === "cypress" && tokens[idx + 1] === "run") return true;
    if (tool === "astro" && tokens[idx + 1] === "check") return true;
    if (tool === "next" && (tokens[idx + 1] === "lint" || tokens[idx + 1] === "build")) return true;
    return false;
  }

  if (PKG_MANAGERS.has(base)) {
    let idx = 1;
    while (idx < tokens.length && tokens[idx].startsWith("-")) {
      if (tokens[idx] === "--prefix" || tokens[idx] === "-C" || tokens[idx] === "--filter" || tokens[idx] === "--cwd" || tokens[idx] === "-w") idx += 2;
      else idx += 1;
    }
    const sub = tokens[idx];
    if (!sub) return false;
    if (sub === "test" || sub === "t" || sub === "ci") return true;
    if (sub === "run" || sub === "run-script") {
      const script = tokens[idx + 1];
      return Boolean(script && CHECK_SCRIPT.test(script));
    }
    if ((base === "pnpm" || base === "yarn" || base === "bun") && CHECK_SCRIPT.test(sub)) return true;
    return false;
  }

  if (base === "node") {
    return tokens.includes("--test");
  }

  if (base === "python" || base === "python3" || base === "uv") {
    const start = base === "uv" && tokens[1] === "run" ? 2 : 1;
    if (tokens[start] === "-m") {
      return ["pytest", "unittest", "mypy", "ruff", "flake8", "pylint", "pyright"].includes(tokens[start + 1]);
    }
    return Boolean(tokens[start] && DIRECT_RUNNERS.has(path.basename(tokens[start])));
  }

  if (base === "cargo") return Boolean(tokens[1] && CARGO_VERBS.has(tokens[1]));
  if (base === "go") return Boolean(tokens[1] && GO_VERBS.has(tokens[1]));
  if (base === "make") return Boolean(tokens[1] && CHECK_SCRIPT.test(tokens[1]));
  if (base === "gradle" || base === "gradlew") return tokens.slice(1).some((tok) => GRADLE_VERBS.has(tok));
  if (base === "mvn" || base === "mvnw") return tokens.slice(1).some((tok) => MAVEN_VERBS.has(tok));
  if (base === "mix") return Boolean(tokens[1] && MIX_VERBS.has(tokens[1]));
  if (base === "dotnet") return Boolean(tokens[1] && DOTNET_VERBS.has(tokens[1]));
  if (base === "bundle" && tokens[1] === "exec") {
    const tool = tokens[2];
    return tool === "rspec" || tool === "rubocop" || (tool === "rake" && Boolean(tokens[3] && CHECK_SCRIPT.test(tokens[3])));
  }

  return false;
}

/** True when a segment is a harmless `cd <path>` prefix before a check command. */
function isCdPrefix(segment) {
  const parts = segment.trim().split(/\s+/);
  return parts.length === 2 && parts[0] === "cd" && !parts[1].startsWith("-");
}

/**
 * True when `command` is a clean, single-line, secret-free allowlisted check command.
 * Refuses arbitrary shell scripts, pipes, redirections, command substitution, and secrets.
 */
export function isCheckCommand(raw) {
  if (typeof raw !== "string") return false;
  const cmd = raw.trim();
  if (!cmd || cmd.length > EVIDENCE_MAX_COMMAND) return false;
  if (UNSAFE_SHELL.test(cmd)) return false;
  if (findSecret(cmd) || INLINE_CREDENTIAL.test(cmd)) return false;

  const segments = cmd.split("&&").map((part) => part.trim());
  if (segments.some((part) => !part)) return false;
  let hasCheck = false;
  for (const segment of segments) {
    if (isCheckSegment(segment)) {
      hasCheck = true;
      continue;
    }
    if (isCdPrefix(segment) && !hasCheck) continue;
    return false;
  }
  return hasCheck;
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

// ---------------------------------------------------------------- local per-worktree evidence store

function evidenceFile(env, root) {
  return path.join(paths(env).stateDir, "evidence", `${sha256(String(root)).slice(0, 20)}.json`);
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
 * Record one hook-captured check in the local per-worktree buffer (mode 0600, max 20 entries, 7-day TTL).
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
