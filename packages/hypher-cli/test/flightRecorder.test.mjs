/**
 * M3 slice 3, the checkpoint cadence. A checkpoint is written when a Claude Code session starts (after the note
 * is read), and after a tool ran: a file edit at most every 10 seconds, a command at most every 60, each counted
 * on its own. The PostToolUse payload carries the tool's input, which can be file contents; nothing but `cwd`
 * and `tool_name` is read from it. `init`, `doctor`, and `uninstall` know the new hook. Codex is unchanged.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { main } from "../src/cli.mjs";
import { saveLink } from "../src/config.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { handleAgentHook, handleClaudeHook } from "../src/hooks/index.mjs";
import { flushOutbox, listOutbox, newestCheckpoint } from "../src/outbox.mjs";
import { createClient } from "../src/api.mjs";
import { BASH_WINDOW_MS, claimCheckpoint, EDIT_WINDOW_MS, toolKind } from "../src/throttle.mjs";
import { CLAUDE_HOOKS, installedHookEvents, mergeClaudeHooks, missingHooks, removeClaudeHooks } from "../src/claude.mjs";
import { checkpointLines } from "../src/commands/status.mjs";

// The server's own check of a checkpoint body: the same file the server runs.
register("../../../script/baton/ts-hooks.mjs", import.meta.url);
const { parseCheckpoint } = await import("../../../hypher-web/shared/handoffCheckpoint.ts");

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;
const SHIM = "/h/.hypher/bin/hypher";

/** A fake Hypher that answers like the real one for a project with no handoff, and keeps what it receives. */
async function fakeHypher() {
  const state = { requests: [], checkpoints: [], onCheckpointRead: null };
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
      if (req.url.startsWith("/api/cli/checkpoints") && req.method === "POST") {
        state.checkpoints.push(JSON.parse(raw));
        return json(200, { ok: true });
      }
      if (req.url.startsWith("/api/cli/checkpoints")) {
        state.onCheckpointRead?.();
        return json(200, { ok: true, checkpoint: state.checkpoints.at(-1) ?? null });
      }
      if (req.url.startsWith("/api/mcp")) {
        const message = JSON.parse(raw);
        return json(200, { jsonrpc: "2.0", id: message.id, result: { structuredContent: { ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." }, content: [{ type: "text", text: "none" }] } });
      }
      return json(404, { ok: false, error: "not found" });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); server.close(); } };
}

/** A git repository linked to a project, a key, and Hypher at `url` (nothing listens at the default). */
function world({ url = "http://127.0.0.1:9", linked = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-recorder-test-"));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  mkdirSync(home);
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", "git@github.com:acme/widgets.git");
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url };
  saveCredential(KEY, env);
  if (linked) saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  return { root, home, repo, env, git };
}

const events = (env) => listOutbox(env).map((entry) => entry.item.body.event);

/** The `tool_input` of a real edit, with contents and a secret-looking string in it. */
const CANARY = "CANARY-PRIVATE-9f3a1c";
const SECRET_LOOKING = `ghp_${"Zk4".repeat(12)}`;
function editPayload(repo, over = {}) {
  return {
    session_id: "s1",
    transcript_path: `/tmp/${CANARY}.jsonl`,
    cwd: repo,
    hook_event_name: "PostToolUse",
    tool_name: "Write",
    tool_input: { file_path: path.join(repo, "notes.md"), content: `# ${CANARY}\nkey = ${SECRET_LOOKING}\n` },
    tool_response: { filePath: path.join(repo, "notes.md"), success: true, output: `wrote ${CANARY}` },
    ...over,
  };
}

// ---------------------------------------------------------------- the throttle

test("a file edit may record every 10 seconds, a command every 60, each counted on its own", () => {
  const { env, repo } = world();
  const t = 1_000_000;
  assert.equal(claimCheckpoint(env, repo, "edit", t), true, "the first edit records");
  assert.equal(claimCheckpoint(env, repo, "edit", t + EDIT_WINDOW_MS - 1), false, "9.999 s later: too soon");
  assert.equal(claimCheckpoint(env, repo, "edit", t + EDIT_WINDOW_MS), true, "10 s later: records");
  assert.equal(claimCheckpoint(env, repo, "edit", t + EDIT_WINDOW_MS + 5_000), false, "the window restarts at the last record, not the first");

  // A command is on its own clock: the edits above did not start it.
  assert.equal(claimCheckpoint(env, repo, "bash", t + 1), true, "the first command records, right after an edit");
  assert.equal(claimCheckpoint(env, repo, "bash", t + 1 + BASH_WINDOW_MS - 1), false, "59.999 s later: too soon");
  assert.equal(claimCheckpoint(env, repo, "bash", t + 1 + BASH_WINDOW_MS), true, "60 s later: records");
  // ... and the command did not start the edit clock either.
  assert.equal(claimCheckpoint(env, repo, "edit", t + EDIT_WINDOW_MS + 20_000), true, "an edit 20 s after the last edit records, whatever the commands did");
  assert.equal(claimCheckpoint(env, repo, "bash", t + 1 + BASH_WINDOW_MS + 30_000), false, "a command 30 s after the last command waits, whatever the edits did");

  // Another working directory has its own clocks, and a clock that went backwards does not block.
  const other = path.join(path.dirname(repo), "elsewhere");
  assert.equal(claimCheckpoint(env, other, "edit", t), true);
  assert.equal(claimCheckpoint(env, repo, "edit", t - 60_000), true, "a last time in the future is not a reason to wait");
  assert.equal(BASH_WINDOW_MS, 60_000);
  assert.equal(EDIT_WINDOW_MS, 10_000);
});

test("only the four edit tools and Bash make a checkpoint", () => {
  for (const name of ["Edit", "Write", "MultiEdit", "NotebookEdit"]) assert.equal(toolKind(name), "edit", name);
  assert.equal(toolKind("Bash"), "bash");
  for (const name of ["Read", "Grep", "Glob", "WebFetch", "Task", "bash", "", undefined, null, 7, {}]) assert.equal(toolKind(name), null, String(name));
});

test("the hook records a PostToolUse checkpoint for an edit, then waits; a command is independent", async () => {
  const { env, repo } = world();
  writeFileSync(path.join(repo, "a.txt"), "two\n");
  assert.equal(await handleClaudeHook("PostToolUse", editPayload(repo, { tool_name: "Edit" }), env), null, "a PostToolUse hook prints nothing");
  assert.deepEqual(events(env), ["PostToolUse"]);
  const first = listOutbox(env)[0].item.body;
  assert.deepEqual(first.changedFiles, ["a.txt"]);
  assert.equal(first.source, "claude-code");

  writeFileSync(path.join(repo, "b.txt"), "new\n");
  await handleClaudeHook("PostToolUse", editPayload(repo, { tool_name: "MultiEdit" }), env);
  assert.deepEqual(listOutbox(env)[0].item.body.changedFiles, ["a.txt"], "a second edit inside 10 s records nothing");

  await handleClaudeHook("PostToolUse", editPayload(repo, { tool_name: "Bash", tool_input: { command: "ls" } }), env);
  assert.deepEqual(listOutbox(env)[0].item.body.changedFiles.sort(), ["a.txt", "b.txt"], "a command records at once, on its own clock");
  const afterBash = listOutbox(env)[0].item.body.capturedAt;

  writeFileSync(path.join(repo, "c.txt"), "new\n");
  await handleClaudeHook("PostToolUse", editPayload(repo, { tool_name: "Bash", tool_input: { command: "ls" } }), env);
  assert.equal(listOutbox(env)[0].item.body.capturedAt, afterBash, "a second command inside 60 s records nothing");
  assert.equal(listOutbox(env).length, 1, "one queue entry per branch; each checkpoint replaces the unsent one");
});

test("a throttled call makes no git call, a tool that is not an edit or a command makes none at all, and Codex has no such hook", async () => {
  const { root, env, repo } = world();
  const bin = path.join(root, "bin");
  const calls = path.join(root, "git-calls.log");
  mkdirSync(bin);
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho "$@" >> "${calls}"\nexec "${real}" "$@"\n`);
  chmodSync(path.join(bin, "git"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  try {
    await handleClaudeHook("PostToolUse", editPayload(repo, { tool_name: "Write" }), env);
    assert.ok(existsSync(calls) && readFileSync(calls, "utf8").trim().length > 0, "the recording call used git");
    const used = readFileSync(calls, "utf8");
    await handleClaudeHook("PostToolUse", editPayload(repo, { tool_name: "Write" }), env);
    await handleClaudeHook("PostToolUse", editPayload(repo, { tool_name: "Edit" }), env);
    assert.equal(readFileSync(calls, "utf8"), used, "two throttled calls made no git call");
    await handleClaudeHook("PostToolUse", editPayload(repo, { tool_name: "Read" }), env);
    await handleClaudeHook("PostToolUse", { cwd: repo }, env);
    await handleAgentHook("codex", "PostToolUse", editPayload(repo, { tool_name: "Bash" }), env);
    assert.equal(readFileSync(calls, "utf8"), used, "other tools, a payload without a tool, and Codex make no git call");
  } finally {
    process.env.PATH = before;
  }
  assert.equal(listOutbox(env).length, 1);
});

test("an unlinked repository records nothing at PostToolUse or SessionStart", async () => {
  const { env, repo } = world({ linked: false });
  await handleClaudeHook("PostToolUse", editPayload(repo), env);
  await handleClaudeHook("SessionStart", { cwd: repo, source: "startup" }, env);
  assert.equal(listOutbox(env).length, 0);
});

// ---------------------------------------------------------------- SessionStart

test("SessionStart records its checkpoint after the note is read, and the note never names it", async () => {
  const fake = await fakeHypher();
  try {
    const { env, repo } = world({ url: fake.url });
    let queuedAtRead = null;
    fake.state.onCheckpointRead = () => { queuedAtRead = events(env); };

    const before = Date.now();
    const first = await handleClaudeHook("SessionStart", { cwd: repo, source: "startup", session_id: "s1" }, env);
    assert.deepEqual(queuedAtRead, [], "nothing was queued yet when the note was read");
    assert.deepEqual(events(env), ["SessionStart"], "the checkpoint is queued once the note is out");
    assert.equal(fake.state.checkpoints.length, 0, "queued, not uploaded: the next session sends it");
    assert.doesNotMatch(first.hookSpecificOutput.additionalContext, /Last checkpoint/, "the note does not name the checkpoint of the session it starts");

    const queued = listOutbox(env)[0].item.body;
    assert.ok(queued.capturedAt >= before);
    assert.equal(queued.event, "SessionStart");
    assert.equal(queued.source, "claude-code");
    assert.equal(parseCheckpoint(queued, Date.now()).ok, true, "the server accepts the body as it is");

    // The next session reads the note first: its checkpoint-to-be is not in it, the earlier one is.
    queuedAtRead = null;
    const second = await handleClaudeHook("SessionStart", { cwd: repo, source: "resume", session_id: "s2" }, env);
    assert.deepEqual(queuedAtRead, [], "the earlier session's checkpoint went up first, and the new one was not queued yet");
    assert.equal(fake.state.checkpoints.length, 1, "the earlier checkpoint uploaded");
    assert.equal(fake.state.checkpoints[0].event, "SessionStart");
    assert.match(second.hookSpecificOutput.additionalContext, /Last checkpoint/);
    assert.equal(events(env).length, 1, "and this session's own checkpoint is queued after the read");
    assert.ok(listOutbox(env)[0].item.body.capturedAt >= queued.capturedAt);
  } finally {
    fake.close();
  }
});

test("SessionStart still queues its checkpoint when Hypher is down, and Codex's SessionStart does not", async () => {
  const { env, repo } = world();
  const out = await handleClaudeHook("SessionStart", { cwd: repo, source: "startup" }, env);
  assert.match(out.hookSpecificOutput.additionalContext, /Hypher unavailable/);
  assert.deepEqual(events(env), ["SessionStart"]);

  const codex = world();
  await handleAgentHook("codex", "SessionStart", { cwd: codex.repo, source: "startup" }, codex.env);
  assert.equal(listOutbox(codex.env).length, 0, "Codex is unchanged until M4");
});

// ---------------------------------------------------------------- privacy

function allFiles(dir) {
  const found = [];
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const full = path.join(current, name);
      if (statSync(full).isDirectory()) walk(full);
      else found.push(full);
    }
  };
  walk(dir);
  return found;
}

test("privacy canary: what is in tool_input appears in no outbox file, no log line, no state file, no request", async () => {
  const fake = await fakeHypher();
  try {
    const { env, repo, home } = world({ url: fake.url });
    writeFileSync(path.join(repo, "notes.md"), `# ${CANARY}\nkey = ${SECRET_LOOKING}\n`);
    const printed = [];
    for (const tool of ["Write", "Edit", "MultiEdit", "NotebookEdit", "Bash"]) {
      const payload = editPayload(repo, {
        tool_name: tool,
        tool_input: tool === "Bash"
          ? { command: `echo ${CANARY} && curl -H 'Authorization: Bearer ${SECRET_LOOKING}' https://example.test` }
          : { file_path: path.join(repo, "notes.md"), old_string: CANARY, new_string: SECRET_LOOKING, content: `${CANARY} ${SECRET_LOOKING}`, edits: [{ old_string: CANARY, new_string: SECRET_LOOKING }] },
      });
      // Each through the real command: stdin, parsing, logging.
      const code = await main(["hook", "claude-code", "PostToolUse"], {
        env, cwd: repo, stdin: Readable.from([JSON.stringify(payload)]), stdout: { write: (text) => printed.push(text) }, stderr: { write: (text) => printed.push(text) },
      });
      assert.equal(code, 0);
      // Let the throttle open again for the next tool.
      for (const file of allFiles(path.join(home, ".hypher", "state", "throttle"))) writeFileSync(file, "{}\n");
    }
    // A broken payload that has the canary in it: the parse error must not echo it.
    const broken = `{"tool_name":"Write","tool_input":{"content":"${CANARY} ${SECRET_LOOKING}"`;
    await main(["hook", "claude-code", "PostToolUse"], { env, cwd: repo, stdin: Readable.from([broken]), stdout: { write: (text) => printed.push(text) }, stderr: { write: (text) => printed.push(text) } });

    assert.ok(listOutbox(env).length === 1, "a checkpoint was recorded");
    // The queued body is a checkpoint and nothing else.
    const body = listOutbox(env)[0].item.body;
    assert.deepEqual(Object.keys(body).sort(), ["branch", "capturedAt", "changedFiles", "commit", "dirty", "event", "repository", "source", "treeHash"]);
    assert.equal(parseCheckpoint(body, Date.now()).ok, true);

    // Upload it (as the next session would), then look at everything that exists.
    const flushed = await flushOutbox(createClient({ env }), { env, force: true });
    assert.equal(flushed.sent, 1);
    const requests = JSON.stringify(fake.state.requests);
    assert.match(requests, /PostToolUse/, "the checkpoint reached the server");
    for (const needle of [CANARY, SECRET_LOOKING, "curl", "Authorization"]) {
      assert.equal(requests.includes(needle), false, `a request carries ${needle}`);
      assert.equal(printed.join("").includes(needle), false, `the hook printed ${needle}`);
      for (const file of allFiles(home)) {
        assert.equal(readFileSync(file, "utf8").includes(needle), false, `${path.relative(home, file)} holds ${needle}`);
      }
    }
    // The key itself is the one secret that is allowed on this computer, and never in a request body or a log.
    assert.equal(allFiles(home).filter((file) => /sent\.jsonl|hook-errors\.log|outbox/.test(file)).some((file) => readFileSync(file, "utf8").includes(KEY)), false);
  } finally {
    fake.close();
  }
});

// ---------------------------------------------------------------- init, doctor, uninstall

test("PostToolUse is three entries beside the builder's own, and removing Hypher's leaves the builder's alone", () => {
  const mine = {
    Stop: [{ hooks: [{ type: "command", command: "echo mine-stop" }] }],
    PostToolUse: [
      { matcher: "Bash", hooks: [{ type: "command", command: "echo mine-bash", timeout: 3 }] },
      { hooks: [{ type: "command", command: "echo mine-any" }] },
    ],
  };
  const builder = { permissions: { allow: ["Bash(npm test)"] }, hooks: mine };
  const merged = mergeClaudeHooks(builder, SHIM);
  assert.deepEqual(merged.hooks.PostToolUse.slice(0, 2), mine.PostToolUse, "the builder's PostToolUse hooks stay first and unchanged");
  assert.deepEqual(merged.hooks.PostToolUse.slice(2), [
    { matcher: "Edit|Write|MultiEdit|NotebookEdit", hooks: [{ type: "command", command: `"${SHIM}" hook claude-code PostToolUse`, timeout: 5 }] },
    { matcher: "Bash", hooks: [{ type: "command", command: `"${SHIM}" hook claude-code PostToolUse`, timeout: 5 }] },
    { matcher: "TodoWrite|TaskCreate|TaskUpdate", hooks: [{ type: "command", command: `"${SHIM}" hook claude-code PostToolUse`, timeout: 5 }] },
  ]);
  assert.deepEqual(merged, mergeClaudeHooks(merged, SHIM), "a second merge changes nothing");
  assert.deepEqual(installedHookEvents(merged), [
    "SessionStart",
    "Stop",
    "PreCompact",
    "SessionEnd",
    "PostToolUse",
    "PostToolUseFailure",
    "UserPromptSubmit",
    "SubagentStop",
  ]);
  assert.deepEqual(missingHooks(merged), []);
  assert.deepEqual(removeClaudeHooks(merged), builder, "uninstall leaves exactly the builder's file");

  // A builder hook in the same group as Hypher's (hand-edited) survives too.
  const shared = structuredClone(merged);
  shared.hooks.PostToolUse[2].hooks.unshift({ type: "command", command: "echo mine-in-our-group" });
  assert.deepEqual(removeClaudeHooks(shared).hooks.PostToolUse.at(-1), { matcher: "Edit|Write|MultiEdit|NotebookEdit", hooks: [{ type: "command", command: "echo mine-in-our-group" }] });
});

test("a 0.2.0 install lacks PostToolUse, doctor names it, and a second merge adds it", () => {
  const installed020 = mergeClaudeHooks({}, SHIM);
  delete installed020.hooks.PostToolUse;
  assert.deepEqual(missingHooks(installed020), [
    "PostToolUse (Edit|Write|MultiEdit|NotebookEdit)",
    "PostToolUse (Bash)",
    "PostToolUse (TodoWrite|TaskCreate|TaskUpdate)",
  ]);
  // One of the three gone, or a matcher changed by hand, is also missing.
  const half = mergeClaudeHooks({}, SHIM);
  half.hooks.PostToolUse.pop();
  assert.deepEqual(missingHooks(half), ["PostToolUse (TodoWrite|TaskCreate|TaskUpdate)"]);
  const renamed = mergeClaudeHooks({}, SHIM);
  renamed.hooks.PostToolUse[1].matcher = "Read";
  assert.deepEqual(missingHooks(renamed), ["PostToolUse (Bash)"]);
  const upgraded = mergeClaudeHooks(installed020, SHIM);
  assert.deepEqual(missingHooks(upgraded), []);
  assert.equal(CLAUDE_HOOKS.filter((hook) => hook.event === "PostToolUse").length, 3);
  assert.equal(CLAUDE_HOOKS.every((hook) => hook.timeout >= 5), true);
  assert.equal(CLAUDE_HOOKS.filter((hook) => hook.event === "PostToolUse").every((hook) => hook.timeout === 5), true, "the installed timeout is 5 seconds");
});

/** A `claude` that answers --version and keeps the user-scope MCP entry in ~/.claude.json, so init and doctor see Claude Code. */
function withFakeClaude(env, root) {
  const bin = path.join(root, "fakebin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "claude"), [
    "#!/bin/sh",
    '[ "$1" = "--version" ] && echo "2.1.294 (Claude Code)"',
    `[ "$1 $2" = "mcp add" ] && printf '{"mcpServers":{"hypher":{"type":"stdio","command":"%s","args":["mcp"]}}}' "$7" > "$HOME/.claude.json"`,
    '[ "$1 $2" = "mcp remove" ] && rm -f "$HOME/.claude.json"',
    "exit 0",
    "",
  ].join("\n"));
  chmodSync(path.join(bin, "claude"), 0o755);
  return { ...env, PATH: `${bin}:${env.PATH}` };
}

async function run(args, env, cwd) {
  const out = [];
  const code = await main(args, { env, cwd, stdout: { write: (text) => out.push(text) }, stderr: { write: (text) => out.push(text) }, stdin: Readable.from([]) });
  return { code, text: out.join("") };
}

test("init adds PostToolUse beside the builder's hooks, says Already set up the second time, upgrades a 0.2.0 install; doctor checks; uninstall removes only Hypher's", async () => {
  const w = world();
  const env = withFakeClaude(w.env, w.root);
  const settingsFile = path.join(w.home, ".claude", "settings.json");
  const builderHooks = {
    PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo builder-bash", timeout: 3 }] }],
    Stop: [{ hooks: [{ type: "command", command: "echo builder-stop" }] }],
  };
  mkdirSync(path.dirname(settingsFile), { recursive: true });
  writeFileSync(settingsFile, JSON.stringify({ permissions: { allow: ["Bash(npm test)"] }, hooks: builderHooks }, null, 2));

  const first = await run(["init", "--yes", "--no-path"], env, w.repo);
  assert.equal(first.code, 0, first.text);
  assert.match(first.text, /hooks SessionStart, Stop, PreCompact, SessionEnd, PostToolUse/);
  const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.deepEqual(settings.hooks.PostToolUse[0], builderHooks.PostToolUse[0], "the builder's own PostToolUse hook is first and untouched");
  assert.equal(settings.hooks.PostToolUse.length, 4);
  assert.deepEqual(settings.hooks.Stop[0], builderHooks.Stop[0]);
  const shim = path.join(w.home, ".hypher", "bin", "hypher");
  assert.deepEqual(settings.hooks.PostToolUse.slice(1), [
    { matcher: "Edit|Write|MultiEdit|NotebookEdit", hooks: [{ type: "command", command: `"${shim}" hook claude-code PostToolUse`, timeout: 5 }] },
    { matcher: "Bash", hooks: [{ type: "command", command: `"${shim}" hook claude-code PostToolUse`, timeout: 5 }] },
    { matcher: "TodoWrite|TaskCreate|TaskUpdate", hooks: [{ type: "command", command: `"${shim}" hook claude-code PostToolUse`, timeout: 5 }] },
  ]);
  // Codex's hooks are not touched by this slice.
  assert.equal(existsSync(path.join(w.home, ".codex", "hooks.json")), false);

  const green = await run(["doctor"], env, w.repo);
  assert.match(green.text, /✓ Claude Code 2\.1\.294\s+hooks SessionStart, Stop, PreCompact, SessionEnd, PostToolUse/);

  const second = await run(["init", "--yes", "--no-path"], env, w.repo);
  assert.match(second.text, /Already set up/);
  assert.equal(JSON.stringify(JSON.parse(readFileSync(settingsFile, "utf8"))), JSON.stringify(settings), "the second run changed nothing");

  // What 0.2.0 left: the four hooks. doctor says what is missing; init adds it and keeps everything else.
  const old = JSON.parse(readFileSync(settingsFile, "utf8"));
  old.hooks.PostToolUse = old.hooks.PostToolUse.filter((group) => !JSON.stringify(group).includes("hook claude-code"));
  writeFileSync(settingsFile, JSON.stringify(old, null, 2));
  const red = await run(["doctor"], env, w.repo);
  assert.equal(red.code, 1);
  assert.match(red.text, /✗ Claude Code 2\.1\.294\s+hooks missing: PostToolUse \(Edit\|Write\|MultiEdit\|NotebookEdit\), PostToolUse \(Bash\)/);
  const upgrade = await run(["init", "--yes", "--no-path"], env, w.repo);
  assert.doesNotMatch(upgrade.text, /Already set up/);
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, "utf8")), settings, "the upgrade restores exactly the hooks init wrote");
  assert.match((await run(["doctor"], env, w.repo)).text, /✓ Claude Code 2\.1\.294\s+hooks .*PostToolUse/);

  const bye = await run(["uninstall", "--yes"], env, w.repo);
  assert.equal(bye.code, 0, bye.text);
  const after = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.deepEqual(after, { permissions: { allow: ["Bash(npm test)"] }, hooks: builderHooks }, "the builder's file is back, their PostToolUse hook included");
});

test("init leaves a Claude Code settings file it cannot parse exactly as it is, and says so", async () => {
  const w = world();
  const env = withFakeClaude(w.env, w.root);
  const settingsFile = path.join(w.home, ".claude", "settings.json");
  mkdirSync(path.dirname(settingsFile), { recursive: true });
  const broken = '{ "permissions": { "allow": ["Bash(npm test)"] }, }\n';
  writeFileSync(settingsFile, broken);

  const result = await run(["init", "--yes", "--no-path"], env, w.repo);

  assert.equal(readFileSync(settingsFile, "utf8"), broken, "the file is byte for byte what the builder had");
  assert.match(result.text, /settings\.json is not valid JSON, so Hypher left it alone/);
  assert.equal(result.code, 1);
});

// ---------------------------------------------------------------- hypher status

test("status names the newest checkpoint of this worktree: event, clock times, age, queued or uploaded", async () => {
  const fake = await fakeHypher();
  try {
    const { env, repo } = world({ url: fake.url });
    const empty = await run(["status"], env, repo);
    assert.match(empty.text, /Newest checkpoint: none yet/);

    writeFileSync(path.join(repo, "a.txt"), "two\n");
    await handleClaudeHook("PostToolUse", editPayload(repo, { tool_name: "Edit" }), env);
    const queued = await run(["status"], env, repo);
    const body = listOutbox(env)[0].item.body;
    assert.match(queued.text, /Newest checkpoint: PostToolUse · \d\d:\d\d:\d\d local \(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z UTC\) · \d+ s ago/);
    assert.ok(queued.text.includes(new Date(body.capturedAt).toISOString()), "the UTC time is the checkpoint's own");
    assert.match(queued.text, /Queued on this computer, not uploaded yet/);
    assert.match(queued.text, /files: a\.txt/);

    await flushOutbox(createClient({ env }), { env, force: true });
    const sent = await run(["status"], env, repo);
    assert.match(sent.text, /Newest checkpoint: PostToolUse/);
    assert.match(sent.text, /Uploaded to Hypher at \d\d:\d\d:\d\d local/);
    assert.doesNotMatch(sent.text, /not uploaded yet/);

    // A newer one queued after the upload is the newest again.
    writeFileSync(path.join(repo, "b.txt"), "new\n");
    await handleClaudeHook("PostToolUse", editPayload(repo, { tool_name: "Bash", tool_input: { command: "ls" } }), env);
    assert.equal(newestCheckpoint(env, "acme/widgets", "main").state, "queued");
    assert.match((await run(["status"], env, repo)).text, /Queued on this computer/);

    // Another branch has none of its own.
    assert.equal(newestCheckpoint(env, "acme/widgets", "other"), null);
  } finally {
    fake.close();
  }
});

test("checkpointLines says the age in words", () => {
  const body = { event: "PostToolUse", capturedAt: 1_760_000_000_000, changedFiles: ["README.md", "CHANGELOG.md"] };
  const lines = checkpointLines({ state: "queued", body }, body.capturedAt + 125_000);
  assert.match(lines[0], /PostToolUse · \d\d:\d\d:\d\d local \(2025-10-09T08:53:20\.000Z UTC\) · 2 min ago/);
  assert.match(lines[2], /files: README\.md, CHANGELOG\.md/);
  assert.match(checkpointLines({ state: "queued", body }, body.capturedAt + 12_000)[0], /12 s ago/);
});
