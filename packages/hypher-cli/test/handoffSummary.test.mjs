// What the builder is shown at session start: a few lines taken from the note the agent was given.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveLink } from "../src/config.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { handoffSummary } from "../src/handoffSummary.mjs";
import { handleClaudeHook } from "../src/hooks/index.mjs";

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

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;

async function fakeHypher({ proposal = null, revision = 4 } = {}) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url.startsWith("/api/cli/checkpoints")) {
        return json(200, req.method === "POST" ? { ok: true } : { ok: true, checkpoint: null });
      }
      if (req.url.startsWith("/api/mcp")) {
        const message = JSON.parse(raw);
        if (!proposal) {
          return json(200, {
            jsonrpc: "2.0",
            id: message.id,
            result: { structuredContent: { ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." }, content: [{ type: "text", text: "none" }] },
          });
        }
        return json(200, {
          jsonrpc: "2.0",
          id: message.id,
          result: {
            structuredContent: {
              ok: true,
              status: 200,
              code: "prepared",
              revision,
              receiptId: "r_summary_1",
              savedAt: Date.now() - 60_000,
              sourceAgent: "codex",
              matchedProjectId: "p1",
              matchedProjectName: "Widgets",
              proposal,
            },
            content: [{ type: "text", text: "prepared" }],
          },
        });
      }
      return json(404, { ok: false, error: "not found" });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); server.close(); } };
}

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
  const commit = git("rev-parse", "HEAD");
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  return { root, repo, commit, env, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("SessionStart with a loaded handoff shows the summary to the builder and keeps the agent note unchanged", async () => {
  const w = world("http://127.0.0.1:9");
  const hypher = await fakeHypher({
    revision: 12,
    proposal: {
      schemaVersion: 1,
      goal: "Ship guest checkout",
      constraints: ["No new payment provider in v1"],
      decisions: [{ decision: "Guest checkout only", reason: "Accounts block the pilot" }],
      completed: [],
      unverified: ["totals rounding"],
      blockers: [],
      nextAction: "Fix rounding in src/cart/totals.ts",
      sources: [{ ref: "codex session", kind: "agent_report" }],
      repo: { repository: "acme/widgets", branch: "main", commit: w.commit, dirty: false },
    },
  });
  try {
    const env = { ...w.env, HYPHER_API_URL: hypher.url };
    const output = await handleClaudeHook("SessionStart", { cwd: w.repo, source: "startup", session_id: "s-summary" }, env);
    assert.match(output.systemMessage, /^Hypher: handoff revision \d+ loaded\./);
    assert.match(output.systemMessage, /\nGoal: /);
    assert.match(output.systemMessage, /\nNext: /);
    assert.doesNotMatch(output.systemMessage, /acknowledge/i);
    // The agent still gets the whole note, unchanged.
    assert.ok(output.hookSpecificOutput.additionalContext.length > output.systemMessage.length);
    assert.match(output.hookSpecificOutput.additionalContext, /Goal: /);
  } finally {
    hypher.close();
    w.cleanup();
  }
});

test("SessionStart in a linked project with no handoff yet leaves systemMessage unset", async () => {
  const hypher = await fakeHypher({ proposal: null });
  const w = world(hypher.url);
  try {
    const output = await handleClaudeHook("SessionStart", { cwd: w.repo, source: "startup", session_id: "s-empty" }, w.env);
    assert.equal(output.systemMessage, undefined);
  } finally {
    hypher.close();
    w.cleanup();
  }
});
