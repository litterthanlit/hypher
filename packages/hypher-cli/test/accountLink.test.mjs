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
import { hideOtherAgents } from "./claudeOnly.mjs";

const KEY = `hyp_${"0f1e2d3c4b5a6978".repeat(4)}`;
const ACME = { id: "p1", name: "Widgets", githubRepo: "acme/widgets" };

async function fakeHypher(t, projects, { status = 200 } = {}) {
  const state = { projects, bodies: [], tools: [], status };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      state.bodies.push(`${req.url} ${raw}`);
      const message = req.url === "/api/mcp" ? JSON.parse(raw) : null;
      if (message) state.tools.push(message.params?.name);
      const structured = message?.params?.name === "list_projects"
        ? { projects: state.projects }
        : { ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." };
      res.writeHead(state.status, { "content-type": "application/json" });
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

test("two projects claim the repository: none is picked", async (t) => {
  const hypher = await fakeHypher(t, [ACME, { ...ACME, id: "p2", name: "Widgets copy" }]);
  const w = laptop(hypher.url);
  assert.equal(contextOf(await start("codex", w)), ambiguousLinkLine("acme/widgets"));
  assert.deepEqual(readLinks(w.env), {});
  assert.match(await cli(["doctor"], w), /linked to more than one project/);
});

test("a link chosen on this computer wins over the account's", async (t) => {
  const hypher = await fakeHypher(t, [ACME]);
  const w = laptop(hypher.url);
  saveLink("acme/widgets", { projectId: "p-local", projectName: "Local" }, w.env);
  await start("codex", w);
  assert.deepEqual(hypher.tools, ["prepare_handoff"]);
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
  assert.match(contextOf(await start("codex", noKey)), /is not linked/);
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
