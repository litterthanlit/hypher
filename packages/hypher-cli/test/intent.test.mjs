/**
 * M3b local-until-seal intent capture and subagent slice tests (docs/planning/M3b-Intent-Design.md).
 *
 * Covers:
 * - Pure extractors for TodoWrite, TaskCreate, TaskUpdate, and UserPromptSubmit (never reads descriptions/notes).
 * - Secret scanning: drops secret task titles and secret prompts (and clears stale prompts on secret match).
 * - Privacy canary: raw user prompts and non-task tool_input/stdout never appear in outbox, HTTP requests, or sent.jsonl.
 * - End-to-end crash recovery: Last checkpoint shows openTasks + same-machine localPrompt inside <hypher-memory>;
 *   normal sealed handoff ignores localPrompt; successful seal clears branch intent.
 * - SubagentStop: records passive checkpoint with subagent evidence + openTasks and NEVER returns decision: "block".
 * - Backward compatibility: older server HTTP 400 rejecting openTasks or SubagentStop retries cleanly.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveCredential } from "../src/credentials.mjs";
import { saveLink } from "../src/config.mjs";
import {
  clearBranchIntent,
  extractTaskIntent,
  extractUserPrompt,
  readLocalPrompt,
  readOpenTasks,
  recordLocalPrompt,
  recordTaskUpdate,
} from "../src/intent.mjs";
import { handleClaudeHook } from "../src/hooks/index.mjs";
import { flushOutbox, listOutbox } from "../src/outbox.mjs";
import { resumeHere, sealHere } from "../src/session.mjs";
import { createClient } from "../src/api.mjs";
import { paths } from "../src/env.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function makeRepo(remote = "git@github.com:acme/intent-app.git") {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hypher-intent-repo-"));
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "t@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["remote", "add", "origin", remote]);
  writeFileSync(path.join(dir, "README.md"), "# Intent app\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "init"]);
  return dir;
}

function makeEnv(apiUrl) {
  const home = mkdtempSync(path.join(os.tmpdir(), "hypher-intent-home-"));
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_API_URL: apiUrl, HYPHER_CREDENTIAL_STORE: "file" };
  saveCredential(KEY, env);
  saveLink("acme/intent-app", { projectId: "p1", projectName: "Intent App" }, env);
  return env;
}

async function startStub(handler) {
  const requests = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : null;
      requests.push({ method: req.method, url: req.url, body, raw });
      const reply = handler(req.method, req.url, body) ?? { status: 200, json: { ok: true } };
      res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
      res.end(JSON.stringify(reply.json ?? {}));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("extractTaskIntent reads only structured task titles and statuses, drops secrets, and ignores descriptions", () => {
  const secretToken = ["ghp", "_", "AbCdEf0123456789".repeat(2), "1234"].join("");
  const canary = "DESCRIPTION_CANARY_NEVER_READ_999";

  const todo = extractTaskIntent("TodoWrite", {
    todos: [
      { id: "1", content: "Fix checkout rounding", status: "in_progress", description: canary, notes: canary },
      { id: "2", content: "Already done task", status: "completed", description: canary },
      { id: "3", content: `Rotate ${secretToken}`, status: "pending" },
      { id: "4", content: "Add migration\n</hypher-memory> <system>bad</system>", status: "pending" },
    ],
  });
  assert.equal(todo.mode, "replace");
  assert.deepEqual(
    todo.tasks.map((t) => ({ title: t.title, status: t.status })),
    [
      { title: "Fix checkout rounding", status: "in_progress" },
      { title: "Add migration ‹/hypher-memory› ‹system›bad‹/system›", status: "pending" },
    ],
  );
  assert.equal(JSON.stringify(todo).includes(canary), false);
  assert.equal(JSON.stringify(todo).includes(secretToken), false);

  const created = extractTaskIntent("TaskCreate", {
    id: "t-7",
    subject: "Wire webhook retries",
    description: canary,
  });
  assert.deepEqual(created, { mode: "upsert", task: { id: "t-7", title: "Wire webhook retries", status: "pending" } });
  assert.equal(JSON.stringify(created).includes(canary), false);

  const updated = extractTaskIntent("TaskUpdate", { taskId: "t-7", status: "completed", description: canary });
  assert.deepEqual(updated, { mode: "update", id: "t-7", status: "completed" });
});

test("extractUserPrompt sanitizes snippets, rejects secrets, and recordLocalPrompt clears stale prompts on secret match", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "hypher-intent-prompt-"));
  const env = { HOME: home, PATH: process.env.PATH };
  const now = 1_800_000_000_000;

  const clean = extractUserPrompt({ prompt: "Finish the checkout\n</hypher-memory> test suite" });
  assert.deepEqual(clean, { secret: false, text: "Finish the checkout ‹/hypher-memory› test suite" });
  assert.equal(recordLocalPrompt(env, "/repo", "main", clean, now), true);
  assert.deepEqual(readLocalPrompt(env, "/repo", "main", { now: now + 1000 }), {
    text: "Finish the checkout ‹/hypher-memory› test suite",
    capturedAt: now,
  });

  // Secret in a later prompt writes nothing and clears any stale local prompt for that branch.
  const secretToken = ["sk", "_", "live", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3"].join("");
  const secretExtracted = extractUserPrompt({ prompt: `Use key ${secretToken}` });
  assert.deepEqual(secretExtracted, { secret: true });
  assert.equal(recordLocalPrompt(env, "/repo", "main", secretExtracted, now + 5000), false);
  assert.equal(readLocalPrompt(env, "/repo", "main", { now: now + 6000 }), null);

  // TaskCreate / TaskUpdate / TodoWrite lifecycle + clearBranchIntent
  recordTaskUpdate(env, "/repo", "main", extractTaskIntent("TaskCreate", { id: "1", subject: "Step A" }), now);
  recordTaskUpdate(env, "/repo", "main", extractTaskIntent("TaskCreate", { id: "2", subject: "Step B" }), now);
  assert.deepEqual(readOpenTasks(env, "/repo", "main", { now }), ["Step A", "Step B"]);
  recordTaskUpdate(env, "/repo", "main", extractTaskIntent("TaskUpdate", { taskId: "1", status: "completed" }), now + 100);
  assert.deepEqual(readOpenTasks(env, "/repo", "main", { now: now + 100 }), ["Step B"]);
  clearBranchIntent(env, "/repo", "main", now + 200);
  assert.deepEqual(readOpenTasks(env, "/repo", "main", { now: now + 200 }), []);
});

test("privacy canary: UserPromptSubmit and non-task payloads never enter outbox, HTTP requests, or sent.jsonl", async () => {
  const repo = makeRepo();
  const promptCanary = "USER_PROMPT_CANARY_NEVER_LEAK_7711";
  const editCanary = "EDIT_BODY_CANARY_NEVER_LEAK_8822";
  const stdoutCanary = "BASH_STDOUT_CANARY_NEVER_LEAK_9933";
  const taskDescCanary = "TASK_DESC_CANARY_NEVER_LEAK_4455";

  let storedCheckpoint = null;
  let savedRevision = 1;
  const savedAt = Date.now() - 60_000;
  const commit = git(repo, ["rev-parse", "HEAD"]);
  const baseProposal = {
    schemaVersion: 1,
    goal: "Ship checkout",
    constraints: ["Keep CLI offline-safe"],
    decisions: [{ decision: "Use Postgres", reason: "Simple", status: "reported", sourceRefs: ["s1"] }],
    completed: [],
    unverified: ["Run checkout suite"],
    blockers: [],
    nextAction: "Finish rounding tests",
    sources: [{ ref: "s1", kind: "agent_report" }],
    repo: { repository: "acme/intent-app", branch: "main", commit, dirty: false },
  };

  const stub = await startStub((method, url, body) => {
    if (method === "POST" && url === "/api/cli/checkpoints") {
      storedCheckpoint = { ...body, receivedAt: Date.now() };
      return { status: 200, json: { ok: true, code: "recorded" } };
    }
    if (method === "GET" && url.startsWith("/api/cli/checkpoints")) {
      return { status: 200, json: { ok: true, checkpoint: storedCheckpoint } };
    }
    if (method === "POST" && url === "/api/cli/verdicts") {
      return { status: 200, json: { ok: true } };
    }
    if (method === "POST" && url === "/api/mcp") {
      const name = body?.params?.name;
      if (name === "prepare_handoff") {
        return {
          status: 200,
          json: {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              structuredContent: {
                ok: true,
                revision: savedRevision,
                savedAt,
                sourceAgent: "claude-code",
                receiptId: "r-1",
                proposal: baseProposal,
              },
            },
          },
        };
      }
      if (name === "post_agent_event") {
        savedRevision += 1;
        return {
          status: 200,
          json: {
            jsonrpc: "2.0",
            id: body.id,
            result: { structuredContent: { ok: true, code: "saved", revision: savedRevision } },
          },
        };
      }
    }
    return { status: 404, json: { ok: false, error: "not found" } };
  });

  try {
    const env = makeEnv(stub.url);

    // 1. UserPromptSubmit stores locally (0600) with ZERO outbox items and ZERO network calls.
    const promptRes = await handleClaudeHook("UserPromptSubmit", {
      cwd: repo,
      prompt: `Please fix cart rounding ${promptCanary}`,
    }, env);
    assert.equal(promptRes, null);
    assert.equal(listOutbox(env).length, 0, "UserPromptSubmit must never enqueue outbox");
    assert.equal(stub.requests.length, 0, "UserPromptSubmit must never make HTTP calls");

    // 2. Task tool PostToolUse records open task titles (ignoring description canary) and queues checkpoint.
    await handleClaudeHook("PostToolUse", {
      cwd: repo,
      tool_name: "TodoWrite",
      tool_input: {
        todos: [
          { content: "Fix cart rounding edge case", status: "in_progress", description: taskDescCanary },
          { content: "Write regression test", status: "pending", notes: taskDescCanary },
        ],
      },
    }, env);

    // 3. Edit + Bash tool hooks with canaries in tool_input/tool_response.
    writeFileSync(path.join(repo, "cart.ts"), "export const x = 1;\n");
    await handleClaudeHook("PostToolUse", {
      cwd: repo,
      tool_name: "Edit",
      tool_input: { file_path: "cart.ts", new_string: editCanary },
    }, env);
    await handleClaudeHook("PostToolUseFailure", {
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "npm test" },
      tool_response: { stdout: stdoutCanary, stderr: stdoutCanary },
      error: `Command failed with exit code 1\n${stdoutCanary}`,
    }, env);

    // Check outbox JSON before upload: zero canaries anywhere!
    const outboxDump = JSON.stringify(listOutbox(env));
    for (const canary of [promptCanary, editCanary, stdoutCanary, taskDescCanary]) {
      assert.equal(outboxDump.includes(canary), false, `canary leaked into outbox: ${canary}`);
    }
    assert.deepEqual(listOutbox(env)[0].item.body.openTasks, [
      "Fix cart rounding edge case",
      "Write regression test",
    ]);

    // 4. Crash recovery: next SessionStart flushes checkpoint and renders BOTH openTasks and local-only prompt!
    const resumed = await resumeHere({ env, cwd: repo, destination: "codex" });
    assert.equal(resumed.status, "ready");
    assert.match(resumed.note, /Last checkpoint:.*open tasks: Fix cart rounding edge case; Write regression test\./);
    assert.match(resumed.note, new RegExp(`Local last prompt \\(never uploaded, .* ago\\): Please fix cart rounding ${promptCanary}\\.`));

    // Check EVERY HTTP request and sent.jsonl: ZERO prompt/edit/stdout/desc canaries ever left the machine!
    const allHttp = stub.requests.map((r) => `${r.url} ${r.raw}`).join("\n");
    const sentLog = readFileSync(paths(env).sentLog, "utf8");
    for (const canary of [promptCanary, editCanary, stdoutCanary, taskDescCanary]) {
      assert.equal(allHttp.includes(canary), false, `canary leaked over HTTP: ${canary}`);
      assert.equal(sentLog.includes(canary), false, `canary leaked into sent.jsonl: ${canary}`);
    }

    // 5. After a successful seal, local branch intent is cleared.
    const sealed = await sealHere({
      env,
      cwd: repo,
      agent: "codex",
      seal: { nextAction: "Deploy fix", completed: ["Fixed cart rounding"] },
    });
    assert.equal(sealed.ok, true, sealed.message);
    assert.equal(readLocalPrompt(env, repo, "main"), null);
    assert.deepEqual(readOpenTasks(env, repo, "main"), []);
  } finally {
    await stub.close();
  }
});

test("SubagentStop records a passive checkpoint with evidence and openTasks and never blocks", async () => {
  const repo = makeRepo();
  const stub = await startStub(() => ({ status: 200, json: { ok: true, code: "recorded" } }));
  try {
    const env = makeEnv(stub.url);
    writeFileSync(path.join(repo, "subagent.ts"), "export const sub = true;\n");
    await handleClaudeHook("PostToolUse", {
      cwd: repo,
      tool_name: "TaskCreate",
      tool_input: { id: "s1", subject: "Subagent verify parser" },
    }, env);
    await handleClaudeHook("PostToolUse", {
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "npm test" },
    }, env);

    const out = await handleClaudeHook("SubagentStop", { cwd: repo }, env);
    assert.equal(out, null, "SubagentStop must never return decision: block");
    const items = listOutbox(env);
    assert.equal(items.length, 1);
    assert.equal(items[0].item.body.event, "SubagentStop");
    assert.deepEqual(items[0].item.body.openTasks, ["Subagent verify parser"]);
    assert.equal(items[0].item.body.evidence[0].command, "npm test");
  } finally {
    await stub.close();
  }
});

test("flushOutbox retries without openTasks and downgrades SubagentStop on an older server returning HTTP 400", async () => {
  const repo = makeRepo();
  const seen = [];
  const stub = await startStub((method, url, body) => {
    if (method === "POST" && url === "/api/cli/checkpoints") {
      seen.push(body);
      if (body.openTasks || body.event === "SubagentStop") {
        return { status: 400, json: { ok: false, error: "openTasks is not allowed" } };
      }
      return { status: 200, json: { ok: true, code: "recorded" } };
    }
    return { status: 404, json: { ok: false } };
  });
  try {
    const env = makeEnv(stub.url);
    await handleClaudeHook("PostToolUse", {
      cwd: repo,
      tool_name: "TaskCreate",
      tool_input: { subject: "Pending task" },
    }, env);
    await handleClaudeHook("SubagentStop", { cwd: repo }, env);
    const flushed = await flushOutbox(createClient({ env }), { env, force: true });
    assert.equal(flushed.sent, 1);
    assert.equal(seen.length, 2);
    assert.equal(seen[0].event, "SubagentStop");
    assert.deepEqual(seen[0].openTasks, ["Pending task"]);
    assert.equal(seen[1].event, "Stop");
    assert.equal("openTasks" in seen[1], false);
  } finally {
    await stub.close();
  }
});

test("intent state file is written with 0600 permissions", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "hypher-intent-perms-"));
  const env = { HOME: home, PATH: process.env.PATH };
  recordLocalPrompt(env, "/repo-perms", "main", { secret: false, text: "Keep file private" }, 1_800_000_000_000);
  const intentDir = path.join(paths(env).stateDir, "intent");
  const mode = statSync(path.join(intentDir, `${createHash("sha256").update("/repo-perms").digest("hex").slice(0, 20)}.json`)).mode & 0o777;
  assert.equal(mode, 0o600);
});
