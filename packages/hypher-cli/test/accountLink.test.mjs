/**
 * A repository a person linked in Hypher reaches its project on every connected computer, with no second yes. The
 * match happens on this computer, so opening a repository nobody linked never tells Hypher its name.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "../src/cli.mjs";
import { ambiguousLinkLine } from "../src/cloud.mjs";
import { callLocalTool } from "../src/commands/mcp.mjs";
import { readLinks, saveLink } from "../src/config.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { handleAgentHook } from "../src/hooks/index.mjs";
import { listOutbox } from "../src/outbox.mjs";
import { SANDBOX_LINE } from "../src/env.mjs";
import { normalizeGitHubRepo } from "../vendor/hypher-git.mjs";
import { hideOtherAgents } from "./claudeOnly.mjs";

const KEY = `hyp_${"0f1e2d3c4b5a6978".repeat(4)}`;
const ACME = { id: "p1", name: "Widgets", githubRepo: "acme/widgets" };

/** The real server's check: the project is this account's and its repository is the one being opened. */
function accepts(projects, { projectId, currentRepo }) {
  const project = projects.find((item) => item.id === projectId);
  return normalizeGitHubRepo(project?.githubRepo)?.toLowerCase() === currentRepo.repository.toLowerCase();
}

async function fakeHypher(t, projects, { status = 200 } = {}) {
  const state = { projects, bodies: [], tools: [], status };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      state.bodies.push(`${req.url} ${raw}`);
      const message = req.url === "/api/mcp" ? JSON.parse(raw) : null;
      if (message) state.tools.push(message.params?.name);
      const tool = message?.params?.name;
      const structured = tool === "list_projects"
        ? { projects: state.projects }
        : tool === "prepare_handoff" && (state.refuse || !accepts(state.projects, message.params.arguments))
        ? { ok: false, code: "wrong-project", error: "Destination repository does not match the linked project." }
        : { ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." };
      res.writeHead(tool === "list_projects" ? state.listStatus ?? state.status : state.status, { "content-type": "application/json" });
      res.end(JSON.stringify(message ? { jsonrpc: "2.0", id: message.id, result: { structuredContent: structured, content: [] } } : { ok: true, checkpoint: null }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  state.url = `http://127.0.0.1:${server.address().port}`;
  return state;
}

function laptop(url, { remote = "git@github.com:acme/widgets.git", key = true } = {}) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "hypher-account-link-")));
  const [home, repo, bin] = ["home", "repo", "bin"].map((name) => path.join(root, name));
  for (const dir of [home, repo, bin]) mkdirSync(dir);
  hideOtherAgents(bin);
  writeFileSync(path.join(bin, "claude"), "#!/bin/sh\nexit 127\n", { mode: 0o755 });
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", remote);
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  const env = { HOME: home, PATH: `${bin}:${process.env.PATH}`, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url };
  if (key) saveCredential(KEY, env);
  return { root, repo, git, env };
}

const start = (agent, w) => handleAgentHook(agent, "SessionStart", { cwd: w.repo, source: "startup" }, w.env);
const contextOf = (output) => output.hookSpecificOutput.additionalContext;

async function cli(args, w) {
  const out = [];
  const write = (text) => out.push(text);
  await main(args, { env: w.env, cwd: w.repo, stdout: { write }, stderr: { write } });
  return out.join("");
}

for (const agent of ["claude-code", "codex"]) {
  test(`${agent}: a repository linked in the account is linked at the first session start, with no click`, async (t) => {
    const hypher = await fakeHypher(t, [{ id: "p0", name: "Other", githubRepo: "acme/other" }, ACME, { id: "p2", name: "Loose" }]);
    const w = laptop(hypher.url);
    const output = await start(agent, w);
    assert.match(contextOf(output), /Widgets/);
    assert.equal(output.systemMessage, undefined, "nothing to tell the person when it works");
    assert.equal(readLinks(w.env)["acme/widgets"].projectId, "p1");
    assert.deepEqual(hypher.tools, ["list_projects", "prepare_handoff"]);
    assert.equal(w.git("status", "--porcelain"), "", "the repository's files are left alone");
    await start(agent, w);
    assert.equal(hypher.tools.filter((name) => name === "list_projects").length, 1, "the answer is kept");
  });
}

test("the match is the exact owner and repository, in any letter case or remote form", async (t) => {
  const hypher = await fakeHypher(t, [{ ...ACME, githubRepo: "https://github.com/Acme/Widgets.git" }]);
  const same = laptop(hypher.url, { remote: "https://github.com/acme/WIDGETS" });
  await start("codex", same);
  assert.equal(readLinks(same.env)["acme/widgets"].projectId, "p1");
  for (const remote of ["git@github.com:someone-else/widgets.git", "git@github.com:acme/widgets-api.git", "git@gitlab.com:acme/widgets.git"]) {
    const w = laptop(hypher.url, { remote });
    await start("codex", w);
    assert.deepEqual(readLinks(w.env), {}, remote);
  }
});

test("a repository nobody linked: Hypher never learns its name, and nothing is recorded", async (t) => {
  const hypher = await fakeHypher(t, [ACME]);
  const w = laptop(hypher.url, { remote: "git@github.com:acme/private-thing.git" });
  const output = await start("claude-code", w);
  assert.match(contextOf(output), /is not linked to a Hypher project, so nothing was shared.*hypher link/);
  writeFileSync(path.join(w.repo, "a.txt"), "two\n");
  await handleAgentHook("claude-code", "PostToolUse", { cwd: w.repo, tool_name: "Edit" }, w.env);
  for (const event of ["Stop", "PreCompact", "SessionEnd"]) await handleAgentHook("claude-code", event, { cwd: w.repo }, w.env);
  assert.deepEqual(hypher.tools, ["list_projects"], "one question at the start, none while working");
  assert.doesNotMatch(hypher.bodies.join("\n"), /private-thing|acme/);
  assert.equal(listOutbox(w.env).length, 0);

  hypher.projects.push({ id: "p9", name: "Linked later", githubRepo: "acme/private-thing" });
  assert.match(contextOf(await start("claude-code", w)), /Linked later/, "one yes in Hypher is enough");
});

test("the first line of a session tells the agent to stop asking, and says it again after a compaction", async (t) => {
  const hypher = await fakeHypher(t, []);
  const stop = /do not call `resume` or `seal` again in this session/;
  for (const agent of ["claude-code", "codex"]) {
    for (const source of ["startup", "compact"]) {
      const w = laptop(hypher.url);
      const output = await handleAgentHook(agent, "SessionStart", { cwd: w.repo, source }, w.env);
      assert.match(contextOf(output), stop, `${agent} ${source}`);
      assert.doesNotMatch(output.systemMessage, stop, "the person reads the plain line");
    }
  }
  const local = laptop(hypher.url);
  local.git("remote", "remove", "origin");
  assert.match(contextOf(await start("codex", local)), /no GitHub remote.*do not call `resume`/);
  const asked = await callLocalTool("resume", {}, { env: local.env, cwd: local.repo, agent: () => "codex" });
  assert.equal(asked.isError, undefined);
  assert.match(asked.content[0].text, stop);
});

test("two projects claim the repository: none is picked", async (t) => {
  const hypher = await fakeHypher(t, [ACME, { ...ACME, id: "p2", name: "Widgets copy" }]);
  const w = laptop(hypher.url);
  assert.equal((await start("codex", w)).systemMessage, ambiguousLinkLine("acme/widgets"));
  assert.deepEqual(readLinks(w.env), {});
  assert.match(await cli(["doctor"], w), /linked to more than one project/);
});

test("a link chosen on this computer wins over the account's", async (t) => {
  const hypher = await fakeHypher(t, [ACME, { ...ACME, id: "p-local", name: "Local" }]);
  const w = laptop(hypher.url);
  saveLink("acme/widgets", { projectId: "p-local", projectName: "Local" }, w.env);
  await start("codex", w);
  assert.deepEqual(hypher.tools, ["prepare_handoff"]);
  assert.equal(readLinks(w.env)["acme/widgets"].projectId, "p-local");
  assert.match(await cli(["link", "--no-browser"], w), /linked to more than one/);
  assert.equal(w.git("status", "--porcelain"), "", "link must not write a repository block on an ambiguous lookup");
  assert.equal(readLinks(w.env)["acme/widgets"].projectId, "p-local");
});

test("Hypher down, or no key: nothing is linked, and the line is true", async (t) => {
  const hypher = await fakeHypher(t, [ACME], { status: 503 });
  const down = laptop(hypher.url);
  assert.match(contextOf(await start("codex", down)), /^Hypher unavailable; starting without it/);
  assert.deepEqual(readLinks(down.env), {});
  assert.match(await cli(["doctor"], down), /no link on this computer, and Hypher could not be asked/);

  const asked = hypher.bodies.length;
  const noKey = laptop(hypher.url, { key: false });
  const said = async (over) => contextOf(await handleAgentHook("codex", "SessionStart", { cwd: noKey.repo, source: "startup" }, { ...noKey.env, ...over }));
  assert.equal(await said({}), "Hypher is not connected on this computer; starting without it. Run `hypher init` in a terminal.");
  assert.equal(await said({ CODEX_SANDBOX: "seatbelt" }), SANDBOX_LINE);
  assert.equal(hypher.bodies.length, asked, "no key, no request");
});

test("init and doctor find the account's link too", async (t) => {
  const hypher = await fakeHypher(t, [ACME]);
  const w = laptop(hypher.url);
  assert.match(await cli(["doctor"], w), /✓ Repository\s+acme\/widgets → project "Widgets"/);
  const fresh = laptop(hypher.url);
  assert.match(await cli(["init", "--yes", "--no-path"], fresh), /✓ acme\/widgets → project "Widgets"/);
  assert.match(readFileSync(path.join(fresh.repo, "AGENTS.md"), "utf8"), /hypher:begin/, "init was asked for, so it adds its block");
});

test("doctor checks a saved link against one fresh listing and follows a moved or removed project", async (t) => {
  const hypher = await fakeHypher(t, [ACME]);
  const w = laptop(hypher.url);
  saveLink("acme/widgets", { projectId: "old", projectName: "Old" }, w.env);
  assert.match(await cli(["doctor"], w), /✓ Repository\s+acme\/widgets → project "Widgets"/);
  assert.equal(readLinks(w.env)["acme/widgets"].projectId, "p1");
  hypher.projects = [];
  assert.match(await cli(["doctor"], w), /is not linked/);
  assert.deepEqual(readLinks(w.env), {});
  assert.deepEqual(hypher.tools, ["list_projects", "list_projects"]);
});

test("a missing project list does not drop a saved link or initiate a device flow", async (t) => {
  const hypher = await fakeHypher(t, [ACME]);
  const w = laptop(hypher.url);
  await start("codex", w);
  hypher.projects = null;
  hypher.refuse = true;
  assert.match(contextOf(await start("codex", w)), /Hypher unavailable/);
  assert.equal(readLinks(w.env)["acme/widgets"].projectId, "p1");
  assert.match(await cli(["link", "--no-browser"], w), /Hypher unavailable/);
  assert.ok(hypher.bodies.every((body) => !body.includes("/api/cli/device")));
});

test("link clears a stale saved mapping when the account now has two different matches", async (t) => {
  const hypher = await fakeHypher(t, [ACME, { ...ACME, id: "p2" }]);
  const w = laptop(hypher.url);
  saveLink("acme/widgets", { projectId: "old", projectName: "Old" }, w.env);
  assert.match(await cli(["link", "--no-browser"], w), /more than one/);
  assert.deepEqual(readLinks(w.env), {});
  await handleAgentHook("claude-code", "Stop", { cwd: w.repo }, w.env);
  assert.deepEqual(listOutbox(w.env), []);
});

test("doctor and link never promote an automatic match into a local choice when projects become ambiguous", async (t) => {
  for (const command of ["doctor", "link"]) {
    const hypher = await fakeHypher(t, [ACME]);
    const w = laptop(hypher.url);
    await start("codex", w);
    assert.equal(readLinks(w.env)["acme/widgets"].projectId, "p1");
    hypher.projects.push({ ...ACME, id: "p2" });
    assert.match(await cli([command, "--no-browser"], w), /linked to more than one/);
    assert.deepEqual(readLinks(w.env), {});
  }
});

test("after a refused cloud link, the next hooks keep the new ambiguous result", async (t) => {
  const hypher = await fakeHypher(t, [ACME, { ...ACME, id: "p2" }]);
  const w = laptop(hypher.url, { key: false });
  Object.assign(w.env, { CLAUDE_CODE_REMOTE: "true", HYPHER_API_KEY: KEY });
  saveLink("acme/widgets", { projectId: "old", projectName: "Old" }, w.env);
  assert.match(contextOf(await start("claude-code", w)), /more than one/);
  await handleAgentHook("claude-code", "SessionEnd", { cwd: w.repo }, w.env);
  assert.deepEqual(hypher.tools, ["prepare_handoff", "list_projects"]);
});

test("the bridge: an unlinked repository and a folder outside git each get one calm answer that says not to retry", async (t) => {
  const hypher = await fakeHypher(t, []);
  const w = laptop(hypher.url);
  const session = { env: w.env, cwd: w.repo, agent: () => "codex" };
  const unlinked = await callLocalTool("resume", {}, session);
  assert.equal(unlinked.isError, undefined);
  assert.match(unlinked.content[0].text, /not linked.*do not call `resume` or `seal` again in this session/);

  const outside = await callLocalTool("resume", {}, { ...session, cwd: w.root });
  assert.equal(outside.isError, undefined);
  assert.match(outside.content[0].text, /not running inside a git repository.*pass `cwd`.*continue without Hypher/);

  hypher.projects.push(ACME);
  const inside = await callLocalTool("resume", { cwd: w.repo }, { ...session, cwd: w.root });
  assert.match(inside.content[0].text, /Widgets/, "a bridge started outside the repository reaches it through cwd");
});

test("init and link never pick between two projects that claim the repository", async (t) => {
  const hypher = await fakeHypher(t, [ACME, { ...ACME, id: "p2", name: "Widgets copy" }]);
  for (const args of [["init", "--yes", "--no-path"], ["link", "--no-browser"]]) {
    const w = laptop(hypher.url);
    assert.match(await cli(args, w), /linked to more than one Hypher project/, args[0]);
    assert.deepEqual(readLinks(w.env), {}, args[0]);
  }
  hypher.projects = [ACME];
  const w = laptop(hypher.url);
  assert.match(await cli(["link", "--no-browser"], w), /Widgets/);
  assert.equal(readLinks(w.env)["acme/widgets"].projectId, "p1");
  assert.ok(hypher.tools.every((name) => ["list_projects", "prepare_handoff"].includes(name)), "nothing asks the server to choose");
});

test("a link changed in Hypher is followed at the next start, and a removed one stops the hooks", async (t) => {
  const hypher = await fakeHypher(t, [ACME]);
  const w = laptop(hypher.url);
  await start("claude-code", w);
  hypher.projects = [{ ...ACME, githubRepo: "acme/other" }, { ...ACME, id: "p2", name: "Moved" }];
  assert.match(contextOf(await start("claude-code", w)), /Moved/);
  assert.equal(readLinks(w.env)["acme/widgets"].projectId, "p2");

  hypher.projects = [{ ...ACME, githubRepo: "acme/other" }];
  assert.match(contextOf(await start("claude-code", w)), /is not linked/);
  assert.deepEqual(readLinks(w.env), {});
  const sent = hypher.bodies.length;
  writeFileSync(path.join(w.repo, "a.txt"), "three\n");
  for (const event of ["PostToolUse", "Stop", "SessionEnd"]) await handleAgentHook("claude-code", event, { cwd: w.repo, tool_name: "Edit" }, w.env);
  assert.equal(hypher.bodies.length, sent);
});

test("a refusal while the account still names the project keeps the link, and so does an account that cannot be asked", async (t) => {
  const hypher = await fakeHypher(t, [ACME]);
  const w = laptop(hypher.url);
  await start("codex", w);
  hypher.refuse = true;
  assert.match(contextOf(await start("codex", w)), /does not match/);
  assert.equal(readLinks(w.env)["acme/widgets"].projectId, "p1");
  hypher.listStatus = 503;
  await start("codex", w);
  assert.equal(readLinks(w.env)["acme/widgets"].projectId, "p1");
});
