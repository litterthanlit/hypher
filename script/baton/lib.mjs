/**
 * Rehearsal plumbing: a temp world (HOME, CLAUDE_CONFIG_DIR, CODEX_HOME, XDG
 * dirs), the npm-pack copy of the CLI, the stub Hypher API as a child process,
 * git fixtures, and hooks run exactly as Claude Code would run them from
 * settings.json. Nothing here reads or writes the real HOME.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const CLI_DIR = path.join(REPO_ROOT, "packages/hypher-cli");

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function git(cwd, args, env) {
  return execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function write(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A temp world. Every path a tool could use for config points inside `root`. */
export function makeWorld(label = "world") {
  const root = mkdtempSync(path.join(os.tmpdir(), `hypher-rehearse-${label}-`));
  const home = path.join(root, "home");
  mkdirSync(home, { recursive: true });
  const env = {
    PATH: process.env.PATH,
    LANG: "C.UTF-8",
    TMPDIR: path.join(root, "tmp"),
    HOME: home,
    CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
    CODEX_HOME: path.join(home, ".codex"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    HYPHER_CREDENTIAL_STORE: "file",
    HYPHER_MACHINE_NAME: "rehearsal-mac",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: path.join(home, ".gitconfig"),
    GIT_TERMINAL_PROMPT: "0",
  };
  mkdirSync(env.TMPDIR, { recursive: true });
  write(env.GIT_CONFIG_GLOBAL, "[user]\n\tname = Rehearsal Builder\n\temail = builder@example.test\n[init]\n\tdefaultBranch = main\n");
  return { root, home, env };
}

/** Pre-seed the builder's own config, so the rehearsal can prove it is kept. */
export function seedBuilderConfig(world) {
  const { env } = world;
  write(path.join(env.CLAUDE_CONFIG_DIR, "settings.json"), `${JSON.stringify({
    permissions: { allow: ["Bash(npm test)"] },
    hooks: { Stop: [{ hooks: [{ type: "command", command: "echo builder-stop-hook", timeout: 5 }] }] },
  }, null, 2)}\n`);
  write(path.join(env.CLAUDE_CONFIG_DIR, ".claude.json"), `${JSON.stringify({
    mcpServers: { notes: { type: "stdio", command: "notes-mcp", args: [], env: {} } },
  }, null, 2)}\n`);
  write(path.join(env.CODEX_HOME, "config.toml"), '[mcp_servers.notes]\ncommand = "notes-mcp"\n');
}

/** Every regular file under dir, as { relativePath: Buffer }. */
export function snapshotFiles(dir) {
  const files = {};
  function walk(current) {
    let entries = [];
    try {
      entries = readdirSync(current);
    } catch {
      return;
    }
    for (const name of entries) {
      const full = path.join(current, name);
      const stats = statSync(full);
      if (stats.isDirectory()) walk(full);
      else if (stats.isFile()) files[path.relative(dir, full)] = readFileSync(full);
    }
  }
  walk(dir);
  return files;
}

/** Real `claude` for config commands when present, else the shim. */
export function claudeBinary(env) {
  const probe = spawnSync("claude", ["--version"], { env, encoding: "utf8", timeout: 20_000 });
  if (probe.status === 0) return { kind: "real", version: probe.stdout.trim(), pathPrefix: "" };
  return { kind: "shim", version: "shim", pathPrefix: path.join(REPO_ROOT, "script/baton/shims") };
}

export function withClaude(env, claude) {
  return claude.pathPrefix ? { ...env, PATH: `${claude.pathPrefix}:${env.PATH}` } : env;
}

/** `npm pack` the CLI and unpack it, so the rehearsal runs what `init` installs. */
export function packCli(world) {
  const dest = path.join(world.root, "pack");
  mkdirSync(dest, { recursive: true });
  const out = execFileSync("npm", ["pack", "--silent", "--pack-destination", dest], {
    cwd: CLI_DIR, encoding: "utf8", env: { ...process.env, npm_config_cache: path.join(world.root, "npm-cache") },
  }).trim().split("\n").pop();
  execFileSync("tar", ["-xzf", path.join(dest, out), "-C", dest]);
  return { tarball: path.join(dest, out), bin: path.join(dest, "package", "bin", "hypher.mjs") };
}

const RUNNING_STUBS = new Set();

/** Stop every stub this process started (also after a failed setup). */
export async function stopAllStubs() {
  await Promise.all([...RUNNING_STUBS].map((stub) => stub.stop()));
}

/** Start the stub Hypher API. Resolves with its URL once it listens. */
export async function startStub(world, { port = 0 } = {}) {
  const stateFile = path.join(world.root, "stub-state.json");
  const logFile = path.join(world.root, "stub-requests.jsonl");
  const child = spawn(process.execPath, [
    "--import", path.join(REPO_ROOT, "script/baton/register-ts.mjs"),
    path.join(REPO_ROOT, "script/baton/stub.mjs"),
    "--port", String(port), "--state", stateFile, "--log", logFile,
  ], { stdio: ["ignore", "pipe", "inherit"] });
  const url = await new Promise((resolve, reject) => {
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const match = buffer.match(/listening (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) resolve(match[1]);
    });
    child.on("exit", (code) => reject(new Error(`stub exited ${code}`)));
  });
  child.removeAllListeners("exit");
  const stub = {
    url,
    port: Number(new URL(url).port),
    child,
    logFile,
    stateFile,
    async stop() {
      if (child.exitCode !== null) return;
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      await exited;
      RUNNING_STUBS.delete(stub);
    },
    async admin(route, body) {
      const response = await fetch(`${url}/__stub/${route}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", connection: "close" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return await response.json();
    },
    /** Every request the stub received, raw. */
    requests() {
      if (!existsSync(logFile)) return [];
      return readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    },
  };
  RUNNING_STUBS.add(stub);
  return stub;
}

/** Run the CLI (node <bin> ...args) in the world. */
export function runCli(bin, args, { env, cwd, input, timeout = 60_000 } = {}) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [bin, ...args], { env, cwd, input, encoding: "utf8", timeout });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", ms: Date.now() - started };
}

/** Run the installed shim. */
export function runHypher(world, args, options = {}) {
  const shim = path.join(world.home, ".hypher", "bin", "hypher");
  const started = Date.now();
  const result = spawnSync(shim, args, { encoding: "utf8", timeout: 60_000, ...options, env: options.env ?? world.env });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", ms: Date.now() - started };
}

/**
 * Run `init`, reading the user code from its output and approving it at the
 * stub: the one simulated human step (the browser click).
 */
export async function initWithApproval(world, bin, { cwd, stub, projectId, env }) {
  const child = spawn(process.execPath, [bin, "init", "--yes", "--no-browser"], {
    cwd, env: { ...(env ?? world.env), HYPHER_API_URL: stub.url }, stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  let approved = false;
  const started = Date.now();
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const done = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  child.stdout.on("data", async (chunk) => {
    stdout += chunk;
    const match = stdout.match(/code ([A-Z0-9]{3,4}-[A-Z0-9]{3,4})/);
    if (match && !approved) {
      approved = true;
      await stub.admin("approve", { userCode: match[1], ...(projectId ? { projectId } : {}) });
    }
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 90_000);
  const status = await done;
  clearTimeout(timer);
  return { status, stdout, stderr, approved, ms: Date.now() - started };
}

/** A git repository with a GitHub remote. */
export function makeRepo(world, name, remote) {
  const dir = path.join(world.root, "work", name);
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"], world.env);
  git(dir, ["remote", "add", "origin", `git@github.com:${remote}.git`], world.env);
  write(path.join(dir, "README.md"), `# ${name}\n`);
  write(path.join(dir, "src/cart/totals.ts"), "export const total = (a: number, b: number) => a + b;\n");
  write(path.join(dir, ".gitignore"), "node_modules/\n.env\n");
  git(dir, ["add", "-A"], world.env);
  git(dir, ["commit", "-q", "-m", "initial"], world.env);
  return dir;
}

export function commitAll(world, dir, message) {
  git(dir, ["add", "-A"], world.env);
  git(dir, ["commit", "-q", "-m", message], world.env);
  return git(dir, ["rev-parse", "HEAD"], world.env);
}

/**
 * Run every hook configured for `event` in settings.json, as Claude Code does:
 * matchers against the SessionStart source, `sh -c`, JSON on stdin, the
 * configured timeout. Returns the combined result.
 */
export function runClaudeHooks(world, event, payload, { cwd }) {
  const settingsFile = path.join(world.env.CLAUDE_CONFIG_DIR, "settings.json");
  let settings = {};
  try {
    settings = JSON.parse(readFileSync(settingsFile, "utf8"));
  } catch {
    settings = {};
  }
  const groups = settings.hooks?.[event] ?? [];
  const input = JSON.stringify({ hook_event_name: event, cwd, ...payload });
  const results = [];
  for (const group of groups) {
    if (group.matcher && payload.source && !new RegExp(`^(?:${group.matcher})$`).test(payload.source)) continue;
    for (const hook of group.hooks ?? []) {
      if (hook.type !== "command") continue;
      const started = Date.now();
      const result = spawnSync("sh", ["-c", hook.command], {
        cwd, env: world.env, input, encoding: "utf8", timeout: (hook.timeout ?? 60) * 1000,
      });
      results.push({ command: hook.command, status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "",
        ms: Date.now() - started, timedOut: result.error?.code === "ETIMEDOUT" });
    }
  }
  const hypher = results.filter((result) => result.command.includes("hook claude-code"));
  let json = null;
  for (const result of hypher) {
    try {
      json = JSON.parse(result.stdout.trim() || "null") ?? json;
    } catch {
      // Not JSON: the check decides what that means.
    }
  }
  return { results, hypher, json, ms: hypher.reduce((sum, result) => sum + result.ms, 0) };
}

/** A transcript file like Claude Code's, with a canary the bridge must never read out. */
export function writeTranscript(world, sessionId, canary) {
  const file = path.join(world.root, "transcripts", `${sessionId}.jsonl`);
  write(file, `${JSON.stringify({ type: "user", message: { content: `please remember ${canary}` } })}\n`);
  return file;
}
