import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createClient } from "../src/api.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { saveLink } from "../src/config.mjs";
import { handleClaudeHook } from "../src/hooks/index.mjs";
import { flushVerdicts, queueVerdict, verdictReport } from "../src/verdictReports.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;

function makeTempWorld(url = "http://127.0.0.1:9") {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-verdicts-"));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(repo, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url };
  return { root, home, repo, env, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function initGitRepo(dir, remote = "git@github.com:acme/widgets.git") {
  const sh = (...args) => execFileSync("git", args, {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "t@e.st", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "t@e.st" },
  }).trim();
  sh("init", "-q", "-b", "main");
  sh("remote", "add", "origin", remote);
  writeFileSync(path.join(dir, "README.md"), "# widgets\n");
  sh("add", "-A");
  sh("commit", "-q", "-m", "Initial");
  return sh("rev-parse", "HEAD");
}

function startFakeServer(handler) {
  return new Promise((resolve) => {
    const requests = [];
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => { raw += chunk; });
      req.on("end", () => {
        let body = null;
        try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
        requests.push({ method: req.method, url: req.url, body });
        handler(req, res, body, requests);
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise((done) => {
          server.closeAllConnections?.();
          server.close(() => done());
        }),
      });
    });
  });
}

function verdictFiles(home) {
  const dir = path.join(home, ".hypher", "state", "verdicts");
  try { return readdirSync(dir).filter((name) => name.endsWith(".json")); } catch { return []; }
}

test("verdictReport converts files to filesChanged count and leaks no canary file name", () => {
  const world = makeTempWorld();
  try {
    const canary = "SUPER_SECRET_CANARY_FILENAME_98765.ts";
    const report = verdictReport({
      kind: "edited-since",
      stop: false,
      ahead: 0,
      files: ["README.md", canary],
      filesUnavailable: false,
      commitMissing: false,
      shallow: false,
      branchNote: "on branch feat",
      current: { repository: "acme/widgets", branch: "feat", commit: "abc", tree: "def" },
    });
    assert.deepEqual(report, { kind: "edited-since", stop: false, ahead: 0, filesChanged: 2 });
    assert.equal("files" in report, false);
    assert.equal(JSON.stringify(report).includes(canary), false);
    assert.equal(verdictReport(null), null);
    assert.equal(verdictReport({}), null);

    queueVerdict(world.env, { receiptId: "receipt-1", verdict: { kind: "edited-since", stop: false, files: [canary] }, now: 1000 });
    const names = verdictFiles(world.home);
    assert.equal(names.length, 1);
    const stored = readFileSync(path.join(world.home, ".hypher", "state", "verdicts", names[0]), "utf8");
    assert.equal(stored.includes(canary), false);
    assert.match(stored, /"filesChanged":\s*1/);
  } finally {
    world.cleanup();
  }
});

test("flushVerdicts sends a queued report to /api/cli/verdicts and removes the file on 200", async () => {
  const server = await startFakeServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, code: "recorded" }));
  });
  const world = makeTempWorld(server.url);
  try {
    saveCredential(KEY, world.env);
    queueVerdict(world.env, { receiptId: "rcpt_123", verdict: { kind: "behind", stop: true, behind: 2, shallow: true }, now: 1000 });
    assert.equal(verdictFiles(world.home).length, 1);

    await flushVerdicts(createClient({ env: world.env, timeoutMs: 2000 }), { env: world.env, now: 2000 });
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, "POST");
    assert.equal(server.requests[0].url, "/api/cli/verdicts");
    assert.deepEqual(server.requests[0].body, {
      receiptId: "rcpt_123",
      verdict: { kind: "behind", stop: true, behind: 2, shallow: true },
    });
    assert.equal(verdictFiles(world.home).length, 0);
  } finally {
    await server.close();
    world.cleanup();
  }
});

test("flushVerdicts drops a file on 404, retries on 500 up to 5 attempts, and never throws when server is down", async () => {
  let status = 404;
  const server = await startFakeServer((req, res) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "nope" }));
  });
  const world = makeTempWorld(server.url);
  try {
    saveCredential(KEY, world.env);
    const client = createClient({ env: world.env, timeoutMs: 2000 });

    queueVerdict(world.env, { receiptId: "rcpt_404", verdict: { kind: "identical", stop: false }, now: 1000 });
    await flushVerdicts(client, { env: world.env, now: 2000 });
    assert.equal(verdictFiles(world.home).length, 0, "404 removes the file");

    status = 500;
    queueVerdict(world.env, { receiptId: "rcpt_500", verdict: { kind: "diverged", stop: true }, now: 1000 });
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await flushVerdicts(client, { env: world.env, now: 2000 + attempt * 1000 });
      assert.equal(verdictFiles(world.home).length, 1, `attempt ${attempt} keeps the file`);
    }
    await flushVerdicts(client, { env: world.env, now: 7000 });
    assert.equal(verdictFiles(world.home).length, 0, "fifth failure removes the file");

    // Server closed: resolves cleanly without throwing.
    await server.close();
    queueVerdict(world.env, { receiptId: "rcpt_down", verdict: { kind: "identical", stop: false }, now: 1000 });
    await flushVerdicts(client, { env: world.env, now: 2000 });
    assert.equal(verdictFiles(world.home).length, 1);
  } finally {
    await server.close().catch(() => {});
    world.cleanup();
  }
});

test("queueVerdict caps stored files at 50 (newest kept) and flushVerdicts sends at most limit per call", async () => {
  const server = await startFakeServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, code: "recorded" }));
  });
  const world = makeTempWorld(server.url);
  try {
    saveCredential(KEY, world.env);
    for (let i = 0; i < 55; i += 1) {
      queueVerdict(world.env, { receiptId: `rcpt_${i}`, verdict: { kind: "identical", stop: false }, now: 1000 + i });
    }
    assert.equal(verdictFiles(world.home).length, 50);

    const client = createClient({ env: world.env, timeoutMs: 2000 });
    await flushVerdicts(client, { env: world.env, now: 5000, limit: 5 });
    assert.equal(server.requests.length, 5);
    assert.deepEqual(server.requests.map((r) => r.body.receiptId), ["rcpt_5", "rcpt_6", "rcpt_7", "rcpt_8", "rcpt_9"]);
    assert.equal(verdictFiles(world.home).length, 45);
  } finally {
    await server.close();
    world.cleanup();
  }
});

test("end-to-end: SessionStart queues one verdict without sending it, and Stop flushes it", async () => {
  const server = await startFakeServer((req, res, body) => {
    if (req.url === "/api/mcp" && body?.params?.name === "prepare_handoff") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          structuredContent: {
            ok: true,
            status: 200,
            revision: 4,
            receiptId: "rcpt_e2e_1",
            sourceAgent: "codex",
            savedAt: Date.now() - 60_000,
            proposal: {
              schemaVersion: 1,
              goal: "Ship verdict reporting",
              constraints: [],
              decisions: [{ decision: "Keep queue separate", reason: "Outbox stays checkpoints only" }],
              completed: [],
              unverified: [],
              blockers: [],
              nextAction: "Run CLI tests",
              sources: [{ ref: "session", kind: "agent_report" }],
              repo: { repository: "acme/widgets", branch: "main", commit: worldCommit, dirty: false },
            },
          },
        },
      }));
      return;
    }
    if (req.url?.startsWith("/api/cli/checkpoints")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, checkpoint: null }));
      return;
    }
    if (req.url === "/api/cli/verdicts") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, code: "recorded" }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });
  const world = makeTempWorld(server.url);
  const worldCommit = initGitRepo(world.repo);
  try {
    saveCredential(KEY, world.env);
    saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, world.env);

    const startOut = await handleClaudeHook("SessionStart", { cwd: world.repo, source: "startup" }, world.env);
    assert.ok(startOut?.hookSpecificOutput?.additionalContext);
    assert.equal(verdictFiles(world.home).length, 1, "SessionStart queued one verdict file");
    assert.equal(server.requests.filter((r) => r.url === "/api/cli/verdicts").length, 0, "SessionStart never sends verdict");

    await handleClaudeHook("Stop", { cwd: world.repo }, world.env);
    const verdictPosts = server.requests.filter((r) => r.url === "/api/cli/verdicts");
    assert.equal(verdictPosts.length, 1, "Stop flushed the verdict");
    assert.deepEqual(verdictPosts[0].body, {
      receiptId: "rcpt_e2e_1",
      verdict: { kind: "identical", stop: false },
    });
    assert.equal(verdictFiles(world.home).length, 0, "verdict file removed after Stop flush");
  } finally {
    await server.close();
    world.cleanup();
  }
});
