// `hypher init` installs the Cursor plugin and moves an old cloud kit, so nobody clones, links, pastes, or signs in twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { main } from "../src/cli.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { CLI_VERSION, paths } from "../src/env.mjs";
import { kitPinnedVersion, kitScript, KIT_SCRIPT } from "../src/repoKit.mjs";
import { hideOtherAgents } from "./claudeOnly.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;
const GIT = path.dirname(execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim());

/** A Hypher with one linked project. Records each request; a device request is approved at the first poll. */
async function fakeHypher(t, projects = [{ id: "p1", name: "Widgets", githubRepo: "acme/widgets" }]) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : {};
      requests.push({ url: req.url, raw, tool: body.params?.name, auth: req.headers.authorization });
      const answers = {
        list_projects: { projects },
        get_project_context: { projectId: "p1", context: "# Builder Brief: Widgets\nRound half up." },
      };
      let answer = { result: { structuredContent: answers[body.params?.name] ?? {} } };
      if (req.url === "/api/cli/device") answer = { deviceCode: "dev", userCode: "KQ7-M2P", verificationUri: "http://127.0.0.1/connect", interval: 0.01 };
      if (req.url === "/api/cli/device/token") answer = { status: "approved", link: { projectId: "p2", projectName: "Picked" } };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, requests };
}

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
  const hookEnv = { ...c.env, PATH: bare, CURSOR_PROJECT_DIR: c.repo, HYPHER_MCP_URL: `${c.hypher.url}/api/mcp`, HYPHER_HOOK_MARKER_DIR: path.join(c.root, "markers") };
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

  assert.match((await c.run(["doctor"])).text, /✓ Cursor\s+Hypher plugin installed/);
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
  const env = { ...c.env, CURSOR_PROJECT_DIR: c.repo, HYPHER_MCP_URL: `${c.hypher.url}/api/mcp`, HYPHER_ENDPOINT: `${c.hypher.url}/events`, HYPHER_HOOK_MARKER_DIR: path.join(c.root, "markers") };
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
  rmSync(c.plugin);
  assert.match((await c.run(["init", "--no-path"])).text, /\+ Hypher plugin/);
  rmSync(c.plugin, { recursive: true });
  symlinkSync(checkout, c.plugin);
  await c.run(["init", "--no-path"]);
  assert.deepEqual(files(checkout), ["mcp.json"]);
  await c.run(["uninstall", "--yes"]);
  assert.equal(read(path.join(checkout, "mcp.json")), "mine\n", "uninstall deleted through the link");
  assert.ok(lstatSync(c.plugin).isSymbolicLink());

  const own = await computer(t);
  mkdirSync(own.plugin, { recursive: true });
  writeFileSync(path.join(own.plugin, "mcp.json"), "mine\n");
  assert.match((await own.run(["init", "--no-path"])).text, /already has a Hypher plugin/);
  await own.run(["uninstall", "--yes"]);
  assert.deepEqual(files(own.plugin), ["mcp.json"]);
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
  await c.run(["uninstall", "--yes"]);
  assert.deepEqual(files(c.plugin), [path.join("rules", "use-hypher-context.mdc")]);
  assert.equal(read(path.join(c.home, ".cursor", "mcp.json")), mine);
});

test("Cursor importing Claude Code's hook gets one note, from the plugin", async (t) => {
  const c = await computer(t);
  const start = (extra) => c.run(["hook", "claude-code", "SessionStart"], { stdin: JSON.stringify({ cwd: c.repo, session_id: "s", source: "startup", ...extra }) });
  const cursor = { cursor_version: "3.31.15" };
  assert.notEqual((await start(cursor)).text, "", "without the plugin the imported hook is all Cursor has");
  await c.run(["init", "--no-path"]);
  assert.equal((await start(cursor)).text, "");
  assert.notEqual((await start({})).text, "", "Claude Code itself still gets its note");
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
  writeFileSync(path.join(c.repo, KIT_SCRIPT), kitScript("99.0.0"));
  assert.match((await c.run(["init", "--no-path"])).text, /Nothing changed/);
  assert.equal(pin(), "99.0.0");
});
