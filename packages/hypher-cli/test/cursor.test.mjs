// `hypher init` installs the Cursor plugin and moves an old cloud kit, so nobody clones, links, pastes, or signs in twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { main } from "../src/cli.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { CLI_VERSION, paths } from "../src/env.mjs";
import { kitPinnedVersion, kitRecordFile, kitScript, KIT_SCRIPT } from "../src/repoKit.mjs";
import { hideOtherAgents } from "./claudeOnly.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;
const GIT = path.dirname(execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim());

/** A Hypher with one linked project. Records each request; a device request is approved at the first poll. */
async function fakeHypher(t, projects = [{ id: "p1", name: "Widgets", githubRepo: "acme/widgets" }]) {
  const requests = [];
  const answers = {
    list_projects: { projects },
    get_project_context: { projectId: "p1", context: "# Builder Brief: Widgets\nRound half up." },
  };
  const hypher = { url: "", requests, answers, delayMs: 0 };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : {};
      requests.push({ url: req.url, raw, tool: body.params?.name, auth: req.headers.authorization });
      let answer = { result: { structuredContent: answers[body.params?.name] ?? {} } };
      if (req.url === "/api/cli/device") answer = { deviceCode: "dev", userCode: "KQ7-M2P", verificationUri: "http://127.0.0.1/connect", interval: 0.01 };
      if (req.url === "/api/cli/device/token") answer = { status: "approved", link: { projectId: "p2", projectName: "Picked" } };
      res.writeHead(200, { "content-type": "application/json" });
      setTimeout(() => res.end(JSON.stringify(answer)), hypher.delayMs);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  hypher.url = `http://127.0.0.1:${server.address().port}`;
  return hypher;
}

/** The environment Cursor gives the plugin's hooks: none of the variables `init` was run with. */
const cursorEnv = ({ env: { HYPHER_API_URL: _url, HYPHER_HOME: _home, ...env }, repo }) => ({ ...env, CURSOR_PROJECT_DIR: repo });
const pluginHooks = (c) => JSON.parse(read(path.join(c.plugin, "hooks", "hooks.json"))).hooks;

/** A connected computer with Cursor, no other agent, and a repository. */
async function computer(t, options = {}) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "hypher-cursor-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home it's");
  const bin = path.join(root, "bin");
  const repo = path.join(root, "widgets");
  for (const dir of [path.join(home, ".cursor"), bin, repo]) mkdirSync(dir, { recursive: true });
  hideOtherAgents(bin);
  writeFileSync(path.join(bin, "claude"), "#!/bin/sh\nexit 127\n", { mode: 0o755 });
  const hypher = await fakeHypher(t, options.projects);
  const env = { HOME: home, PATH: `${bin}:${GIT}:/usr/bin:/bin`, SHELL: "/bin/bash", HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: hypher.url };
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=B", "-c", "user.email=b@example.test", ...args], { encoding: "utf8" });
  git("init", "-qb", "main");
  git("remote", "add", "origin", "https://github.com/acme/widgets.git");
  git("commit", "-q", "--allow-empty", "-m", "first");
  if (options.connected !== false) assert.equal(saveCredential(KEY, env).ok, true);
  const run = async (args, { cwd = repo, isTTY = false, stdin = "" } = {}) => {
    let text = "";
    const out = { write: (chunk) => { text += chunk; } };
    const code = await main(args, { env, cwd, stdout: out, stderr: out, stdin: Readable.from([stdin]), isTTY });
    return { code, text };
  };
  return { root, home, repo, env, hypher, run, plugin: paths(env).cursorPlugin };
}

const read = (file) => readFileSync(file, "utf8");
const files = (dir) => readdirSync(dir, { recursive: true }).filter((file) => statSync(path.join(dir, file)).isFile()).sort();

/** Run a command line as a hook runner does, with a PATH that has no node, as an app opened from the Dock. */
function runHook(command, input, env) {
  return new Promise((resolve) => {
    const child = spawn("/bin/sh", ["-c", command], { env, cwd: "/", stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("close", () => resolve(out));
    child.stdin.end(JSON.stringify(input));
  });
}

test("init installs a Cursor plugin that loads the note and runs the bridge with this computer's key", async (t) => {
  const c = await computer(t);
  const first = await c.run(["init", "--no-path"]);
  assert.equal(first.code, 0, first.text);
  assert.match(first.text, /\.cursor\/plugins\/local\/hypher\s+\+ Hypher plugin/);
  assert.match(first.text, /Cursor: restart it once/);
  assert.deepEqual(readdirSync(path.join(c.home, ".cursor")), ["plugins"], "no file of the person's own was written");
  assert.equal(JSON.parse(read(path.join(c.plugin, ".cursor-plugin", "plugin.json"))).name, "hypher");
  assert.ok(files(c.plugin).every((file) => !read(path.join(c.plugin, file)).includes(KEY)), "the key is in no plugin file");

  const bare = path.join(c.root, "bare");
  mkdirSync(bare);
  for (const tool of ["sh", "dirname", "git", "ssh"]) {
    const found = execFileSync("sh", ["-c", `command -v ${tool} || true`], { encoding: "utf8" }).trim();
    if (found) symlinkSync(found, path.join(bare, tool));
  }
  const hookEnv = { ...cursorEnv(c), PATH: bare };
  assert.match((await c.run(["doctor"])).text, /! Cursor\s+Hypher plugin installed, not seen running yet/);
  const { hooks } = JSON.parse(read(path.join(c.plugin, "hooks", "hooks.json")));
  c.hypher.requests.length = 0;
  const started = JSON.parse(await runHook(hooks.sessionStart[0].command, { session_id: "s1", cursor_version: "3.31.15" }, hookEnv));
  assert.match(started.additional_context, /<hypher-memory>[\s\S]*Round half up\.[\s\S]*<\/hypher-memory>/);
  assert.deepEqual(c.hypher.requests.map((request) => [request.tool, request.auth]), [["list_projects", `Bearer ${KEY}`], ["get_project_context", `Bearer ${KEY}`]]);
  assert.equal(await runHook(hooks.sessionEnd[0].command, { session_id: "s1", duration_ms: 1 }, hookEnv), "{}\n");

  const server = JSON.parse(read(path.join(c.plugin, "mcp.json"))).mcpServers.hypher;
  const bridge = spawn(server.command, server.args, { env: { ...c.env, PATH: bare }, cwd: c.home, stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => bridge.kill());
  bridge.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "cursor", version: "1" } } })}\n`);
  const reply = await new Promise((resolve) => bridge.stdout.once("data", (chunk) => resolve(JSON.parse(chunk))));
  assert.equal(reply.id, 1);
  assert.ok(reply.result.serverInfo);

  assert.match((await c.run(["doctor"])).text, /✓ Cursor\s+Hypher plugin installed · last ran/);
  assert.match((await c.run(["init", "--no-path"])).text, /Already set up\. Nothing changed\./);
  const gone = await c.run(["uninstall", "--yes"]);
  assert.match(gone.text, /removed the Cursor plugin/);
  assert.deepEqual(readdirSync(path.join(c.home, ".cursor")), [], "uninstall leaves .cursor as it was");
});

test("a repository nobody linked: the installed plugin names it to nobody", async (t) => {
  const c = await computer(t, { projects: [{ id: "p9", name: "Other", githubRepo: "acme/other" }] });
  await c.run(["init", "--no-path"]);
  const { hooks } = JSON.parse(read(path.join(c.plugin, "hooks", "hooks.json")));
  c.hypher.requests.length = 0;
  const env = cursorEnv(c);
  assert.match(await runHook(hooks.sessionStart[0].command, { session_id: "s1" }, env), /No Hypher project is linked/);
  assert.equal(await runHook(hooks.sessionEnd[0].command, { session_id: "s1", duration_ms: 60_000 }, env), "{}\n");
  assert.deepEqual([...new Set(c.hypher.requests.map((request) => request.tool))], ["list_projects"]);
  assert.ok(c.hypher.requests.every((request) => !request.raw.includes("widgets")), "a request named the repository");
});

test("a plugin folder or link the person made is left alone, and nothing is written through the link", async (t) => {
  const c = await computer(t);
  const checkout = path.join(c.root, "checkout");
  mkdirSync(checkout);
  writeFileSync(path.join(checkout, "mcp.json"), "mine\n");
  mkdirSync(path.dirname(c.plugin), { recursive: true });
  symlinkSync(checkout, c.plugin);
  const linked = await c.run(["init", "--no-path"]);
  assert.equal(linked.code, 0);
  assert.match(linked.text, /is a link, and Cursor no longer loads linked plugins/);
  assert.match((await c.run(["doctor"])).text, /! Cursor\s.*is a link/);
  assert.deepEqual(files(checkout), ["mcp.json"]);

  // Following the advice works. Then a link put where Hypher's folder was is not written through either.
  assert.ok(lstatSync(c.plugin).isSymbolicLink());
  unlinkSync(c.plugin);
  assert.match((await c.run(["init", "--no-path"])).text, /\+ Hypher plugin/);
  rmSync(c.plugin, { recursive: true });
  symlinkSync(checkout, c.plugin);
  await c.run(["init", "--no-path"]);
  assert.deepEqual(files(checkout), ["mcp.json"]);
  await c.run(["uninstall", "--yes"]);
  assert.equal(read(path.join(checkout, "mcp.json")), "mine\n", "uninstall deleted through the link");
  assert.ok(lstatSync(c.plugin).isSymbolicLink());

  // The link reaches files with the very bytes Hypher installed, as a checkout of this repository has.
  const same = await computer(t);
  await same.run(["init", "--no-path"]);
  const moved = path.join(same.root, "checkout");
  cpSync(same.plugin, moved, { recursive: true });
  const all = files(moved);
  rmSync(same.plugin, { recursive: true });
  symlinkSync(moved, same.plugin);
  assert.match((await same.run(["uninstall", "--yes"])).text, /left alone what you replaced with a link/);
  assert.deepEqual(files(moved), all, "uninstall deleted the person's files through the link");

  const inner = await computer(t);
  await inner.run(["init", "--no-path"]);
  const rules = path.join(inner.root, "rules");
  cpSync(path.join(inner.plugin, "rules"), rules, { recursive: true });
  rmSync(path.join(inner.plugin, "rules"), { recursive: true });
  symlinkSync(rules, path.join(inner.plugin, "rules"));
  await inner.run(["init", "--no-path"]);
  await inner.run(["uninstall", "--yes"]);
  assert.deepEqual(files(rules), ["use-hypher-context.mdc"]);

  const own = await computer(t);
  cpSync(fileURLToPath(new URL("../../../extensions/cursor", import.meta.url)), own.plugin, { recursive: true });
  const before = files(own.plugin);
  assert.match((await own.run(["init", "--no-path"])).text, /already has a Hypher plugin/);
  assert.match((await own.run(["doctor"])).text, /– Cursor\s+Hypher plugin copied by hand/);
  await own.run(["uninstall", "--yes"]);
  assert.deepEqual(files(own.plugin), before);
});

test("an edited plugin file survives an update and uninstall; a hypher server already in Cursor stays the only one", async (t) => {
  const c = await computer(t);
  const mine = `${JSON.stringify({ mcpServers: { hypher: { url: "https://www.hypher.app/api/mcp" } } })}\n`;
  writeFileSync(path.join(c.home, ".cursor", "mcp.json"), mine);
  await c.run(["init", "--no-path"]);
  assert.equal(existsSync(path.join(c.plugin, "mcp.json")), false);
  const rule = path.join(c.plugin, "rules", "use-hypher-context.mdc");
  writeFileSync(rule, "my rule\n");
  assert.match((await c.run(["init", "--no-path"])).text, /You edited .*use-hypher-context\.mdc/);
  assert.equal(read(rule), "my rule\n");
  assert.match((await c.run(["uninstall", "--yes"])).text, /removed the Cursor plugin, and left the files you edited there/);
  assert.deepEqual(files(c.plugin), [path.join("rules", "use-hypher-context.mdc")]);
  assert.match((await c.run(["doctor"])).text, /! Cursor\s.*leftover files, not a working plugin/);
  // The next install works around the kept file. It is not somebody else's plugin.
  assert.equal(saveCredential(KEY, c.env).ok, true);
  assert.match((await c.run(["init", "--no-path"])).text, /\+ Hypher plugin/);
  assert.ok(existsSync(path.join(c.plugin, "hooks", "hooks.json")));
  assert.equal(read(rule), "my rule\n");
  assert.equal(read(path.join(c.home, ".cursor", "mcp.json")), mine);
});

test("a later init removes what the plugin no longer needs, and uninstall still leaves nothing", async (t) => {
  const c = await computer(t);
  await c.run(["init", "--no-path"]);
  const own = path.join(c.home, ".cursor", "mcp.json");
  writeFileSync(own, JSON.stringify({ mcpServers: { hypher: { url: "https://www.hypher.app/api/mcp" } } }));
  // A skill an older version shipped, recorded first, so it also holds the folders init made.
  const { manifest: file } = paths(c.env);
  const manifest = JSON.parse(read(file));
  const entries = manifest.entries.filter((entry) => entry.role === "cursor-plugin");
  const skill = path.join(c.plugin, "skills", "thicken-note", "SKILL.md");
  const old = path.join(c.plugin, "skills", "old.md");
  writeFileSync(old, read(skill));
  manifest.entries.unshift({ ...entries.find((entry) => entry.path === skill), path: old, createdDirs: entries[0].createdDirs });
  entries[0].createdDirs = [];
  writeFileSync(file, JSON.stringify(manifest));

  assert.match((await c.run(["init", "--no-path"])).text, /updated: Hypher plugin/);
  assert.equal(existsSync(path.join(c.plugin, "mcp.json")), false, "two hypher servers in Cursor");
  assert.equal(existsSync(old), false);
  assert.match((await c.run(["init", "--no-path"])).text, /Nothing changed/);
  await c.run(["uninstall", "--yes"]);
  assert.deepEqual(readdirSync(path.join(c.home, ".cursor")), ["mcp.json"]);
});

test("with a custom HYPHER_HOME, a Cursor that never saw it still finds the key and the server", async (t) => {
  const c = await computer(t, { connected: false });
  c.env.HYPHER_HOME = path.join(c.root, "elsewhere it's");
  assert.equal(saveCredential(KEY, c.env).ok, true);
  assert.equal((await c.run(["init", "--no-path"])).code, 0);
  assert.match(await runHook(pluginHooks(c).sessionStart[0].command, { session_id: "h" }, cursorEnv(c)), /Round half up\./);
  assert.equal(JSON.parse(read(path.join(c.plugin, "mcp.json"))).mcpServers.hypher.env.HYPHER_HOME, c.env.HYPHER_HOME);
  assert.match((await c.run(["doctor"])).text, /✓ Cursor/);
});

test("Cursor importing Claude Code's hook: quiet only in a chat the plugin already has", async (t) => {
  const c = await computer(t);
  const imported = async (event, chat, extra = { cursor_version: "3.31.15" }) =>
    (await c.run(["hook", "claude-code", event], { stdin: JSON.stringify({ cwd: c.repo, session_id: chat, source: "startup", ...extra }) })).text;
  assert.notEqual(await imported("SessionStart", "a"), "", "no plugin: the imported hook is all Cursor has");
  await c.run(["init", "--no-path"]);
  assert.notEqual(await imported("SessionStart", "a"), "", "installed, but Cursor never loaded it");

  // Cursor starts both hooks together, and the plugin's is the slower one to start.
  const [quiet, plugin] = await Promise.all([imported("SessionStart", "b"), runHook(pluginHooks(c).sessionStart[0].command, { session_id: "b" }, cursorEnv(c))]);
  assert.match(plugin, /Round half up\./);
  assert.equal(quiet, "");
  const queued = () => (existsSync(paths(c.env).outboxDir) ? readdirSync(paths(c.env).outboxDir).length : 0);
  const before = queued();
  await imported("Stop", "b");
  assert.equal(queued(), before, "Cursor's work was recorded as Claude Code's");

  assert.notEqual(await imported("SessionStart", "c"), "", "the plugin was turned off after chat b");
  const old = new Date(Date.now() - 60_000);
  utimesSync(path.join(paths(c.env).cursorChats, "b.json"), old, old);
  assert.notEqual(await imported("SessionStart", "b"), "", "chat b reopened with the plugin turned off");

  // A slow Hypher delays the plugin's note, not the sign that the plugin has the chat.
  c.hypher.delayMs = 2_500;
  const slow = runHook(pluginHooks(c).sessionStart[0].command, { session_id: "d" }, cursorEnv(c));
  assert.equal(await imported("SessionStart", "d"), "");
  await slow;
  assert.notEqual(await imported("SessionStart", "b", {}), "", "Claude Code itself still gets its note");
});

test("a chat that sealed gets no second record; a chat whose seal was refused still gets one", async (t) => {
  const c = await computer(t);
  await c.run(["init", "--no-path"]);
  const { sessionStart, sessionEnd } = pluginHooks(c);
  const chat = async (id, during) => {
    await runHook(sessionStart[0].command, { session_id: id }, cursorEnv(c));
    await during?.();
    c.hypher.requests.length = 0;
    await runHook(sessionEnd[0].command, { session_id: id, duration_ms: 60_000 }, cursorEnv(c));
    return c.hypher.requests.filter((request) => request.url === "/api/agent/events").length;
  };
  c.hypher.answers.prepare_handoff = { ok: false, code: "no-handoff", checkpoint: null };
  c.hypher.answers.post_agent_event = { ok: true, code: "saved", revision: 1 };
  const seal = async (id) => {
    if (id) c.env.HYPHER_HOOK_SESSION_ID = id;
    else delete c.env.HYPHER_HOOK_SESSION_ID;
    await c.run(["resume"]);
    return (await c.run(["seal", "--next", "Add a test", "--goal", "Round totals", "--decision", "Round half up", "--why", "Receipts"])).code;
  };
  assert.equal(await chat("s1", async () => assert.equal(await seal("s1"), 0)), 0);
  assert.equal(await chat("other", async () => assert.equal(await seal("s1"), 0)), 1, "a concurrent chat saved");
  assert.equal(await chat(undefined, async () => assert.equal(await seal(), 0)), 1, "a manual save has no chat owner");
  assert.equal(await chat("s2"), 1, "an earlier chat's seal does not cover this one");
  c.hypher.answers.post_agent_event = { ok: false, code: "rejected", error: "no" };
  assert.equal(await chat("s3", async () => assert.notEqual(await seal("s3"), 0)), 1);
});

test("init --repo links the repository in the same command, only in a terminal on a connected computer", async (t) => {
  const c = await computer(t, { projects: [] });
  const asked = () => c.hypher.requests.filter((request) => request.url === "/api/cli/device").length;
  const quiet = await c.run(["init", "--repo"]);
  assert.match(quiet.text, /Run `hypher link` here, once/);
  assert.equal(c.hypher.requests.length, 0, "without a terminal it asks Hypher nothing");
  const linked = await c.run(["init", "--repo", "--no-browser"], { isTTY: true });
  assert.equal(linked.code, 0, linked.text);
  assert.match(linked.text, /✓ acme\/widgets → project "Picked"/);
  assert.equal(asked(), 1);

  const other = await computer(t);
  assert.match((await other.run(["init", "--repo", "--no-browser"], { isTTY: true })).text, /✓ acme\/widgets → project "Widgets"/);
  assert.equal(other.hypher.requests.some((request) => request.url === "/api/cli/device"), false, "already linked: no second yes");

  const offline = await computer(t, { connected: false });
  assert.match((await offline.run(["init", "--repo"], { isTTY: true })).text, /Run `hypher link` here, once/);
  assert.equal(offline.hypher.requests.length, 0);
});

test("init moves an older cloud kit to this version and leaves a newer one", async (t) => {
  const c = await computer(t);
  const pin = () => kitPinnedVersion(read(path.join(c.repo, KIT_SCRIPT)));
  assert.equal((await c.run(["init", "--no-path"])).code, 0);
  assert.equal(existsSync(path.join(c.repo, KIT_SCRIPT)), false, "init never adds a kit nobody asked for");
  await c.run(["init", "--repo"]);
  writeFileSync(path.join(c.repo, KIT_SCRIPT), kitScript("0.3.1"));
  const moved = await c.run(["init", "--no-path"]);
  assert.equal(pin(), CLI_VERSION);
  assert.match(moved.text, /cloud kit here moved from 0\.3\.1 to/);

  // Edited by the person, or by an older version this one can't recognize in a fresh clone: left alone, out loud.
  const edited = `${kitScript("0.3.1")}echo mine\n`;
  writeFileSync(path.join(c.repo, KIT_SCRIPT), edited);
  assert.match((await c.run(["init", "--no-path"])).text, /Cloud kit left at 0\.3\.1: .*may hold your own edits.*hypher init --repo/);
  assert.equal(read(path.join(c.repo, KIT_SCRIPT)), edited);

  // Older text than this version would write, but recorded here as Hypher's own.
  const record = kitRecordFile(c.repo);
  const recorded = JSON.parse(read(record));
  const entry = recorded.entries.find((item) => item.role === "repo-script");
  Object.assign(entry, { afterSha256: createHash("sha256").update(edited).digest("hex"), editedSinceInstall: undefined });
  writeFileSync(record, JSON.stringify(recorded));
  await c.run(["init", "--no-path"]);
  assert.equal(pin(), CLI_VERSION);

  writeFileSync(path.join(c.repo, KIT_SCRIPT), kitScript("99.0.0"));
  assert.match((await c.run(["init", "--no-path"])).text, /Nothing changed/);
  assert.equal(pin(), "99.0.0");
});

test("Cursor bridge without hook env: only a matching accepted tool result in the chat covers its end", async (t) => {
  const { handleMessage } = await import("../src/commands/mcp.mjs");
  const { createClient } = await import("../src/api.mjs");
  const c = await computer(t);
  await c.run(["init", "--no-path"]);
  const { sessionStart, sessionEnd } = pluginHooks(c);
  const env = cursorEnv(c);
  const transcript = path.join(c.root, "chat.jsonl");
  const finish = async (id, line) => {
    writeFileSync(transcript, JSON.stringify(line) + "\n");
    c.hypher.requests.length = 0;
    await runHook(sessionEnd[0].command, { session_id: id, duration_ms: 60_000 }, { ...env, CURSOR_TRANSCRIPT_PATH: transcript });
    return c.hypher.requests.filter(request => request.url === "/api/agent/events").length;
  };
  for (const id of ["saved", "quoted", "refused", "other", "different"]) {
    await runHook(sessionStart[0].command, { session_id: id }, env);
  }
  c.hypher.answers.prepare_handoff = { ok: false, code: "no-handoff", checkpoint: null };
  c.hypher.answers.post_agent_event = { ok: true, code: "saved", revision: 1 };
  const connection = { env: c.env, clientName: "Cursor", cwd: c.repo };
  assert.equal(connection.env.HYPHER_HOOK_SESSION_ID, undefined);
  const call = (name, args = {}) => handleMessage(createClient({ env: c.env }), {
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args },
  }, connection);
  await call("resume");
  const { result } = await call("seal", { nextAction: "Test", goal: "Totals", decisions: [{ decision: "Round up", why: "Receipts" }] });
  assert.equal(result.isError, undefined, result.content[0].text);
  const line = { role: "tool", name: "mcp_hypher_seal", ...result };
  assert.equal(await finish("quoted", { ...line, role: "user" }), 1);
  assert.equal(await finish("refused", { ...line, isError: true }), 1);
  assert.equal(await finish("other", { role: "assistant", name: "seal", arguments: {} }), 1);
  assert.equal(await finish("different", { ...line, content: [{ type: "text", text: result.content[0].text + " changed" }] }), 1);
  assert.equal(await finish("saved", line), 0);
});
