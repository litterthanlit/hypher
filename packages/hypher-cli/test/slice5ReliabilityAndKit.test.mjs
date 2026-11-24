import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { main } from "../src/cli.mjs";
import { withFileLock } from "../src/fsutil.mjs";
import { isCheckCommand, parseCheckCommand } from "../src/evidence.mjs";
import { saveCredential, loadCredential } from "../src/credentials.mjs";
import { saveLink } from "../src/config.mjs";
import { enqueue, flushOutbox, listOutbox } from "../src/outbox.mjs";
import { createClient } from "../src/api.mjs";
import { readWorktreeState, writeWorktreeState } from "../src/state.mjs";
import { runHumanLedgerAction } from "../src/commands/humanAction.mjs";
import { canPromptTouchId } from "../src/touchId.mjs";
import { discoverRepoRules } from "../src/seedRules.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;
const FRESH_KEY = `hyp_${"fedcba9876543210".repeat(4)}`;
const HUMAN_TOK = `hyh_${"abcdef0123456789".repeat(4)}`;

function makeWorld(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-slice5-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", "git@github.com:acme/widgets.git");
  writeFileSync(path.join(repo, "README.md"), "# Widgets\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  return { root, home, repo, git };
}

async function runCli(argv, { env, cwd, isTTY = false }) {
  const out = [];
  const err = [];
  const code = await main(argv, {
    env,
    cwd,
    isTTY,
    stdout: { write: (s) => out.push(String(s)) },
    stderr: { write: (s) => err.push(String(s)) },
    stdin: Readable.from([]),
  });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

test("withFileLock serializes critical sections and recovers from a dead-PID or stale lockfile", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hypher-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, "state.json");
  const lockFile = `${target}.lock`;

  // Plant a stale lock with a non-existent PID
  writeFileSync(lockFile, JSON.stringify({ pid: 999_999_999, at: Date.now() - 60_000 }));
  const old = new Date(Date.now() - 60_000);
  utimesSync(lockFile, old, old);

  const result = withFileLock(target, () => {
    writeFileSync(target, '{"count":1}\n');
    return 42;
  });
  assert.equal(result, 42);
  assert.equal(readFileSync(target, "utf8"), '{"count":1}\n');
});

test("evidence allowlist accepts quoted test filters, ./gradlew, ./mvnw, turbo, nx, deno, swift, and [slug] paths without a shell", () => {
  const parsed = parseCheckCommand('npx vitest run -t "handles guest checkout" src/app/[slug]/route.test.ts');
  assert.ok(parsed, "expected quoted vitest filter + [slug] path to parse");
  assert.deepEqual(parsed.steps[0].args, [
    "vitest",
    "run",
    "-t",
    "handles guest checkout",
    "src/app/[slug]/route.test.ts",
  ]);

  for (const good of [
    'pytest -k "test_auth and not slow"',
    'go test -run "TestCart" ./...',
    "./gradlew test --no-daemon",
    "./mvnw verify -B",
    "turbo run test lint",
    "nx test web",
    "deno test",
    "swift test",
  ]) {
    assert.equal(isCheckCommand(good), true, `expected allowlisted: ${good}`);
  }

  const fakeSecret = ["ghp", "_", "B".repeat(36)].join("");
  for (const bad of [
    'pytest -k "$(whoami)"',
    'pytest -k "`id`"',
    'pytest -k "$HOME"',
    "./arbitrary.sh test",
    `pytest -k "${fakeSecret}"`,
    "npm test; cat /etc/passwd",
  ]) {
    assert.equal(isCheckCommand(bad), false, `expected refused: ${bad}`);
  }
});

test("init reconnects automatically when stored key returns 401, and flushOutbox does not burn attempts on 401", async (t) => {
  const w = makeWorld(t);
  let deviceIssued = false;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
      if (req.url === "/api/mcp" && req.headers.authorization === `Bearer ${KEY}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body?.id ?? null, error: { code: -32001, message: "unauth" } }));
        return;
      }
      if (req.url === "/api/cli/checkpoints" && req.headers.authorization === `Bearer ${KEY}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "unauthorized" }));
        return;
      }
      if (req.url === "/api/cli/device" && req.method === "POST") {
        deviceIssued = true;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          deviceCode: `hdc_${"1".repeat(64)}`,
          userCode: "NEW-KEY",
          verificationUri: "http://127.0.0.1/connect",
          verificationUriComplete: "http://127.0.0.1/connect?code=NEW-KEY",
          expiresIn: 60,
          interval: 0.01,
        }));
        return;
      }
      if (req.url === "/api/cli/device/token" && req.method === "POST") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          status: "approved",
          apiKey: FRESH_KEY,
          keyId: "k-fresh",
          keyName: "Hypher CLI · Fresh",
        }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body?.id ?? 1, result: { structuredContent: { projects: [] }, content: [] } }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const env = { HOME: w.home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url };
  saveCredential(KEY, env);

  // 1. Outbox 401 preserves attempts = 0 so queued crash checkpoints are not dropped
  enqueue({ kind: "checkpoint", key: "acme/widgets#main", body: { branch: "main", capturedAt: 1000 } }, { env, now: 1000 });
  const flushed = await flushOutbox(createClient({ env, apiKey: KEY }), { env, now: 2000, force: true });
  assert.equal(flushed.unavailable, true);
  assert.equal(listOutbox(env)[0].item.attempts, 0, "401 must not burn attempts toward MAX_ATTEMPTS");

  // 2. `hypher init` detects 401 on stored key and runs device flow to replace it with FRESH_KEY
  const reinit = await runCli(["init", "--yes", "--no-browser", "--no-path"], { env, cwd: w.repo });
  assert.equal(reinit.code, 0, reinit.stderr);
  assert.equal(deviceIssued, true, "expected init to trigger device reconnect when stored key returns 401");
  assert.equal(loadCredential(env).apiKey, FRESH_KEY);
});

test("Touch ID gating blocks non-TTY and agent shells, and unlocks sub-second human approve + updates baseRevision", async (t) => {
  const w = makeWorld(t);
  assert.equal(canPromptTouchId({ isTTY: false, env: {}, platform: "darwin" }), false);
  assert.equal(canPromptTouchId({ isTTY: true, env: { CLAUDECODE: "1" }, platform: "darwin" }), false);
  assert.equal(canPromptTouchId({ isTTY: true, env: { CODEX_SANDBOX: "seatbelt" }, platform: "darwin" }), false);
  assert.equal(canPromptTouchId({ isTTY: true, env: {}, platform: "linux" }), false);
  assert.equal(canPromptTouchId({ isTTY: true, env: {}, platform: "darwin" }), true);

  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
      requests.push({ url: req.url, method: req.method, body, auth: req.headers.authorization });
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/api/cli/human" && req.method === "POST") {
        res.end(JSON.stringify({ ok: true, action: body.action, itemId: body.itemId, code: "approved", revision: 9 }));
        return;
      }
      res.end(JSON.stringify({ ok: false, error: "unexpected" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const env = { HOME: w.home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: `http://127.0.0.1:${server.address().port}` };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  writeWorktreeState(env, w.repo, { repository: "acme/widgets", projectId: "p1", baseRevision: 4 });

  const result = await runHumanLedgerAction({
    env,
    cwd: w.repo,
    action: "approve",
    itemId: "d-1",
    io: { env, isTTY: true, out: () => {}, err: () => {} },
    biometric: {
      canPrompt: () => true,
      unlockHumanToken: () => ({ ok: true, token: HUMAN_TOK }),
      saveHumanToken: () => true,
    },
  });
  assert.equal(result.ok, true, result.message);
  assert.match(result.message, /d-1 approved \(revision 9\)/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/cli/human");
  assert.equal(requests[0].auth, `Bearer ${HUMAN_TOK}`);
  assert.equal(readWorktreeState(env, w.repo).baseRevision, 9, "local baseRevision updated after human approval");
});

test("daily-kit CLI commands: hypher note, hypher dont, hypher search --retired, and hypher seed", async (t) => {
  const w = makeWorld(t);
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
      requests.push({ url: req.url, method: req.method, body });
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/api/cli/capture" && req.method === "POST") {
        if (body.kind === "note") return res.end(JSON.stringify({ ok: true, projectName: "Widgets", id: "obj_1" }));
        if (body.kind === "constraint") return res.end(JSON.stringify({ ok: true, projectName: "Widgets", itemId: "c-4", origin: "agent", revision: 5 }));
        if (body.kind === "seed") return res.end(JSON.stringify({ ok: true, projectName: "Widgets", addedCount: body.rules.length, revision: 6 }));
      }
      if (req.url === "/api/mcp" && req.method === "POST" && body?.params?.name === "search_ledger") {
        return res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            structuredContent: {
              ok: true,
              query: body.params.arguments.query,
              includeRetired: body.params.arguments.includeRetired,
              matches: [
                { projectId: "p1", projectName: "Widgets", kind: "decision", id: "d-2", text: "Legacy OAuth callback", status: "retired", origin: "agent", branch: "main" },
              ],
            },
            content: [{ type: "text", text: "[Widgets · main] d-2 (decision, retired): Legacy OAuth callback" }],
          },
        }));
      }
      res.end(JSON.stringify({ ok: false, error: "unexpected" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const env = { HOME: w.home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: `http://127.0.0.1:${server.address().port}` };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  // 1. hypher note
  const noted = await runCli(["note", "Webhook needs raw body buffer"], { env, cwd: w.repo });
  assert.equal(noted.code, 0, noted.stderr);
  assert.match(noted.stdout, /Widgets/);

  // 2. hypher dont (non-TTY -> fast capture + c-4)
  const dontRes = await runCli(["dont", "Never upload transcripts"], { env, cwd: w.repo });
  assert.equal(dontRes.code, 0, dontRes.stderr);
  assert.match(dontRes.stdout, /c-4/);

  // 3. hypher search --retired
  const searched = await runCli(["search", "OAuth", "--retired"], { env, cwd: w.repo });
  assert.equal(searched.code, 0, searched.stderr);
  assert.match(searched.stdout, /Legacy OAuth callback/);
  const searchCall = requests.find((r) => r.url === "/api/mcp" && r.body?.params?.name === "search_ledger");
  assert.equal(searchCall.body.params.arguments.includeRetired, true);

  // 4. hypher seed --dry-run and hypher seed --yes (filters secrets & Hypher's own block)
  const fakeSecret = ["ghp", "_", "C".repeat(36)].join("");
  writeFileSync(
    path.join(w.repo, "CLAUDE.md"),
    `# Rules\n- Never modify golden fixtures without flagging PR\n- Secret line ${fakeSecret} must never leave\n`
  );
  mkdirSync(path.join(w.repo, ".cursor", "rules"), { recursive: true });
  writeFileSync(
    path.join(w.repo, ".cursor", "rules", "api.mdc"),
    `---\ndescription: API rules\n---\n- Always validate request bodies with size limits\n`
  );
  const discovered = discoverRepoRules(w.repo);
  assert.equal(discovered.length, 2);
  assert.ok(discovered.every((r) => !r.text.includes(fakeSecret)));

  const dry = await runCli(["seed", "--dry-run"], { env, cwd: w.repo });
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stdout, /Never modify golden fixtures/);

  const seeded = await runCli(["seed", "--yes"], { env, cwd: w.repo });
  assert.equal(seeded.code, 0, seeded.stderr);
  assert.match(seeded.stdout, /2/);
});
