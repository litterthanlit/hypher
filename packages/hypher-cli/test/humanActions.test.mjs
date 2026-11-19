/**
 * Tests for explicit human ledger commands (`hypher approve <id>`, `hypher retire <id>`).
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
    stdout: { write: (chunk) => out.push(String(chunk)) },
    stderr: { write: (chunk) => err.push(String(chunk)) },
  });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

async function startMockServer(t) {
  const seen = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
      seen.push({ method: req.method, url: req.url, body });
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/api/cli/ledger/human" && req.method === "POST") {
        res.end(
          JSON.stringify({
            ok: true,
            code: body.action === "approve" ? "approved" : "retired",
            revision: 7,
            itemId: body.itemId,
            action: body.action,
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

test("hypher approve d-1 and hypher retire c-1 --reason send POST /api/cli/ledger/human", async (t) => {
  const { home, repo } = makeRepo(t);
  const server = await startMockServer(t);
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: server.url };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

  const approved = await runCli(["approve", "d-1"], { env, cwd: repo });
  assert.equal(approved.code, 0, approved.stderr);
  assert.match(approved.stdout, /d-1 approved \(revision 7\)\./);

  const retired = await runCli(["retire", "c-1", "--reason", "Superseded by v2", "--json"], { env, cwd: repo });
  assert.equal(retired.code, 0, retired.stderr);
  const parsed = JSON.parse(retired.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.revision, 7);

  assert.equal(server.seen.length, 2);
  assert.deepEqual(server.seen[0].body, {
    action: "approve",
    itemId: "d-1",
    projectId: "p1",
    repository: "acme/widgets",
    branch: "main",
  });
  assert.deepEqual(server.seen[1].body, {
    action: "retire",
    itemId: "c-1",
    projectId: "p1",
    repository: "acme/widgets",
    branch: "main",
    reason: "Superseded by v2",
  });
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
