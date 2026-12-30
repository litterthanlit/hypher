import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleClaudeHook, ASK_AGAIN_AFTER_MS } from "../src/hooks/index.mjs";
import { saveLink } from "../src/config.mjs";
import { listOutbox } from "../src/outbox.mjs";
import { main } from "../src/cli.mjs";
import { updateWorktreeState, withBranchState } from "../src/state.mjs";

function world({ linked = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-hook-test-"));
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
  // Nothing listens here: any upload attempt fails fast.
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: "http://127.0.0.1:9" };
  if (linked) saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  return { env, repo, git };
}

test("Stop asks once when the tree changed, never twice in a row, and not again within 15 minutes", async () => {
  const { env, repo } = world();
  // A session started here: the seal baseline is the tree at start.
  assert.equal(await handleClaudeHook("Stop", { cwd: repo }, env), null, "first stop sets the baseline");
  assert.equal(await handleClaudeHook("Stop", { cwd: repo }, env), null, "unchanged tree passes");
  writeFileSync(path.join(repo, "a.txt"), "two\n");
  const asked = await handleClaudeHook("Stop", { cwd: repo }, env);
  assert.equal(asked.decision, "block");
  assert.match(asked.reason, /decision/);
  assert.match(asked.reason, /next action/);
  assert.match(asked.reason, /hypher seal/);
  assert.match(asked.reason, /checks you ran with their exit codes/);
  assert.match(asked.reason, /Report only checks you ran/);
  // The MCP tool first (no shell, no approval prompt in Codex); the goal when this is the first handoff.
  assert.ok(asked.reason.indexOf("`seal` tool") < asked.reason.indexOf("hypher seal"), "the tool comes before the shell command");
  assert.match(asked.reason, /only if that tool is not available/);
  assert.match(asked.reason, /give the goal|new goal/);
  assert.equal(await handleClaudeHook("Stop", { cwd: repo }, env), null, "no block twice in a row without stop_hook_active");
  writeFileSync(path.join(repo, "b.txt"), "more\n");
  assert.equal(await handleClaudeHook("Stop", { cwd: repo, stop_hook_active: false }, env), null, "asked within 15 minutes");
  assert.equal(listOutbox(env).length, 1, "every stop recorded a checkpoint (coalesced per branch)");
  assert.deepEqual(listOutbox(env)[0].item.body.changedFiles.sort(), ["a.txt", "b.txt"]);
});

test("Stop asks again after 15 minutes, and honors stop_hook_active", async () => {
  const { env, repo } = world();
  await handleClaudeHook("Stop", { cwd: repo }, env);
  writeFileSync(path.join(repo, "a.txt"), "two\n");
  updateWorktreeState(env, repo, (state) => withBranchState(state, "main", { askedAt: Date.now() - ASK_AGAIN_AFTER_MS - 1 }));
  assert.equal(await handleClaudeHook("Stop", { cwd: repo, stop_hook_active: true }, env), null);
  assert.equal((await handleClaudeHook("Stop", { cwd: repo, stop_hook_active: false }, env)).decision, "block");
});

test("an unlinked repository records and uploads nothing", async () => {
  const { env, repo } = world({ linked: false });
  writeFileSync(path.join(repo, "a.txt"), "two\n");
  assert.equal(await handleClaudeHook("Stop", { cwd: repo }, env), null);
  assert.equal(await handleClaudeHook("SessionEnd", { cwd: repo }, env), null);
  assert.equal(listOutbox(env).length, 0);
  const start = await handleClaudeHook("SessionStart", { cwd: repo, source: "startup" }, env);
  assert.match(start.hookSpecificOutput.additionalContext, /not connected on this computer/, "no key: it cannot say whether the account links it");
});

test("secret-shaped file names are withheld from checkpoints", async () => {
  const { env, repo } = world();
  const secretName = `ghp_${"Zk4".repeat(12)}.txt`;
  writeFileSync(path.join(repo, secretName), "x\n");
  await handleClaudeHook("PreCompact", { cwd: repo }, env);
  const names = listOutbox(env)[0].item.body.changedFiles;
  assert.deepEqual(names, ["[file name withheld]"]);
});

test("SessionStart says Hypher is unavailable, in one line, when it is down", async () => {
  const { env, repo } = world();
  mkdirSync(path.join(env.HOME, ".hypher"), { recursive: true });
  writeFileSync(path.join(env.HOME, ".hypher", "credentials"), JSON.stringify({ apiKey: `hyp_${"a".repeat(64)}` }));
  const started = Date.now();
  const out = await handleClaudeHook("SessionStart", { cwd: repo, source: "compact" }, env);
  assert.equal(out.hookSpecificOutput.additionalContext, "Hypher unavailable; starting without it. Run `hypher doctor`.");
  assert.ok(Date.now() - started < 5_000);
});

test("a hook exits 0 on garbage input and prints nothing for events it does not know", async () => {
  const { env, repo } = world();
  const out = [];
  const { Readable } = await import("node:stream");
  const code = await main(["hook", "claude-code", "Notification"], {
    env, cwd: repo, stdin: Readable.from(["not json"]), stdout: { write: (text) => out.push(text) }, stderr: { write: () => {} },
  });
  assert.equal(code, 0);
  assert.equal(out.join(""), "");
});
