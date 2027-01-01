/**
 * M3 slice 5, the cloud kit. `hypher init --repo` writes `.claude/settings.json` hooks, `.claude/hooks/hypher.sh`, and the
 * AGENTS.md block into a repository, so a Claude Code cloud session runs Hypher's hooks. In a cloud session
 * (`CLAUDE_CODE_REMOTE=true`, key from `HYPHER_API_KEY`) the CLI links a repository a human linked in Hypher without
 * a click, uploads each checkpoint at once (at most one a minute per repository and branch), and names `hypher seal` in
 * the shell first. On a laptop none of that changes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { main } from "../src/cli.mjs";
import { ambiguousLinkLine, cloudMode, claimUpload, CLOUD_NOT_CONNECTED_LINE, cloudUnlinkedLine, inCloud, uploadNow, UPLOAD_WINDOW_MS } from "../src/cloud.mjs";
import { NO_RETRY, sealHere } from "../src/session.mjs";
import { CLI_VERSION } from "../src/env.mjs";
import { handleAgentHook, recordCheckpoint, SAVE_REQUEST } from "../src/hooks/index.mjs";
import { readLinks } from "../src/config.mjs";
import { UNSAVED_UNREACHABLE_NOTICE } from "../src/notices.mjs";
import { listOutbox } from "../src/outbox.mjs";
import { kitCommand, kitPinnedVersion, kitScript, KIT_SCRIPT, KIT_SETTINGS, REPO_HOOKS } from "../src/repoKit.mjs";
import { takeSnapshot } from "../src/snapshot.mjs";

register("../../../script/baton/ts-hooks.mjs", import.meta.url);
const { parseCheckpoint } = await import("../../../hypher-web/shared/handoffCheckpoint.ts");

const KEY = `hyp_${"fedcba9876543210".repeat(4)}`;
const CANARY = "CANARY-CLOUD-4b8d2e";
const SECRET_LOOKING = `ghp_${"Wq9".repeat(12)}`;

/**
 * A fake Hypher that answers like the real one for a project with no handoff. `linked` maps owner/repo to a project
 * (what a human linked in Settings → Integrations); `list_projects` answers from it, and nothing here can
 * make a project.
 */
async function fakeHypher({ linked = { "acme/widgets": { id: "p1", name: "Widgets" } } } = {}) {
  const state = { requests: [], checkpoints: [], tools: [], linked };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      state.requests.push({ method: req.method, url: req.url, body: raw, authorization: req.headers.authorization });
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url.startsWith("/api/cli/checkpoints") && req.method === "POST") {
        state.checkpoints.push(JSON.parse(raw));
        return json(200, { ok: true });
      }
      if (req.url.startsWith("/api/cli/checkpoints")) return json(200, { ok: true, checkpoint: state.checkpoints.at(-1) ?? null });
      if (req.url.startsWith("/api/mcp")) {
        const message = JSON.parse(raw);
        const name = message.params?.name;
        state.tools.push(name);
        if (name === "list_projects") {
          const projects = Object.entries(state.linked).map(([githubRepo, project]) => ({ ...project, githubRepo }));
          return json(200, { jsonrpc: "2.0", id: message.id, result: { structuredContent: { projects }, content: [{ type: "text", text: "listed" }] } });
        }
        return json(200, { jsonrpc: "2.0", id: message.id, result: { structuredContent: { ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." }, content: [{ type: "text", text: "none" }] } });
      }
      return json(404, { ok: false, error: "not found" });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}`,
    posts: () => state.requests.filter((request) => request.method === "POST" && request.url.startsWith("/api/cli/checkpoints")),
    close: () => { server.closeAllConnections?.(); server.close(); },
  };
}

/** A git repository for acme/widgets, and an empty HOME. */
function repoWorld({ remote = "git@github.com:acme/widgets.git" } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-cloud-test-"));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  mkdirSync(home);
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", remote);
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  return { root, home, repo, git };
}

/** A cloud container: an empty HOME, the key only in HYPHER_API_KEY, and CLAUDE_CODE_REMOTE=true. */
function cloudEnv(w, url, over = {}) {
  return { HOME: w.home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url, HYPHER_API_KEY: KEY, CLAUDE_CODE_REMOTE: "true", ...over };
}

function editPayload(repo, over = {}) {
  return {
    session_id: "cloud-1",
    transcript_path: `/tmp/${CANARY}.jsonl`,
    cwd: repo,
    hook_event_name: "PostToolUse",
    tool_name: "Write",
    tool_input: { file_path: path.join(repo, "notes.md"), content: `# ${CANARY}\nkey = ${SECRET_LOOKING}\n` },
    tool_response: { success: true, output: `wrote ${CANARY}` },
    ...over,
  };
}

async function run(args, env, cwd) {
  const out = [];
  const code = await main(args, { env, cwd, stdout: { write: (text) => out.push(text) }, stderr: { write: (text) => out.push(text) }, stdin: Readable.from([]) });
  return { code, text: out.join("") };
}

const start = (env, repo, over = {}) => handleAgentHook("claude-code", "SessionStart", { session_id: "cloud-1", source: "startup", cwd: repo, ...over }, env);

// ---------------------------------------------------------------- cloud mode

test("cloud mode needs CLAUDE_CODE_REMOTE=true and a key that comes from HYPHER_API_KEY", () => {
  const w = repoWorld();
  const base = cloudEnv(w, "http://127.0.0.1:9");
  assert.equal(cloudMode(base), true);
  assert.equal(inCloud(base), true);
  assert.equal(cloudMode({ ...base, CLAUDE_CODE_REMOTE: undefined }), false, "a laptop is not in cloud mode");
  assert.equal(cloudMode({ ...base, CLAUDE_CODE_REMOTE: "1" }), false, "only the exact value true counts");
  assert.equal(cloudMode({ ...base, HYPHER_API_KEY: undefined }), false, "no key, no cloud mode");
  assert.equal(inCloud({ ...base, HYPHER_API_KEY: undefined }), true, "but it is still a cloud session, for the wording");
  // A key stored on the machine is a laptop's key: the variable decides.
  mkdirSync(path.join(w.home, ".hypher"), { recursive: true });
  writeFileSync(path.join(w.home, ".hypher", "credentials"), JSON.stringify({ apiKey: `hyp_${"0123456789abcdef".repeat(4)}` }));
  assert.equal(cloudMode(base), false, "a stored credential wins over the variable, so this is not a container");
});

test("auto-link: a repository a human linked is linked without a click, and the answer stays in the container", async () => {
  const fake = await fakeHypher();
  try {
    const w = repoWorld();
    const env = cloudEnv(w, fake.url);
    assert.deepEqual(readLinks(env), {}, "a fresh container has no link");
    const output = await start(env, w.repo);
    assert.deepEqual(readLinks(env)["acme/widgets"].projectId, "p1");
    assert.equal(readLinks(env)["acme/widgets"].projectName, "Widgets");
    assert.ok(existsSync(path.join(w.home, ".hypher", "links.json")), "the link is in the container's ~/.hypher");
    const note = output.hookSpecificOutput.additionalContext;
    assert.match(note, /Widgets/, "the note is for the linked project");
    assert.ok(!("systemMessage" in output), "nothing to tell the person when it works");
    assert.deepEqual(fake.state.tools.filter((name) => name === "list_projects").length, 1);
    assert.ok(fake.state.tools.includes("prepare_handoff"));
    assert.deepEqual(fake.state.tools.filter((name) => !["list_projects", "prepare_handoff"].includes(name)), [], "no other tool was called: Hypher never makes a project");
    assert.ok(fake.state.requests.every((request) => request.authorization === `Bearer ${KEY}`), "the key from HYPHER_API_KEY signs every request");
  } finally {
    fake.close();
  }
});

test("auto-link: a repository nobody linked uploads nothing and says so in one line", async () => {
  const fake = await fakeHypher({ linked: {} });
  try {
    const w = repoWorld();
    const env = cloudEnv(w, fake.url);
    const output = await start(env, w.repo);
    assert.equal(output.hookSpecificOutput.additionalContext, `${cloudUnlinkedLine("acme/widgets")} ${NO_RETRY}`);
    assert.equal(output.systemMessage, cloudUnlinkedLine("acme/widgets"), "the person sees it too");
    assert.equal(output.hookSpecificOutput.additionalContext.split("\n").length, 1, "one line");
    assert.deepEqual(readLinks(env), {});
    assert.deepEqual(fake.state.tools, ["list_projects"], "it asked once, and asked for nothing else");

    // Work in the session: nothing is recorded or uploaded, and Hypher is not asked again for every edit.
    writeFileSync(path.join(w.repo, "a.txt"), "two\n");
    await handleAgentHook("claude-code", "PostToolUse", editPayload(w.repo, { tool_name: "Edit" }), env);
    await handleAgentHook("claude-code", "Stop", { session_id: "cloud-1", cwd: w.repo }, env);
    await handleAgentHook("claude-code", "SessionEnd", { session_id: "cloud-1", cwd: w.repo }, env);
    assert.equal(fake.posts().length, 0, "nothing uploaded");
    assert.equal(listOutbox(env).length, 0, "nothing queued either");
    assert.equal(fake.state.tools.length, 1, "the answer was kept: no second question");

    // A person links it in Hypher; the next session start finds out.
    fake.state.linked["acme/widgets"] = { id: "p9", name: "Linked later" };
    const later = await start(env, w.repo, { session_id: "cloud-2" });
    assert.match(later.hookSpecificOutput.additionalContext, /Linked later/);
    assert.equal(readLinks(env)["acme/widgets"].projectId, "p9");
  } finally {
    fake.close();
  }
});

test("auto-link: two projects claim the repository, so none is picked and only a session start asks again", async () => {
  const fake = await fakeHypher({ linked: { "acme/widgets": { id: "p1", name: "Widgets" }, "Acme/Widgets": { id: "p2", name: "Widgets copy" } } });
  try {
    const w = repoWorld();
    const env = cloudEnv(w, fake.url);
    assert.equal((await start(env, w.repo)).systemMessage, ambiguousLinkLine("acme/widgets"));
    writeFileSync(path.join(w.repo, "a.txt"), "two\n");
    await handleAgentHook("claude-code", "PostToolUse", editPayload(w.repo, { tool_name: "Edit" }), env);
    for (const event of ["Stop", "PreCompact", "SessionEnd"]) await handleAgentHook("claude-code", event, { session_id: "cloud-1", cwd: w.repo }, env);
    const saved = await sealHere({ env, cwd: w.repo, seal: { next: "Ship it" }, agent: "claude-code" });
    assert.equal(saved.message, ambiguousLinkLine("acme/widgets"));
    assert.deepEqual(fake.state.tools, ["list_projects"], "the answer was kept: no second question");
    assert.equal(fake.posts().length, 0, "nothing uploaded");

    delete fake.state.linked["Acme/Widgets"];
    await start(env, w.repo, { session_id: "cloud-2" });
    assert.equal(readLinks(env)["acme/widgets"].projectId, "p1");
  } finally {
    fake.close();
  }
});

test("a cloud session with no key says which variable to add; Hypher being down is 'unavailable'", async () => {
  const w = repoWorld();
  const noKey = cloudEnv(w, "http://127.0.0.1:9", { HYPHER_API_KEY: undefined });
  const output = await start(noKey, w.repo);
  assert.equal(output.hookSpecificOutput.additionalContext, CLOUD_NOT_CONNECTED_LINE);
  assert.match(CLOUD_NOT_CONNECTED_LINE, /HYPHER_API_KEY/);
  assert.equal(output.systemMessage, CLOUD_NOT_CONNECTED_LINE);

  const down = await start(cloudEnv(w, "http://127.0.0.1:9"), w.repo);
  assert.match(down.hookSpecificOutput.additionalContext, /Hypher unavailable; starting without it/);
  assert.deepEqual(readLinks(cloudEnv(w, "http://127.0.0.1:9")), {}, "nothing was linked from a failed question");
});

// ---------------------------------------------------------------- upload

test("an edit uploads its checkpoint at once, linking the repository first if no hook has", async () => {
  const fake = await fakeHypher();
  try {
    const w = repoWorld();
    const env = cloudEnv(w, fake.url);
    writeFileSync(path.join(w.repo, "notes.md"), "hello\n");
    const printed = await handleAgentHook("claude-code", "PostToolUse", editPayload(w.repo), env);
    assert.equal(printed, null, "a PostToolUse hook prints nothing");
    assert.equal(readLinks(env)["acme/widgets"].projectId, "p1", "any hook links a repository a human linked");
    assert.equal(fake.posts().length, 1, "the checkpoint left the container at once");
    const body = fake.state.checkpoints[0];
    assert.equal(body.event, "PostToolUse");
    assert.deepEqual(body.changedFiles, ["notes.md"]);
    assert.equal(parseCheckpoint(body, Date.now()).ok, true, "the server's own check accepts it");
    assert.equal(listOutbox(env).length, 0, "nothing waits");

    // A command is on its own clock for recording, but the minute's upload is spent: it is queued, and not lost.
    await handleAgentHook("claude-code", "PostToolUse", editPayload(w.repo, { tool_name: "Bash", tool_input: { command: "ls" } }), env);
    assert.equal(fake.posts().length, 1);
    assert.equal(listOutbox(env).length, 1);
  } finally {
    fake.close();
  }
});

test("the session start's own checkpoint leaves the container too, and uses that minute", async () => {
  const fake = await fakeHypher();
  try {
    const w = repoWorld();
    const env = cloudEnv(w, fake.url);
    await start(env, w.repo);
    assert.deepEqual(fake.state.checkpoints.map((body) => body.event), ["SessionStart"]);
    writeFileSync(path.join(w.repo, "notes.md"), "hello\n");
    await handleAgentHook("claude-code", "PostToolUse", editPayload(w.repo), env);
    assert.equal(fake.posts().length, 1, "the edit waits for the minute");
    assert.equal(listOutbox(env)[0].item.body.event, "PostToolUse", "queued, newest on top");
  } finally {
    fake.close();
  }
});

test("at most one upload a minute per repository and branch, and the newest queued checkpoint wins", async () => {
  const fake = await fakeHypher();
  try {
    const w = repoWorld();
    const env = cloudEnv(w, fake.url);
    const snapshot = () => takeSnapshot(w.repo);
    const t = 1_900_000_000_000;
    const edit = (name, at) => {
      writeFileSync(path.join(w.repo, name), `${name}\n`);
      recordCheckpoint(env, snapshot(), "PostToolUse", at);
    };
    // The link must exist for hooks; the unit calls below go straight to the uploader.
    edit("one.txt", t);
    await uploadNow(env, snapshot(), { now: t });
    assert.equal(fake.posts().length, 1, "the first checkpoint left at once");
    assert.deepEqual(fake.state.checkpoints[0].changedFiles, ["one.txt"]);

    edit("two.txt", t + 11_000);
    assert.equal(await uploadNow(env, snapshot(), { now: t + 11_000 }), null);
    edit("three.txt", t + 30_000);
    assert.equal(await uploadNow(env, snapshot(), { now: t + 30_000 }), null);
    assert.equal(fake.posts().length, 1, "inside the minute nothing else left");
    assert.equal(listOutbox(env).length, 1, "one item waits: the newer replaced the older");
    assert.equal(listOutbox(env)[0].item.body.capturedAt, t + 30_000);

    await uploadNow(env, snapshot(), { now: t + UPLOAD_WINDOW_MS - 1 });
    assert.equal(fake.posts().length, 1, "59.999 s after the last upload: still waiting");
    await uploadNow(env, snapshot(), { now: t + UPLOAD_WINDOW_MS });
    assert.equal(fake.posts().length, 2, "a minute after: it goes");
    assert.equal(fake.state.checkpoints[1].capturedAt, t + 30_000, "the newest queued checkpoint is the one that went");
    assert.deepEqual(fake.state.checkpoints[1].changedFiles, ["one.txt", "three.txt", "two.txt"]);
    assert.equal(listOutbox(env).length, 0);

    // Another branch has its own window.
    w.git("checkout", "-q", "-b", "other");
    recordCheckpoint(env, snapshot(), "PostToolUse", t + UPLOAD_WINDOW_MS + 1);
    await uploadNow(env, snapshot(), { now: t + UPLOAD_WINDOW_MS + 1 });
    assert.equal(fake.posts().length, 3, "another branch is not held by the first one's window");

    // A clock that moved back does not block.
    assert.equal(claimUpload(env, "acme/widgets#main", t - 120_000), true);
  } finally {
    fake.close();
  }
});

test("Stop, PreCompact, and SessionEnd always try to upload, inside the minute too", async () => {
  const fake = await fakeHypher();
  try {
    const w = repoWorld();
    const env = cloudEnv(w, fake.url);
    await start(env, w.repo);
    assert.equal(fake.posts().length, 1);
    for (const [index, event] of ["Stop", "PreCompact", "SessionEnd"].entries()) {
      writeFileSync(path.join(w.repo, `f${index}.txt`), "x\n");
      await handleAgentHook("claude-code", event, { session_id: "cloud-1", cwd: w.repo }, env);
      assert.equal(fake.posts().length, 2 + index, `${event} uploaded right away, inside the minute`);
      assert.equal(fake.state.checkpoints.at(-1).event, event);
    }
    assert.equal(listOutbox(env).length, 0);
  } finally {
    fake.close();
  }
});

test("a laptop is unchanged: edits queue and nothing uploads; a stored key is not cloud mode even with the variable set", async () => {
  const fake = await fakeHypher();
  try {
    const w = repoWorld();
    mkdirSync(path.join(w.home, ".hypher"), { recursive: true });
    writeFileSync(path.join(w.home, ".hypher", "links.json"), JSON.stringify({ "acme/widgets": { projectId: "p1", projectName: "Widgets", linkedAt: 1 } }));
    writeFileSync(path.join(w.home, ".hypher", "credentials"), JSON.stringify({ apiKey: KEY }));
    for (const env of [
      { HOME: w.home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: fake.url },
      { HOME: w.home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: fake.url, CLAUDE_CODE_REMOTE: "true" },
    ]) {
      writeFileSync(path.join(w.repo, "notes.md"), `${Math.random()}\n`);
      await handleAgentHook("claude-code", "PostToolUse", editPayload(w.repo), env);
      await handleAgentHook("claude-code", "PostToolUse", editPayload(w.repo, { tool_name: "Bash", tool_input: { command: "ls" } }), env);
    }
    assert.equal(fake.posts().length, 0, "no checkpoint left the machine");
    assert.equal(fake.state.tools.length, 0);
    assert.equal(listOutbox({ HOME: w.home }).length, 1, "one queued per repository and branch, as always");
  } finally {
    fake.close();
  }
});

// ---------------------------------------------------------------- how to save

test("the session start names hypher seal in the shell only in cloud mode, and the seal tool first on a laptop", async () => {
  const fake = await fakeHypher();
  try {
    const cloud = repoWorld();
    const inCloudSession = (await start(cloudEnv(cloud, fake.url), cloud.repo)).hookSpecificOutput.additionalContext;
    assert.match(inCloudSession, /run `hypher seal --next "<next action>" --decision "<decision>" --why "<why>"` in the shell/);
    assert.doesNotMatch(inCloudSession, /call the `seal` tool/, "a cloud session has no signed-in Hypher MCP server");

    const laptop = repoWorld();
    mkdirSync(path.join(laptop.home, ".hypher"), { recursive: true });
    writeFileSync(path.join(laptop.home, ".hypher", "credentials"), JSON.stringify({ apiKey: KEY }));
    writeFileSync(path.join(laptop.home, ".hypher", "links.json"), JSON.stringify({ "acme/widgets": { projectId: "p1", projectName: "Widgets", linkedAt: 1 } }));
    const laptopEnv = { HOME: laptop.home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: fake.url };
    const onLaptop = (await start(laptopEnv, laptop.repo)).hookSpecificOutput.additionalContext;
    assert.match(onLaptop, /call the `seal` tool of the hypher MCP server, or, only if that tool is not available, run `hypher seal/);
  } finally {
    fake.close();
  }
});

test("a cloud Stop asks with the same short sentence, and tells only the person when Hypher is down", async () => {
  const fake = await fakeHypher();
  const w = repoWorld();
  const env = cloudEnv(w, fake.url);
  const stop = () => handleAgentHook("claude-code", "Stop", { session_id: "cloud-1", cwd: w.repo, stop_hook_active: false }, env);
  await start(env, w.repo);
  writeFileSync(path.join(w.repo, "a.txt"), "changed\n");
  assert.deepEqual(await stop(), { decision: "block", reason: SAVE_REQUEST });
  fake.close();

  const again = await fakeHypher();
  const other = repoWorld();
  const otherEnv = cloudEnv(other, again.url);
  await start(otherEnv, other.repo);
  writeFileSync(path.join(other.repo, "a.txt"), "changed\n");
  again.close();
  const stopDown = () => handleAgentHook("claude-code", "Stop", { session_id: "cloud-1", cwd: other.repo }, otherEnv);
  assert.deepEqual(await stopDown(), { systemMessage: UNSAVED_UNREACHABLE_NOTICE });
  assert.equal(await stopDown(), null, "once for one outage");
});

// ---------------------------------------------------------------- privacy

test("privacy canary: file contents and a secret in the tool input reach no outbox, state file, log, or request in a cloud session", async () => {
  const fake = await fakeHypher();
  try {
    const w = repoWorld();
    const env = cloudEnv(w, fake.url);
    await start(env, w.repo);
    writeFileSync(path.join(w.repo, "notes.md"), `# ${CANARY}\nkey = ${SECRET_LOOKING}\n`);
    await handleAgentHook("claude-code", "PostToolUse", editPayload(w.repo), env);
    await handleAgentHook("claude-code", "Stop", { session_id: "cloud-1", cwd: w.repo, transcript_path: `/tmp/${CANARY}.jsonl`, last_assistant_message: CANARY }, env);
    await handleAgentHook("claude-code", "SessionEnd", { session_id: "cloud-1", cwd: w.repo, transcript_path: `/tmp/${CANARY}.jsonl` }, env);
    assert.ok(fake.posts().length >= 2, "checkpoints did leave");
    const sent = JSON.stringify(fake.state.requests);
    assert.ok(!sent.includes(CANARY) && !sent.includes(SECRET_LOOKING), "the canary reached a request");
    assert.ok(fake.state.checkpoints.every((body) => parseCheckpoint(body, Date.now()).ok), "every uploaded body passes the server's own check");
    // The file's name is allowed; its contents are not.
    assert.ok(fake.state.checkpoints.some((body) => body.changedFiles.includes("notes.md")));
    const holders = [];
    (function walk(dir) {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else {
          const text = readFileSync(full, "utf8");
          if (text.includes(CANARY) || text.includes(SECRET_LOOKING) || text.includes(KEY)) holders.push(path.relative(w.home, full));
        }
      }
    })(w.home);
    assert.deepEqual(holders, [], "the canary, the secret, or the key is in a file under ~/.hypher");
  } finally {
    fake.close();
  }
});

// ---------------------------------------------------------------- init --repo

const BUILDER_SETTINGS = `{
    "theme": "dark",
    "permissions": { "allow": ["Bash(npm test)"], "deny": [] },
    "hooks": {
        "SessionStart": [{ "hooks": [{ "type": "command", "command": "echo builder-start" }] }],
        "Stop": [{ "hooks": [{ "type": "command", "command": "echo builder-stop", "timeout": 3 }] }],
        "PostToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "echo builder-bash" }] }]
    }
}
`;

function putSettings(w, text) {
  mkdirSync(path.join(w.repo, ".claude"), { recursive: true });
  writeFileSync(path.join(w.repo, ".claude", "settings.json"), text);
}

const readRepo = (w, rel) => (existsSync(path.join(w.repo, rel)) ? readFileSync(path.join(w.repo, rel), "utf8") : null);

test("init --repo merges with the builder's settings, keeps their hooks and keys, writes the script and block, never commits, and a second run changes nothing", async () => {
  const w = repoWorld();
  putSettings(w, BUILDER_SETTINGS);
  const commits = w.git("rev-list", "--count", "HEAD");
  const first = await run(["init", "--repo"], { HOME: w.home, PATH: process.env.PATH }, w.repo);
  assert.equal(first.code, 0, first.text);

  const text = readRepo(w, KIT_SETTINGS);
  const settings = JSON.parse(text);
  assert.equal(settings.theme, "dark");
  assert.deepEqual(settings.permissions, { allow: ["Bash(npm test)"], deny: [] });
  assert.ok(text.startsWith('{\n    "theme"'), "the builder's four-space indentation is kept");
  assert.deepEqual(settings.hooks.SessionStart[0], { hooks: [{ type: "command", command: "echo builder-start" }] }, "the builder's hook stays first");
  assert.deepEqual(settings.hooks.Stop[0].hooks[0].command, "echo builder-stop");
  assert.deepEqual(settings.hooks.PostToolUse[0].hooks[0].command, "echo builder-bash");
  const run1 = (event) => ({ type: "command", command: `"\${CLAUDE_PROJECT_DIR:-.}/.claude/hooks/hypher.sh" ${event}` });
  assert.deepEqual(settings.hooks.SessionStart[1], { matcher: "startup|resume|clear|compact", hooks: [{ ...run1("SessionStart"), timeout: 120 }] }, "a first-run install gets 120 s");
  assert.deepEqual(settings.hooks.Stop[1], { hooks: [{ ...run1("Stop"), timeout: 10 }] });
  assert.deepEqual(settings.hooks.PreCompact, [{ hooks: [{ ...run1("PreCompact"), timeout: 15 }] }]);
  assert.deepEqual(settings.hooks.SessionEnd, [{ hooks: [{ ...run1("SessionEnd"), timeout: 15 }] }]);
  assert.deepEqual(settings.hooks.PostToolUse.slice(1), [
    { matcher: "Edit|Write|MultiEdit|NotebookEdit|mcp__hypher__seal|mcp__hypher__post_agent_event|mcp__hypher__record_ops", hooks: [{ ...run1("PostToolUse"), timeout: 5 }] },
    { matcher: "Bash", hooks: [{ ...run1("PostToolUse"), timeout: 5 }] },
  ]);
  assert.deepEqual(settings.hooks.PostToolUseFailure, [
    { matcher: "Bash", hooks: [{ ...run1("PostToolUseFailure"), timeout: 5 }] },
  ]);
  assert.equal(kitCommand("", "", "Stop"), run1("Stop").command);
  assert.equal(REPO_HOOKS.length, 7);

  const script = readRepo(w, KIT_SCRIPT);
  assert.equal(script, kitScript(CLI_VERSION));
  assert.ok((statSync(path.join(w.repo, KIT_SCRIPT)).mode & 0o111) === 0o111, "executable");
  assert.match(readRepo(w, "AGENTS.md"), /hypher:begin/);
  assert.equal(existsSync(path.join(w.repo, ".mcp.json")), false, "no .mcp.json: it would override the user's hypher entry");
  assert.equal(w.git("rev-list", "--count", "HEAD"), commits, "nothing was committed");
  assert.equal(w.git("status", "--porcelain").includes(".claude/"), true, "the files are left for the person to commit");
  assert.deepEqual(readdirSync(w.home), [], "nothing was written outside the repository");
  assert.match(first.text, /git add \.claude\/settings\.json \.claude\/hooks\/hypher\.sh AGENTS\.md/);
  assert.match(first.text, /did not commit or push/);
  assert.match(first.text, /HYPHER_API_KEY/);

  const before = [KIT_SETTINGS, KIT_SCRIPT, "AGENTS.md"].map((rel) => readRepo(w, rel));
  const second = await run(["init", "--repo"], { HOME: w.home, PATH: process.env.PATH }, w.repo);
  assert.equal(second.code, 0);
  assert.match(second.text, /Already set up\. Nothing changed\./);
  assert.deepEqual([KIT_SETTINGS, KIT_SCRIPT, "AGENTS.md"].map((rel) => readRepo(w, rel)), before, "the second run changed nothing");

  // Once committed, a rerun says so.
  w.git("add", "-A");
  w.git("commit", "-qm", "kit");
  assert.match((await run(["init", "--repo"], { HOME: w.home, PATH: process.env.PATH }, w.repo)).text, /already committed/);
});

test("init --repo refuses a settings file it cannot read, and a directory that is not a repository", async () => {
  const w = repoWorld();
  putSettings(w, "{ not json");
  const refused = await run(["init", "--repo"], { HOME: w.home, PATH: process.env.PATH }, w.repo);
  assert.equal(refused.code, 1);
  assert.match(refused.text, /not valid JSON/);
  assert.equal(readRepo(w, KIT_SETTINGS), "{ not json", "the file is as it was");
  assert.equal(existsSync(path.join(w.repo, KIT_SCRIPT)), false, "and nothing else was written");

  const outside = mkdtempSync(path.join(os.tmpdir(), "hypher-cloud-outside-"));
  const none = await run(["init", "--repo"], { HOME: w.home, PATH: process.env.PATH }, outside);
  assert.equal(none.code, 2);
});

test("uninstall --repo returns the builder's file exactly, and the repository as it was", async () => {
  const w = repoWorld();
  putSettings(w, BUILDER_SETTINGS);
  writeFileSync(path.join(w.repo, "AGENTS.md"), "# Notes for agents\n\nBe kind.\n");
  w.git("add", "-A");
  w.git("commit", "-qm", "builder files");
  const env = { HOME: w.home, PATH: process.env.PATH };
  assert.equal((await run(["init", "--repo"], env, w.repo)).code, 0);
  assert.notEqual(readRepo(w, KIT_SETTINGS), BUILDER_SETTINGS);
  assert.match(readRepo(w, "AGENTS.md"), /hypher:begin/);

  const gone = await run(["uninstall", "--repo"], env, w.repo);
  assert.equal(gone.code, 0, gone.text);
  assert.equal(readRepo(w, KIT_SETTINGS), BUILDER_SETTINGS, "the builder's file is back, byte for byte");
  assert.equal(readRepo(w, "AGENTS.md"), "# Notes for agents\n\nBe kind.\n");
  assert.equal(existsSync(path.join(w.repo, KIT_SCRIPT)), false, "the script is gone");
  assert.equal(existsSync(path.join(w.repo, ".claude", "hooks")), false, "and the folder Hypher made");
  assert.equal(w.git("status", "--porcelain"), "", "git sees no change at all");
  assert.match((await run(["uninstall", "--repo"], env, w.repo)).text, /not in this repository\. Nothing to undo/);
});

test("uninstall --repo deletes what Hypher created, and only what it created", async () => {
  const w = repoWorld();
  const env = { HOME: w.home, PATH: process.env.PATH };
  assert.equal((await run(["init", "--repo"], env, w.repo)).code, 0);
  assert.equal((await run(["uninstall", "--repo"], env, w.repo)).code, 0);
  assert.equal(existsSync(path.join(w.repo, ".claude")), false, "settings.json, the script, and .claude are gone: Hypher made them");
  assert.equal(existsSync(path.join(w.repo, "AGENTS.md")), false);
  assert.equal(w.git("status", "--porcelain"), "");

  // The builder edits the file after init: their edits stay, Hypher's entries go, and the file stays.
  assert.equal((await run(["init", "--repo"], env, w.repo)).code, 0);
  const file = path.join(w.repo, KIT_SETTINGS);
  const edited = JSON.parse(readFileSync(file, "utf8"));
  edited.env = { FOO: "1" };
  edited.hooks.PreToolUse = [{ matcher: "Bash", hooks: [{ type: "command", command: "echo later" }] }];
  writeFileSync(file, `${JSON.stringify(edited, null, 2)}\n`);
  writeFileSync(path.join(w.repo, "AGENTS.md"), `${readRepo(w, "AGENTS.md")}\nTeam rule.\n`);
  assert.equal((await run(["uninstall", "--repo"], env, w.repo)).code, 0);
  assert.deepEqual(JSON.parse(readRepo(w, KIT_SETTINGS)), { env: { FOO: "1" }, hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo later" }] }] } });
  assert.doesNotMatch(readRepo(w, "AGENTS.md"), /hypher:begin/);
  assert.match(readRepo(w, "AGENTS.md"), /Team rule\./);

  // A fresh clone has no record of what Hypher created, so it deletes nothing it cannot prove it made.
  const clone = repoWorld();
  assert.equal((await run(["init", "--repo"], env, clone.repo)).code, 0);
  execFileSync("rm", ["-f", path.join(clone.repo, ".git", "hypher-repo-kit.json")]);
  const afterClone = await run(["uninstall", "--repo"], env, clone.repo);
  assert.equal(afterClone.code, 0, afterClone.text);
  assert.equal(readRepo(clone, KIT_SETTINGS), "{}\n", "the file stays, with no Hypher entry in it");
  assert.equal(existsSync(path.join(clone.repo, KIT_SCRIPT)), false);
  assert.doesNotMatch(readRepo(clone, "AGENTS.md") ?? "", /hypher:begin/);
});

test("plain uninstall is unchanged: with nothing installed it still says so, and it leaves a repo kit alone", async () => {
  const w = repoWorld();
  const env = { HOME: w.home, PATH: process.env.PATH };
  assert.equal((await run(["init", "--repo"], env, w.repo)).code, 0);
  const kit = readRepo(w, KIT_SETTINGS);
  const plain = await run(["uninstall", "--yes"], env, w.repo);
  assert.equal(plain.code, 0);
  assert.match(plain.text, /Hypher is not installed on this computer \(no install manifest\)\. Nothing to undo\./);
  assert.equal(readRepo(w, KIT_SETTINGS), kit);
});

test("doctor reports whether the repo kit is present, and with which pinned version", async () => {
  const w = repoWorld();
  const env = { HOME: w.home, PATH: process.env.PATH, HYPHER_API_URL: "http://127.0.0.1:9" };
  assert.match((await run(["doctor"], env, w.repo)).text, /– Repo kit\s+not in this repository \(`hypher init --repo` adds it/);

  await run(["init", "--repo"], env, w.repo);
  const present = (await run(["doctor"], env, w.repo)).text;
  assert.match(present, new RegExp(`✓ Repo kit\\s+present · pinned @litterthanlit/hypher-cli@${CLI_VERSION.replaceAll(".", "\\.")} · hooks SessionStart, Stop, PreCompact, SessionEnd, PostToolUse`));

  const script = path.join(w.repo, KIT_SCRIPT);
  writeFileSync(script, kitScript("0.2.9"));
  chmodSync(script, 0o755);
  const older = (await run(["doctor"], env, w.repo)).text;
  assert.match(older, new RegExp(`! Repo kit\\s+present · pinned @litterthanlit/hypher-cli@0\\.2\\.9; this copy is ${CLI_VERSION.replaceAll(".", "\\.")}`));
  assert.match(older, /init --repo/);

  chmodSync(script, 0o644);
  const broken = await run(["doctor"], env, w.repo);
  assert.match(broken.text, /✗ Repo kit\s+.*not executable/);
  assert.equal(broken.code, 1);

  chmodSync(script, 0o755);
  const settings = JSON.parse(readRepo(w, KIT_SETTINGS));
  delete settings.hooks.PreCompact;
  writeFileSync(path.join(w.repo, KIT_SETTINGS), JSON.stringify(settings, null, 2));
  assert.match((await run(["doctor"], env, w.repo)).text, /✗ Repo kit\s+hooks missing in \.claude\/settings\.json: PreCompact/);
});

// ---------------------------------------------------------------- the script

/** A PATH holding only fakes, so the script cannot find a real hypher or npm. */
function scriptBin(root, { hypher = false, npm = null } = {}) {
  const bin = path.join(root, "fake-bin");
  mkdirSync(bin, { recursive: true });
  if (hypher) {
    writeFileSync(path.join(bin, "hypher"), `#!/bin/sh\n[ "$1" = "--version" ] && { echo "${CLI_VERSION}"; exit 0; }\necho "hypher-ran: $*"\necho "stdin: $(cat)"\n`);
    chmodSync(path.join(bin, "hypher"), 0o755);
  }
  if (npm) {
    writeFileSync(path.join(bin, "npm"), npm);
    chmodSync(path.join(bin, "npm"), 0o755);
  }
  return bin;
}

async function kitRepo() {
  const w = repoWorld();
  assert.equal((await run(["init", "--repo"], { HOME: w.home, PATH: process.env.PATH }, w.repo)).code, 0);
  return w;
}

function runScript(w, event, env, input = "") {
  const result = spawnSync(path.join(w.repo, KIT_SCRIPT), [event], { env, input, encoding: "utf8", cwd: w.repo, timeout: 20_000 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test("the script does nothing, silently, unless CLAUDE_CODE_REMOTE is true", async () => {
  const w = await kitRepo();
  const bin = scriptBin(w.root, { hypher: true });
  for (const remote of [undefined, "", "false", "1", "TRUE"]) {
    for (const event of ["SessionStart", "Stop", "PostToolUse"]) {
      const env = { PATH: `${bin}:/usr/bin:/bin`, HYPHER_API_KEY: KEY, ...(remote === undefined ? {} : { CLAUDE_CODE_REMOTE: remote }) };
      const result = runScript(w, event, env, '{"cwd":"/x"}');
      assert.deepEqual(result, { status: 0, stdout: "", stderr: "" }, `${event} with CLAUDE_CODE_REMOTE=${JSON.stringify(remote)}`);
    }
  }
});

test("the script pins the exact version, never latest, and has no way to print the key", async () => {
  const w = await kitRepo();
  const text = readRepo(w, KIT_SCRIPT);
  assert.equal(text, kitScript(CLI_VERSION));
  assert.equal(kitPinnedVersion(text), CLI_VERSION);
  assert.ok(text.includes(`npm install -g --silent --no-audit --no-fund @litterthanlit/hypher-cli@${CLI_VERSION} `));
  assert.doesNotMatch(text, /latest/);
  assert.doesNotMatch(text, /@litterthanlit\/hypher-cli(?!@\d)/, "every mention of the package carries its exact version");
  const lines = text.trimEnd().split("\n");
  assert.ok(lines.length >= 15 && lines.length <= 30, `${lines.length} lines`);
  assert.equal(lines[0], "#!/bin/sh");
  // The only variable it reads by name is the check; it is never written to a stream.
  const uses = [...text.matchAll(/\$\{?HYPHER_API_KEY\}?/g)].map((match) => text.slice(Math.max(0, match.index - 8), match.index + 24));
  assert.equal(uses.length, 1, `HYPHER_API_KEY appears once, in the empty check: ${JSON.stringify(uses)}`);
  assert.match(uses[0], /-z "\$HYPHER_API_KEY"/);
  assert.doesNotMatch(text, /\bset -x\b|\benv\b|\bprintenv\b/);
  assert.throws(() => kitScript("latest"), /not an exact version/);
  assert.throws(() => kitScript("^0.3.0"), /not an exact version/);
});

test("the script, in a cloud session: no key names the variable once, with the other events silent", async () => {
  const w = await kitRepo();
  const bin = scriptBin(w.root, { hypher: true });
  const env = { PATH: `${bin}:/usr/bin:/bin`, CLAUDE_CODE_REMOTE: "true" };
  const start = runScript(w, "SessionStart", env, "{}");
  assert.equal(start.status, 0);
  assert.match(start.stdout, /^Hypher: add HYPHER_API_KEY \(a Hypher API key\) to this cloud environment/);
  assert.equal(start.stdout.trimEnd().split("\n").length, 1, "one line");
  assert.equal(start.stderr, "");
  for (const event of ["Stop", "PreCompact", "SessionEnd", "PostToolUse"]) {
    assert.deepEqual(runScript(w, event, env, "{}"), { status: 0, stdout: "", stderr: "" }, event);
  }
  // An empty variable is no key either.
  assert.match(runScript(w, "SessionStart", { ...env, HYPHER_API_KEY: "" }).stdout, /HYPHER_API_KEY/);
});

test("the script, with a key and hypher installed: runs the hook with the event and the payload, and prints nothing of its own", async () => {
  const w = await kitRepo();
  const bin = scriptBin(w.root, { hypher: true });
  const env = { PATH: `${bin}:/usr/bin:/bin`, CLAUDE_CODE_REMOTE: "true", HYPHER_API_KEY: KEY };
  const result = runScript(w, "Stop", env, '{"cwd":"/work","session_id":"s1"}');
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'hypher-ran: hook claude-code Stop\nstdin: {"cwd":"/work","session_id":"s1"}\n', "the event, and the payload passed through on stdin");
  assert.equal(result.stderr, "");
  assert.ok(!result.stdout.includes(KEY));
});

test("the script installs the pinned version when hypher is missing, quietly, and the payload survives the install", async () => {
  const w = await kitRepo();
  // A fake npm that records what it was asked, reads stdin (a real one may), shouts the whole environment, and installs hypher.
  const bin = scriptBin(w.root, {
    npm: `#!/bin/sh
dir="$(dirname "$0")"
echo "$@" > "$dir/npm-args"
cat > /dev/null
env
echo "noisy npm output, key included: $HYPHER_API_KEY" >&2
printf '#!/bin/sh\\n[ "$1" = "--version" ] && { echo "${CLI_VERSION}"; exit 0; }\\necho "installed-hypher-ran: $*"\\necho "stdin: $(cat)"\\n' > "$dir/hypher"
chmod +x "$dir/hypher"
`,
  });
  const env = { PATH: `${bin}:/usr/bin:/bin`, CLAUDE_CODE_REMOTE: "true", HYPHER_API_KEY: KEY };
  const result = runScript(w, "SessionStart", env, '{"cwd":"/work","source":"startup"}');
  assert.equal(result.status, 0);
  assert.equal(readFileSync(path.join(bin, "npm-args"), "utf8").trim(), `install -g --silent --no-audit --no-fund @litterthanlit/hypher-cli@${CLI_VERSION}`, "the exact pinned version");
  assert.equal(result.stdout, 'installed-hypher-ran: hook claude-code SessionStart\nstdin: {"cwd":"/work","source":"startup"}\n', "quiet on success, and the hook got the payload");
  assert.ok(!result.stdout.includes(KEY) && !result.stderr.includes(KEY), "npm's own output, key included, never reaches the session");
  // The second event finds hypher and does not install again.
  writeFileSync(path.join(bin, "npm-args"), "not called\n");
  runScript(w, "Stop", env, "{}");
  assert.equal(readFileSync(path.join(bin, "npm-args"), "utf8"), "not called\n");
});

test("the script, when the install fails: one line at session start, then silence; never the key", async () => {
  const w = await kitRepo();
  const bin = scriptBin(w.root, { npm: `#!/bin/sh\necho "npm ERR! ${KEY}" >&2\nenv\nexit 1\n` });
  const env = { PATH: `${bin}:/usr/bin:/bin`, CLAUDE_CODE_REMOTE: "true", HYPHER_API_KEY: KEY };
  const start = runScript(w, "SessionStart", env, "{}");
  assert.equal(start.status, 0);
  assert.equal(start.stdout, `Hypher: could not install @litterthanlit/hypher-cli@${CLI_VERSION} (npm install failed); starting without Hypher.\n`);
  assert.equal(start.stderr, "");
  for (const event of ["Stop", "PostToolUse", "SessionEnd"]) assert.deepEqual(runScript(w, event, env, "{}"), { status: 0, stdout: "", stderr: "" }, event);
  assert.ok(!start.stdout.includes(KEY));
});

// ---------------------------------------------------------------- slice 5c: the pin wins over an installed CLI

/**
 * A fake `hypher` that reports `installed` for `--version` and otherwise echoes its arguments and stdin, and a fake
 * `npm` that records its arguments and, when `npmBecomes` is given, replaces the fake `hypher` with one reporting that version.
 */
function versionedBin(root, { installed, npmBecomes = null }) {
  const bin = path.join(root, "fake-bin");
  mkdirSync(bin, { recursive: true });
  const fakeHypher = (version, label) => `#!/bin/sh
if [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi
echo "${label}: $*"
echo "stdin: $(cat)"
`;
  writeFileSync(path.join(bin, "hypher"), fakeHypher(installed, "old-hypher-ran"));
  chmodSync(path.join(bin, "hypher"), 0o755);
  const install = npmBecomes
    ? `cat > "$dir/hypher" <<'FAKE'\n${fakeHypher(npmBecomes, "pinned-hypher-ran")}FAKE\nchmod +x "$dir/hypher"\n`
    : "";
  writeFileSync(path.join(bin, "npm"), `#!/bin/sh\ndir="$(dirname "$0")"\necho "$@" >> "$dir/npm-args"\n${install}`);
  chmodSync(path.join(bin, "npm"), 0o755);
  return bin;
}

const npmArgs = (bin) => {
  try {
    return readFileSync(path.join(bin, "npm-args"), "utf8").trim().split("\n");
  } catch {
    return [];
  }
};

test("the script installs the pinned version over an older hypher already on PATH, and runs the pinned one", async () => {
  const w = await kitRepo();
  const bin = versionedBin(w.root, { installed: "0.3.0", npmBecomes: CLI_VERSION });
  const env = { PATH: `${bin}:/usr/bin:/bin`, CLAUDE_CODE_REMOTE: "true", HYPHER_API_KEY: KEY };
  const result = runScript(w, "SessionStart", env, '{"cwd":"/work","source":"startup"}');
  assert.equal(result.status, 0);
  assert.deepEqual(npmArgs(bin), [`install -g --silent --no-audit --no-fund @litterthanlit/hypher-cli@${CLI_VERSION}`], "the exact pinned version, once");
  assert.equal(result.stdout, 'pinned-hypher-ran: hook claude-code SessionStart\nstdin: {"cwd":"/work","source":"startup"}\n', "quiet, and the pinned CLI got the payload");
  assert.equal(result.stderr, "");
  // The next event finds the pinned version and does not install again.
  assert.equal(runScript(w, "Stop", env, "{}").stdout, "pinned-hypher-ran: hook claude-code Stop\nstdin: {}\n");
  assert.equal(npmArgs(bin).length, 1);
});

test("the script, with the pinned version already installed, never calls npm", async () => {
  const w = await kitRepo();
  const bin = versionedBin(w.root, { installed: CLI_VERSION });
  const env = { PATH: `${bin}:/usr/bin:/bin`, CLAUDE_CODE_REMOTE: "true", HYPHER_API_KEY: KEY };
  for (const event of ["SessionStart", "PostToolUse", "Stop"]) {
    const result = runScript(w, event, env, '{"cwd":"/work"}');
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `old-hypher-ran: hook claude-code ${event}\nstdin: {"cwd":"/work"}\n`, event);
  }
  assert.deepEqual(npmArgs(bin), [], "npm was not called");
});

test("the script compares the version exactly: a longer or prefixed version is not the pin", async () => {
  for (const installed of [`${CLI_VERSION}0`, `v${CLI_VERSION}`, `${CLI_VERSION}-rc.1`, `${CLI_VERSION}.1`, "", "garbage"]) {
    const w = await kitRepo();
    const bin = versionedBin(w.root, { installed });
    runScript(w, "Stop", { PATH: `${bin}:/usr/bin:/bin`, CLAUDE_CODE_REMOTE: "true", HYPHER_API_KEY: KEY }, "{}");
    assert.equal(npmArgs(bin).length, 1, `installed ${JSON.stringify(installed)}: npm was called`);
  }
});

test("the script, when the install leaves the wrong version: one line at session start, then silence; never the key", async () => {
  const w = await kitRepo();
  // npm "succeeds" but the older hypher is still first on PATH.
  const bin = versionedBin(w.root, { installed: "0.3.0" });
  const env = { PATH: `${bin}:/usr/bin:/bin`, CLAUDE_CODE_REMOTE: "true", HYPHER_API_KEY: KEY };
  const start = runScript(w, "SessionStart", env, "{}");
  assert.equal(start.status, 0);
  assert.equal(start.stdout, `Hypher: could not install @litterthanlit/hypher-cli@${CLI_VERSION} (npm install failed); starting without Hypher.\n`);
  assert.equal(start.stderr, "");
  assert.ok(!start.stdout.includes(KEY));
  for (const event of ["Stop", "PostToolUse", "SessionEnd"]) assert.deepEqual(runScript(w, event, env, "{}"), { status: 0, stdout: "", stderr: "" }, event);
  assert.ok(npmArgs(bin).length >= 1, "it did try to install");
});

test("doctor in a cloud session says whether the running CLI matches the kit's pin, and fails with the fix when it does not", async () => {
  const w = await kitRepo();
  const env = cloudEnv(w, "http://127.0.0.1:9");
  const same = await run(["doctor"], env, w.repo);
  assert.match(same.text, new RegExp(`✓ Repo kit\\s+present · pinned @litterthanlit/hypher-cli@${CLI_VERSION.replaceAll(".", "\\.")} · running CLI matches · hooks `));

  const script = path.join(w.repo, KIT_SCRIPT);
  writeFileSync(script, kitScript("0.3.1"));
  chmodSync(script, 0o755);
  const stale = await run(["doctor"], env, w.repo);
  assert.match(stale.text, new RegExp(`✗ Repo kit\\s+present · pinned @litterthanlit/hypher-cli@0\\.3\\.1; the running CLI is ${CLI_VERSION.replaceAll(".", "\\.")}`));
  assert.match(stale.text, /Fix: start a new session; the kit installs the pinned version\./);
  assert.equal(stale.code, 1);

  // A laptop keeps the existing advice: a different pin is a note, not a failure.
  const laptop = await run(["doctor"], { HOME: w.home, PATH: process.env.PATH, HYPHER_API_URL: "http://127.0.0.1:9" }, w.repo);
  assert.match(laptop.text, /! Repo kit\s+present · pinned @litterthanlit\/hypher-cli@0\.3\.1; this copy is /);
  assert.doesNotMatch(laptop.text, /start a new session/);
});
