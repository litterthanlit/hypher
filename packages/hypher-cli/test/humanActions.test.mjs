/**
 * Tests for explicit human ledger commands (`hypher approve <id>`, `hypher retire <id>`).
 * Verifies they use the browser-confirmed RFC 8628 device flow (`/api/cli/device` + `/api/cli/device/token`)
 * so an agent with shell access can never self-approve or self-retire a decision.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "../src/cli.mjs";
import { saveLink } from "../src/config.mjs";
import { saveCredential } from "../src/credentials.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;

function makeRepo(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-human-"));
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
  writeFileSync(path.join(repo, "a.txt"), "hello\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  return { home, repo };
}

async function runCli(argv, { env, cwd }) {
  const out = [];
  const err = [];
  const code = await main(argv, {
    env,
    cwd,
    isTTY: false,
    stdout: { write: (chunk) => out.push(String(chunk)) },
    stderr: { write: (chunk) => err.push(String(chunk)) },
  });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

async function startMockServer(t, { deny = false, reply } = {}) {
  const seen = [];
  const grants = new Map();
  let seq = 0;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
      seen.push({ method: req.method, url: req.url, body, auth: req.headers.authorization });
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/api/cli/device" && req.method === "POST") {
        seq += 1;
        const deviceCode = `hdc_${String(seq).padStart(64, "0")}`;
        grants.set(deviceCode, body);
        res.end(
          JSON.stringify({
            deviceCode,
            userCode: "KQ7-M2P",
            verificationUri: "http://127.0.0.1/connect",
            verificationUriComplete: "http://127.0.0.1/connect?code=KQ7-M2P",
            expiresIn: 60,
            interval: 0.01,
          })
        );
        return;
      }
      if (req.url === "/api/cli/device/token" && req.method === "POST") {
        const grant = grants.get(body.deviceCode);
        if (deny) {
          res.end(JSON.stringify({ error: "access_denied" }));
          return;
        }
        res.end(
          JSON.stringify(reply ?? {
            status: "approved",
            ledgerResult: {
              action: grant.purpose,
              itemId: grant.itemId,
              code: grant.purpose === "approve" ? "approved" : "retired",
              revision: 7,
              projectName: "Widgets",
            },
          })
        );
        return;
      }
      res.end(JSON.stringify({ ok: false, error: "unexpected route" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

test("hypher approve d-1 and hypher retire c-1 --reason use browser-confirmed device flow", async (t) => {
  const { home, repo } = makeRepo(t);
  const server = await startMockServer(t);
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: server.url };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  const approved = await runCli(["approve", "d-1", "--no-browser"], { env, cwd: repo });
  assert.equal(approved.code, 0, approved.stderr);
  assert.match(approved.stdout, /Approve d-1 → http:\/\/127\.0\.0\.1\/connect\?code=KQ7-M2P\s+code KQ7-M2P/);
  assert.match(approved.stdout, /d-1 approved \(revision 7\)\./);

  const retired = await runCli(["retire", "c-1", "--reason", "Superseded by v2", "--json", "--no-browser"], { env, cwd: repo });
  assert.equal(retired.code, 0, retired.stderr);
  const parsed = JSON.parse(retired.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.revision, 7);

  const starts = server.seen.filter((r) => r.url === "/api/cli/device");
  assert.equal(starts.length, 2);
  assert.equal(starts[0].body.purpose, "approve");
  assert.equal(starts[0].body.itemId, "d-1");
  assert.equal(starts[0].body.projectId, "p1");
  assert.equal(starts[0].body.repository, "acme/widgets");
  assert.equal(starts[0].body.branch, "main");
  assert.equal(starts[1].body.purpose, "retire");
  assert.equal(starts[1].body.itemId, "c-1");
  assert.equal(starts[1].body.reason, "Superseded by v2");
});

test("hypher approve fails cleanly when cancelled in the browser", async (t) => {
  const { home, repo } = makeRepo(t);
  const server = await startMockServer(t, { deny: true });
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: server.url };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  const denied = await runCli(["approve", "d-1", "--no-browser"], { env, cwd: repo });
  assert.equal(denied.code, 1);
  assert.match(denied.stderr, /cancelled in the browser/i);
});

test("hypher approve/retire refuses invalid IDs and secrets locally before sending anything", async (t) => {
  const { home, repo } = makeRepo(t);
  const server = await startMockServer(t);
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: server.url };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  const badId = await runCli(["approve", "invalid"], { env, cwd: repo });
  assert.equal(badId.code, 1);
  assert.match(badId.stderr, /Invalid item ID/);

  const fakeSecret = ["ghp", "_", "Z".repeat(36)].join("");
  const secretReason = await runCli(["retire", "d-1", "--reason", `Leaked ${fakeSecret}`], { env, cwd: repo });
  assert.equal(secretReason.code, 1);
  assert.match(secretReason.stderr, /Refused:.*secret/i);

  assert.equal(server.seen.length, 0, "Expected zero network requests when local validation fails");
});

test("a connection grant or inconsistent receipt never proves a decision changed", async (t) => {
  const { home, repo } = makeRepo(t);
  const receipts = [
    ["approve", undefined], // The token response to connect or link also says approved.
    ["approve", { action: "approve", itemId: "d-2", code: "approved" }],
    ["approve", { action: "retire", itemId: "d-1", code: "retired" }],
    ["approve", { action: "approve", itemId: "d-1", code: "already-human" }],
    ["approve", { action: "approve", itemId: "d-1", code: "refused" }],
    ["approve", { action: "approve", itemId: "d-1", revision: -1 }],
    ["approve", { action: "approve", itemId: "d-1", ok: false }],
    ["retire", { action: "retire", itemId: "d-1", code: "approved" }],
  ];
  for (const [action, ledgerResult] of receipts) {
    const reply = { status: "approved", ledgerResult, apiKey: KEY };
    const server = await startMockServer(t, { reply });
    const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: server.url };
    saveCredential(KEY, env);
    saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
    const result = await runCli([action, "d-1", "--no-browser", "--json"], { env, cwd: repo });
    assert.equal(result.code, 1, JSON.stringify(ledgerResult));
    const data = JSON.parse(result.stdout);
    assert.equal(data.ok, false);
    assert.match(data.message, /could not confirm.*d-1.*hypher resume --full/i);
    if (action === "retire") assert.match(data.message, /still active/);
    assert.doesNotMatch(result.stdout + result.stderr, /d-1 (?:approved|retired)|hyp_cccc|hyp_0123/);
  }
});

test("matching receipts support optional fields and repeat confirmations", async (t) => {
  const { home, repo } = makeRepo(t);
  for (const [action, itemId, code] of [
    ["approve", "d-1", undefined],
    ["approve", "d-1", "already-approved"],
    ["approve", "c-1", "already-human"],
    ["retire", "d-1", "already-retired"],
  ]) {
    const ledgerResult = { action, itemId, code, extra: "unrelated" };
    const server = await startMockServer(t, { reply: { status: "approved", ledgerResult } });
    const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: server.url };
    saveCredential(KEY, env);
    saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
    const result = await runCli([action, itemId, "--no-browser", "--json"], { env, cwd: repo });
    assert.equal(result.code, 0);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, action, itemId, ...(code ? { code } : {}) });
  }
});
