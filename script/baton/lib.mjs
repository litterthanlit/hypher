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
    // bash, so `init` puts ~/.hypher/bin on PATH in a file this container can source; zsh is unit-tested.
    SHELL: "/bin/bash",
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

/** The startup file `init` adds the PATH block to for SHELL=/bin/bash. */
export function shellStartup(world) {
  return path.join(world.home, process.platform === "darwin" ? ".bash_profile" : ".bashrc");
}

/** Pre-seed the builder's own config, so the rehearsal can prove it is kept. */
export function seedBuilderConfig(world) {
  const { env } = world;
  write(shellStartup(world), "alias ll='ls -l'\n");
  write(path.join(env.CLAUDE_CONFIG_DIR, "settings.json"), `${JSON.stringify({
    permissions: { allow: ["Bash(npm test)"] },
    hooks: {
      Stop: [{ hooks: [{ type: "command", command: "echo builder-stop-hook", timeout: 5 }] }],
      // The builder's own PostToolUse hook: Hypher's two go after it, and uninstall leaves it alone.
      PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo builder-post-tool-hook", timeout: 5 }] }],
    },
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

/** A real binary for config commands when present, else the rehearsal shim for it. */
export function toolBinary(name, env) {
  const probe = spawnSync(name, ["--version"], { env, encoding: "utf8", timeout: 20_000 });
  if (probe.status === 0) return { name, kind: "real", version: probe.stdout.trim().split("\n")[0], pathPrefix: "" };
  return { name, kind: "shim", version: "shim", pathPrefix: path.join(REPO_ROOT, "script/baton/shims", name) };
}

export function claudeBinary(env) {
  return toolBinary("claude", env);
}

export function codexBinary(env) {
  return toolBinary("codex", env);
}

/** Put the shims (only for tools that are absent) first on PATH. */
export function withTools(env, ...tools) {
  const prefixes = tools.map((tool) => tool?.pathPrefix).filter(Boolean);
  return prefixes.length ? { ...env, PATH: `${prefixes.join(":")}:${env.PATH}` } : env;
}

export function withClaude(env, claude) {
  return withTools(env, claude);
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
export async function initWithApproval(world, bin, { cwd, stub, projectId, env, args = [] }) {
  const child = spawn(process.execPath, [bin, "init", "--yes", "--no-browser", ...args], {
    cwd, env: { ...(env ?? world.env), HYPHER_API_URL: stub.url }, stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  let approved = false;
  const started = Date.now();
  let approvals = 0;
  const done = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  // The code is on stdout, or on stderr with --json: the builder reads it either way.
  const watch = async () => {
    const match = `${stdout}\n${stderr}`.match(/code ([A-Z0-9]{3,4}-[A-Z0-9]{3,4})/);
    if (match && !approved) {
      approved = true;
      approvals += 1;
      await stub.admin("approve", { userCode: match[1], ...(projectId ? { projectId } : {}) });
    }
  };
  child.stderr.on("data", (chunk) => { stderr += chunk; void watch(); });
  child.stdout.on("data", (chunk) => { stdout += chunk; void watch(); });
  const timer = setTimeout(() => child.kill("SIGKILL"), 90_000);
  const status = await done;
  clearTimeout(timer);
  return { status, stdout, stderr, approved, approvals, ms: Date.now() - started };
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
  // The install check snapshots .git too. Keep this seed commit from
  // spawning a background writer that can add or remove maintenance.lock.
  git(dir, ["-c", "maintenance.auto=false", "commit", "-q", "-m", "initial"], world.env);
  return dir;
}

export function commitAll(world, dir, message) {
  git(dir, ["add", "-A"], world.env);
  git(dir, ["commit", "-q", "-m", message], world.env);
  return git(dir, ["rev-parse", "HEAD"], world.env);
}

const TOOL_EVENTS = new Set(["PreToolUse", "PostToolUse", "PostToolUseFailure"]);

/** Hypher's hooks: the user-level ones (`hook claude-code`) and the repo kit's (`.claude/hooks/hypher.sh`). */
const HYPHER_HOOK = /hook claude-code|\.claude\/hooks\/hypher\.sh/;

/**
 * Run every hook configured for `event` in settings.json, as Claude Code does:
 * matchers against the SessionStart source or, for PreToolUse and PostToolUse,
 * the tool's name (`payload.tool_name`); `sh -c`, JSON on stdin, the
 * configured timeout. Returns the combined result.
 * With `projectDir`, the repository's own `.claude/settings.json` runs too, after the user's, with
 * CLAUDE_PROJECT_DIR set to it (a cloud session runs only that file; a laptop runs both). `env` replaces the
 * world's environment for the hooks (a cloud session's variables).
 */
export function runClaudeHooks(world, event, payload, { cwd, projectDir, env }) {
  const readSettings = (file) => {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return {};
    }
  };
  const userSettings = readSettings(path.join(world.env.CLAUDE_CONFIG_DIR, "settings.json"));
  const files = projectDir ? [userSettings, readSettings(path.join(projectDir, ".claude", "settings.json"))] : [userSettings];
  const groups = files.flatMap((settings) => settings.hooks?.[event] ?? []);
  const hookEnv = { ...(env ?? world.env), ...(projectDir ? { CLAUDE_PROJECT_DIR: projectDir } : {}) };
  const input = JSON.stringify({ hook_event_name: event, cwd, ...payload });
  const results = [];
  // What a matcher is tested against: the tool's name for a tool event, the source for SessionStart. A group
  // with a matcher does not run for an event that has nothing to test it against, as in Claude Code.
  const subject = TOOL_EVENTS.has(event) ? payload.tool_name : payload.source;
  for (const group of groups) {
    if (group.matcher) {
      const skipped = subject === undefined ? TOOL_EVENTS.has(event) : !new RegExp(`^(?:${group.matcher})$`).test(String(subject));
      if (skipped) continue;
    }
    for (const hook of group.hooks ?? []) {
      if (hook.type !== "command") continue;
      const started = Date.now();
      const result = spawnSync("sh", ["-c", hook.command], {
        cwd, env: hookEnv, input, encoding: "utf8", timeout: (hook.timeout ?? 60) * 1000,
      });
      results.push({ command: hook.command, status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "",
        ms: Date.now() - started, timedOut: result.error?.code === "ETIMEDOUT" });
    }
  }
  const hypher = results.filter((result) => HYPHER_HOOK.test(result.command));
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

// ---------------------------------------------------------------- Codex

const CODEX_SCHEMAS = JSON.parse(readFileSync(path.join(REPO_ROOT, "script/baton/fixtures/codex-0.159.2-hook-schemas.json"), "utf8"));

/**
 * Check a value against the subset of JSON Schema Codex's hook schemas use
 * (type, enum, const, required, properties, additionalProperties, $ref, allOf,
 * items). Returns the problems, empty when it conforms.
 */
export function schemaProblems(schema, value, root = schema, at = "$") {
  const problems = [];
  if (!schema || typeof schema !== "object") return problems;
  if (schema.$ref) return schemaProblems(root.definitions?.[schema.$ref.replace("#/definitions/", "")], value, root, at);
  for (const part of schema.allOf ?? []) problems.push(...schemaProblems(part, value, root, at));
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;
    if (!types.includes(actual) && !(actual === "integer" && types.includes("number"))) problems.push(`${at}: ${actual}, expected ${types.join("|")}`);
  }
  if (schema.const !== undefined && value !== schema.const) problems.push(`${at}: ${JSON.stringify(value)} is not ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${at}: ${JSON.stringify(value)} not in ${schema.enum.join("|")}`);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const key of schema.required ?? []) if (!(key in value)) problems.push(`${at}.${key}: required`);
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties?.[key]) problems.push(...schemaProblems(schema.properties[key], item, root, `${at}.${key}`));
      else if (schema.additionalProperties === false) problems.push(`${at}.${key}: not allowed`);
    }
  }
  if (Array.isArray(value) && schema.items) value.forEach((item, index) => problems.push(...schemaProblems(schema.items, item, root, `${at}[${index}]`)));
  return problems;
}

/** A Codex hook payload with every field Codex 0.159.2 sends. */
export function codexPayload(event, cwd, fields) {
  const base = { cwd, hook_event_name: event, model: "gpt-5-codex", permission_mode: "default", transcript_path: null, ...fields };
  if (event === "Stop") return { stop_hook_active: false, last_assistant_message: "Done for now.", turn_id: "turn-1", ...base };
  return base;
}

/** Ask Codex (real or shim) for its view of the hooks: `codex app-server`, `hooks/list`. */
export async function codexHooksList(world, cwd) {
  const child = spawn("codex", ["app-server"], { cwd, env: world.env, stdio: ["pipe", "pipe", "ignore"] });
  const result = await new Promise((resolve) => {
    let buffer = "";
    const timer = setTimeout(() => resolve(null), 20_000);
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      for (const line of buffer.split("\n")) {
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 1) {
          child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "initialized" })}\n`);
          child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "hooks/list", params: { cwds: [cwd] } })}\n`);
          buffer = "";
        } else if (message.id === 2) {
          clearTimeout(timer);
          resolve((message.result?.data ?? []).flatMap((item) => item.hooks ?? []));
        }
      }
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "rehearsal", version: "0" } } })}\n`);
  });
  child.stdin.end();
  child.kill();
  return result;
}

/**
 * The one human step in Codex, simulated: in /hooks the builder approves
 * Hypher's hooks, and Codex records a trust entry per hook in config.toml.
 * Returns the hooks it trusted.
 */
export async function trustCodexHooks(world, cwd) {
  const hooks = (await codexHooksList(world, cwd)) ?? [];
  const ours = hooks.filter((hook) => hook.command.includes("hook codex"));
  const file = path.join(world.env.CODEX_HOME, "config.toml");
  let text = existsSync(file) ? readFileSync(file, "utf8") : "";
  for (const hook of ours) {
    text = `${text.replace(/\n*$/, "\n")}\n[hooks.state.${JSON.stringify(hook.key)}]\ntrusted_hash = ${JSON.stringify(hook.currentHash)}\n`;
  }
  writeFileSync(file, text);
  return ours;
}

/**
 * Run the Codex hooks for `event` from hooks.json the way Codex 0.159.2
 * does: only hooks Codex reports as trusted, `sh -c`, the payload on stdin,
 * and output that must match Codex's own output schema.
 */
export function runCodexHooks(world, event, fields, { cwd, trusted }) {
  const file = path.join(world.env.CODEX_HOME, "hooks.json");
  let config = {};
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    config = {};
  }
  const payload = codexPayload(event, cwd, fields);
  const slug = event === "SessionStart" ? "session-start" : "stop";
  const inputProblems = schemaProblems(CODEX_SCHEMAS[`${slug}.command.input`], payload);
  if (inputProblems.length) throw new Error(`rehearsal payload does not match Codex's schema: ${inputProblems.join("; ")}`);
  const results = [];
  (config.hooks?.[event] ?? []).forEach((group, groupIndex) => (group.hooks ?? []).forEach((hook, hookIndex) => {
    const snake = event.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
    const key = `${file}:${snake}:${groupIndex}:${hookIndex}`;
    if (trusted && !trusted.has(key)) {
      results.push({ command: hook.command, skipped: "untrusted" });
      return;
    }
    const started = Date.now();
    const result = spawnSync("sh", ["-c", hook.command], {
      cwd, env: world.env, input: JSON.stringify(payload), encoding: "utf8", timeout: (hook.timeout ?? 60) * 1000,
    });
    let json = null;
    try {
      json = JSON.parse((result.stdout ?? "").trim() || "null");
    } catch {
      json = undefined;
    }
    const problems = json ? schemaProblems(CODEX_SCHEMAS[`${slug}.command.output`], json) : [];
    results.push({ command: hook.command, status: result.status, stdout: result.stdout ?? "", json, problems,
      ms: Date.now() - started, timedOut: result.error?.code === "ETIMEDOUT" });
  }));
  const hypher = results.filter((result) => result.command.includes("hook codex"));
  const ran = hypher.filter((result) => !result.skipped);
  const json = ran.map((result) => result.json).filter(Boolean).pop() ?? null;
  return { results, hypher, ran, json, ms: ran.reduce((sum, result) => sum + result.ms, 0) };
}

/** The `[mcp_servers.<name>]` command and args in Codex's config.toml. */
export function codexServerEntry(world, name = "hypher") {
  const file = path.join(world.env.CODEX_HOME, "config.toml");
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const tables = {};
  let current = null;
  for (const line of text.split("\n")) {
    const header = line.trim().match(/^\[(.+?)\]\s*$/);
    if (header) {
      current = header[1];
      tables[current] = {};
      continue;
    }
    const pair = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.+)$/);
    if (current && pair) {
      try { tables[current][pair[1]] = JSON.parse(pair[2]); } catch { tables[current][pair[1]] = pair[2]; }
    }
  }
  const server = tables[`mcp_servers.${name}`];
  if (!server) return null;
  const approvals = {};
  for (const [table, values] of Object.entries(tables)) {
    const tool = table.match(new RegExp(`^mcp_servers\\.${name}\\.tools\\.(.+)$`))?.[1];
    if (tool) approvals[tool] = values.approval_mode;
  }
  return { ...server, approvals, text };
}

/**
 * A minimal stdio MCP client, the way Codex and Claude Code run a stdio
 * server: spawn the configured command in the session's directory and speak
 * newline-delimited JSON-RPC.
 */
export function stdioMcp({ command, args = [], cwd, env }) {
  const child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  const waiting = new Map();
  let buffer = "";
  let nextId = 1;
  const sent = [];
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      try {
        const message = JSON.parse(line);
        waiting.get(message.id)?.(message);
        waiting.delete(message.id);
      } catch {
        // Not JSON-RPC: a server must not print anything else on stdout.
      }
    }
  });
  return {
    sent,
    request(method, params) {
      const id = nextId++;
      const message = { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) };
      sent.push(message);
      child.stdin.write(`${JSON.stringify(message)}\n`);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 30_000);
        waiting.set(id, (answer) => { clearTimeout(timer); resolve(answer); });
      });
    },
    notify(method, params) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, ...(params ? { params } : {}) })}\n`);
    },
    async close() {
      child.stdin.end();
      await new Promise((resolve) => { if (child.exitCode !== null) resolve(); else child.once("exit", resolve); });
    },
  };
}
