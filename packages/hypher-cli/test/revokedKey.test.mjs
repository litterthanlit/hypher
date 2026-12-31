/**
 * A key revoked in Settings used to trap a person: `doctor` said to run `init`, `init` said "Connected", and a session
 * start told only the agent, or blamed the network when a checkpoint was waiting.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { hideOtherAgents } from "./claudeOnly.mjs";
import { main } from "../src/cli.mjs";
import { saveLink } from "../src/config.mjs";
import { loadCredential } from "../src/credentials.mjs";
import { handleAgentHook } from "../src/hooks/index.mjs";
import { listOutbox } from "../src/outbox.mjs";

const OLD = `hyp_${"a".repeat(64)}`;
const NEW = `hyp_${"b".repeat(64)}`;
const REFUSED = "Hypher: Hypher did not accept this computer's key. Run `hypher init` again.";

/** Hypher after the old key was revoked: only NEW works, and approving in the browser hands it out. */
async function hypher(t, { down = false } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const message = raw ? JSON.parse(raw) : {};
      const json = (status, body) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      requests.push(message.params?.name ?? req.url);
      if (down) return json(503, {});
      if (req.url === "/api/cli/device") return json(200, { deviceCode: "d", userCode: "KQ7-M2P", verificationUri: "https://hypher.test/connect", interval: 0.01, expiresIn: 5 });
      if (req.url === "/api/cli/device/token") return json(200, { status: "approved", apiKey: NEW, keyId: "k2", keyName: "Hypher CLI (new)" });
      if (req.headers.authorization !== `Bearer ${NEW}`) return json(401, { jsonrpc: "2.0", id: message.id, error: { code: -32001, message: "unauth" } });
      return json(200, { jsonrpc: "2.0", id: message.id, result: { structuredContent: { projects: [{ id: "p1" }] } } });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return { requests, url: `http://127.0.0.1:${server.address().port}` };
}

function laptop(url, over = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-revoked-test-"));
  const [home, repo, bin] = ["home", "repo", "bin"].map((name) => path.join(root, name));
  for (const dir of [home, repo, bin, path.join(home, ".hypher")]) mkdirSync(dir);
  writeFileSync(path.join(bin, "claude"), "#!/bin/sh\necho 2.1.999\n");
  chmodSync(path.join(bin, "claude"), 0o755);
  hideOtherAgents(bin);
  const git = (...args) => execFileSync("git", args, { cwd: repo });
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", "git@github.com:acme/widgets.git");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  const env = { HOME: home, PATH: `${bin}:${process.env.PATH}`, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url, ...over };
  if (!over.HYPHER_API_KEY) writeFileSync(path.join(home, ".hypher", "credentials"), JSON.stringify({ apiKey: OLD }));
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  return { env, repo };
}

async function run(args, { env, repo }) {
  const out = [];
  const stream = { write: (text) => out.push(text) };
  const code = await main(args, { env, cwd: repo, stdout: stream, stderr: stream, stdin: Readable.from([]) });
  return { code, text: out.join("") };
}

const start = ({ env, repo }) => handleAgentHook("claude-code", "SessionStart", { session_id: "s", source: "startup", cwd: repo }, env);

test("init replaces a revoked key with one approval, and doctor is satisfied after it", async (t) => {
  const box = laptop((await hypher(t)).url);
  assert.match((await run(["doctor"], box)).text, /did not accept this computer's key/);
  const init = await run(["init", "--no-browser"], box);
  assert.equal(init.code, 0, init.text);
  assert.match(init.text, /no longer accepts the key on this computer/);
  assert.equal(loadCredential(box.env).apiKey, NEW);
  const doctor = await run(["doctor"], box);
  assert.match(doctor.text, /✓ Hypher reachable/);
});

test("init keeps the stored key when Hypher is down or the key still works, and asks for no approval", async (t) => {
  const off = await hypher(t, { down: true });
  const box = laptop(off.url);
  const offline = await run(["init", "--no-browser"], box);
  assert.equal(offline.code, 0);
  assert.match(offline.text, /– Connected.*could not check it with Hypher now/);
  assert.doesNotMatch(offline.text, /✓ Connected/);
  assert.equal(loadCredential(box.env).apiKey, OLD);
  assert.ok(!off.requests.includes("/api/cli/device"));

  const on = await hypher(t);
  const good = laptop(on.url);
  writeFileSync(path.join(good.env.HOME, ".hypher", "credentials"), JSON.stringify({ apiKey: NEW }));
  assert.equal((await run(["init", "--no-browser"], good)).code, 0);
  assert.ok(!on.requests.includes("/api/cli/device"));
});

test("a session start tells the person about a refused key once, and the agent every time, also while a checkpoint waits", async (t) => {
  const box = laptop((await hypher(t)).url);
  for (const waiting of [0, 1]) {
    assert.equal(listOutbox(box.env).length, waiting);
    const output = await start(box);
    assert.equal(output.systemMessage, waiting ? undefined : REFUSED, "the person is told once a day");
    assert.equal(output.hookSpecificOutput.additionalContext, REFUSED);
  }
});

test("a refused HYPHER_API_KEY is named, since init cannot change it", async (t) => {
  const { url } = await hypher(t);
  for (const over of [{}, { CLAUDE_CODE_REMOTE: "true" }]) {
    const output = await start(laptop(url, { HYPHER_API_KEY: OLD, ...over }));
    assert.match(output.systemMessage, /did not accept the key in HYPHER_API_KEY/);
    assert.doesNotMatch(output.systemMessage, /hypher init/);
  }
});

test("init names a refused HYPHER_API_KEY and asks for no approval, since a new key would hide the variable", async (t) => {
  const server = await hypher(t);
  const box = laptop(server.url, { HYPHER_API_KEY: OLD });
  const init = await run(["init", "--no-browser"], box);
  assert.equal(init.code, 1);
  assert.match(init.text, /✗ .*did not accept the key in HYPHER_API_KEY/);
  assert.doesNotMatch(init.text, /✓ Connected/);
  assert.ok(!server.requests.includes("/api/cli/device"));
  assert.equal(loadCredential(box.env).source, "HYPHER_API_KEY");
});

test("link says the key was refused instead of crashing", async (t) => {
  const link = await run(["link"], laptop((await hypher(t)).url));
  assert.equal(link.code, 1);
  assert.ok(link.text.includes("✗ Hypher did not accept this computer's key."), link.text);
});
