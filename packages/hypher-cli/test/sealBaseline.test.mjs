/**
 * M3 slice 4. Two things in the SessionStart note and hook:
 *
 * 1. The note's "Last checkpoint:" line adds the capture time in UTC, `(14:22 UTC, 2026-11-02)`, in the CLI's v1 note,
 *    its ledger note, and its no-handoff note. The server's text has none (hypher-web/shared tests and goldens).
 * 2. A SessionStart with source `compact` or `clear` keeps the seal baseline, so edits made before the compaction still
 *    make the next Stop ask for a seal. `startup` and `resume` move the baseline to the tree now, as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveLink } from "../src/config.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { handleAgentHook, SAVE_REQUEST } from "../src/hooks/index.mjs";
import { hookEnv, sessionKey } from "../src/localSession.mjs";
import { resumeHere } from "../src/session.mjs";
import { branchState, readCheckoutState, readWorktreeState } from "../src/state.mjs";
import { composeLedgerNote } from "../vendor/ledgerNoteLocal.mjs";
import { NOTE_FRAME_CLOSE, NOTE_FRAME_OPEN } from "../vendor/handoffNote.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;
// 2026-11-02 14:22:00 UTC, and "now" two minutes later; the handoff was saved 17 minutes before that.
const CAPTURED = Date.UTC(2026, 10, 2, 14, 22, 0);
const NOW = CAPTURED + 2 * 60_000;
const CLOCK_LINE = "Last checkpoint: 2 min ago (14:22 UTC, 2026-11-02) from claude-code (Stop), not sealed · branch main · changed: a.txt.";

/** A fake Hypher with an optional handoff and a newest checkpoint. */
async function fakeHypher({ withHandoff = false } = {}) {
  // `commit` is the commit the handoff names; the test sets it once its repository exists.
  const state = { checkpoint: null, commit: null };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url.startsWith("/api/cli/checkpoints")) {
        if (req.method === "POST") return res.end(JSON.stringify({ ok: true }));
        return res.end(JSON.stringify({ ok: true, checkpoint: state.checkpoint }));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const answer = (structuredContent) => res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { structuredContent, content: [{ type: "text", text: "ok" }] } }));
      if (body.params?.name !== "prepare_handoff") return answer({ ok: false, error: "unknown tool" });
      if (!withHandoff) return answer({ ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." });
      return answer({
        ok: true,
        code: "prepared",
        revision: 2,
        savedAt: NOW - 17 * 60_000,
        sourceAgent: "codex",
        receiptId: "r1",
        proposal: {
          schemaVersion: 1,
          goal: "Ship guest checkout",
          constraints: ["No new payment provider in v1"],
          decisions: [{ decision: "Guest checkout only", reason: "Accounts block the pilot", sourceRefs: ["codex session 1"] }],
          completed: ["Cart totals"],
          unverified: [],
          blockers: [],
          nextAction: "Fix rounding in src/cart.ts",
          sources: [{ ref: "codex session 1", kind: "agent_report" }],
          repo: { repository: "acme/widgets", branch: "main", commit: state.commit, dirty: false },
        },
      });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); server.close(); } };
}

function world(url) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-baseline-test-"));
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
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  return { env, repo, commit: git("rev-parse", "HEAD") };
}

const start = (agent, env, repo, source) => handleAgentHook(agent, "SessionStart", { cwd: repo, source, session_id: "reader" }, env);
const stop = (agent, env, repo) => handleAgentHook(agent, "Stop", { cwd: repo, session_id: "reader" }, env);

// ---------------------------------------------------------------- the seal baseline

for (const withHandoff of [true, false]) {
  test(`Claude /clear with a new ID keeps its own unsealed edits but reads a fresh note (handoff: ${withHandoff})`, async (t) => {
    const fake = await fakeHypher({ withHandoff });
    t.after(() => fake.close());
    const { env, repo, commit } = world(fake.url);
    fake.state.commit = commit;
    const hook = (event, id, fields) => handleAgentHook("claude-code", event, { cwd: repo, session_id: id, ...fields }, env);
    await hook("SessionStart", "before", { source: "startup" });
    const recorded = (part, id) => readCheckoutState(env, repo)[part][sessionKey(hookEnv(env, "claude-code", id), repo)];
    const baseline = recorded("sessions", "before");
    writeFileSync(path.join(repo, "a.txt"), "edited before the clear\n");
    await hook("PostToolUse", "before", { tool_name: "Edit", tool_input: { file_path: path.join(repo, "a.txt") } });
    await hook("SessionEnd", "before", { reason: "clear" });
    await hook("SessionStart", "parallel", { source: "startup" });
    assert.equal(await hook("Stop", "parallel"), null);
    await hook("SessionStart", "after", { source: "clear" });
    assert.equal(readWorktreeState(hookEnv(env, "claude-code", "after"), repo).sessionId, "after");
    assert.equal(recorded("edited", "after").tree, baseline.tree);
    assert.equal((await hook("Stop", "after"))?.decision, "block");
    assert.equal(await hook("Stop", "after"), null);
  });
}

test("Claude /clear with nothing pending leaves the new conversation quiet", async (t) => {
  const fake = await fakeHypher({ withHandoff: true });
  t.after(() => fake.close());
  const { env, repo, commit } = world(fake.url);
  fake.state.commit = commit;
  const hook = (event, id, fields) => handleAgentHook("claude-code", event, { cwd: repo, session_id: id, ...fields }, env);
  await hook("SessionStart", "before", { source: "startup" });
  await hook("SessionEnd", "before", { reason: "clear" });
  await hook("SessionStart", "after", { source: "clear" });
  assert.equal(await hook("Stop", "after"), null);
});

for (const handoff of [false, true]) {
  for (const agent of ["claude-code", "codex"]) {
    const where = `${agent}, ${handoff ? "a handoff exists" : "no handoff yet"}`;

    for (const source of ["compact", "clear"]) {
      test(`${where}: a ${source} start after unsealed edits leaves the baseline, so the next Stop asks to seal`, async () => {
        const fake = await fakeHypher({ withHandoff: handoff });
        try {
          const { env, repo, commit } = world(fake.url);
          fake.state.commit = commit;
          const begun = await start(agent, env, repo, "startup");
          assert.ok(begun.hookSpecificOutput.additionalContext.length > 0);
          const baseline = branchState(readWorktreeState(hookEnv(env, agent, "reader"), repo), "main").sealTree;
          assert.ok(baseline, "the start recorded a baseline");

          writeFileSync(path.join(repo, "a.txt"), "two, edited before the compaction\n");
          const again = await start(agent, env, repo, source);
          assert.ok(again.hookSpecificOutput.additionalContext.includes(handoff ? "Ship guest checkout" : "no handoff saved yet"), "the note is rendered as before");
          assert.equal(branchState(readWorktreeState(hookEnv(env, agent, "reader"), repo), "main").sealTree, baseline, "the baseline did not move");

          const asked = await stop(agent, env, repo);
          assert.equal(asked?.decision, "block", "Stop asks for a seal");
          assert.equal(asked.reason, SAVE_REQUEST);
        } finally {
          fake.close();
        }
      });
    }

    for (const source of ["startup", "resume"]) {
      test(`${where}: a ${source} start after unsealed edits moves the baseline to the tree now, so the next Stop passes`, async () => {
        const fake = await fakeHypher({ withHandoff: handoff });
        try {
          const { env, repo, commit } = world(fake.url);
          fake.state.commit = commit;
          await start(agent, env, repo, "startup");
          const baseline = branchState(readWorktreeState(hookEnv(env, agent, "reader"), repo), "main").sealTree;

          writeFileSync(path.join(repo, "a.txt"), "two, edited\n");
          await start(agent, env, repo, source);
          assert.notEqual(branchState(readWorktreeState(hookEnv(env, agent, "reader"), repo), "main").sealTree, baseline, "the baseline moved");
          assert.equal(await stop(agent, env, repo), null, "no seal request: the edits are the new baseline");
        } finally {
          fake.close();
        }
      });
    }
  }
}

test("a compact start with no baseline recorded yet takes the tree now, as every start did", async () => {
  const fake = await fakeHypher();
  try {
    const { env, repo } = world(fake.url);
    assert.equal(readWorktreeState(hookEnv(env, "claude-code", "reader"), repo), null);
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    await start("claude-code", env, repo, "compact");
    assert.ok(branchState(readWorktreeState(hookEnv(env, "claude-code", "reader"), repo), "main").sealTree, "a baseline exists");
    assert.equal(await stop("claude-code", env, repo), null);
  } finally {
    fake.close();
  }
});

test("the baseline is kept per branch: a compact start on a branch with no baseline does not borrow another branch's", async () => {
  const fake = await fakeHypher();
  try {
    const { env, repo } = world(fake.url);
    await start("claude-code", env, repo, "startup");
    const onMain = branchState(readWorktreeState(hookEnv(env, "claude-code", "reader"), repo), "main").sealTree;
    execFileSync("git", ["checkout", "-q", "-b", "side"], { cwd: repo });
    writeFileSync(path.join(repo, "a.txt"), "side\n");
    await start("claude-code", env, repo, "compact");
    const state = readWorktreeState(hookEnv(env, "claude-code", "reader"), repo);
    assert.equal(branchState(state, "main").sealTree, onMain);
    assert.notEqual(branchState(state, "side").sealTree, onMain);
    assert.ok(branchState(state, "side").sealTree);
  } finally {
    fake.close();
  }
});

// ---------------------------------------------------------------- the clock time

test("the no-handoff note's checkpoint line has the UTC time", async () => {
  const fake = await fakeHypher();
  try {
    const { env, repo } = world(fake.url);
    fake.state.checkpoint = { capturedAt: CAPTURED, source: "claude-code", event: "Stop", branch: "main", commit: "abc", changedFiles: ["a.txt"] };
    const result = await resumeHere({ env, cwd: repo, destination: "claude-code", now: NOW });
    assert.equal(result.status, "no-handoff");
    assert.deepEqual(result.note.split("\n").filter((line) => line.startsWith("Last checkpoint:")), [CLOCK_LINE]);
  } finally {
    fake.close();
  }
});

test("the v1 note's checkpoint line has the UTC time", async () => {
  const fake = await fakeHypher({ withHandoff: true });
  try {
    const { env, repo, commit } = world(fake.url);
    fake.state.commit = commit;
    fake.state.checkpoint = { capturedAt: CAPTURED, source: "claude-code", event: "Stop", branch: "main", commit, changedFiles: ["a.txt"] };
    const result = await resumeHere({ env, cwd: repo, destination: "claude-code", now: NOW });
    assert.equal(result.status, "ready");
    assert.deepEqual(result.note.split("\n").filter((line) => line.startsWith("Last checkpoint:")), [CLOCK_LINE]);
    // The header's own "checkpoint 2 min ago" is untouched.
    assert.match(result.note, /· checkpoint 2 min ago\n/);
  } finally {
    fake.close();
  }
});

test("the ledger note's checkpoint line has the UTC time", () => {
  const server = [NOTE_FRAME_OPEN, "Hypher handoff · main · revision 4", "Constraints: none recorded.", "Goal: x", "Next: Fix it.", NOTE_FRAME_CLOSE].join("\n");
  const checkpoint = { capturedAt: CAPTURED, source: "claude-code", event: "Stop", branch: "main", commit: "abc", changedFiles: ["a.txt"] };
  const note = composeLedgerNote({ serverNote: server, checkpoint, now: NOW });
  assert.deepEqual(note.split("\n").filter((line) => line.startsWith("Last checkpoint:")), [CLOCK_LINE]);
});
