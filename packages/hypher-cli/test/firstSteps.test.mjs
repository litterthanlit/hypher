/** Where a person stumbled in the first minutes: no commits, a first save with no resume, a link without its code, no next step. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { hideOtherAgents } from "./claudeOnly.mjs";
import { main } from "../src/cli.mjs";
import { callLocalTool } from "../src/commands/mcp.mjs";
import { saveLink } from "../src/config.mjs";
import { handleAgentHook } from "../src/hooks/index.mjs";
import { NOTHING_SAVED_NEXT, renderNoHandoffNote } from "../vendor/handoffNote.mjs";

const KEY = `hyp_${"c".repeat(64)}`;

/** What Hypher answers where a first save begins the ledger and nobody wrote anything yet. */
const STARTS_ON_LEDGER = {
  ok: true, code: "prepared", revision: 0, checkpoint: null,
  ledgerNote: renderNoHandoffNote({ repository: "acme/widgets", lines: ["Ledger: on for this project. Send small changes with the record_ops tool."] }),
  proposal: {
    schemaVersion: 1, goal: "No goal recorded on this branch yet.", constraints: [], completed: [], unverified: [], blockers: [], nextAction: NOTHING_SAVED_NEXT,
    decisions: [{ decision: "No decision recorded in the ledger yet.", reason: "Placeholder: a handoff needs at least one decision." }],
    sources: [{ ref: "hypher-ledger", label: "Hypher decision ledger", kind: "agent_report" }],
    repo: { repository: "acme/widgets", branch: "unobserved", commit: "unobserved", dirty: false },
  },
};

/** Hypher with an approval that always comes, and either no handoff yet or one somebody else saved. */
async function hypher(t, { handoff = null, revision = 3, startsOnLedger = false } = {}) {
  const saves = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const message = raw ? JSON.parse(raw) : {};
      const json = (body) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const tool = (structuredContent) => json({ jsonrpc: "2.0", id: message.id, result: { structuredContent } });
      if (req.url === "/api/cli/device") {
        return json({ deviceCode: "d", userCode: "KQ7-M2P", interval: 0.01, expiresIn: 5,
          verificationUri: "https://hypher.test/connect", verificationUriComplete: "https://hypher.test/connect?code=KQ7-M2P" });
      }
      if (req.url === "/api/cli/device/token") return json({ status: "approved", apiKey: KEY, keyId: "k1", keyName: "Hypher CLI" });
      if (message.params?.name === "prepare_handoff") {
        return tool(handoff
          ? { ok: true, revision, receiptId: "r1", sourceAgent: "codex", savedAt: Date.now(), proposal: handoff, checkpoint: null }
          : startsOnLedger ? STARTS_ON_LEDGER : { ok: false, code: "no-handoff", checkpoint: null });
      }
      if (message.params?.name === "post_agent_event") {
        saves.push(message.params.arguments);
        return tool({ ok: true, code: "saved", revision: message.params.arguments.expectedBaseRevision + 1 });
      }
      if (message.params?.name === "record_ops") {
        const { ops, repo, baseRevision } = message.params.arguments;
        saves.push(message.params.arguments);
        return tool({ ok: true, code: "recorded", replay: false, revision: baseRevision + 1, headRevision: baseRevision + 1, branch: repo.branch, matchedProjectName: "Widgets",
          results: ops.map((op, index) => ({ index, type: op.type, status: "applied" })), counts: { applied: ops.length, merged: 0, noop: 0, disputed: 0, refused: 0, unsupported: 0 }, ask: [] });
      }
      return tool({ projects: [] });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return { saves, url: `http://127.0.0.1:${server.address().port}` };
}

function laptop(url, { commit = true, git: isRepo = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-first-steps-"));
  const [home, repo, bin] = ["home", "repo", "bin"].map((name) => path.join(root, name));
  for (const dir of [home, repo, bin, path.join(home, ".hypher")]) mkdirSync(dir);
  writeFileSync(path.join(bin, "claude"), `#!/bin/sh
[ "$1 $2" = "mcp add" ] && printf '{"mcpServers":{"hypher":{"command":"%s","args":["mcp"]}}}' "$7" > "$HOME/.claude.json"
echo 2.1.999
`);
  chmodSync(path.join(bin, "claude"), 0o755);
  hideOtherAgents(bin);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  if (isRepo) {
    git("init", "-q", "-b", "main");
    git("remote", "add", "origin", "git@github.com:acme/widgets.git");
    writeFileSync(path.join(repo, "a.txt"), "one\n");
    if (commit) {
      git("add", "-A");
      git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qm", "init");
    }
  }
  const env = { HOME: home, PATH: `${bin}:${process.env.PATH}`, SHELL: "/bin/bash", HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url };
  const connect = () => {
    writeFileSync(path.join(home, ".hypher", "credentials"), JSON.stringify({ apiKey: KEY }));
    saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  };
  return { env, repo, git, connect };
}

async function run(args, { env, repo }) {
  const out = [];
  const stream = { write: (text) => out.push(text) };
  const code = await main(args, { env, cwd: repo, stdout: stream, stderr: stream, stdin: Readable.from([]) });
  return { code, text: out.join("") };
}

const decisions = [{ decision: "Guest checkout only", why: "Accounts block the pilot" }];
const sealTool = ({ env, repo }, args) => callLocalTool("seal", args, { env, cwd: repo, agent: () => "codex", _cwdQueue: new Map() });

test("a repository before its first commit is told so, not that it is no repository", async (t) => {
  const box = laptop((await hypher(t)).url, { commit: false });
  box.connect();
  const answers = [
    (await run(["resume"], box)).text,
    (await run(["seal", "--goal", "g", "--next", "n"], box)).text,
    (await sealTool(box, { goal: "g", nextAction: "n" })).content[0].text,
    (await handleAgentHook("claude-code", "SessionStart", { cwd: box.repo, source: "startup" }, box.env)).hookSpecificOutput.additionalContext,
  ];
  for (const answer of answers) {
    assert.match(answer, /no commits yet, so there is nothing to load or save/);
    assert.doesNotMatch(answer, /make the first commit/i, "an agent could take that as a request to commit");
  }
  assert.match((await run(["doctor"], box)).text, /! Commits\s+none yet/);

  const unlinked = laptop(box.env.HYPHER_API_URL, { commit: false });
  assert.equal(await handleAgentHook("claude-code", "SessionStart", { cwd: unlinked.repo, source: "startup" }, unlinked.env), null);

  const folder = laptop(box.env.HYPHER_API_URL, { git: false });
  assert.match((await run(["resume"], folder)).text, /Not a git repository/);
});

test("the first save from an agent works without a resume when nothing was saved before", async (t) => {
  const server = await hypher(t);
  const box = laptop(server.url);
  box.connect();
  const result = await sealTool(box, { goal: "Ship checkout", decisions, nextAction: "Fix rounding" });
  assert.ok(!result.isError, result.content[0].text);
  assert.match(result.content[0].text, /Saved handoff revision 1/);
  assert.equal(server.saves.length, 1);
  assert.equal(server.saves[0].expectedBaseRevision, 0);
});

test("where the first save begins the ledger it works like a later one, with or without a resume before it", async (t) => {
  for (const resumed of [false, true]) {
    const server = await hypher(t, { startsOnLedger: true });
    const box = laptop(server.url);
    box.connect();
    if (resumed) {
      const { code, text } = await run(["resume"], box);
      assert.equal(code, 0, text);
      assert.match(text, /no handoff saved yet/);
      assert.match(text, /Ledger: on for this project\.[^\n]*`seal` tool/);
      assert.doesNotMatch(text, /record_ops tool|acknowledge this handoff/);
    }
    const result = await sealTool(box, { goal: "Ship checkout", nextAction: "Fix rounding", open: ["Write the tax tests"] });
    assert.ok(!result.isError, result.content[0].text);
    assert.equal(server.saves.length, 1);
    assert.equal(server.saves[0].baseRevision, 0);
    assert.deepEqual(server.saves[0].ops, [
      { type: "seal", goal: "Ship checkout", nextAction: "Fix rounding" },
      { type: "task.upsert", text: "Write the tax tests", status: "open" },
    ]);
  }
});

test("a save without a resume never lands on a handoff the agent has not read", async (t) => {
  // Revision 0 is what a person wrote on the web before any agent saved.
  for (const revision of [3, 0]) {
    const box = laptop("");
    const server = await hypher(t, { revision, handoff: {
      schemaVersion: 1, goal: "Ship guest checkout", constraints: [], decisions: [], completed: [], unverified: [], blockers: [],
      nextAction: "Fix rounding", sources: [],
      repo: { repository: "acme/widgets", branch: "main", commit: box.git("rev-parse", "HEAD"), dirty: false },
    } });
    box.env.HYPHER_API_URL = server.url;
    box.connect();
    const first = await sealTool(box, { decisions, nextAction: "Write tests" });
    assert.equal(first.isError, true);
    assert.match(first.content[0].text, /Nothing was saved yet[\s\S]*Ship guest checkout/);
    assert.equal(server.saves.length, 0);
    const second = await sealTool(box, { decisions, nextAction: "Write tests" });
    assert.ok(!second.isError, second.content[0].text);
    assert.equal(server.saves[0].expectedBaseRevision, revision);
  }
});

test("init prints a link that carries the code, and says what to do next", async (t) => {
  const { url } = await hypher(t);
  const inRepo = await run(["init", "--no-browser"], laptop(url));
  assert.match(inRepo.text, /https:\/\/hypher\.test\/connect\?code=KQ7-M2P\s+code KQ7-M2P/);
  assert.match(inRepo.text, /Next: open a new terminal, and restart Claude Code or Codex/);
  assert.doesNotMatch(inRepo.text, /No repository was linked/);
  const outside = laptop(url, { git: false });
  assert.match((await run(["init", "--no-browser"], outside)).text, /No repository was linked.*run `hypher link`/);
  assert.doesNotMatch((await run(["init", "--no-browser"], outside)).text, /Next: open a new terminal/);
});
