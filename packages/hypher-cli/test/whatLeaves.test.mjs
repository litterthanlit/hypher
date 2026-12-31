/**
 * Pins packages/hypher-cli/WHAT-LEAVES.md to what the CLI actually sends.
 *
 * Expected shape of WHAT-LEAVES.md:
 * - Each request section has a Markdown heading containing the route (`/api/...`)
 *   or MCP tool name (`prepare_handoff`) in backticks, e.g.
 *   `### \`POST /api/cli/checkpoints\`` or `### Tool \`prepare_handoff\``.
 * - Inside a section, field rows are Markdown table rows whose first column is
 *   the key path in backticks, e.g. `| \`arguments.proposal.repo.branch\` | ... |`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { saveLink } from "../src/config.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { paths } from "../src/env.mjs";
import { handleAgentHook } from "../src/hooks/index.mjs";
import { sealHere } from "../src/session.mjs";
import { acknowledgeHere } from "../src/commands/ack.mjs";

const PAGE_URL = new URL("../WHAT-LEAVES.md", import.meta.url);
const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));
const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;

function readPage() {
  assert.ok(existsSync(PAGE_URL), "WHAT-LEAVES.md is missing: create packages/hypher-cli/WHAT-LEAVES.md");
  return readFileSync(PAGE_URL, "utf8");
}

function listMjsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listMjsFiles(full));
    else if (entry.name.endsWith(".mjs")) out.push(full);
  }
  return out;
}

function sourceRoutesAndTools() {
  const routes = new Set();
  const tools = new Set();
  for (const file of listMjsFiles(SRC_DIR)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/\/api\/[a-z/-]+/g)) {
      routes.add(match[0].replace(/\/+$/, ""));
    }
    for (const match of text.matchAll(/\.tool\(\s*["']([^"']+)["']/g)) {
      tools.add(match[1]);
    }
  }
  return { routes, tools };
}

/**
 * Parse WHAT-LEAVES.md into a map of section key (route or tool name in backticks on a heading)
 * -> Set of field key paths listed in the first column of tables in that section.
 */
function parsePageSections(markdown) {
  const sections = new Map();
  let current = [];
  for (const line of markdown.split("\n")) {
    const heading = /^#{2,4}\s+(.+)$/.exec(line);
    if (heading) {
      current = [...heading[1].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      for (const key of current) {
        if (!sections.has(key)) sections.set(key, new Set());
      }
      continue;
    }
    const row = /^\|\s*`([^`]+)`\s*\|/.exec(line);
    if (row && current.length > 0) {
      for (const key of current) sections.get(key).add(row[1]);
    }
  }
  return sections;
}

/** Flatten a JSON value into dotted key paths (arrays become `path[]`). */
function flattenPaths(value, prefix = "", out = new Set()) {
  if (value === null || value === undefined || typeof value !== "object") {
    if (prefix) out.add(prefix);
    return out;
  }
  if (Array.isArray(value)) {
    const arrayPath = `${prefix}[]`;
    if (value.length === 0) {
      out.add(arrayPath);
      return out;
    }
    for (const item of value) {
      if (item !== null && typeof item === "object") flattenPaths(item, arrayPath, out);
      else out.add(arrayPath);
    }
    return out;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) {
    if (prefix) out.add(prefix);
    return out;
  }
  for (const [key, item] of entries) {
    const next = prefix ? `${prefix}.${key}` : key;
    flattenPaths(item, next, out);
  }
  return out;
}

/** A minimal fake Hypher serving a stored handoff, checkpoints, saves, verdicts, and ack. */
async function fakeHypher(commit) {
  let revision = 1;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url.startsWith("/api/cli/checkpoints")) {
        return json(200, req.method === "POST" ? { ok: true } : { ok: true, checkpoint: null });
      }
      if (req.url.startsWith("/api/cli/verdicts") && req.method === "POST") {
        return json(200, { ok: true });
      }
      if (req.url.startsWith("/api/mcp") && req.method === "POST") {
        const msg = JSON.parse(raw);
        const name = msg.params?.name;
        const reply = (structured) => json(200, {
          jsonrpc: "2.0",
          id: msg.id,
          result: { structuredContent: structured, content: [{ type: "text", text: "ok" }] },
        });
        if (name === "prepare_handoff") {
          return reply({
            ok: true,
            revision,
            receiptId: "rcpt-0001",
            sourceAgent: "codex",
            savedAt: Date.now() - 60_000,
            proposal: {
              schemaVersion: 1,
              goal: "Ship widgets",
              constraints: ["No network in unit tests"],
              decisions: [{ decision: "Keep API plain", reason: "Easier to audit", status: "reported", sourceRefs: ["codex session"] }],
              completed: ["Scaffolded repo"],
              unverified: ["End-to-end check"],
              blockers: [],
              nextAction: "Run tests",
              sources: [{ ref: "codex session", kind: "agent_report" }],
              repo: { repository: "acme/widgets", branch: "main", commit, dirty: false },
            },
          });
        }
        if (name === "post_agent_event") {
          revision += 1;
          return reply({ ok: true, code: "saved", revision });
        }
        if (name === "acknowledge_handoff") {
          return reply({ ok: true, revision });
        }
        return reply({ ok: true });
      }
      return json(404, { ok: false, error: "not found" });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => { server.closeAllConnections?.(); server.close(); },
  };
}

test("1. every route and tool in src/ is listed in WHAT-LEAVES.md", () => {
  const page = readPage();
  const { routes, tools } = sourceRoutesAndTools();
  const missing = [];
  for (const route of routes) {
    if (!page.includes(`\`${route}\``) && !new RegExp("`(?:GET|POST|PUT|PATCH|DELETE)\\s+" + route.replace(/\//g, "\\/") + "(?:\\?[^`]*)?`").test(page)) {
      missing.push(route);
    }
  }
  for (const tool of tools) {
    if (!page.includes(`\`${tool}\``)) missing.push(`tool ${tool}`);
  }
  assert.deepEqual(missing, [], `Undocumented request(s): ${missing.join(", ")} — add it to WHAT-LEAVES.md`);
});

test("2. every /api/... route in WHAT-LEAVES.md exists in src/", () => {
  const page = readPage();
  const { routes } = sourceRoutesAndTools();
  const stale = [];
  for (const match of page.matchAll(/`(?:(?:GET|POST|PUT|PATCH|DELETE)\s+)?(\/api\/[a-z/-]+)(?:\?[^`]*)?`/g)) {
    const route = match[1].replace(/\/+$/, "");
    if (!routes.has(route)) stale.push(route);
  }
  assert.deepEqual([...new Set(stale)], [], `WHAT-LEAVES.md lists route(s) not found in src/: ${stale.join(", ")}`);
});

test("3. every field sent in a real session lifecycle is documented in its section of WHAT-LEAVES.md", async () => {
  const page = readPage();
  const sections = parsePageSections(page);
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-what-leaves-"));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  mkdirSync(home);
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", "git@github.com:acme/widgets.git");
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  const commit = git("rev-parse", "HEAD");
  const server = await fakeHypher(commit);
  try {
    const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: server.url, CLAUDE_CODE_SESSION_ID: "s1" };
    saveCredential(KEY, env);
    saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

    // 1. SessionStart loads the handoff (prepare_handoff + GET /api/cli/checkpoints + queues verdict + SessionStart checkpoint)
    const started = await handleAgentHook("claude-code", "SessionStart", { cwd: repo, session_id: "s1", source: "startup" }, env);
    assert.ok(started?.hookSpecificOutput?.additionalContext?.includes("Ship widgets"), `SessionStart did not load handoff: ${JSON.stringify(started)}`);
    // 2. Edit + PostToolUse + PostToolUseFailure Bash check queues checkpoint with hook evidence[]
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    await handleAgentHook("claude-code", "PostToolUse", { cwd: repo, tool_name: "Write", tool_input: { file_path: path.join(repo, "a.txt"), content: "two\n" } }, env);
    await handleAgentHook("claude-code", "PostToolUseFailure", { cwd: repo, tool_name: "Bash", tool_input: { command: "npm test" }, error: "Command exited with exit code 1", is_interrupt: false }, env);
    // 3. Seal with one decision and one evidence entry (post_agent_event)
    const sealed = await sealHere({
      env,
      cwd: repo,
      agent: "claude-code",
      seal: {
        goal: "Ship widgets",
        decisions: [{ decision: "Use strict validation", why: "Catch drift early", replaces: "D1" }],
        constraints: ["Keep CLI small"],
        completed: ["Updated a.txt"],
        unverified: ["Manual check"],
        blockers: ["None"],
        evidence: [{ command: "npm test", exitCode: 0 }],
        nextAction: "Verify release",
      },
    });
    assert.equal(sealed.ok, true, sealed.message);
    // 4. Stop hook (records Stop checkpoint, flushes verdicts) and SessionEnd (flushes checkpoint outbox)
    await handleAgentHook("claude-code", "Stop", { cwd: repo }, env);
    await handleAgentHook("claude-code", "SessionEnd", { cwd: repo }, env);
    // 5. Acknowledge the handoff (acknowledge_handoff)
    const acked = await acknowledgeHere({ env, cwd: repo });
    assert.equal(acked.ok, true, acked.message);

    const lines = readFileSync(paths(env).sentLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const seenSections = new Set();
    const undocumented = [];

    for (const entry of lines) {
      const routePath = String(entry.route).split("?")[0];
      if (routePath === "/api/mcp" && entry.body?.method === "tools/call") {
        const toolName = entry.body.params?.name;
        seenSections.add(toolName);
        const allowed = sections.get(toolName);
        assert.ok(allowed, `Missing section for MCP tool \`${toolName}\` in WHAT-LEAVES.md`);
        const fieldPaths = flattenPaths(entry.body.params?.arguments ?? {}, "arguments");
        for (const field of fieldPaths) {
          if (!allowed.has(field)) undocumented.push(`${toolName}: ${field}`);
        }
      } else {
        const sectionKey = `${entry.method} ${routePath}`;
        seenSections.add(sectionKey);
        const allowed = sections.get(sectionKey) ?? sections.get(routePath);
        assert.ok(allowed, `Missing section for \`${sectionKey}\` in WHAT-LEAVES.md`);
        if (entry.body !== null && entry.body !== undefined) {
          const fieldPaths = flattenPaths(entry.body);
          for (const field of fieldPaths) {
            if (!allowed.has(field)) undocumented.push(`${sectionKey}: ${field}`);
          }
        }
      }
    }

    for (const expected of ["prepare_handoff", "GET /api/cli/checkpoints", "post_agent_event", "POST /api/cli/checkpoints", "POST /api/cli/verdicts", "acknowledge_handoff"]) {
      assert.ok(seenSections.has(expected), `Test did not exercise ${expected}; sent log only had: ${[...seenSections].join(", ")}`);
    }
    assert.deepEqual(undocumented, [], `Undocumented sent field(s): ${undocumented.join(", ")} — add them to WHAT-LEAVES.md`);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("4. pairing codes never appear in normal, failed, or truncated request logs", async (t) => {
  const { createClient, sentLogLine } = await import("../src/api.mjs");
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-pairing-log-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  mkdirSync(home, { recursive: true });

  const deviceCode = `hdc_${"syntheticpair987654321".repeat(2)}`;
  const userCode = "SYN-991";
  const receivedBodies = [];

  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      receivedBodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "authorization_pending" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: `http://127.0.0.1:${port}` };

  // 1. Normal request: actual wire body carries deviceCode, sent.jsonl redacts it.
  const client = createClient({ env });
  const okRes = await client.send("POST", "/api/cli/device/token", { body: { deviceCode }, auth: false });
  assert.equal(okRes.status, 200);
  assert.equal(receivedBodies[0].deviceCode, deviceCode, "actual HTTP request must still carry deviceCode");

  // 2. Failed request (closed server): error log line also redacts deviceCode.
  await new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); });
  await assert.rejects(
    () => client.send("POST", "/api/cli/device/token", { body: { deviceCode }, auth: false }),
  );

  const sentText = readFileSync(paths(env).sentLog, "utf8");
  const logLines = sentText.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(logLines.length, 2);
  assert.equal(logLines[0].status, 200);
  assert.equal(logLines[0].body.deviceCode, "[redacted]");
  assert.equal(logLines[1].status, null);
  assert.equal(logLines[1].body.deviceCode, "[redacted]");
  assert.equal(sentText.includes(deviceCode), false, "deviceCode must never appear in sent.jsonl");

  // 3. Truncated log line (> 20KB body): pairing codes never appear in truncated bodyStart either.
  const hugeLine = sentLogLine({
    at: Date.now(),
    method: "POST",
    route: "/api/cli/device/token",
    body: { deviceCode, userCode, padding: "x".repeat(25_000) },
    status: 200,
  });
  const parsedHuge = JSON.parse(hugeLine);
  assert.ok(parsedHuge.truncated > 20_000);
  assert.equal(hugeLine.includes(deviceCode), false, "deviceCode must never appear in truncated log line");
  assert.equal(hugeLine.includes(userCode), false, "userCode must never appear in truncated log line");
  assert.match(parsedHuge.bodyStart, /"deviceCode":"\[redacted\]"/);
  assert.match(parsedHuge.bodyStart, /"userCode":"\[redacted\]"/);
});

test("5. serialized routine checkpoints (<=3), pre-seal sync (<=8), ledger reads, and record_ops match WHAT-LEAVES.md", async (t) => {
  const { createClient } = await import("../src/api.mjs");
  const { readActiveItems, readWholeLedger } = await import("../src/ledger.mjs");
  const { resumeHere } = await import("../src/session.mjs");

  const page = readPage();
  const sections = parsePageSections(page);
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-what-leaves-ledger-"));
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

  const wireRequests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const parsedBody = raw ? JSON.parse(raw) : null;
      wireRequests.push({ method: req.method, url: req.url, body: parsedBody });
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url.startsWith("/api/cli/checkpoints")) {
        return json(200, req.method === "POST" ? { ok: true, code: "recorded" } : { ok: true, checkpoint: null });
      }
      if (req.url.startsWith("/api/cli/ledger")) {
        const u = new URL(req.url, "http://127.0.0.1");
        const section = u.searchParams.get("section") ?? "items";
        return json(200, {
          ok: true,
          ledgerOn: true,
          revision: 2,
          branch: "main",
          counts: {},
          [section]: {
            list: section === "items" ? [{ id: "d-1", text: "Keep API plain", status: "reported" }] : [],
            total: section === "items" ? 1 : 0,
            next: null,
          },
        });
      }
      if (req.url.startsWith("/api/cli/verdicts") && req.method === "POST") {
        return json(200, { ok: true });
      }
      if (req.url.startsWith("/api/mcp") && req.method === "POST") {
        const name = parsedBody.params?.name;
        const reply = (structured) => json(200, {
          jsonrpc: "2.0",
          id: parsedBody.id,
          result: { structuredContent: structured, content: [{ type: "text", text: "ok" }] },
        });
        if (name === "prepare_handoff") {
          return reply({
            ok: true,
            revision: 2,
            receiptId: "rcpt-2",
            sourceAgent: "codex",
            savedAt: Date.now() - 60_000,
            ledgerNote: "Hypher handoff · Ledger: on\nGoal: Ship widgets\nNext: Run checks",
            proposal: {
              schemaVersion: 1,
              goal: "Ship widgets",
              constraints: [],
              decisions: [{ decision: "Keep API plain", reason: "Easy to audit", status: "reported", sourceRefs: ["codex session"] }],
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
          return reply({ ok: true, code: "recorded", revision: 3 });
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

  env.CLAUDE_CODE_SESSION_ID = "test-host-session";
  // Resume in ledger mode, capture 6 safe checks, flush a routine checkpoint (<=3), then seal (pre-seal sync sends 6 <= 8 + record_ops).
  assert.equal((await resumeHere({ env, cwd: repo, destination: "claude-code" })).status, "ready");
  const checks = ["npm test", "npm run lint", "npm run typecheck", "npx vitest run", "pytest", "cargo test"];
  for (const command of checks) {
    await handleAgentHook("claude-code", "PostToolUse", {
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command },
      tool_response: { stdout: "ok", interrupted: false },
    }, env);
  }
  await handleAgentHook("claude-code", "SessionEnd", { cwd: repo }, env);
  const routineCheckpoints = wireRequests.filter((r) => r.method === "POST" && r.url === "/api/cli/checkpoints");
  assert.ok(routineCheckpoints.length >= 1, "expected routine checkpoint upload");
  assert.equal(routineCheckpoints.at(-1).body.evidence.length, 3, "routine checkpoint attaches at most 3 checks");

  const ledgerClient = createClient({ env });
  assert.equal((await readActiveItems(ledgerClient, { kind: "decision", projectId: "p1", branch: "main" })).ok, true);
  assert.equal((await readWholeLedger(ledgerClient, { projectId: "p1", branch: "main" })).ok, true);

  const sealed = await sealHere({
    env,
    cwd: repo,
    agent: "claude-code",
    seal: {
      goal: "Ship widgets",
      decisions: [
        { decision: "Use strict validation", why: "Catch drift early", replaces: "Keep API plain" },
        { decision: "Log redacted pairing codes", why: "Keep device codes private" },
      ],
      constraints: ["Keep CLI small"],
      completed: ["Updated checks"],
      unverified: ["Manual review"],
      open: ["Follow up"],
      blockers: ["Waiting on CI"],
      nextAction: "Merge PR",
    },
  });
  assert.equal(sealed.ok, true, sealed.message);

  // Pre-seal sync checkpoint sent all 6 checks (up to 8 at baseline).
  const allCheckpoints = wireRequests.filter((r) => r.method === "POST" && r.url === "/api/cli/checkpoints");
  assert.equal(allCheckpoints.at(-1).body.evidence.length, 6, "pre-seal sync attaches up to 8 checks");

  // Validate actual serialized wire requests for GET /api/cli/ledger and record_ops against WHAT-LEAVES.md.
  const ledgerGets = wireRequests.filter((r) => r.method === "GET" && r.url.startsWith("/api/cli/ledger"));
  assert.ok(ledgerGets.length >= 4, "expected readActiveItems + readWholeLedger requests");
  const ledgerQueryAllowed = sections.get("GET /api/cli/ledger");
  assert.ok(ledgerQueryAllowed, "Missing GET /api/cli/ledger section in WHAT-LEAVES.md");
  const seenLedgerSections = new Set();
  for (const req of ledgerGets) {
    const u = new URL(req.url, "http://127.0.0.1");
    for (const [k, v] of u.searchParams.entries()) {
      assert.ok(ledgerQueryAllowed.has(k), `Undocumented GET /api/cli/ledger query param: ${k}`);
      if (k === "section") seenLedgerSections.add(v);
    }
  }
  for (const sec of seenLedgerSections) {
    assert.ok(page.includes(`\`${sec}\``), `WHAT-LEAVES.md must document GET /api/cli/ledger section value \`${sec}\``);
  }

  const recordOpsReq = wireRequests.find((r) => r.method === "POST" && r.url === "/api/mcp" && r.body?.params?.name === "record_ops");
  assert.ok(recordOpsReq, "expected serialized record_ops request");
  assert.match(recordOpsReq.body.params.arguments.idempotencyKey, /^seal-[0-9a-f]{40}$/);
  assert.doesNotMatch(JSON.stringify(wireRequests), /test-host-session/);
  const recordOpsAllowed = sections.get("record_ops");
  assert.ok(recordOpsAllowed, "Missing record_ops section in WHAT-LEAVES.md");
  const undocumentedOpsFields = [...flattenPaths(recordOpsReq.body.params.arguments, "arguments")]
    .filter((field) => !recordOpsAllowed.has(field));
  assert.deepEqual(undocumentedOpsFields, [], `Undocumented record_ops field(s): ${undocumentedOpsFields.join(", ")}`);

  // Every serialized op type actually emitted must be documented in WHAT-LEAVES.md.
  for (const op of recordOpsReq.body.params.arguments.ops) {
    assert.ok(page.includes(`\`${op.type}\``), `WHAT-LEAVES.md must document record_ops op type \`${op.type}\``);
  }
});


test("the two bridge seal paths that trigger a read are disclosed for preparation and checkpoint flushes", () => {
  const page = readPage();
  const lines = page.split("\n").filter(line => line.includes("bridge") && line.includes("seal") && line.includes("local read"));
  assert.equal(lines.length, 2);
  for (const line of lines) assert.match(line, /unread|out of date/);
});
