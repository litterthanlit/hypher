// What the builder is shown at session start: a few lines taken from the note the agent was given.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveLink } from "../src/config.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { handoffSummary } from "../src/handoffSummary.mjs";
import { handleAgentHook } from "../src/hooks/index.mjs";

const NOTE = [
  "<hypher-memory>",
  "Handoff from codex, revision 12, saved 14:02.",
  "Goal: Ship guest checkout",
  "Constraints:",
  "- No new payment provider in v1",
  "Tree: matches the handoff except files edited since: README.md.",
  "Last checkpoint: 4 min ago (14:02) from claude-code (PostToolUse), not sealed · branch main",
  "Next: Fix rounding in src/cart/totals.ts Then acknowledge this handoff: call the hypher acknowledge tool.",
  "</hypher-memory>",
].join("\n");

test("the summary names the handoff, the goal, the tree, the last checkpoint, and the next action", () => {
  assert.equal(handoffSummary({ note: NOTE, revision: 12 }), [
    "Hypher: handoff revision 12 loaded.",
    "Goal: Ship guest checkout",
    "Tree: matches the handoff except files edited since: README.md.",
    "Last checkpoint: 4 min ago (14:02) from claude-code (PostToolUse), not sealed · branch main",
    "Next: Fix rounding in src/cart/totals.ts",
  ].join("\n"));
});

test("the hint to the agent after the next action is not shown to the builder", () => {
  const summary = handoffSummary({ note: NOTE, revision: 12 });
  assert.doesNotMatch(summary, /acknowledge/i);
});

test("a line the note does not have is left out", () => {
  const withoutCheckpoint = NOTE.split("\n").filter((line) => !line.startsWith("Last checkpoint: ")).join("\n");
  assert.equal(handoffSummary({ note: withoutCheckpoint, revision: 3 }).split("\n").length, 4);
  assert.doesNotMatch(handoffSummary({ note: withoutCheckpoint, revision: 3 }), /Last checkpoint/);
});

test("a note in a format this CLI does not know gives the heading line alone", () => {
  assert.equal(handoffSummary({ note: "something else entirely", revision: 7 }), "Hypher: handoff revision 7 loaded.");
  assert.equal(handoffSummary({ note: "", revision: undefined }), "Hypher: handoff loaded.");
});

test("a very long line is cut to 200 characters and marked", () => {
  const long = NOTE.replace("Goal: Ship guest checkout", `Goal: ${"x".repeat(500)}`);
  const goal = handoffSummary({ note: long, revision: 12 }).split("\n")[1];
  assert.equal(goal.length, 200);
  assert.ok(goal.endsWith("…"));
});

test("only the first line with each prefix is used, and prefixes inside other lines are ignored", () => {
  const tricky = `${NOTE}\nGoal: a second goal line that must not appear\n- a decision that says Tree: something`;
  const summary = handoffSummary({ note: tricky, revision: 12 });
  assert.doesNotMatch(summary, /second goal/);
  assert.equal(summary.split("\n").filter((line) => line.startsWith("Tree: ")).length, 1);
});

test("a tree line that tells the agent to stop is shown in full, up to the cut", () => {
  const stop = NOTE.replace(/^Tree: .*$/m, "Tree: behind the handoff by 2 commits. Stop: do not continue until the builder says so.");
  assert.match(handoffSummary({ note: stop, revision: 12 }), /Tree: behind the handoff by 2 commits\. Stop:/);
});

// ---------------------------------------------------------------- through the real session-start hook

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;

/** A fake Hypher with an optional saved handoff (copied from test/sealBaseline.test.mjs). */
async function fakeHypher({ withHandoff = false } = {}) {
  // `commit` is the commit the handoff names; the test sets it once its repository exists.
  const state = { commit: null };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url.startsWith("/api/cli/checkpoints")) {
        if (req.method === "POST") return res.end(JSON.stringify({ ok: true }));
        return res.end(JSON.stringify({ ok: true, checkpoint: null }));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const answer = (structuredContent) => res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { structuredContent, content: [{ type: "text", text: "ok" }] } }));
      if (body.params?.name !== "prepare_handoff") return answer({ ok: false, error: "unknown tool" });
      if (!withHandoff) return answer({ ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." });
      return answer({
        ok: true,
        code: "prepared",
        revision: 2,
        savedAt: Date.now() - 17 * 60_000,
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

/** A git repository linked to a project, a key, and Hypher at `url`, under a temp HOME (copied from test/sealBaseline.test.mjs). */
function world(url) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-summary-test-"));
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

const start = (env, repo) => handleAgentHook("claude-code", "SessionStart", { cwd: repo, source: "startup", session_id: "s-1" }, env);

test("a session start that loads a handoff shows the builder its summary, and the agent still gets the whole note", async () => {
  const fake = await fakeHypher({ withHandoff: true });
  try {
    const { env, repo, commit } = world(fake.url);
    fake.state.commit = commit;
    const output = await start(env, repo);
    assert.match(output.systemMessage, /^Hypher: handoff revision \d+ loaded\./);
    assert.match(output.systemMessage, /\nGoal: /);
    assert.match(output.systemMessage, /\nNext: /);
    assert.doesNotMatch(output.systemMessage, /acknowledge/i);
    // The agent still gets the whole note, unchanged.
    assert.ok(output.hookSpecificOutput.additionalContext.length > output.systemMessage.length);
    assert.match(output.hookSpecificOutput.additionalContext, /Goal: /);
  } finally {
    fake.close();
  }
});

test("a linked project with no handoff yet shows the builder nothing", async () => {
  const fake = await fakeHypher({ withHandoff: false });
  try {
    const { env, repo } = world(fake.url);
    const output = await start(env, repo);
    assert.equal(output.systemMessage, undefined);
    assert.match(output.hookSpecificOutput.additionalContext, /no handoff saved yet/);
  } finally {
    fake.close();
  }
});
