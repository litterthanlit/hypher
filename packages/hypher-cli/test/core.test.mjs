import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { deleteCredential, loadCredential, saveCredential } from "../src/credentials.mjs";
import { readManifest, undoTrackedFile, writeTrackedFile } from "../src/manifest.mjs";
import { enqueue, flushOutbox, listOutbox, shouldFlush, FLUSH_AGE_MS } from "../src/outbox.mjs";
import { cleanSettingsText, installedHookEvents, mergeClaudeHooks, removeClaudeHooks } from "../src/claude.mjs";
import { apiBase, CLI_VERSION } from "../src/env.mjs";
import { createClient } from "../src/api.mjs";
import { main } from "../src/cli.mjs";
import { agentFromClient, handleMessage } from "../src/commands/mcp.mjs";
import { sealFromJson } from "../src/commands/seal.mjs";
import { addRepositoryBlock, displayPath } from "../src/repoBlock.mjs";

function tempEnv() {
  const home = mkdtempSync(path.join(os.tmpdir(), "hypher-cli-test-"));
  return { HOME: home, HYPHER_CREDENTIAL_STORE: "file", PATH: process.env.PATH, CLAUDE_CONFIG_DIR: path.join(home, ".claude") };
}

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;

test("file credential store writes 0600 and never needs an argument", () => {
  const env = tempEnv();
  assert.equal(loadCredential(env).apiKey, null);
  assert.deepEqual(saveCredential(KEY, env), { ok: true, store: "file" });
  const file = path.join(env.HOME, ".hypher", "credentials");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(loadCredential(env).apiKey, KEY);
  deleteCredential(env);
  assert.equal(existsSync(file), false);
});

test("with no store, HYPHER_API_KEY is read; malformed keys are refused", () => {
  const env = { ...tempEnv(), HYPHER_CREDENTIAL_STORE: "none", HYPHER_API_KEY: KEY };
  assert.deepEqual(loadCredential(env), { apiKey: KEY, source: "HYPHER_API_KEY" });
  assert.equal(saveCredential("not-a-key", tempEnv()).ok, false);
});

test("an untouched file returns byte for byte; a created file is removed", () => {
  const env = tempEnv();
  const manifest = readManifest(env);
  const existing = path.join(env.HOME, "settings.json");
  const original = '{\n    "odd":   "formatting"\n}\n';
  writeFileSync(existing, original);
  writeTrackedFile(manifest, existing, '{"odd":"formatting","hooks":{}}\n', "claude-settings");
  const created = path.join(env.HOME, "new", "deep", "file.json");
  writeTrackedFile(manifest, created, "{}\n", "claude-settings");
  assert.equal(undoTrackedFile(manifest.entries[0], cleanSettingsText), "restored");
  assert.equal(readFileSync(existing, "utf8"), original);
  assert.equal(undoTrackedFile(manifest.entries[1], cleanSettingsText), "removed");
  assert.equal(existsSync(path.join(env.HOME, "new")), false);
});

test("a file edited since keeps the edits and loses only Hypher's hooks", () => {
  const env = tempEnv();
  const manifest = readManifest(env);
  const file = path.join(env.HOME, "settings.json");
  const builder = { hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] } };
  writeFileSync(file, JSON.stringify(builder));
  const merged = mergeClaudeHooks(builder, "/h/.hypher/bin/hypher");
  writeTrackedFile(manifest, file, JSON.stringify(merged), "claude-settings");
  const later = JSON.parse(readFileSync(file, "utf8"));
  later.model = "later-edit";
  writeFileSync(file, JSON.stringify(later));
  assert.equal(undoTrackedFile(manifest.entries[0], cleanSettingsText), "cleaned");
  const after = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(after.model, "later-edit");
  assert.deepEqual(after.hooks, builder.hooks);
});

test("hook merge is idempotent and keeps the builder's hooks", () => {
  const builder = { hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] } };
  const once = mergeClaudeHooks(builder, "/h/.hypher/bin/hypher");
  const twice = mergeClaudeHooks(once, "/h/.hypher/bin/hypher");
  assert.deepEqual(once, twice);
  assert.deepEqual(installedHookEvents(twice), ["SessionStart", "Stop", "PreCompact", "SessionEnd"]);
  assert.equal(twice.hooks.Stop.length, 2);
  assert.equal(twice.hooks.SessionStart[0].matcher, "startup|resume|clear|compact");
  assert.deepEqual(removeClaudeHooks(twice), builder);
});

test("outbox keeps one unsent checkpoint per key, and keeps its queue time", () => {
  const env = tempEnv();
  enqueue({ kind: "checkpoint", key: "acme/x#main", body: { n: 1 } }, { env, now: 1_000 });
  enqueue({ kind: "checkpoint", key: "acme/x#main", body: { n: 2 } }, { env, now: 5_000 });
  enqueue({ kind: "checkpoint", key: "acme/x#dev", body: { n: 3 } }, { env, now: 6_000 });
  const items = listOutbox(env);
  assert.equal(items.length, 2);
  assert.equal(items[0].item.body.n, 2);
  assert.equal(items[0].item.queuedAt, 1_000);
  assert.equal(shouldFlush(env, 1_000 + FLUSH_AGE_MS - 1), false);
  assert.equal(shouldFlush(env, 1_000 + FLUSH_AGE_MS), true);
});

test("outbox drops accepted items and backs off when Hypher is down", async () => {
  const env = tempEnv();
  enqueue({ kind: "checkpoint", key: "a", body: { n: 1 } }, { env, now: 1 });
  enqueue({ kind: "checkpoint", key: "b", body: { n: 2 } }, { env, now: 2 });
  const down = { base: "x", send: async () => { const { HypherUnavailable } = await import("../src/api.mjs"); throw new HypherUnavailable("x", "refused"); } };
  const failed = await flushOutbox(down, { env, now: 10 });
  assert.equal(failed.unavailable, true);
  assert.equal(failed.remaining, 2);
  const skipped = await flushOutbox({ send: async () => ({ ok: true, status: 200 }) }, { env, now: 11 });
  assert.equal(skipped.sent, 1, "the item in back-off waits; the next one goes");
  const forced = await flushOutbox({ send: async () => ({ ok: true, status: 200 }) }, { env, now: 12, force: true });
  assert.equal(forced.sent, 1);
  assert.equal(listOutbox(env).length, 0);
});

test("plain http is refused except on loopback", () => {
  assert.equal(apiBase({ HYPHER_API_URL: "http://evil.example" }, null), "https://www.hypher.app");
  assert.equal(apiBase({ HYPHER_API_URL: "http://127.0.0.1:9/" }, null), "http://127.0.0.1:9");
  assert.equal(apiBase({}, { apiBase: "https://staging.hypher.app" }), "https://staging.hypher.app");
});

test("the client logs what it sent, never the key", async () => {
  const env = tempEnv();
  const server = createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const client = createClient({ env: { ...env, HYPHER_API_URL: `http://127.0.0.1:${server.address().port}` }, apiKey: KEY });
  await client.send("POST", "/api/cli/checkpoints", { body: { branch: "main" } });
  server.close();
  const log = readFileSync(path.join(env.HOME, ".hypher", "state", "sent.jsonl"), "utf8");
  assert.match(log, /"branch":"main"/);
  assert.equal(log.includes(KEY), false);
});

test("mcp bridge answers locally, lists resume and seal with no ID fields, and asks for init only to proxy", async () => {
  const noKey = { apiKey: null };
  const session = { env: tempEnv(), cwd: os.tmpdir() };
  assert.deepEqual(await handleMessage(noKey, { jsonrpc: "2.0", id: 1, method: "ping" }, session), { jsonrpc: "2.0", id: 1, result: {} });
  const init = await handleMessage(noKey, { jsonrpc: "2.0", id: 2, method: "initialize",
    params: { protocolVersion: "2025-06-18", clientInfo: { name: "codex-mcp-client" } } }, session);
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.match(init.result.instructions, /call `resume`/);
  assert.equal(session.clientName, "codex-mcp-client");
  const listed = await handleMessage(noKey, { jsonrpc: "2.0", id: 3, method: "tools/list" }, session);
  const names = listed.result.tools.map((tool) => tool.name);
  assert.deepEqual(names, ["resume", "seal", "acknowledge"]);
  const schemas = JSON.stringify(listed.result.tools.map((tool) => tool.inputSchema));
  for (const field of ["projectId", "expectedBaseRevision", "idempotencyKey", "FILL:"]) assert.equal(schemas.includes(field), false, field);
  const seal = listed.result.tools.find((tool) => tool.name === "seal");
  assert.deepEqual(seal.inputSchema.required, ["nextAction"]);
  const outside = await handleMessage(noKey, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "resume", arguments: {} } }, session);
  assert.equal(outside.result.isError, true);
  assert.match(outside.result.content[0].text, /not running inside a git repository/);
  const proxied = await handleMessage(noKey, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "prepare_handoff", arguments: {} } }, session);
  assert.match(proxied.error.message, /hypher init/);
  assert.equal(await handleMessage(noKey, { jsonrpc: "2.0", method: "notifications/initialized" }, session), null);
});

test("mcp bridge names the agent from the client", () => {
  assert.equal(agentFromClient("claude-code"), "claude-code");
  assert.equal(agentFromClient("codex-mcp-client"), "codex");
  assert.equal(agentFromClient("Some Tool 2"), "some-tool-2");
  assert.equal(agentFromClient(""), null);
});

test("help and unknown commands", async () => {
  const out = [];
  const io = { stdout: { write: (text) => out.push(text) }, stderr: { write: (text) => out.push(text) } };
  assert.equal(await main(["--help"], { ...io, env: tempEnv() }), 0);
  assert.match(out.join(""), /Pilot · not yet recorded/);
  assert.equal(await main(["nope"], { ...io, env: tempEnv() }), 2);
});

test("uninstall with no manifest changes nothing", async () => {
  const env = tempEnv();
  mkdirSync(path.join(env.HOME, ".claude"), { recursive: true });
  writeFileSync(path.join(env.HOME, ".claude", "settings.json"), "{}");
  const out = [];
  const code = await main(["uninstall", "--yes"], { env, stdout: { write: (text) => out.push(text) }, stderr: { write: () => {} } });
  assert.equal(code, 0);
  assert.match(out.join(""), /Nothing to undo/);
  assert.equal(readFileSync(path.join(env.HOME, ".claude", "settings.json"), "utf8"), "{}");
});

test("seal pairs each --why and --replaces with the --decision before it", async () => {
  const { sealFromTokens } = await import("../src/commands/seal.mjs");
  const { parseArgs } = await import("node:util");
  const { tokens } = parseArgs({
    args: ["--decision", "A", "--why", "because A", "--decision", "B", "--replaces", "D1", "--why", "because B", "--next", "go", "--unverified", "x"],
    options: { decision: { type: "string", multiple: true }, why: { type: "string", multiple: true }, replaces: { type: "string", multiple: true },
      next: { type: "string" }, unverified: { type: "string", multiple: true } },
    tokens: true,
  });
  assert.deepEqual(sealFromTokens(tokens).seal, {
    decisions: [{ decision: "A", why: "because A" }, { decision: "B", why: "because B", replaces: "D1" }],
    nextAction: "go",
    unverified: ["x"],
  });
  assert.match(sealFromTokens([{ kind: "option", name: "why", value: "x" }]).error, /must follow a --decision/);
});

test("M0a's hosted sign-in entry is recognized, so init keeps it and never adds a second hypher server", async () => {
  const { claudeHypherServer, isSignInEntry } = await import("../src/tools.mjs");
  const env = tempEnv();
  mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  writeFileSync(path.join(env.CLAUDE_CONFIG_DIR, ".claude.json"), JSON.stringify({
    mcpServers: { hypher: { type: "http", url: "https://www.hypher.app/api/mcp" } },
  }));
  const entry = claudeHypherServer(env);
  assert.equal(isSignInEntry(entry), true);
  assert.equal(isSignInEntry({ type: "stdio", command: "/h/.hypher/bin/hypher", args: ["mcp"] }), false);
});

test("mcp bridge offers resume and save prompts and the handoff resource", async () => {
  const noKey = { apiKey: null };
  const session = { env: tempEnv(), cwd: os.tmpdir() };
  const init = await handleMessage(noKey, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2099-01-01" } }, session);
  assert.equal(init.result.protocolVersion, "2024-11-05", "an unknown version gets the oldest supported one");
  assert.deepEqual(Object.keys(init.result.capabilities).sort(), ["prompts", "resources", "tools"]);
  const prompts = await handleMessage(noKey, { jsonrpc: "2.0", id: 2, method: "prompts/list" }, session);
  assert.deepEqual(prompts.result.prompts.map((prompt) => prompt.name), ["resume", "save"]);
  const save = await handleMessage(noKey, { jsonrpc: "2.0", id: 3, method: "prompts/get", params: { name: "save", arguments: { next: "Ship it" } } }, session);
  assert.match(save.result.messages[0].content.text, /`seal` tool.*No IDs.*Ship it/s);
  const resources = await handleMessage(noKey, { jsonrpc: "2.0", id: 4, method: "resources/list" }, session);
  assert.equal(resources.result.resources[0].uri, "hypher://handoff");
  const read = await handleMessage(noKey, { jsonrpc: "2.0", id: 5, method: "resources/read", params: { uri: "hypher://handoff" } }, session);
  assert.match(read.result.contents[0].text, /not running inside a git repository/);
  const unknown = await handleMessage(noKey, { jsonrpc: "2.0", id: 6, method: "resources/read", params: { uri: "hypher://other" } }, session);
  assert.match(unknown.error.message, /Unknown resource/);
});

test("seal takes the MCP tool's fields as JSON", () => {
  const { seal } = sealFromJson({ next: "Ship", goal: "G", decisions: [{ decision: "D", reason: "R", replaces: "D1" }], blockers: ["B", 3] });
  assert.equal(seal.nextAction, "Ship");
  assert.deepEqual(seal.decisions, [{ decision: "D", why: "R", replaces: "D1" }]);
  assert.deepEqual(seal.blockers, ["B"]);
  assert.match(sealFromJson([1]).error, /JSON object/);
});

test("the repository block is added once and shown relative to the working directory", () => {
  const env = tempEnv();
  const repo = path.join(env.HOME, "repo");
  mkdirSync(repo, { recursive: true });
  const manifest = readManifest(env);
  assert.equal(addRepositoryBlock(manifest, repo).change, "added");
  assert.equal(addRepositoryBlock(manifest, repo).change, "unchanged");
  assert.match(readFileSync(path.join(repo, "AGENTS.md"), "utf8"), /hypher:begin/);
  assert.equal(displayPath(path.join(repo, "AGENTS.md"), { cwd: repo, home: env.HOME }), "./AGENTS.md");
  assert.equal(displayPath(path.join(env.HOME, ".codex", "hooks.json"), { cwd: repo, home: env.HOME }), "~/.codex/hooks.json");
  const other = path.join(env.HOME, "other");
  mkdirSync(other);
  writeFileSync(path.join(other, "AGENTS.md"), "Resume from Hypher with prepare_handoff.\n");
  assert.equal(addRepositoryBlock(manifest, other).change, "skipped");
});

test("the version the CLI reports is the version npm publishes, from this repository", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(CLI_VERSION, pkg.version);
  assert.equal(pkg.name, "@litterthanlit/hypher-cli");
  assert.equal(pkg.private, undefined, "a private package cannot be published");
  // npm trusted publishing needs this to match the GitHub repository exactly.
  assert.equal(pkg.repository.url, "git+https://github.com/litterthanlit/hypher.git");
  assert.equal(pkg.repository.directory, "packages/hypher-cli");
});
