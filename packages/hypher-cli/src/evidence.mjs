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

/**
 * Reject shell metacharacters, quotes, backslashes, wildcards, braces, and control chars.
 * Single `&` (backgrounding) is rejected separately so only exact `&&` joins parsed steps.
 */
const UNSAFE_SHELL = /[`$|;<>()\\"'~*?!{}\[\]\r\n\t\u2028\u2029\0]/;
const UNSAFE_AMPERSAND = /(^|[^&])&(?!&)|&&&/;

/** Reject inline credentials even if a value is too short for a general token regex. */
const INLINE_CREDENTIAL = /(?:^|\s)--?(?:token|password|passwd|secret|api[-_]?key|auth|bearer)(?:=|\s|$)|\bAuthorization\s*:|\b(?:TOKEN|PASSWORD|PASSWD|SECRET|API_KEY|PRIVATE_KEY|ACCESS_KEY|AUTH_TOKEN|COOKIE)\s*=/i;

/** Leading KEY=value env assignment (unquoted simple value). */
const LEADING_ENV = /^([A-Za-z_][A-Za-z0-9_]*)=([^\s"'`]+)\s+(.*)$/;
const SECRET_ENV_KEY = /(?:TOKEN|SECRET|PASS|KEY|AUTH|CREDENTIAL|COOKIE|PRIVATE)/i;
const DANGEROUS_ENV_KEY = /^(?:PATH|IFS|ENV|BASH_ENV|ZDOTDIR|LD_.*|DYLD_.*|NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONSTARTUP|RUBYOPT|PERL5OPT|PERL5LIB|JAVA_TOOL_OPTIONS|GRADLE_OPTS|MAVEN_OPTS|NPM_CONFIG_.*|npm_config_.*|HOME|SHELL)$/i;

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
const SAFE_EXEC_FLAGS = new Set(["--no-install", "--no", "--yes", "-y", "--quiet", "-q", "--silent"]);
const PKG_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const SAFE_PKG_VALUE_FLAGS = new Set(["--prefix", "-C", "--filter", "--cwd", "-w", "--workspace"]);
const SAFE_PKG_BOOL_FLAGS = new Set(["--silent", "-s", "--quiet", "-q", "--if-present"]);
const DANGEROUS_NODE_FLAG = /^(?:-e|--eval|-p|--print|-r|--require|--import|--loader|--experimental-loader|--env-file|--env-file-if-exists|--run|--input-type|-c|--check)(?:=|$)/;
const CARGO_VERBS = new Set(["test", "check", "clippy", "build", "doc"]);
const GO_VERBS = new Set(["test", "vet", "build"]);
const GRADLE_VERBS = new Set(["test", "check", "build", "verify", "lint"]);
const MAVEN_VERBS = new Set(["test", "verify", "check", "compile"]);
const MIX_VERBS = new Set(["test", "compile", "credo", "dialyzer"]);
const DOTNET_VERBS = new Set(["test", "build"]);

/** Safe relative directory path (no leading `/`, no `..` traversal, no `-` flag). */
function isSafeRelativeDir(raw) {
  if (!raw || raw.startsWith("-") || raw.startsWith("/") || path.isAbsolute(raw)) return false;
  const parts = raw.split(/[\\/]+/);
  return parts.length > 0 && parts.every((part) => part && part !== "..");
}

/** Extract safe leading KEY=value env assignments; returns null if secret or dangerous. */
function parseLeadingEnv(segment) {
  let rest = segment.trim();
  const env = {};
  while (true) {
    const match = LEADING_ENV.exec(rest);
    if (!match) break;
    const [, key, value, tail] = match;
    if (SECRET_ENV_KEY.test(key) || DANGEROUS_ENV_KEY.test(key)) return null;
    env[key] = value;
    rest = tail.trim();
  }
  return { env, rest };
}

/** Parse one segment (no `&&`) into `{ env, file, args }` if it is an allowlisted check verb; else null. */
function parseCheckSegment(rawSegment) {
  const parsedEnv = parseLeadingEnv(rawSegment);
  if (!parsedEnv || !parsedEnv.rest) return null;
  const { env, rest } = parsedEnv;
  const tokens = rest.split(/\s+/);
  const head = tokens[0];
  if (!head || head.includes("/") || head.includes("\\")) return null;
  const base = head;
  const step = { env, file: head, args: tokens.slice(1) };

  if (DIRECT_RUNNERS.has(base)) return step;

  if (EXEC_WRAPPERS.has(base)) {
    let idx = 1;
    // Strict allowlist: never allow -p/--package, -c/--call, --shell, or arbitrary flags.
    while (idx < tokens.length && tokens[idx].startsWith("-")) {
      const flag = tokens[idx];
      if (!SAFE_EXEC_FLAGS.has(flag)) return null;
      idx += 1;
    }
    const tool = tokens[idx];
    if (!tool || tool.includes("/") || tool.includes("\\") || tool.includes("@")) return null;
    if (DIRECT_RUNNERS.has(tool)) return step;
    if (tool === "prettier" && tokens.slice(idx + 1).includes("--check")) return step;
    if (tool === "playwright" && tokens[idx + 1] === "test") return step;
    if (tool === "cypress" && tokens[idx + 1] === "run") return step;
    if (tool === "astro" && tokens[idx + 1] === "check") return step;
    if (tool === "next" && (tokens[idx + 1] === "lint" || tokens[idx + 1] === "build")) return step;
    return null;
  }

  if (PKG_MANAGERS.has(base)) {
    let idx = 1;
    while (idx < tokens.length && tokens[idx].startsWith("-")) {
      const flag = tokens[idx];
      if (SAFE_PKG_VALUE_FLAGS.has(flag)) {
        const val = tokens[idx + 1];
        if (!val || val.startsWith("-")) return null;
        if ((flag === "--prefix" || flag === "-C" || flag === "--cwd") && !isSafeRelativeDir(val)) return null;
        idx += 2;
      } else if (SAFE_PKG_BOOL_FLAGS.has(flag)) {
        idx += 1;
      } else {
        return null;
      }
    }
    const sub = tokens[idx];
    if (!sub) return null;
    if (sub === "test" || sub === "t" || sub === "ci") return step;
    if (sub === "run" || sub === "run-script") {
      const script = tokens[idx + 1];
      return script && CHECK_SCRIPT.test(script) ? step : null;
    }
    if ((base === "pnpm" || base === "yarn" || base === "bun") && CHECK_SCRIPT.test(sub)) return step;
    return null;
  }

  if (base === "node") {
    if (!tokens.includes("--test")) return null;
    for (const tok of tokens.slice(1)) {
      if (DANGEROUS_NODE_FLAG.test(tok)) return null;
    }
    return step;
  }

  if (base === "python" || base === "python3" || base === "uv") {
    const start = base === "uv" && tokens[1] === "run" ? 2 : 1;
    if (tokens[start] === "-m") {
      return ["pytest", "unittest", "mypy", "ruff", "flake8", "pylint", "pyright"].includes(tokens[start + 1]) ? step : null;
    }
    const runner = tokens[start];
    if (!runner || runner.includes("/") || runner.includes("\\")) return null;
    return DIRECT_RUNNERS.has(runner) ? step : null;
  }

  if (base === "cargo") return tokens[1] && CARGO_VERBS.has(tokens[1]) ? step : null;
  if (base === "go") return tokens[1] && GO_VERBS.has(tokens[1]) ? step : null;
  if (base === "make") return tokens[1] && !tokens[1].startsWith("-") && CHECK_SCRIPT.test(tokens[1]) && !tokens.slice(2).some((t) => t === "-f" || t === "--file" || t === "-e" || t === "--eval" || t.startsWith("--file=")) ? step : null;
  if (base === "gradle" || base === "gradlew") return tokens.slice(1).some((tok) => GRADLE_VERBS.has(tok)) ? step : null;
  if (base === "mvn" || base === "mvnw") return tokens.slice(1).some((tok) => MAVEN_VERBS.has(tok)) ? step : null;
  if (base === "mix") return tokens[1] && MIX_VERBS.has(tokens[1]) ? step : null;
  if (base === "dotnet") return tokens[1] && DOTNET_VERBS.has(tokens[1]) ? step : null;
  if (base === "bundle" && tokens[1] === "exec") {
    const tool = tokens[2];
    if (tool === "rspec" || tool === "rubocop") return step;
    if (tool === "rake" && tokens[3] && CHECK_SCRIPT.test(tokens[3])) return step;
    return null;
  }

  return null;
}

/** Parse a safe relative `cd <dir>` prefix; returns the relative dir or null. */
function parseCdPrefix(segment) {
  const parts = segment.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0] !== "cd") return null;
  return isSafeRelativeDir(parts[1]) ? parts[1] : null;
}

/**
 * Parse `command` into shell-free execution steps `{ cd?, env, file, args }[]`.
 * Returns `null` if the command is outside the allowlist, contains shell metacharacters
 * (including single `&` backgrounding), uses dangerous wrapper flags, or contains secrets.
 */
export function parseCheckCommand(raw) {
  if (typeof raw !== "string") return null;
  const cmd = raw.trim();
  if (!cmd || cmd.length > EVIDENCE_MAX_COMMAND) return null;
  if (UNSAFE_SHELL.test(cmd) || UNSAFE_AMPERSAND.test(cmd)) return null;
  if (findSecret(cmd) || INLINE_CREDENTIAL.test(cmd)) return null;

  const segments = cmd.split("&&").map((part) => part.trim());
  if (segments.some((part) => !part)) return null;

  const steps = [];
  let pendingCd;
  for (const segment of segments) {
    const step = parseCheckSegment(segment);
    if (step) {
      steps.push(pendingCd ? { ...step, cd: pendingCd } : step);
      continue;
    }
    const cd = parseCdPrefix(segment);
    if (cd && steps.length === 0 && !pendingCd) {
      pendingCd = cd;
      continue;
    }
    return null;
  }
  return steps.length > 0 ? { steps } : null;
}

/**
 * True when `command` is a clean, single-line, secret-free allowlisted check command.
 * Refuses arbitrary shell scripts, pipes, single `&`, redirections, command substitution, and secrets.
 */
export function isCheckCommand(raw) {
  return Boolean(parseCheckCommand(raw));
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
