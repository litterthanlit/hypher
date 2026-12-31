/**
 * M3 slice 2, network honesty. An answer that is not Hypher's own JSON (a proxy's `403 Host not in allowlist`
 * in plain text, an HTML page, an empty body, a 407) means Hypher is unavailable, never that Hypher said no.
 * Hypher's own refusals are JSON and still behave as they always did. The first test is the design's probe:
 * before this slice, `flushOutbox` deleted the queued checkpoint and resume said "could not load the handoff".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient, HypherRejected, HypherUnavailable } from "../src/api.mjs";
import { saveLink } from "../src/config.mjs";
import { enqueue, flushOutbox, listOutbox } from "../src/outbox.mjs";
import { NO_RETRY, resumeHere } from "../src/session.mjs";
import { handleAgentHook } from "../src/hooks/index.mjs";
import { UNREACHABLE_NOTICE } from "../src/notices.mjs";
import { main } from "../src/cli.mjs";
import { HYPHER_UNAVAILABLE_LINE } from "../vendor/handoffNote.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;

/** The ways something that is not Hypher answers. Each is a status, a content type, and a body. */
const NOT_HYPHER = {
  "a proxy's 403 in plain text": { status: 403, type: "text/plain", body: "Host not in allowlist" },
  "an HTML page with status 200": { status: 200, type: "text/html; charset=utf-8", body: "<html><body>Sign in to the Wi-Fi</body></html>" },
  "an empty 200": { status: 200, type: "", body: "" },
  "a proxy's 407": { status: 407, type: "text/plain", body: "Proxy Authentication Required" },
  "an empty 404": { status: 404, type: "", body: "" },
  "JSON that is not an object": { status: 200, type: "application/json", body: "\"hi\"" },
};

/** A fake server. `behavior` is switched per test: one of NOT_HYPHER's entries, "working", or "refusing". */
async function fakeServer(behavior) {
  const state = { behavior, requests: [], checkpoints: [] };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      state.requests.push({ method: req.method, url: req.url, body: raw });
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      const mode = state.behavior;
      if (typeof mode === "object") {
        res.writeHead(mode.status, mode.type ? { "content-type": mode.type } : {});
        res.end(mode.body);
        return;
      }
      if (mode === "refusing") {
        if (req.url.startsWith("/api/mcp")) return json(200, { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "no such project" } });
        return json(400, { ok: false, error: "invalid body" });
      }
      // working
      if (req.url.startsWith("/api/cli/checkpoints") && req.method === "POST") {
        state.checkpoints.push(JSON.parse(raw));
        return json(200, { ok: true, checkpoint: {} });
      }
      if (req.url.startsWith("/api/cli/checkpoints")) return json(200, { ok: true, checkpoint: null });
      if (req.url.startsWith("/api/mcp")) {
        const message = JSON.parse(raw);
        if (message.params?.name === "list_projects") {
          return json(200, { jsonrpc: "2.0", id: message.id, result: { structuredContent: { projects: [] } } });
        }
        return json(200, { jsonrpc: "2.0", id: message.id, result: { structuredContent: { ok: false, code: "no-handoff" }, content: [{ type: "text", text: "no handoff" }] } });
      }
      return json(404, { ok: false, error: "not found" });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** A git repository linked to a project, with a key, pointed at `url`. */
function world(url, { key = true, linked = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-net-test-"));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  mkdirSync(home);
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", "git@github.com:acme/widgets.git");
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url };
  if (key) {
    mkdirSync(path.join(home, ".hypher"), { recursive: true });
    writeFileSync(path.join(home, ".hypher", "credentials"), JSON.stringify({ apiKey: KEY }));
  }
  if (linked) saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  return { env, repo };
}

const queue = (env, n = 1) => enqueue({ kind: "checkpoint", key: "acme/widgets#main", body: { repository: "acme/widgets", branch: "main", n } }, { env, now: 1_000 });

test("the probe: a proxy's 403 in plain text keeps the queued checkpoint, and a later flush uploads it", async () => {
  const fake = await fakeServer(NOT_HYPHER["a proxy's 403 in plain text"]);
  try {
    const { env } = world(fake.url);
    queue(env);
    const client = createClient({ env });
    const blocked = await flushOutbox(client, { env, now: 2_000 });
    assert.deepEqual(blocked, { sent: 0, dropped: 0, remaining: 1, unavailable: true });
    assert.equal(listOutbox(env).length, 1, "the checkpoint is still queued");

    fake.state.behavior = "working";
    // The retry waits out its back-off; a start that forces the flush (as resume does) goes through.
    const later = await flushOutbox(createClient({ env }), { env, now: 3_000, force: true });
    assert.deepEqual(later, { sent: 1, dropped: 0, remaining: 0, unavailable: false });
    assert.equal(fake.state.checkpoints.length, 1);
    assert.equal(fake.state.checkpoints[0].n, 1);
  } finally {
    fake.close();
  }
});

for (const [label, answer] of Object.entries(NOT_HYPHER)) {
  test(`${label} is unavailable for send, tool, and mcpRaw, with the status and content type and no body`, async () => {
    const fake = await fakeServer(answer);
    try {
      const { env } = world(fake.url);
      const client = createClient({ env });
      for (const call of [
        () => client.send("POST", "/api/cli/checkpoints", { body: {} }),
        () => client.tool("prepare_handoff", {}),
        () => client.mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      ]) {
        const error = await call().then(() => null, (thrown) => thrown);
        assert.ok(error instanceof HypherUnavailable, `${label}: ${error}`);
        // Node's fetch itself fails on a 407 (no status reaches us), which was already unavailable.
        if (answer.status === 407) continue;
        assert.equal(error.answer.status, answer.status);
        assert.equal(error.answer.contentType, answer.type.split(";")[0]);
        assert.equal(JSON.stringify(error.answer).includes(answer.body || "\u0000"), false, "the body is never kept");
      }
    } finally {
      fake.close();
    }
  });

  test(`${label}: the outbox keeps the item, and resume reports unavailable`, async () => {
    const fake = await fakeServer(answer);
    try {
      const { env, repo } = world(fake.url);
      queue(env);
      const flushed = await flushOutbox(createClient({ env }), { env, now: 2_000 });
      assert.equal(flushed.dropped, 0);
      assert.equal(flushed.unavailable, true);
      assert.equal(listOutbox(env).length, 1);

      // Resume forces the flush first, so it stops there; with an empty outbox it stops at prepare_handoff.
      const withQueue = await resumeHere({ env, cwd: repo, destination: "claude-code" });
      assert.equal(withQueue.status, "unavailable");
      assert.equal(withQueue.note, HYPHER_UNAVAILABLE_LINE);
      assert.equal(listOutbox(env).length, 1, "resume did not throw the checkpoint away");
    } finally {
      fake.close();
    }
  });
}

test("resume with nothing queued says unavailable, not 'could not load the handoff'", async () => {
  const fake = await fakeServer(NOT_HYPHER["a proxy's 403 in plain text"]);
  try {
    const { env, repo } = world(fake.url);
    const result = await resumeHere({ env, cwd: repo, destination: "claude-code" });
    assert.equal(result.status, "unavailable");
    assert.equal(result.note, HYPHER_UNAVAILABLE_LINE);
    assert.doesNotMatch(result.note, /could not load/);
  } finally {
    fake.close();
  }
});

test("Hypher's own JSON refusals are not unavailable: the outbox drops the item, the tool call is rejected", async () => {
  const fake = await fakeServer("refusing");
  try {
    const { env } = world(fake.url);
    queue(env);
    const flushed = await flushOutbox(createClient({ env }), { env, now: 2_000 });
    assert.deepEqual(flushed, { sent: 0, dropped: 1, remaining: 0, unavailable: false });

    const client = createClient({ env });
    const refused = await client.tool("prepare_handoff", {}).then(() => null, (thrown) => thrown);
    assert.ok(refused instanceof HypherRejected);
    assert.equal(refused.message, "no such project");
    const answer = await client.send("POST", "/api/cli/checkpoints", { body: {} });
    assert.equal(answer.status, 400);
    assert.deepEqual(answer.json, { ok: false, error: "invalid body" });
  } finally {
    fake.close();
  }
});

test("Hypher's JSON 401 and 429 still keep the item and are still unavailable to the outbox", async () => {
  for (const status of [401, 429]) {
    const fake = await fakeServer("working");
    fake.state.behavior = { status, type: "application/json", body: JSON.stringify({ ok: false, error: "no" }) };
    try {
      const { env } = world(fake.url);
      queue(env);
      const flushed = await flushOutbox(createClient({ env }), { env, now: 2_000 });
      assert.equal(flushed.dropped, 0, `${status}`);
      assert.equal(flushed.unavailable, true, `${status}`);
    } finally {
      fake.close();
    }
  }
  const fake = await fakeServer({ status: 401, type: "application/json", body: JSON.stringify({ error: "unauthorized" }) });
  try {
    const { env } = world(fake.url);
    const error = await createClient({ env }).tool("prepare_handoff", {}).then(() => null, (thrown) => thrown);
    assert.ok(error instanceof HypherRejected);
    assert.equal(error.status, 401);
  } finally {
    fake.close();
  }
});

test("SessionStart shows the person the one line, and the model its own, for unavailable, not connected, and unlinked only", async () => {
  const fake = await fakeServer(NOT_HYPHER["a proxy's 403 in plain text"]);
  try {
    for (const agent of ["claude-code", "codex"]) {
      const blocked = world(fake.url);
      const out = await handleAgentHook(agent, "SessionStart", { cwd: blocked.repo, source: "startup" }, blocked.env);
      assert.equal(out.systemMessage, UNREACHABLE_NOTICE, agent);
      assert.equal(out.hookSpecificOutput.additionalContext, HYPHER_UNAVAILABLE_LINE);
      assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");

      const noKey = world(fake.url, { key: false });
      const notConnected = await handleAgentHook(agent, "SessionStart", { cwd: noKey.repo, source: "startup" }, noKey.env);
      assert.match(notConnected.systemMessage, /not connected on this computer/);
      assert.equal(notConnected.hookSpecificOutput.additionalContext, notConnected.systemMessage);

      fake.state.behavior = "working";
      const unlinked = world(fake.url, { linked: false });
      const notLinked = await handleAgentHook(agent, "SessionStart", { cwd: unlinked.repo, source: "startup" }, unlinked.env);
      assert.match(notLinked.systemMessage, /is not linked to a Hypher project/);
      assert.equal(notLinked.hookSpecificOutput.additionalContext, `${notLinked.systemMessage} ${NO_RETRY}`);
      const laterStart = await handleAgentHook(agent, "SessionStart", { cwd: unlinked.repo, source: "startup" }, unlinked.env);
      assert.equal("systemMessage" in laterStart, false, "an unlinked repository is mentioned once ever");
      assert.equal(laterStart.hookSpecificOutput.additionalContext, notLinked.hookSpecificOutput.additionalContext);
      fake.state.behavior = NOT_HYPHER["a proxy's 403 in plain text"];
    }

    // Codex's own SessionStart output schema (recorded from 0.159.2) allows exactly this key, as a string.
    const schemas = JSON.parse(readFileSync(new URL("../../../script/baton/fixtures/codex-0.159.2-hook-schemas.json", import.meta.url), "utf8"));
    const schema = schemas["session-start.command.output"];
    assert.equal(schema.properties.systemMessage.type, "string");
    assert.equal(schema.additionalProperties, false);
    const forCodex = world(fake.url);
    const codexOut = await handleAgentHook("codex", "SessionStart", { cwd: forCodex.repo, source: "startup" }, forCodex.env);
    assert.deepEqual(Object.keys(codexOut).filter((key) => !(key in schema.properties)), []);

    // A working Hypher with no handoff yet is a note for the model only.
    fake.state.behavior = "working";
    const fine = world(fake.url);
    const quiet = await handleAgentHook("claude-code", "SessionStart", { cwd: fine.repo, source: "startup" }, fine.env);
    assert.equal("systemMessage" in quiet, false);
    assert.match(quiet.hookSpecificOutput.additionalContext, /<hypher-memory>/);
  } finally {
    fake.close();
  }
});

test("hypher doctor names the host it tried and what came back, never the body, with the fix", async () => {
  const fake = await fakeServer(NOT_HYPHER["a proxy's 403 in plain text"]);
  try {
    const { env, repo } = world(fake.url);
    const out = [];
    const code = await main(["doctor"], { env, cwd: repo, stdout: { write: (text) => out.push(text) }, stderr: { write: () => {} } });
    const text = out.join("");
    const host = new URL(fake.url).host;
    assert.equal(code, 1);
    assert.match(text, new RegExp(`✗ Hypher unavailable\\s+${host.replace(".", "\\.")} answered HTTP 403 \\(text/plain\\), which is not Hypher's answer`));
    assert.match(text, new RegExp(`Fix: something between this computer and ${host.replace(".", "\\.")} \\(a proxy, VPN, or firewall\\) is answering for Hypher: allow ${host.replace(".", "\\.")}`));
    assert.doesNotMatch(text, /allowlist/, "the answer's body is not printed");
  } finally {
    fake.close();
  }
});
