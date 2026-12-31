/**
 * Phase 1 (WS-1.4) regression tests: everyday CLI reliability & performance.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { main } from "../src/cli.mjs";
import { createClient, HypherUnavailable } from "../src/api.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { saveLink, writeConfig } from "../src/config.mjs";
import { handleAgentHook } from "../src/hooks/index.mjs";
import { enqueue, flushOutbox, listOutbox, outboxDroppedCount } from "../src/outbox.mjs";
import { resumeHere, sealHere } from "../src/session.mjs";
import { branchState, readWorktreeState, updateWorktreeState, withBranchState } from "../src/state.mjs";
import { handleMessage, LOCAL_TOOLS, withLedgerScope } from "../src/commands/mcp.mjs";
import { mergeClaudeHooks } from "../src/claude.mjs";

const KEY = `hyp_${"a1b2c3d4e5f60718".repeat(4)}`;

function tempEnv(extra = {}) {
  const home = mkdtempSync(path.join(os.tmpdir(), "hypher-ws14-"));
  return { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", ...extra };
}

function makeRepo(remote = "git@github.com:acme/ws14.git") {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hypher-ws14-repo-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  if (remote) git("remote", "add", "origin", remote);
  writeFileSync(path.join(dir, "app.txt"), "v1\n");
  git("add", "app.txt");
  git("commit", "-q", "-m", "init");
  return { dir, git };
}

async function fakeServer(handler) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch { body = text; }
      requests.push({ method: req.method, url: req.url, body });
      handler({ method: req.method, url: req.url, body }, res);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, requests, close: () => server.close() };
}

function jsonRes(res, status, data) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data));
}

async function runCli(argv, env, cwd) {
  const out = [];
  const err = [];
  const code = await main(argv, {
    env,
    cwd,
    stdout: { write: (s) => out.push(s) },
    stderr: { write: (s) => err.push(s) },
  });
  return { code, out: out.join(""), err: err.join("") };
}

// 1. Unlinked repo fast-path: Stop / PostToolUse never runs git write-tree on unlinked repos
test("hooks skip worktreeTreeHash (git write-tree) in unlinked repositories", async () => {
  const { dir } = makeRepo("git@github.com:acme/unlinked-fast.git");
  writeFileSync(path.join(dir, "app.txt"), "dirty\n");
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const bin = mkdtempSync(path.join(os.tmpdir(), "hypher-git-spy-"));
  const logFile = path.join(bin, "git-calls.log");
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho "$@" >> "${logFile}"\nexec "${realGit}" "$@"\n`);
  chmodSync(path.join(bin, "git"), 0o755);
  const env = tempEnv();
  const prevPath = process.env.PATH;
  process.env.PATH = `${bin}:${prevPath}`;
  try {
    assert.equal(await handleAgentHook("claude-code", "Stop", { cwd: dir }, env), null);
    assert.equal(await handleAgentHook("claude-code", "PostToolUse", { cwd: dir, tool_name: "Edit" }, env), null);
  } finally {
    process.env.PATH = prevPath;
  }
  const calls = readFileSync(logFile, "utf8");
  assert.equal(calls.includes("write-tree"), false, `unlinked repo ran write-tree:\n${calls}`);
});

// 2. Mid-session git checkout -b + edit still prompts to seal on Stop
test("mid-session branch switch followed by edits still triggers a Stop seal prompt", async () => {
  const { dir, git } = makeRepo("git@github.com:acme/branch-switch.git");
  const commit = git("rev-parse", "HEAD");
  const fake = await fakeServer((req, res) => {
    if (req.url.startsWith("/api/cli/checkpoints")) return jsonRes(res, 200, { ok: true, checkpoint: null });
    if (req.body?.params?.name === "prepare_handoff") {
      return jsonRes(res, 200, {
        jsonrpc: "2.0",
        id: req.body.id,
        result: {
          structuredContent: {
            ok: true,
            revision: 1,
            receiptId: "r-1",
            sourceAgent: "claude-code",
            savedAt: Date.now() - 60_000,
            proposal: {
              schemaVersion: 1,
              goal: "Ship feature",
              constraints: [],
              decisions: [],
              completed: [],
              unverified: [],
              blockers: [],
              nextAction: "Create branch",
              sources: [],
              repo: { repository: "acme/branch-switch", branch: "main", commit, dirty: false },
            },
          },
        },
      });
    }
    return jsonRes(res, 200, { ok: true });
  });
  try {
    const env = tempEnv({ HYPHER_API_URL: fake.url });
    saveCredential(KEY, env);
    saveLink("acme/branch-switch", { projectId: "p1", projectName: "BranchSwitch" }, env);
    await handleAgentHook("claude-code", "SessionStart", { cwd: dir, source: "startup" }, env);
    git("checkout", "-q", "-b", "feat-x");
    writeFileSync(path.join(dir, "app.txt"), "new feature work\n");
    const stopOut = await handleAgentHook("claude-code", "Stop", { cwd: dir }, env);
    assert.equal(stopOut?.decision, "block", "mid-session branch switch with edits should prompt to seal");
  } finally {
    fake.close();
  }
});

// 3. Clearing stuck blockedLast on SessionStart and sealHere
test("sealHere and non-compact SessionStart clear a stuck blockedLast flag", async () => {
  const { dir, git } = makeRepo("git@github.com:acme/stuck-block.git");
  const commit = git("rev-parse", "HEAD");
  const fake = await fakeServer((req, res) => {
    if (req.url.startsWith("/api/cli/checkpoints")) return jsonRes(res, 200, { ok: true, checkpoint: null });
    if (req.body?.params?.name === "prepare_handoff") {
      return jsonRes(res, 200, {
        jsonrpc: "2.0",
        id: req.body.id,
        result: { structuredContent: { ok: false, code: "no-handoff" } },
      });
    }
    if (req.body?.params?.name === "post_agent_event") {
      return jsonRes(res, 200, {
        jsonrpc: "2.0",
        id: req.body.id,
        result: { structuredContent: { ok: true, code: "saved", revision: 1 } },
      });
    }
    return jsonRes(res, 200, { ok: true });
  });
  try {
    const env = tempEnv({ HYPHER_API_URL: fake.url });
    saveCredential(KEY, env);
    saveLink("acme/stuck-block", { projectId: "p1", projectName: "StuckBlock" }, env);
    await resumeHere({ env, cwd: dir, destination: "claude-code", source: "startup" });
    updateWorktreeState(env, dir, (s) => withBranchState(s, "main", { blockedLast: true }));
    assert.equal(branchState(readWorktreeState(env, dir), "main").blockedLast, true);

    // Non-compact SessionStart clears stuck blockedLast
    await resumeHere({ env, cwd: dir, destination: "claude-code", source: "startup" });
    assert.equal(branchState(readWorktreeState(env, dir), "main").blockedLast, false);

    // Set stuck blockedLast again, then sealHere clears it
    updateWorktreeState(env, dir, (s) => withBranchState(s, "main", { blockedLast: true }));
    const sealed = await sealHere({
      env,
      cwd: dir,
      agent: "claude-code",
      seal: {
        goal: "Fix stuck block",
        nextAction: "Verify",
        decisions: [{ decision: "Clear blockedLast on seal", why: "Avoid stuck Stop hook" }],
      },
    });
    assert.equal(sealed.ok, true, sealed.message);
    assert.equal(branchState(readWorktreeState(env, dir), "main").blockedLast, false);
  } finally {
    fake.close();
  }
});

// 4. Isolated GET /api/cli/checkpoints failure & server receivedAt clock skew
test("resumeHere survives a GET /api/cli/checkpoints failure and compares receivedAt over skewed capturedAt", async () => {
  const { dir, git } = makeRepo("git@github.com:acme/checkpoint-resilience.git");
  const commit = git("rev-parse", "HEAD");
  const savedAt = 1_700_000_000_000;
  let mode = "fail-checkpoint";
  const fake = await fakeServer((req, res) => {
    if (req.url.startsWith("/api/cli/checkpoints") && req.method === "GET") {
      if (mode === "fail-checkpoint") return jsonRes(res, 503, { error: "checkpoint db down" });
      return jsonRes(res, 200, {
        ok: true,
        checkpoint: {
          // Skewed laptop clock thinks capturedAt is BEFORE savedAt, but server receivedAt is AFTER savedAt
          capturedAt: savedAt - 30_000,
          receivedAt: savedAt + 120_000,
          source: "claude-code",
          event: "PostToolUse",
          branch: "main",
          commit,
          changedFiles: ["skewed.ts"],
        },
      });
    }
    if (req.body?.params?.name === "prepare_handoff") {
      return jsonRes(res, 200, {
        jsonrpc: "2.0",
        id: req.body.id,
        result: {
          structuredContent: {
            ok: true,
            revision: 3,
            receiptId: "r-3",
            sourceAgent: "codex",
            savedAt,
            proposal: {
              schemaVersion: 1,
              goal: "Checkpoint test",
              constraints: [],
              decisions: [],
              completed: [],
              unverified: [],
              blockers: [],
              nextAction: "Check skew",
              sources: [],
              repo: { repository: "acme/checkpoint-resilience", branch: "main", commit, dirty: false },
            },
          },
        },
      });
    }
    return jsonRes(res, 200, { ok: true });
  });
  try {
    const env = tempEnv({ HYPHER_API_URL: fake.url });
    saveCredential(KEY, env);
    saveLink("acme/checkpoint-resilience", { projectId: "p1", projectName: "CheckpointRes" }, env);

    const res1 = await resumeHere({ env, cwd: dir, destination: "claude-code", now: savedAt + 180_000 });
    assert.equal(res1.status, "ready", "checkpoint GET 503 must not fail prepare_handoff resume");
    assert.equal(res1.checkpoint, null);

    mode = "skewed-clock";
    const res2 = await resumeHere({ env, cwd: dir, destination: "claude-code", now: savedAt + 180_000 });
    assert.equal(res2.status, "ready");
    assert.ok(res2.checkpoint, "receivedAt > savedAt should show checkpoint even when laptop capturedAt is skewed");
    assert.deepEqual(res2.checkpoint.changedFiles, ["skewed.ts"]);
  } finally {
    fake.close();
  }
});

// 5. Outbox flush race does not resurrect replaced checkpoint & records dropped count
test("flushOutbox does not resurrect a concurrently replaced checkpoint and tracks dropped count", async () => {
  const env = tempEnv();
  const first = enqueue({ kind: "checkpoint", key: "acme/race#main", body: { n: 1, capturedAt: 100 } }, { env, now: 100 });
  const client = {
    base: "http://127.0.0.1:9",
    send: async () => {
      // Simulate concurrent enqueue replacing `first` while POST is in flight
      enqueue({ kind: "checkpoint", key: "acme/race#main", body: { n: 2, capturedAt: 200 } }, { env, now: 200 });
      throw new HypherUnavailable("http://127.0.0.1:9", "timeout");
    },
  };
  await flushOutbox(client, { env, now: 250 });
  const remaining = listOutbox(env);
  assert.equal(remaining.length, 1, "old replaced checkpoint must not be resurrected");
  assert.equal(remaining[0].item.body.n, 2);
  assert.notEqual(remaining[0].item.id, first.id);

  // Drop a 400 item and verify outboxDroppedCount increments
  const badClient = { base: "http://127.0.0.1:9", send: async () => ({ ok: false, status: 400, json: { error: "bad" } }) };
  const dropped = await flushOutbox(badClient, { env, now: 300, force: true });
  assert.equal(dropped.dropped, 1);
  assert.equal(outboxDroppedCount(env), 1);
});

// 6. Explicit --agent flag wins over CLAUDECODE=1 in hypher resume
test("hypher resume --agent explicit flag overrides CLAUDECODE environment variable", async () => {
  const { dir, git } = makeRepo("git@github.com:acme/agent-flag.git");
  const commit = git("rev-parse", "HEAD");
  let seenDestination = null;
  const fake = await fakeServer((req, res) => {
    if (req.url.startsWith("/api/cli/checkpoints")) return jsonRes(res, 200, { ok: true, checkpoint: null });
    if (req.body?.params?.name === "prepare_handoff") {
      seenDestination = req.body.params.arguments?.destination;
      return jsonRes(res, 200, {
        jsonrpc: "2.0",
        id: req.body.id,
        result: {
          structuredContent: {
            ok: true,
            revision: 1,
            receiptId: "r-1",
            sourceAgent: "codex",
            savedAt: Date.now() - 10_000,
            proposal: {
              schemaVersion: 1,
              goal: "Test flag",
              constraints: [],
              decisions: [],
              completed: [],
              unverified: [],
              blockers: [],
              nextAction: "Next",
              sources: [],
              repo: { repository: "acme/agent-flag", branch: "main", commit, dirty: false },
            },
          },
        },
      });
    }
    return jsonRes(res, 200, { ok: true });
  });
  try {
    const env = tempEnv({ HYPHER_API_URL: fake.url, CLAUDECODE: "1" });
    saveCredential(KEY, env);
    saveLink("acme/agent-flag", { projectId: "p1", projectName: "AgentFlag" }, env);
    const res = await runCli(["resume", "--agent", "codex"], env, dir);
    assert.equal(res.code, 0, res.out);
    assert.equal(seenDestination, "codex");
  } finally {
    fake.close();
  }
});

// 7. api.mjs logs sent.jsonl after fetch with HTTP status or error
test("api.mjs records response status or failure in sent.jsonl after fetch completes", async () => {
  const env = tempEnv({ HYPHER_API_URL: "http://127.0.0.1:1" });
  const client = createClient({ env, apiKey: KEY, timeoutMs: 500 });
  await assert.rejects(() => client.send("POST", "/api/cli/checkpoints", { body: { branch: "main" } }), HypherUnavailable);
  const log = readFileSync(path.join(env.HOME, ".hypher", "state", "sent.jsonl"), "utf8").trim().split("\n");
  const entry = JSON.parse(log.at(-1));
  assert.equal(entry.status, null);
  assert.ok(entry.error, "failed request should record error metadata in sent.jsonl");
});

// 8. doctor flags broken shim and missing Claude MCP entry
test("doctor checks that the shim executes and flags a missing Claude MCP entry", async () => {
  const { dir } = makeRepo("git@github.com:acme/doc-check.git");
  const fake = await fakeServer((req, res) => {
    if (req.body?.params?.name === "list_projects") {
      return jsonRes(res, 200, { jsonrpc: "2.0", id: req.body.id, result: { structuredContent: { projects: [] } } });
    }
    return jsonRes(res, 200, { ok: true });
  });
  try {
    const bin = mkdtempSync(path.join(os.tmpdir(), "hypher-doc-bin-"));
    // Fake claude binary with no ~/.claude.json hypher MCP entry
    writeFileSync(path.join(bin, "claude"), '#!/bin/sh\n[ "$1" = "--version" ] && echo "2.1.300"\nexit 0\n');
    chmodSync(path.join(bin, "claude"), 0o755);

    const env = tempEnv({ HYPHER_API_URL: fake.url, PATH: `${bin}:${process.env.PATH}` });
    saveCredential(KEY, env);
    saveLink("acme/doc-check", { projectId: "p1", projectName: "DocCheck" }, env);
    writeConfig({ installedVersion: "0.3.2", apiBase: fake.url }, env);

    // Broken shim (points to nonexistent node)
    const shimDir = path.join(env.HOME, ".hypher", "bin");
    mkdirSync(shimDir, { recursive: true });
    const shimPath = path.join(shimDir, "hypher");
    writeFileSync(shimPath, '#!/bin/sh\nexec "/nonexistent/node" "/nonexistent/hypher.mjs" "$@"\n');
    chmodSync(shimPath, 0o755);

    // Claude hooks present, but NO ~/.claude.json MCP entry
    const claudeDir = path.join(env.HOME, ".claude");
    mkdirSync(claudeDir, { recursive: true });
    writeFileSync(path.join(claudeDir, "settings.json"), JSON.stringify(mergeClaudeHooks({}, shimPath)));

    const res = await runCli(["doctor"], env, dir);
    assert.equal(res.code, 1, res.out);
    assert.match(res.out, /✗ Hypher CLI 0\.3\.2.*shim failed/i);
    assert.match(res.out, /! Claude Code 2\.1\.300.*no hypher MCP entry/i);
  } finally {
    fake.close();
  }
});

// 9. MCP bridge: full flag on resume schema, cwd in withLedgerScope, hot-reloads credentials after init
test("mcp bridge supports resume full flag, honors args.cwd in withLedgerScope, and reloads credentials on demand", async () => {
  const resumeSchema = LOCAL_TOOLS.find((t) => t.name === "resume")?.inputSchema;
  assert.equal(resumeSchema?.properties?.full?.type, "boolean");

  const { dir } = makeRepo("git@github.com:acme/mcp-scope.git");
  const scoped = withLedgerScope(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_ledger", arguments: { cwd: dir } } },
    { env: tempEnv(), cwd: os.tmpdir() },
  );
  assert.equal(scoped.params.arguments.repository, "acme/mcp-scope");
  assert.equal(scoped.params.arguments.branch, "main");
  assert.equal("cwd" in scoped.params.arguments, false);

  // Hot-reload credentials when a bridge started before `hypher init`
  const fake = await fakeServer((req, res) => {
    if (req.body?.method === "tools/list") {
      return jsonRes(res, 200, {
        jsonrpc: "2.0",
        id: req.body.id,
        result: { tools: [{ name: "list_projects", inputSchema: { type: "object", properties: {} } }] },
      });
    }
    return jsonRes(res, 200, { jsonrpc: "2.0", id: req.body.id, result: {} });
  });
  try {
    const env = tempEnv({ HYPHER_API_URL: fake.url });
    const client = createClient({ env });
    assert.equal(client.apiKey, null);
    // User runs hypher init in another terminal while MCP bridge is running
    saveCredential(KEY, env);
    const listed = await handleMessage(client, { jsonrpc: "2.0", id: 2, method: "tools/list" }, { env, cwd: dir });
    assert.ok(listed.result.tools.some((t) => t.name === "list_projects"), "MCP bridge should pick up newly saved credentials");
  } finally {
    fake.close();
  }
});

// 10. doctor flags Codex MCP transport conflicts between ~/.codex/config.toml and repo .codex/config.toml
test("doctor flags Codex MCP transport conflicts in project-level and user-level config.toml", async () => {
  const { dir } = makeRepo("git@github.com:acme/codex-conflict.git");
  const fake = await fakeServer((req, res) => {
    if (req.body?.params?.name === "list_projects") {
      const projects = [{ id: "p1", name: "CodexConflict", githubRepo: "acme/codex-conflict" }];
      return jsonRes(res, 200, { jsonrpc: "2.0", id: req.body.id, result: { structuredContent: { projects } } });
    }
    return jsonRes(res, 200, { ok: true });
  });
  try {
    const bin = mkdtempSync(path.join(os.tmpdir(), "hypher-codex-doc-bin-"));
    writeFileSync(path.join(bin, "codex"), '#!/bin/sh\n[ "$1" = "--version" ] && echo "codex-cli 0.161.0"\nexit 0\n');
    chmodSync(path.join(bin, "codex"), 0o755);
    // Hide a real Claude Code on this machine: it has no hooks in the temp HOME, so doctor would report a second problem.
    writeFileSync(path.join(bin, "claude"), "#!/bin/sh\nexit 127\n", { mode: 0o755 });

    const env = tempEnv({ HYPHER_API_URL: fake.url, PATH: `${bin}:${process.env.PATH}` });
    saveCredential(KEY, env);
    saveLink("acme/codex-conflict", { projectId: "p1", projectName: "CodexConflict" }, env);
    writeConfig({ installedVersion: "0.4.0", apiBase: fake.url }, env);

    const shimDir = path.join(env.HOME, ".hypher", "bin");
    mkdirSync(shimDir, { recursive: true });
    const shimPath = path.join(shimDir, "hypher");
    writeFileSync(shimPath, '#!/bin/sh\necho "0.4.0"\n');
    chmodSync(shimPath, 0o755);

    const codexDir = path.join(env.HOME, ".codex");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      path.join(codexDir, "config.toml"),
      `[mcp_servers.hypher]\ncommand = ${JSON.stringify(shimPath)}\nargs = ["mcp"]\n`,
    );
    writeFileSync(path.join(codexDir, "AGENTS.md"), "<!-- hypher:begin -->\nhypher\n<!-- hypher:end -->\n");

    // Case 1: repo .codex/config.toml has url while ~/.codex/config.toml has command (stdio) -> ✗ broken
    mkdirSync(path.join(dir, ".codex"), { recursive: true });
    writeFileSync(
      path.join(dir, ".codex", "config.toml"),
      '[mcp_servers.hypher]\nurl = "https://www.hypher.app/api/mcp"\n',
    );
    const conflict = await runCli(["doctor"], env, dir);
    assert.equal(conflict.code, 1, conflict.out);
    assert.match(conflict.out, /✗ Project-level Codex.*conflicting transport/i);
    assert.match(conflict.out, /remove \[mcp_servers\.hypher\] from \.codex\/config\.toml/i);

    // Case 2: both files use url -> ! warning, exit 0
    writeFileSync(
      path.join(codexDir, "config.toml"),
      '[mcp_servers.hypher]\nurl = "https://www.hypher.app/api/mcp"\n',
    );
    const sameTransport = await runCli(["doctor"], env, dir);
    assert.equal(sameTransport.code, 0, sameTransport.out);
    assert.match(sameTransport.out, /! Project-level Codex.*overrides your user-level/i);

    // Case 3: user-level ~/.codex/config.toml itself mixes command and url -> ✗ broken
    writeFileSync(
      path.join(codexDir, "config.toml"),
      `[mcp_servers.hypher]\ncommand = ${JSON.stringify(shimPath)}\nargs = ["mcp"]\nurl = "https://www.hypher.app/api/mcp"\n`,
    );
    const mixedUser = await runCli(["doctor"], env, dir);
    assert.equal(mixedUser.code, 1, mixedUser.out);
    assert.match(mixedUser.out, /✗ Codex 0\.161\.0.*mixes both `command`.*and `url`/i);
  } finally {
    fake.close();
  }
});
