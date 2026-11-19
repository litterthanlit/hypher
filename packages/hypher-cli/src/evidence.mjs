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

/**
 * Per-tool argument allowlists. After the verb, every token must be a safe positional (a repo-relative
 * path, package pattern, target, or test filter) or a flag named here. Anything else is refused, so a
 * flag that loads a config, plugin, reporter, or executable from elsewhere never reaches `hypher verify`.
 * `bool` flags take no value; `value` flags take one (`--flag v` or `--flag=v`), checked like a positional.
 */
function flags(bool = [], value = [], extra = null) {
  return { bool: new Set(bool), value: new Set(value), extra };
}

const NO_FLAGS = flags();

const RUNNER_FLAGS = {
  vitest: flags(["--run", "--coverage", "--silent", "--passWithNoTests", "--bail", "--changed", "--typecheck"], ["-t", "--testNamePattern", "--reporter", "--project", "--shard", "--dir", "--environment", "--pool", "--maxWorkers", "--watch"]),
  jest: flags(["--ci", "--coverage", "--runInBand", "-i", "--silent", "--verbose", "--passWithNoTests", "--bail", "--detectOpenHandles", "--forceExit"], ["-t", "--testNamePattern", "--testPathPattern", "--shard", "--selectProjects", "--maxWorkers", "--watchAll"]),
  mocha: flags(["--bail", "-b", "--exit", "--recursive", "--parallel"], ["-g", "--grep", "--timeout", "-t"]),
  ava: flags(["--verbose", "--fail-fast", "--serial"], ["-m", "--match"]),
  tap: NO_FLAGS,
  tsc: flags(["--noEmit", "--pretty", "-b", "--build", "--incremental", "--strict"], ["-p", "--project"]),
  eslint: flags(["--quiet", "--cache", "--report-unused-disable-directives"], ["--max-warnings", "--ext"]),
  biome: NO_FLAGS,
  oxlint: flags(["--deny-warnings", "--quiet"], ["--max-warnings"]),
  ruff: flags(["--diff", "--check", "--no-fix", "--quiet", "-q", "--statistics"], ["--select", "--ignore", "--output-format"]),
  mypy: flags(["--strict", "--no-incremental", "--pretty", "--show-error-codes"]),
  pyright: flags(["--warnings", "--stats"], ["-p", "--project"]),
  flake8: flags([], ["--max-line-length", "--select", "--extend-ignore"]),
  pylint: flags([], ["--disable", "--enable", "-j", "--jobs"]),
  pytest: flags(
    ["-q", "-v", "-vv", "-x", "--exitfirst", "-s", "--lf", "--ff", "--last-failed", "--failed-first", "--no-header", "-ra", "-rA", "--strict-markers", "--co", "--collect-only"],
    ["-k", "-m", "--maxfail", "--tb", "-n", "--numprocesses", "--durations"],
  ),
  unittest: flags(["-v", "-q", "-f", "--failfast", "-b"], ["-k", "-s", "-p", "-t"]),
  phpunit: flags(["--testdox", "--stop-on-failure"], ["--filter", "--testsuite", "--group"]),
  rspec: flags(["--fail-fast", "--only-failures"], ["-e", "--example", "-t", "--tag"]),
  rubocop: flags(["--parallel", "-P"], ["--fail-level", "--only", "--except"]),
  "golangci-lint": flags([], ["--timeout"]),
  shellcheck: flags([], ["-S", "--severity", "-s", "--shell", "-e", "--exclude"]),
  hadolint: flags([], ["--failure-threshold"]),
  "svelte-check": flags(["--fail-on-warnings"], ["--threshold"]),
  playwright: flags(["--list", "-x"], ["--project", "--grep", "-g", "--shard", "--reporter", "--workers", "-j", "--retries", "--max-failures"]),
  cypress: flags(["--headless", "--quiet"], ["--spec", "-s", "--browser", "-b"]),
  astro: NO_FLAGS,
  next: NO_FLAGS,
  prettier: flags(["--check", "-c", "--list-different", "-l"]),
  node: flags(["--test", "--test-only", "--experimental-test-coverage"], ["--test-name-pattern", "--test-concurrency", "--test-timeout"]),
};

const DIRECT_RUNNERS = new Set([
  "vitest", "jest", "mocha", "ava", "tap", "tsc", "eslint", "biome", "oxlint", "ruff", "mypy", "pyright", "flake8",
  "pylint", "pytest", "phpunit", "rspec", "rubocop", "golangci-lint", "shellcheck", "hadolint", "svelte-check",
]);
const PYTHON_MODULES = new Set(["pytest", "unittest", "mypy", "ruff", "flake8", "pylint", "pyright"]);

/** Flags a test script usually forwards to its runner, accepted after `--` (and after the script for pnpm, yarn, bun). */
const SCRIPT_PASSTHROUGH = flags(
  [...new Set(["vitest", "jest", "mocha", "playwright"].flatMap((name) => [...RUNNER_FLAGS[name].bool]))],
  [...new Set(["vitest", "jest", "mocha", "playwright"].flatMap((name) => [...RUNNER_FLAGS[name].value]))],
);

const CARGO_FLAGS = flags(
  ["--all", "--workspace", "--release", "--all-targets", "--all-features", "--no-default-features", "--no-fail-fast", "--locked", "--frozen", "--offline", "-q", "--quiet", "-v", "--lib", "--bins", "--tests", "--doc"],
  ["-p", "--package", "--features", "-F", "--test", "--bin", "--example", "--exclude", "-j", "--jobs"],
);
const CARGO_PASSTHROUGH = flags(["--nocapture", "--ignored", "--include-ignored", "--exact", "--quiet", "-q", "--show-output"], ["--test-threads", "--skip", "-D", "-W", "-A"]);
const GO_FLAGS = flags(["-v", "-race", "-short", "-cover", "-failfast", "-json"], ["-run", "-count", "-timeout", "-tags", "-bench", "-benchtime", "-p", "-parallel", "-skip", "-shuffle", "-cpu"]);
const GRADLE_FLAGS = flags(["--no-daemon", "--offline", "--stacktrace", "--info", "-q", "--quiet", "--continue", "--parallel", "--build-cache"], ["--tests", "--console", "-x", "--exclude-task"]);
/** Maven system properties that only pick which tests run. */
const MAVEN_TEST_PROPERTY = /^-D(?:test|it\.test|skipTests|skipITs|surefire\.failIfNoSpecifiedTests)(?:=[A-Za-z0-9_.#,-]+)?$/;
const MAVEN_FLAGS = flags(["-q", "--quiet", "-B", "--batch-mode", "-o", "--offline", "-e", "--errors", "-U", "-fae", "--fail-at-end", "-ff"], ["-pl", "--projects", "-T", "--threads"], (tok) => MAVEN_TEST_PROPERTY.test(tok));
const MIX_FLAGS = flags(["--trace", "--failed", "--stale", "--cover", "--warnings-as-errors"], ["--only", "--exclude", "--include", "--seed", "--max-failures"]);
const DOTNET_FLAGS = flags(["--no-build", "--no-restore", "--nologo", "--blame"], ["--filter", "-c", "--configuration", "-v", "--verbosity", "-f", "--framework"]);

const EXEC_WRAPPERS = new Set(["npx", "pnpx", "bunx"]);
const SAFE_EXEC_FLAGS = new Set(["--no-install", "--no", "--yes", "-y", "--quiet", "-q", "--silent"]);
const PKG_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const SAFE_PKG_VALUE_FLAGS = new Set(["--prefix", "-C", "--filter", "--cwd", "-w", "--workspace"]);
const SAFE_PKG_BOOL_FLAGS = new Set(["--silent", "-s", "--quiet", "-q", "--if-present"]);
/** Flags npm itself reads after the script name. Anything else there is npm config, so it is refused. */
const NPM_AFTER_SCRIPT = flags([...SAFE_PKG_BOOL_FLAGS]);
const CARGO_VERBS = new Set(["test", "check", "clippy", "build", "doc"]);
const GO_VERBS = new Set(["test", "vet", "build"]);
const GRADLE_VERBS = new Set(["test", "check", "build", "verify", "lint"]);
/** A task, optionally under a project path: `test`, `:app:test`. Captures the task name. */
const GRADLE_TASK = /^(?::[A-Za-z0-9_-]+)*:?([A-Za-z0-9_-]+)$/;
function gradleTaskName(tok) {
  return GRADLE_TASK.test(tok) ? tok.slice(tok.lastIndexOf(":") + 1) : null;
}
const MAVEN_VERBS = new Set(["test", "verify", "check", "compile"]);
const MIX_VERBS = new Set(["test", "compile", "credo", "dialyzer"]);
const DOTNET_VERBS = new Set(["test", "build"]);

/** Safe relative directory path (no leading `/`, no `..` traversal, no `-` flag). */
function isSafeRelativeDir(raw) {
  if (!raw || raw.startsWith("-") || raw.startsWith("/") || path.isAbsolute(raw)) return false;
  const parts = raw.split(/[\\/]+/);
  return parts.length > 0 && parts.every((part) => part && part !== "..");
}

/** A positional or flag value: plain characters only, no `=`, never absolute, never a `..` step. */
const SAFE_ARG = /^[A-Za-z0-9_.:@%+,/-]+$/;
function isSafeArg(tok) {
  if (typeof tok !== "string" || !tok || tok.startsWith("-") || tok.startsWith("/")) return false;
  if (!SAFE_ARG.test(tok)) return false;
  return !tok.split("/").includes("..");
}

/**
 * True when every token is a safe positional or a flag `spec` allows. A `--` hands the rest to `afterDashDash`
 * (refused when there is none).
 */
function argsAllowed(args, spec, afterDashDash = null) {
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (tok === "--") return afterDashDash ? argsAllowed(args.slice(i + 1), afterDashDash, null) : false;
    if (!tok.startsWith("-")) {
      if (!isSafeArg(tok)) return false;
      continue;
    }
    if (spec.extra?.(tok)) continue;
    const eq = tok.indexOf("=");
    const name = eq === -1 ? tok : tok.slice(0, eq);
    if (spec.value.has(name)) {
      const value = eq === -1 ? args[++i] : tok.slice(eq + 1);
      if (!isSafeArg(value)) return false;
      continue;
    }
    if (eq === -1 && spec.bool.has(name)) continue;
    return false;
  }
  return true;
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

/** True when the tool reached through npx, pnpx, or bunx is a check, with only its safe flags. */
function execToolAllowed(tool, args) {
  if (DIRECT_RUNNERS.has(tool)) return argsAllowed(args, RUNNER_FLAGS[tool]);
  if (tool === "prettier") return args.includes("--check") && argsAllowed(args, RUNNER_FLAGS.prettier);
  if (tool === "playwright") return args[0] === "test" && argsAllowed(args.slice(1), RUNNER_FLAGS.playwright);
  if (tool === "cypress") return args[0] === "run" && argsAllowed(args.slice(1), RUNNER_FLAGS.cypress);
  if (tool === "astro") return args[0] === "check" && argsAllowed(args.slice(1), NO_FLAGS);
  if (tool === "next") return (args[0] === "lint" || args[0] === "build") && argsAllowed(args.slice(1), NO_FLAGS);
  return false;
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
  const args = tokens.slice(1);
  const step = { env, file: head, args };
  const ok = (allowed) => (allowed ? step : null);

  if (DIRECT_RUNNERS.has(base)) return ok(argsAllowed(args, RUNNER_FLAGS[base]));

  if (EXEC_WRAPPERS.has(base)) {
    let idx = 1;
    // Strict allowlist: never allow -p/--package, -c/--call, --shell, or arbitrary flags.
    while (idx < tokens.length && tokens[idx].startsWith("-")) {
      if (!SAFE_EXEC_FLAGS.has(tokens[idx])) return null;
      idx += 1;
    }
    const tool = tokens[idx];
    if (!tool || tool.includes("/") || tool.includes("\\") || tool.includes("@")) return null;
    return ok(execToolAllowed(tool, tokens.slice(idx + 1)));
  }

  if (PKG_MANAGERS.has(base)) {
    let idx = 1;
    while (idx < tokens.length && tokens[idx].startsWith("-")) {
      const flag = tokens[idx];
      if (SAFE_PKG_VALUE_FLAGS.has(flag)) {
        const val = tokens[idx + 1];
        if (!val || val.startsWith("-")) return null;
        if ((flag === "--prefix" || flag === "-C" || flag === "--cwd") && !isSafeRelativeDir(val)) return null;
        if (!isSafeArg(val)) return null;
        idx += 2;
      } else if (SAFE_PKG_BOOL_FLAGS.has(flag)) {
        idx += 1;
      } else {
        return null;
      }
    }
    const sub = tokens[idx];
    if (!sub) return null;
    let after;
    if (sub === "test" || sub === "t" || sub === "ci") after = idx + 1;
    else if (sub === "run" || sub === "run-script") {
      const script = tokens[idx + 1];
      if (!script || !CHECK_SCRIPT.test(script)) return null;
      after = idx + 2;
    } else if ((base === "pnpm" || base === "yarn" || base === "bun") && CHECK_SCRIPT.test(sub)) after = idx + 1;
    else return null;
    // npm reads flags after the script name as its own config; pnpm, yarn, and bun forward them to the script.
    const ownFlags = base === "npm" ? NPM_AFTER_SCRIPT : SCRIPT_PASSTHROUGH;
    return ok(argsAllowed(tokens.slice(after), ownFlags, SCRIPT_PASSTHROUGH));
  }

  if (base === "node") return ok(args.includes("--test") && argsAllowed(args, RUNNER_FLAGS.node));

  if (base === "python" || base === "python3" || base === "uv") {
    const start = base === "uv" ? (tokens[1] === "run" ? 2 : -1) : 1;
    if (start < 0) return null;
    if (tokens[start] === "-m") {
      const mod = tokens[start + 1];
      return ok(PYTHON_MODULES.has(mod) && argsAllowed(tokens.slice(start + 2), RUNNER_FLAGS[mod]));
    }
    const runner = tokens[start];
    return ok(DIRECT_RUNNERS.has(runner) && argsAllowed(tokens.slice(start + 1), RUNNER_FLAGS[runner]));
  }

  if (base === "cargo") return ok(CARGO_VERBS.has(args[0]) && argsAllowed(args.slice(1), CARGO_FLAGS, CARGO_PASSTHROUGH));
  if (base === "go") return ok(GO_VERBS.has(args[0]) && argsAllowed(args.slice(1), GO_FLAGS));
  if (base === "make") return ok(args.length > 0 && args.every((tok) => isSafeArg(tok) && CHECK_SCRIPT.test(tok)));
  if (base === "gradle" || base === "gradlew") {
    const tasks = args.filter((tok) => !tok.startsWith("-"));
    const tasksOk = tasks.length > 0 && tasks.every((tok) => GRADLE_VERBS.has(gradleTaskName(tok)));
    return ok(tasksOk && argsAllowed(args, GRADLE_FLAGS));
  }
  if (base === "mvn" || base === "mvnw") {
    const goals = args.filter((tok, i) => !tok.startsWith("-") && !MAVEN_FLAGS.value.has(args[i - 1]));
    return ok(goals.length > 0 && goals.every((tok) => MAVEN_VERBS.has(tok)) && argsAllowed(args, MAVEN_FLAGS));
  }
  if (base === "mix") return ok(MIX_VERBS.has(args[0]) && argsAllowed(args.slice(1), MIX_FLAGS));
  if (base === "dotnet") return ok(DOTNET_VERBS.has(args[0]) && argsAllowed(args.slice(1), DOTNET_FLAGS));
  if (base === "bundle" && args[0] === "exec") {
    const tool = args[1];
    if (tool === "rspec" || tool === "rubocop") return ok(argsAllowed(args.slice(2), RUNNER_FLAGS[tool]));
    if (tool === "rake") return ok(args.length > 2 && args.slice(2).every((tok) => isSafeArg(tok) && CHECK_SCRIPT.test(tok)));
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
