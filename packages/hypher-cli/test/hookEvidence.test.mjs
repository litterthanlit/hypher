/**
 * M3b Slice 3 tests: allowlisted Bash evidence capture, secret/credential drop,
 * privacy canaries (stdout/stderr/error never read or stored), PostToolUse and
 * PostToolUseFailure hooks, throttle bypass for checks, D1 checkpoint carry-through,
 * older-server downgrade fallbacks, and seal merge (v1 + ledger) without spoofing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveLink } from "../src/config.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { extractBashEvidence, isCheckCommand, parseFailureExitCode, readLocalEvidence, recordLocalEvidence } from "../src/evidence.mjs";
import { handleClaudeHook } from "../src/hooks/index.mjs";
import { flushOutbox, listOutbox } from "../src/outbox.mjs";
import { createClient } from "../src/api.mjs";
import { HOOK_EVIDENCE_DOWNGRADE_LINE, resumeHere, sealHere } from "../src/session.mjs";
import { evidenceInput } from "../src/commands/seal.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;

function allFiles(dir) {
  const found = [];
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const full = path.join(current, name);
      if (statSync(full).isDirectory()) walk(full);
      else found.push(full);
    }
  };
  walk(dir);
  return found;
}

function makeRepo(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-hook-evidence-"));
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
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  const commit = git("rev-parse", "HEAD");
  return { root, home, repo, git, commit };
}

test("isCheckCommand allows standard check verbs and refuses shells, pipes, and secrets", () => {
  const allowed = [
    "npm test",
    "npm run typecheck",
    "npm --prefix hypher-web run test:web",
    "pnpm test",
    "pnpm typecheck",
    "yarn lint",
    "bun test",
    "npx vitest run",
    "npx tsc --noEmit",
    "npx prettier --check src/",
    "node --test packages/hypher-cli/test/core.test.mjs",
    "pytest -q",
    "python3 -m pytest tests/",
    "uv run ruff check .",
    "cargo test",
    "cargo clippy --all-targets",
    "go test ./...",
    "make check",
    "CI=true npm test",
    "cd hypher-web && npm run lint",
  ];
  for (const cmd of allowed) {
    assert.equal(isCheckCommand(cmd), true, `expected allowlisted: ${cmd}`);
  }

  const fakeGhToken = ["ghp", "1234567890abcdef1234567890abcdef1234"].join("_");
  const refused = [
    "",
    "ls -la",
    "cat README.md",
    "git status",
    "curl https://example.com",
    "npm install lodash",
    "npm run deploy",
    "npm test | tee out.log",
    "npm test; rm -rf /tmp/foo",
    "npm test > out.txt",
    "npm test $(whoami)",
    "npm test `id`",
    "npm test\necho hi",
    `npm test --token ${fakeGhToken}`,
    "API_KEY=abc npm test",
    "npm test --password=hunter2",
    "cd .. && rm -rf foo",
    "npm test & rm -rf ~/x",
    "npm test &",
    "npm test &&& npm test",
    "npx --package=evil-pkg vitest",
    "npx -p evil-pkg vitest",
    "npx -c evil vitest",
    "npx evil-pkg@1.0.0",
    "node -e process.exit(0) --test",
    "node --eval 1 --test",
    "node -r ./evil.cjs --test",
    "npm --script-shell=/bin/evil test",
    "npm --userconfig=/tmp/evil test",
    "make -f evil.mk check",
    "cd /tmp && npm test",
    "cd ../outside && npm test",
    "LD_PRELOAD=/tmp/evil.so npm test",
    "NODE_OPTIONS=--require=/tmp/evil.js npm test",
    `npm test ${"a".repeat(320)}`,
  ];
  for (const cmd of refused) {
    assert.equal(isCheckCommand(cmd), false, `expected refused: ${cmd}`);
  }
});

test("isCheckCommand accepts only known-safe flags for each tool", () => {
  const allowed = [
    "npm test -- --run",
    "npm run test:unit -- -t cart",
    "pnpm test --run",
    "npx vitest run --coverage --reporter=dot",
    "npx jest --ci --runInBand",
    "npx playwright test --project=chromium --grep checkout",
    "pytest -q -x -k cart tests/unit",
    "python -m pytest -k cart",
    "python -m unittest discover -s tests",
    "go test -run TestCart -count=1 -race ./...",
    "cargo test --workspace -- --nocapture",
    "cargo clippy --all-targets -- -D warnings",
    "make test lint",
    "gradle test --no-daemon",
    "gradle :app:test --continue",
    "mvn -B test -Dtest=CartTest",
    "dotnet test --no-build --filter Cart",
    "mix test --failed",
    "bundle exec rspec --fail-fast spec/cart",
    "eslint --max-warnings 0 src",
    "ruff check --diff .",
  ];
  for (const cmd of allowed) {
    assert.equal(isCheckCommand(cmd), true, `expected allowlisted: ${cmd}`);
  }

  const refused = [
    // npm treats flags after the script name as npm config.
    "npm test --script-shell=/tmp/x",
    "npm run test --userconfig=/tmp/x",
    "npm test -- --config=/tmp/evil.js",
    "npx vitest --config vitest.evil.ts",
    "npx playwright test -c /tmp/pw.config.ts",
    "npx prettier --check --plugin=/tmp/p.js src",
    "go test -exec /tmp/x ./...",
    "go test -exec=/tmp/x ./...",
    "go test -toolexec=/tmp/x ./...",
    "go test -overlay=/tmp/o.json ./...",
    "pytest -p evilplugin",
    "pytest -c /tmp/pytest.ini",
    "pytest -o addopts=-pevil",
    "python -m pytest --rootdir=/tmp",
    "pylint --load-plugins=evil src",
    "mvn test -Dexec.executable=sh",
    "mvn test -Dmaven.repo.local=/tmp/m2",
    "gradle test --init-script /tmp/x",
    "gradle :app:deploy",
    "gradle test -Dorg.gradle.jvmargs=-javaagent:/tmp/a.jar",
    "cargo test --config target.x.runner=sh",
    "cargo test --manifest-path /tmp/Cargo.toml",
    "eslint --rulesdir /tmp .",
    "eslint -c /tmp/eslintrc.js .",
    "eslint -f /tmp/formatter.js .",
    "dotnet test /tmp/evil.csproj",
    "dotnet test --logger custom",
    "make test SHELL=/tmp/sh",
    "make test deploy",
    "bundle exec rspec -r /tmp/evil.rb",
    "node --test --test-reporter=./evil.mjs",
    "tsc -p /tmp/tsconfig.json",
    "vitest ../outside",
    "ruff check --fix .",
  ];
  for (const cmd of refused) {
    assert.equal(isCheckCommand(cmd), false, `expected refused: ${cmd}`);
  }
});

test("parseFailureExitCode extracts integer 1..255 and never returns error text", () => {
  assert.equal(parseFailureExitCode("Command exited with exit code 2"), 2);
  assert.equal(parseFailureExitCode("exit status 127: not found"), 127);
  assert.equal(parseFailureExitCode("exited with code 1\nCANARY_ERROR_BODY"), 1);
  assert.equal(parseFailureExitCode("exit code 0"), 1);
  assert.equal(parseFailureExitCode("exit code 999"), 1);
  assert.equal(parseFailureExitCode("something failed without a number"), 1);
  assert.equal(parseFailureExitCode(null), 1);
});

test("extractBashEvidence handles PostToolUse, PostToolUseFailure, interrupts, and ignores stdout/stderr/error", () => {
  const canary = "CANARY_NEVER_READ_9944";
  const ok = extractBashEvidence("PostToolUse", {
    tool_name: "Bash",
    tool_input: { command: "npm test" },
    tool_response: { stdout: canary, stderr: canary, interrupted: false },
  });
  assert.deepEqual(ok, { command: "npm test", exitCode: 0 });

  const interruptedOk = extractBashEvidence("PostToolUse", {
    tool_name: "Bash",
    tool_input: { command: "npm test" },
    tool_response: { stdout: canary, interrupted: true },
  });
  assert.equal(interruptedOk, null);

  const fail = extractBashEvidence("PostToolUseFailure", {
    tool_name: "Bash",
    tool_input: { command: "npx tsc --noEmit" },
    error: `Command exited with status 2\n${canary}`,
    is_interrupt: false,
  });
  assert.deepEqual(fail, { command: "npx tsc --noEmit", exitCode: 2 });
  assert.equal(JSON.stringify(fail).includes(canary), false);

  const interruptedFail = extractBashEvidence("PostToolUseFailure", {
    tool_name: "Bash",
    tool_input: { command: "npx tsc --noEmit" },
    error: "Command exited with status 130",
    is_interrupt: true,
  });
  assert.equal(interruptedFail, null);
});

test("PostToolUse / PostToolUseFailure bypass 60s Bash throttle for checks, keep privacy canaries out, and attach up to 3 checks to checkpoints", async (t) => {
  const { home, repo } = makeRepo(t);
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file" };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  const canaryStdout = "CANARY_STDOUT_SECRET_771";
  const canaryStderr = "CANARY_STDERR_SECRET_772";
  const canaryError = "CANARY_ERROR_SECRET_773";
  const secretToken = ["ghp", "abcdef1234567890abcdef1234567890abcd"].join("_");

  // 1. Non-check Bash command starts the 60s Bash throttle.
  await handleClaudeHook("PostToolUse", {
    cwd: repo,
    tool_name: "Bash",
    tool_input: { command: "ls" },
    tool_response: { stdout: canaryStdout, stderr: canaryStderr, interrupted: false },
  }, env);
  assert.equal(listOutbox(env).length, 1);
  assert.equal(listOutbox(env)[0].item.body.evidence, undefined);

  // 2. Allowlisted failing check immediately after bypasses the 60s throttle!
  await handleClaudeHook("PostToolUseFailure", {
    cwd: repo,
    tool_name: "Bash",
    tool_input: { command: "npm test" },
    error: `Command exited with exit code 2\n${canaryError}`,
    is_interrupt: false,
  }, env);
  const afterFail = listOutbox(env)[0].item.body;
  assert.equal(afterFail.event, "PostToolUseFailure");
  assert.equal(afterFail.evidence.length, 1);
  assert.equal(afterFail.evidence[0].command, "npm test");
  assert.equal(afterFail.evidence[0].exitCode, 2);
  assert.equal(afterFail.evidence[0].capturedBy, "hook");

  // 3. Passing check immediately after also bypasses throttle and records exit 0.
  await handleClaudeHook("PostToolUse", {
    cwd: repo,
    tool_name: "Bash",
    tool_input: { command: "npm run typecheck" },
    tool_response: { stdout: canaryStdout, stderr: canaryStderr, interrupted: false },
  }, env);
  const afterPass = listOutbox(env)[0].item.body;
  assert.equal(afterPass.event, "PostToolUse");
  assert.equal(afterPass.evidence.length, 2);
  assert.equal(afterPass.evidence[0].command, "npm run typecheck");
  assert.equal(afterPass.evidence[0].exitCode, 0);

  // 4. Secret-carrying check command is silently dropped.
  await handleClaudeHook("PostToolUse", {
    cwd: repo,
    tool_name: "Bash",
    tool_input: { command: `npm test -- --key=${secretToken}` },
    tool_response: { stdout: canaryStdout, interrupted: false },
  }, env);
  assert.equal(readLocalEvidence(env, repo, "main").length, 2);

  // 5. Privacy check: none of the canaries or secret token ever touched disk under HOME.
  for (const file of allFiles(home)) {
    const content = readFileSync(file, "utf8");
    for (const bad of [canaryStdout, canaryStderr, canaryError, secretToken]) {
      assert.equal(content.includes(bad), false, `canary leaked into ${file}`);
    }
  }
});

test("flushOutbox retries without evidence/PostToolUseFailure when an older server returns HTTP 400", async (t) => {
  const { home, repo } = makeRepo(t);
  const received = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      received.push(body);
      if (body.evidence || body.event === "PostToolUseFailure") {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Unexpected field `evidence`; unknown event" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });

  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: `http://127.0.0.1:${server.address().port}` };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  await handleClaudeHook("PostToolUseFailure", {
    cwd: repo,
    tool_name: "Bash",
    tool_input: { command: "npm test" },
    error: "exit status 1",
    is_interrupt: false,
  }, env);

  const flushed = await flushOutbox(createClient({ env }), { env, force: true });
  assert.equal(flushed.sent, 1);
  assert.equal(flushed.dropped, 0);
  assert.equal(received.length, 2);
  assert.equal(received[0].event, "PostToolUseFailure");
  assert.ok(Array.isArray(received[0].evidence));
  assert.equal(received[1].event, "PostToolUse");
  assert.equal(received[1].evidence, undefined);
});

test("sealHere merges hook evidence with agent reports, prevents spoofing, and downgrades on older servers (v1 + ledger)", async (t) => {
  const { home, repo, commit } = makeRepo(t);
  let rejectHookCapturedBy = false;
  let ledgerOn = false;
  const sentPosts = [];
  const sentOps = [];

  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url.startsWith("/api/cli/checkpoints")) return json(200, { ok: true, checkpoint: null });
      if (req.url.startsWith("/api/mcp")) {
        const msg = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const name = msg.params?.name;
        const reply = (structured) => json(200, { jsonrpc: "2.0", id: msg.id, result: { structuredContent: structured, content: [{ type: "text", text: "ok" }] } });
        if (name === "prepare_handoff") {
          return reply({
            ok: true,
            revision: 1,
            receiptId: "rcpt-1",
            sourceAgent: "codex",
            savedAt: Date.now() - 60_000,
            ...(ledgerOn ? { ledgerNote: "Hypher handoff · Ledger: on\nGoal: Ship widgets\nNext: Run tests" } : {}),
            proposal: {
              schemaVersion: 1,
              goal: "Ship widgets",
              constraints: [],
              decisions: [{ decision: "Keep API plain", reason: "Easy to audit", status: "reported", sourceRefs: ["codex session"] }],
              completed: [],
              unverified: [],
              blockers: [],
              nextAction: "Run tests",
              sources: [{ ref: "codex session", kind: "agent_report" }],
              repo: { repository: "acme/widgets", branch: "main", commit, dirty: false },
            },
          });
        }
        if (name === "post_agent_event") {
          const proposal = msg.params.arguments.proposal;
          sentPosts.push(proposal);
          if (rejectHookCapturedBy && proposal.evidence?.some((e) => e.capturedBy === "hook")) {
            return reply({ ok: false, error: 'Invalid proposal.evidence[0].capturedBy: expected "agent"' });
          }
          return reply({ ok: true, code: "saved", revision: 2 });
        }
        if (name === "record_ops") {
          const ops = msg.params.arguments.ops;
          sentOps.push(ops);
          if (rejectHookCapturedBy && ops.some((op) => op.type === "evidence.record" && op.capturedBy === "hook")) {
            return reply({ ok: false, error: "Unexpected field capturedBy on evidence.record" });
          }
          return reply({ ok: true, code: "recorded", revision: 2 });
        }
      }
      return json(404, { ok: false });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });

  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: `http://127.0.0.1:${server.address().port}` };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  // Resume (v1) + capture hook evidence
  assert.equal((await resumeHere({ env, cwd: repo, destination: "claude-code" })).status, "ready");
  await handleClaudeHook("PostToolUse", {
    cwd: repo,
    tool_name: "Bash",
    tool_input: { command: "npm test" },
    tool_response: { stdout: "ok", interrupted: false },
  }, env);

  // Agent attempts to spoof capturedBy: "hook" on a check it didn't run through a hook
  const spoofAttempt = evidenceInput([{ command: "npx tsc --noEmit", exitCode: 0, capturedBy: "hook" }]);
  assert.equal(spoofAttempt[0].capturedBy, undefined, "evidenceInput strips capturedBy");

  const v1Seal = await sealHere({
    env,
    cwd: repo,
    agent: "claude-code",
    seal: { nextAction: "Ship", evidence: spoofAttempt },
  });
  assert.equal(v1Seal.ok, true, v1Seal.message);
  const v1Ev = sentPosts[0].evidence;
  assert.equal(v1Ev.find((e) => e.command === "npm test")?.capturedBy, "hook");
  assert.equal(v1Ev.find((e) => e.command === "npx tsc --noEmit")?.capturedBy, "agent");

  // Older server rejecting capturedBy: "hook" triggers downgrade retry + notice (v1)
  rejectHookCapturedBy = true;
  assert.equal((await resumeHere({ env, cwd: repo, destination: "claude-code" })).status, "ready");
  const downgradedV1 = await sealHere({ env, cwd: repo, agent: "claude-code", seal: { nextAction: "Ship" } });
  assert.equal(downgradedV1.ok, true, downgradedV1.message);
  assert.ok(downgradedV1.message.includes(HOOK_EVIDENCE_DOWNGRADE_LINE));
  assert.equal(sentPosts.at(-1).evidence[0].capturedBy, "agent");

  // Ledger mode: merges hook evidence and downgrades cleanly when older server rejects capturedBy
  ledgerOn = true;
  rejectHookCapturedBy = false;
  assert.equal((await resumeHere({ env, cwd: repo, destination: "claude-code" })).status, "ready");
  const ledgerOk = await sealHere({ env, cwd: repo, agent: "claude-code", seal: { nextAction: "Ship ledger" } });
  assert.equal(ledgerOk.ok, true, ledgerOk.message);
  assert.equal(sentOps[0].find((op) => op.type === "evidence.record")?.capturedBy, "hook");

  rejectHookCapturedBy = true;
  assert.equal((await resumeHere({ env, cwd: repo, destination: "claude-code" })).status, "ready");
  const ledgerDowngraded = await sealHere({ env, cwd: repo, agent: "claude-code", seal: { nextAction: "Ship ledger older" } });
  assert.equal(ledgerDowngraded.ok, true, ledgerDowngraded.message);
  assert.ok(ledgerDowngraded.message.includes(HOOK_EVIDENCE_DOWNGRADE_LINE));
  assert.equal(sentOps.at(-1).find((op) => op.type === "evidence.record")?.capturedBy, undefined);
});

test("sealHere syncs up to 8 hook checks to checkpoints (falling back to 3 on older servers) and sends clean-tree dirtyFingerprint in ledger mode", async (t) => {
  const { home, repo, commit } = makeRepo(t);
  let olderCheckpointCap = false;
  const checkpointBodies = [];
  const ledgerRepos = [];

  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url.startsWith("/api/cli/checkpoints") && req.method === "POST") {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        checkpointBodies.push(body);
        if (olderCheckpointCap && (body.evidence?.length ?? 0) > 3) {
          return json(400, { ok: false, error: "evidence must be a list of at most 3 items" });
        }
        return json(200, { ok: true, code: "recorded" });
      }
      if (req.url.startsWith("/api/cli/checkpoints")) return json(200, { ok: true, checkpoint: null });
      if (req.url.startsWith("/api/mcp")) {
        const msg = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const name = msg.params?.name;
        const reply = (structured) => json(200, { jsonrpc: "2.0", id: msg.id, result: { structuredContent: structured, content: [{ type: "text", text: "ok" }] } });
        if (name === "prepare_handoff") {
          return reply({
            ok: true,
            revision: 1,
            receiptId: "rcpt-1",
            sourceAgent: "codex",
            savedAt: Date.now() - 60_000,
            ledgerNote: "Hypher handoff · Ledger: on\nGoal: Ship widgets\nNext: Run checks",
            proposal: {
              schemaVersion: 1,
              goal: "Ship widgets",
              constraints: [],
              decisions: [],
              completed: [],
              unverified: [],
              blockers: [],
              nextAction: "Run checks",
              sources: [{ ref: "codex session", kind: "agent_report" }],
              repo: { repository: "acme/widgets", branch: "main", commit, dirty: false },
            },
          });
        }
        if (name === "record_ops") {
          ledgerRepos.push(msg.params.arguments.repo);
          return reply({ ok: true, code: "recorded", revision: 2 });
        }
      }
      return json(404, { ok: false });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });

  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: `http://127.0.0.1:${server.address().port}` };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  assert.equal((await resumeHere({ env, cwd: repo, destination: "claude-code" })).status, "ready");
  // Record 6 distinct allowlisted checks on this clean tree via PostToolUse.
  const commands = ["npm test", "npm run lint", "npm run typecheck", "npx vitest run", "pytest", "cargo test"];
  for (const command of commands) {
    await handleClaudeHook("PostToolUse", {
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command },
      tool_response: { stdout: "ok", interrupted: false },
    }, env);
  }

  checkpointBodies.length = 0;
  const sealed = await sealHere({ env, cwd: repo, agent: "claude-code", seal: { nextAction: "Done" } });
  assert.equal(sealed.ok, true, sealed.message);
  assert.equal(checkpointBodies.at(-1)?.evidence?.length, 6, "all 6 hook checks synced to checkpoint before seal");
  assert.equal(ledgerRepos[0].dirty, false);
  assert.match(String(ledgerRepos[0].dirtyFingerprint ?? ""), /^tree:[0-9a-f]{40}$/, "clean ledger seal carries tree fingerprint");

  // Against an older server that caps checkpoints at 3, sync falls back cleanly to 3 items.
  olderCheckpointCap = true;
  checkpointBodies.length = 0;
  assert.equal((await resumeHere({ env, cwd: repo, destination: "claude-code" })).status, "ready");
  const sealedOlder = await sealHere({ env, cwd: repo, agent: "claude-code", seal: { nextAction: "Done older" } });
  assert.equal(sealedOlder.ok, true, sealedOlder.message);
  assert.equal(checkpointBodies.at(-1)?.evidence?.length, 3, "falls back to 3 checks on older server 400");
});

test("sensitive or ambiguous command forms and env values never reach evidence buffer, outbox, requests, or logs (with safe positive control)", async (t) => {
  const { home, repo, commit } = makeRepo(t);
  const checkpointBodies = [];
  const sealProposals = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      const raw = Buffer.concat(chunks).toString("utf8");
      if (req.url.startsWith("/api/cli/checkpoints") && req.method === "POST") {
        checkpointBodies.push(JSON.parse(raw));
        return json(200, { ok: true, code: "recorded" });
      }
      if (req.url.startsWith("/api/cli/checkpoints")) return json(200, { ok: true, checkpoint: null });
      if (req.url.startsWith("/api/mcp")) {
        const msg = JSON.parse(raw);
        const name = msg.params?.name;
        const reply = (structured) => json(200, { jsonrpc: "2.0", id: msg.id, result: { structuredContent: structured, content: [{ type: "text", text: "ok" }] } });
        if (name === "prepare_handoff") {
          return reply({
            ok: true,
            revision: 1,
            receiptId: "rcpt-1",
            sourceAgent: "codex",
            savedAt: Date.now() - 60_000,
            proposal: {
              schemaVersion: 1,
              goal: "Ship widgets",
              constraints: [],
              decisions: [{ decision: "Keep API plain", reason: "Easy to audit", status: "reported", sourceRefs: ["codex session"] }],
              completed: [],
              unverified: [],
              blockers: [],
              nextAction: "Run tests",
              sources: [{ ref: "codex session", kind: "agent_report" }],
              repo: { repository: "acme/widgets", branch: "main", commit, dirty: false },
            },
          });
        }
        if (name === "post_agent_event") {
          sealProposals.push(msg.params.arguments.proposal);
          return reply({ ok: true, code: "saved", revision: 2 });
        }
      }
      return json(404, { ok: false });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });

  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: `http://127.0.0.1:${server.address().port}` };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  const syntheticMarker = "SYNTH_SENSITIVE_MARKER_991";
  const unsafeCommands = [
    `FOO=https://alice:${syntheticMarker}@db.example.test/app npm test`,
    `ENDPOINT=https://bob:${syntheticMarker}@api.example.test/v1 npx vitest run`,
    `CUSTOM_ENV=${syntheticMarker} npm test`,
    `CI=https://alice:${syntheticMarker}@example.test npm test`,
    `TZ=https://alice:${syntheticMarker}@example.test npm test`,
    `npx vitest run https://alice:${syntheticMarker}@example.test/spec`,
    `npm test -- -t alice:${syntheticMarker}@host`,
    "npm ci",
    "pytest --collect-only",
    "npx playwright test --list",
    "npm test -- --list",
    `cd https://alice:${syntheticMarker}@example.test/app && npm test`,
    `cd user:${syntheticMarker}@host && npm test`,
  ];

  for (const cmd of unsafeCommands) {
    assert.equal(isCheckCommand(cmd), false, `expected refused: ${cmd}`);
    assert.equal(extractBashEvidence("PostToolUse", {
      tool_name: "Bash",
      tool_input: { command: cmd },
      tool_response: { stdout: "ok", interrupted: false },
    }), null, `extractBashEvidence must drop: ${cmd}`);
    await handleClaudeHook("PostToolUse", {
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: cmd },
      tool_response: { stdout: "ok", interrupted: false },
    }, env);
    await handleClaudeHook("PostToolUseFailure", {
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: cmd },
      error: "Command exited with exit code 1",
      is_interrupt: false,
    }, env);
  }

  // Nothing unsafe was stored or rewritten into a bare runnable command.
  assert.deepEqual(readLocalEvidence(env, repo, "main"), []);
  for (const queued of listOutbox(env)) {
    assert.equal(queued.item.body.evidence, undefined);
  }

  // Positive control: explicitly safe env vars and check commands still flow end-to-end.
  const safeCommands = ["CI=true npm test", "NODE_ENV=test npx vitest run"];
  for (const cmd of safeCommands) {
    assert.equal(isCheckCommand(cmd), true, `expected allowlisted positive control: ${cmd}`);
    await handleClaudeHook("PostToolUse", {
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: cmd },
      tool_response: { stdout: "ok", interrupted: false },
    }, env);
  }
  assert.deepEqual(
    readLocalEvidence(env, repo, "main").map((item) => item.command),
    ["NODE_ENV=test npx vitest run", "CI=true npm test"],
  );

  assert.equal((await resumeHere({ env, cwd: repo, destination: "claude-code" })).status, "ready");
  const sealed = await sealHere({ env, cwd: repo, agent: "claude-code", seal: { nextAction: "Verify release" } });
  assert.equal(sealed.ok, true, sealed.message);
  await flushOutbox(createClient({ env }), { env, force: true });

  // Verify the positive control arrived on both checkpoints and seals, and the synthetic sensitive marker never appeared anywhere.
  const sentEvidenceCommands = checkpointBodies.flatMap((b) => (b.evidence ?? []).map((e) => e.command));
  assert.ok(sentEvidenceCommands.includes("CI=true npm test"));
  assert.ok(sentEvidenceCommands.includes("NODE_ENV=test npx vitest run"));
  const sealedEvidenceCommands = sealProposals.flatMap((p) => (p.evidence ?? []).map((e) => e.command));
  assert.ok(sealedEvidenceCommands.includes("CI=true npm test"));
  assert.ok(sealedEvidenceCommands.includes("NODE_ENV=test npx vitest run"));
  assert.equal(JSON.stringify(checkpointBodies).includes(syntheticMarker), false);
  assert.equal(JSON.stringify(sealProposals).includes(syntheticMarker), false);
  for (const file of allFiles(home)) {
    const content = readFileSync(file, "utf8");
    assert.equal(content.includes(syntheticMarker), false, `synthetic sensitive marker leaked into ${file}`);
  }
});

test("flushOutbox revalidates previously queued evidence and drops unsafe entries without rewriting them", async (t) => {
  const { home, repo, commit } = makeRepo(t);
  const received = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      received.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, code: "recorded" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });

  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: `http://127.0.0.1:${server.address().port}` };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  const syntheticQueued = "SYNTH_QUEUED_SENSITIVE_771";
  const now = Date.now();
  const tree = "1".repeat(40);
  const outboxDir = path.join(home, ".hypher", "state", "outbox");
  mkdirSync(outboxDir, { recursive: true });

  // Simulate an older CLI having written a queued checkpoint containing one unsafe check and one safe check.
  writeFileSync(
    path.join(outboxDir, `${now}-mixed.json`),
    JSON.stringify({
      id: `${now}-mixed`,
      kind: "checkpoint",
      key: "acme/widgets#main",
      queuedAt: now - 1_000,
      attempts: 0,
      nextAttemptAt: 0,
      body: {
        repository: "acme/widgets",
        branch: "main",
        commit,
        treeHash: tree,
        dirty: false,
        changedFiles: [],
        source: "claude-code",
        event: "PostToolUse",
        capturedAt: now - 1_000,
        evidence: [
          { command: `FOO=https://alice:${syntheticQueued}@db.example.test/app npm test`, exitCode: 0, tree, capturedBy: "hook", capturedAt: now - 1_000 },
          { command: "npx playwright test --list", exitCode: 0, tree, capturedBy: "hook", capturedAt: now - 1_000 },
          { command: `cd user:${syntheticQueued}@host && npm test`, exitCode: 0, tree, capturedBy: "hook", capturedAt: now - 1_000 },
          { command: "CI=true npm test", exitCode: 0, tree, capturedBy: "hook", capturedAt: now - 1_000 },
        ],
      },
    }),
    { mode: 0o600 },
  );

  // Also simulate a second queued checkpoint on another branch whose ONLY evidence item is unsafe.
  writeFileSync(
    path.join(outboxDir, `${now + 1}-onlyunsafe.json`),
    JSON.stringify({
      id: `${now + 1}-onlyunsafe`,
      kind: "checkpoint",
      key: "acme/widgets#feat/x",
      queuedAt: now - 500,
      attempts: 0,
      nextAttemptAt: 0,
      body: {
        repository: "acme/widgets",
        branch: "feat/x",
        commit,
        treeHash: tree,
        dirty: false,
        changedFiles: [],
        source: "claude-code",
        event: "PostToolUse",
        capturedAt: now - 500,
        evidence: [
          { command: `CUSTOM_VAR=${syntheticQueued} npx vitest run`, exitCode: 0, tree, capturedBy: "hook", capturedAt: now - 500 },
        ],
      },
    }),
    { mode: 0o600 },
  );

  const flushed = await flushOutbox(createClient({ env }), { env, force: true, now });
  assert.equal(flushed.sent, 2);
  assert.equal(received.length, 2);

  // Mixed item kept only the safe check and did not rewrite the unsafe one.
  assert.deepEqual(received[0].evidence.map((e) => e.command), ["CI=true npm test"]);
  // Unsafe-only item omitted evidence entirely instead of rewriting it.
  assert.equal(received[1].evidence, undefined);

  // Neither the outgoing requests nor any persisted file (sent.jsonl, uploaded/) contains the sensitive marker.
  assert.equal(JSON.stringify(received).includes(syntheticQueued), false);
  for (const file of allFiles(home)) {
    const content = readFileSync(file, "utf8");
    assert.equal(content.includes(syntheticQueued), false, `queued sensitive marker leaked into ${file}`);
  }
});

