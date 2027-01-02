/**
 * Hypher works in the background: the person hears from it only when an agent stops with work of its own that nobody
 * saved, and then in one short sentence. The false triggers here come from a real one. On December 31, 2026 one agent
 * pulled main in a folder where another had just saved, and the Stop hook then asked the second agent to save again.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleMessage } from "../src/commands/mcp.mjs";
import { linkFor, saveLink } from "../src/config.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { ASK_AGAIN_AFTER_MS, handleAgentHook } from "../src/hooks/index.mjs";
import { listOutbox } from "../src/outbox.mjs";
import { takeSnapshot } from "../src/snapshot.mjs";
import { resumeHere, sealHere } from "../src/session.mjs";
import { updateCheckoutState, updateWorktreeState, withBranchState } from "../src/state.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;
/** What Hypher reads as the remote. The tests' own git commands go to a folder on this disk instead. */
const GITHUB = "git@github.com:acme/widgets.git";
const SAVE_REQUEST = "Hypher: save your progress before you finish. No need to mention it.";

/** A fake Hypher that stores one handoff and says where the branch was last saved (`lastSave`). */
async function hypher(t) {
  const state = { revision: 0, proposal: null, ledgerNote: null, checkpoint: null, lastSave: null, status: 200, reads: [] };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const json = (body, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      if (state.status !== 200) return json({}, state.status);
      if (req.url.startsWith("/api/cli/ledger")) {
        state.reads.push(new URL(req.url, "http://x").searchParams);
        return json({ ok: true, revision: state.revision, ...(state.lastSave ? { lastSave: state.lastSave } : {}) });
      }
      if (req.url.startsWith("/api/cli/")) return json({ ok: true, checkpoint: state.checkpoint });
      const call = JSON.parse(raw);
      const answer = (structuredContent) => json({ jsonrpc: "2.0", id: call.id, result: { structuredContent, content: [{ type: "text", text: "ok" }] } });
      const args = call.params?.arguments ?? {};
      if (call.params?.name === "prepare_handoff") {
        if (!state.proposal) return answer({ ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." });
        return answer({ ok: true, code: "prepared", revision: state.revision, savedAt: Date.now() - 60_000, sourceAgent: "codex", receiptId: "r1", proposal: state.proposal, ...(state.ledgerNote ? { ledgerNote: state.ledgerNote } : {}) });
      }
      if (call.params?.name === "post_agent_event") {
        state.revision += 1;
        state.proposal = args.handoff ?? args.proposal;
        return answer({ ok: true, revision: state.revision });
      }
      return answer({ ok: false, error: `unknown tool ${call.params?.name}` });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return Object.assign(state, { url: `http://127.0.0.1:${server.address().port}` });
}

/** A linked clone on this computer, and a second clone that stands for everyone else. */
async function world(t, { key = true } = {}) {
  const server = await hypher(t);
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-quiet-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [home, hub, repo, elsewhere] = ["home", "hub.git", "repo", "elsewhere"].map((name) => path.join(root, name));
  mkdirSync(home);
  const run = (cwd) => (...args) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", `url.${hub}.insteadOf=${GITHUB}`, ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  run(root)("init", "-q", "--bare", "-b", "main", hub);
  run(root)("clone", "-q", hub, elsewhere);
  const theirs = run(elsewhere);
  theirs("checkout", "-q", "-b", "main");
  writeFileSync(path.join(elsewhere, "a.txt"), "one\n");
  theirs("add", "-A");
  theirs("commit", "-qm", "init");
  theirs("push", "-q", "origin", "main");
  run(root)("clone", "-q", hub, repo);
  const git = run(repo);
  git("remote", "set-url", "origin", GITHUB);
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: server.url };
  if (key) saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  assert.ok(linkFor("acme/widgets", env));
  const hook = (event, session = "s1", more = {}, agent = "codex") => handleAgentHook(agent, event, { cwd: repo, session_id: session, ...more }, env);
  return {
    server, env, root, repo, git, theirs,
    edit: (name, text) => writeFileSync(path.join(repo, name), text),
    /** Someone else's work reaches GitHub. */
    othersPush(name = "theirs.txt") {
      theirs("pull", "-q", "origin", "main");
      appendFileSync(path.join(elsewhere, name), "theirs\n");
      theirs("add", "-A");
      theirs("commit", "-qm", `change ${name}`);
      theirs("push", "-q", "origin", "main");
    },
    hook,
    start: (session, source = "startup", agent) => hook("SessionStart", session, { source }, agent),
    stop: (session, more, agent) => hook("Stop", session, more, agent),
    edited: (session, agent = "claude-code", file = path.join(repo, "a.txt")) => hook("PostToolUse", session, agent === "codex"
      ? { tool_name: "apply_patch", tool_input: { command: "*** Begin Patch" } }
      : { tool_name: "Edit", tool_input: { file_path: file } }, agent),
    ran: (session, command, agent = "claude-code") => hook("PostToolUse", session, { tool_name: "Bash", tool_input: { command }, tool_response: { interrupted: false } }, agent),
    hosted: (session, agent, tool, args, result) => hook("PostToolUse", session, {
      tool_name: `mcp__hypher__${tool}`, tool_input: args, tool_response: { structuredContent: result },
    }, agent),
    save: async (id = "s1", agent = "codex") => {
      const session = agent === "codex" ? { CODEX_THREAD_ID: id } : { CLAUDE_CODE_SESSION_ID: id };
      const saved = await sealHere({ env: { ...env, ...session }, cwd: repo, agent, seal: { goal: "Ship it", nextAction: "Go on", decisions: [{ decision: "Guest checkout only", why: "Accounts block the pilot" }] } });
      assert.equal(saved.ok, true, saved.message);
    },
    /** As if the last request, to this session and in this folder, was more than 15 minutes ago. */
    later: (id = "s1") => {
      const earlier = (state) => withBranchState(state, git("branch", "--show-current"), { askedAt: Date.now() - ASK_AGAIN_AFTER_MS - 1 });
      updateWorktreeState({ ...env, CODEX_THREAD_ID: id }, repo, earlier);
      updateCheckoutState(env, repo, earlier);
    },
  };
}

const asks = (result, why) => assert.deepEqual(result, { decision: "block", reason: SAVE_REQUEST }, why);
const silent = (result, why) => assert.equal(result, null, why);

// ---------------------------------------------------------------- someone else's work is not unsaved work

test("December 31: an agent saves, another pulls main in the same folder, and the first agent's next stop is silent", async (t) => {
  const w = await world(t);
  await w.start("astra");
  w.edit("bench.txt", "results\n");
  w.git("add", "-A");
  w.git("commit", "-qm", "benchmark");
  w.git("push", "-q", "origin", "main");
  await w.save("astra");
  silent(await w.stop("astra"), "saved");
  w.othersPush();
  w.git("pull", "-q", "--ff-only", "origin", "main");
  silent(await w.stop("astra"), "the pulled files are someone else's work");
  assert.equal(listOutbox(w.env).length, 1, "the silent stop still recorded a checkpoint");
});

for (const [how, arrive] of [
  ["a merge of origin/main", (w) => { w.git("fetch", "-q", "origin"); w.git("merge", "-q", "origin/main"); }],
  ["a pull that rebases nothing", (w) => w.git("pull", "-q", "--rebase", "origin", "main")],
  ["a reset to origin/main", (w) => { w.git("fetch", "-q", "origin"); w.git("reset", "-q", "--hard", "origin/main"); }],
  ["a switch to a new branch from origin/main", (w) => { w.git("fetch", "-q", "origin"); w.git("checkout", "-q", "-b", "next", "origin/main"); }],
  ["two pulls", (w) => { w.git("pull", "-q", "origin", "main"); w.othersPush("again.txt"); w.git("pull", "-q", "origin", "main"); }],
]) {
  test(`${how} with no edits of its own is silent`, async (t) => {
    const w = await world(t);
    await w.start("s1");
    w.othersPush();
    arrive(w);
    silent(await w.stop("s1"));
  });
}

test("committing what was just saved, then merging main into it, is silent", async (t) => {
  const w = await world(t);
  await w.start("s1");
  w.edit("mine.txt", "mine\n");
  await w.save();
  w.git("add", "-A");
  w.git("commit", "-qm", "mine");
  w.othersPush();
  w.git("pull", "-q", "--no-rebase", "--no-edit", "origin", "main");
  silent(await w.stop("s1"));
});

test("edits that were already there when main was pulled around them are silent", async (t) => {
  const w = await world(t);
  w.edit("notes.txt", "left from before\n");
  await w.start("s1");
  w.othersPush();
  w.git("pull", "-q", "origin", "main");
  silent(await w.stop("s1"));
});

// ---------------------------------------------------------------- its own work is never missed

for (const [what, work] of [
  ["an edit", (w) => w.edit("a.txt", "two\n")],
  ["an edit after a pull", (w) => { w.othersPush(); w.git("pull", "-q", "origin", "main"); w.edit("a.txt", "two\n"); }],
  ["a commit", (w) => { w.edit("a.txt", "two\n"); w.git("commit", "-qam", "two"); }],
  ["a commit, even once pushed", (w) => { w.edit("a.txt", "two\n"); w.git("commit", "-qam", "two"); w.git("push", "-q", "origin", "main"); }],
  ["a commit on a new branch made in the same turn", (w) => { w.git("checkout", "-q", "-b", "side"); w.edit("a.txt", "two\n"); w.git("commit", "-qam", "two"); }],
  ["a commit that a switch back to main hides", (w) => { w.git("checkout", "-q", "-b", "side"); w.edit("a.txt", "two\n"); w.git("commit", "-qam", "two"); w.git("checkout", "-q", "main"); w.edit("b.txt", "b\n"); }],
  ["a merge of a local branch nobody pushed", (w) => {
    w.git("checkout", "-q", "-b", "side"); w.edit("a.txt", "two\n"); w.git("commit", "-qam", "two");
    w.git("checkout", "-q", "main"); w.git("merge", "-q", "side");
  }],
  ["a pull with the record of moves switched off", (w) => { w.othersPush(); w.git("pull", "-q", "origin", "main"); w.git("reflog", "expire", "--expire=all", "--all"); }],
]) {
  test(`${what} asks for a save`, async (t) => {
    const w = await world(t);
    await w.start("s1");
    work(w);
    asks(await w.stop("s1"));
  });
}

test("a second agent starting in the same folder does not hide the first agent's unsaved work", async (t) => {
  const w = await world(t);
  await w.start("first");
  w.edit("a.txt", "two\n");
  await w.start("second");
  silent(await w.stop("second"), "the second agent did nothing");
  asks(await w.stop("first"));
});

test("one save settles every session in the folder", async (t) => {
  const w = await world(t);
  await w.start("first");
  await w.start("second");
  w.edit("a.txt", "two\n");
  await w.save("first");
  silent(await w.stop("first"));
  silent(await w.stop("second"));
});

for (const agent of ["claude-code", "codex"]) {
  test(`idle reader stays quiet after an observed edit and save in the same folder (${agent})`, async (t) => {
    const w = await world(t);
    await w.start("idle", "startup", agent);
    await w.start("writer", "startup", agent);
    w.edit("a.txt", "two\n");
    await w.edited("writer", agent);
    await w.save("writer", agent);
    silent(await w.stop("idle", {}, agent), "nothing to save for the reader");
    silent(await w.stop("idle", {}, agent), "still silent");
    w.edit("b.txt", "mine\n");
    asks(await w.stop("idle", {}, agent), "a later edit is still unsaved");
  });

  for (const scenario of ["two saves", "commit after save", "start mid-edit"]) {
    for (const ownEdit of [false, true]) {
      test(`shared folder: ${scenario}, ${ownEdit ? "reader edited" : "idle reader"} (${agent})`, async (t) => {
        const w = await world(t);
        const startReader = () => w.start("reader", "startup", agent);
        await w.start("writer", "startup", agent);
        if (scenario !== "start mid-edit") await startReader();
        if (scenario !== "commit after save") {
          w.edit("a.txt", "first draft\n");
          await w.edited("writer", agent);
          if (scenario === "two saves") await w.save("writer", agent);
          else await startReader();
        }
        if (ownEdit) {
          w.edit("reader.txt", "my unsaved change\n");
          await w.edited("reader", agent);
        }
        w.edit("a.txt", "final draft\n");
        await w.edited("writer", agent);
        await w.save("writer", agent);
        if (scenario === "commit after save") {
          w.git("add", "-A");
          w.git("commit", "-qm", "commit saved files");
        }
        (ownEdit ? asks : silent)(await w.stop("reader", {}, agent));
      });
    }
  }

  const draft = async (w, text) => { w.edit("a.txt", text); await w.edited("writer", agent); };
  const commitAll = (w, ...args) => { w.git("add", "-A"); w.git("commit", "-q", ...args); };
  for (const [what, play] of Object.entries({
    "two commands that only read": async (w) => {
      await w.ran("reader", "rg total", agent);
      await draft(w, "two\n");
      await w.ran("reader", "ls src", agent);
      await w.save("writer", agent);
    },
    "a writer on a new branch": async (w) => {
      w.git("checkout", "-q", "-b", "feature");
      await draft(w, "two\n");
      await w.save("writer", agent);
    },
    "a pull, then an edit": async (w) => {
      w.othersPush();
      w.git("pull", "-q", "origin", "main");
      await draft(w, "two\n");
      await w.save("writer", agent);
    },
    "a save, a commit, then a pull": async (w) => {
      await draft(w, "two\n");
      await w.save("writer", agent);
      commitAll(w, "-m", "two");
      w.othersPush();
      w.git("pull", "-q", "--no-rebase", "--no-edit", "origin", "main");
    },
    "a formatter after the edit": async (w) => {
      await draft(w, "two\n");
      w.edit("a.txt", "two, formatted\n");
      await w.save("writer", agent);
    },
    "an amend after the save": async (w) => {
      await draft(w, "two\n");
      commitAll(w, "-m", "two");
      await w.save("writer", agent);
      commitAll(w, "--amend", "-m", "two, better words");
    },
  })) {
    test(`shared folder: ${what} (${agent})`, async (t) => {
      for (const ownEdit of [false, true]) {
        const w = await world(t);
        await w.start("reader", "startup", agent);
        await w.start("writer", "startup", agent);
        if (ownEdit) {
          w.edit("reader.txt", "the reader's own change\n");
          await w.edited("reader", agent);
        }
        await play(w);
        silent(await w.stop("writer", {}, agent), "the writer saved");
        if (ownEdit) asks(await w.stop("reader", {}, agent), "it edited a file, and only the writer saved");
        else silent(await w.stop("reader", {}, agent), "it changed nothing");
        if (!ownEdit) continue;
        await w.save("reader", agent);
        silent(await w.stop("reader", {}, agent), "its own save settles it");
      }
    });
  }

  for (const gap of ["saved commit", "unsaved change"]) {
    test(`shared folder: ${gap} between two writers' saves (${agent})`, async (t) => {
      const w = await world(t);
      await w.start("reader", "startup", agent);
      await w.start("first", "startup", agent);
      w.edit("a.txt", "first draft\n");
      await w.edited("first", agent);
      await w.save("first", agent);
      if (gap === "saved commit") w.git("commit", "-qam", "commit saved files");
      else w.edit("extra.txt", "no confirmed save for this edit\n");
      await w.start("second", "startup", agent);
      w.edit("a.txt", "final draft\n");
      await w.edited("second", agent);
      await w.save("second", agent);
      silent(await w.stop("reader", {}, agent));
    });
  }

  test(`shared folder: a commit of other content that the writer took back (${agent})`, async (t) => {
    const w = await world(t);
    await w.start("reader", "startup", agent);
    await w.start("writer", "startup", agent);
    w.edit("a.txt", "saved\n");
    await w.edited("writer", agent);
    await w.save("writer", agent);
    w.edit("a.txt", "different\n");
    w.git("commit", "-qam", "extra work");
    w.edit("a.txt", "saved\n");
    silent(await w.stop("reader", {}, agent));
  });

  test(`two observed edits to one file still need two saves (${agent})`, async (t) => {
    const w = await world(t);
    await w.start("one", "startup", agent);
    await w.start("two", "startup", agent);
    w.edit("a.txt", "mine\n");
    await w.edited("one", agent);
    w.edit("a.txt", "ours\n");
    await w.edited("two", agent);
    await w.save("two", agent);
    asks(await w.stop("one", {}, agent), "the first editor still needs to save");
  });

  test(`a hosted save settles only its own session (${agent})`, async (t) => {
    const w = await world(t);
    await w.start("mine", "startup", agent);
    await w.start("other", "startup", agent);
    w.edit("a.txt", "ours\n");
    await w.edited("other", agent);
    await w.edited("mine", agent);
    const repo = takeSnapshot(w.repo).currentRepo;
    w.server.lastSave = repo;
    w.server.revision = 1;
    const args = { projectId: "p1", proposal: { repo }, expectedBaseRevision: 0 };
    silent(await w.hosted("mine", agent, "post_agent_event", args, { ok: true, matchedProjectId: "p1", revision: 1 }));
    silent(await w.stop("mine", {}, agent), "already saved through hosted MCP");
    asks(await w.stop("other", {}, agent), "the other editor has no matching receipt");
    w.edit("a.txt", "another edit\n");
    asks(await w.stop("mine", {}, agent), "the receipt does not cover later edits");
  });
}

test("a hosted seal covers a clean commit, never a check, rejection, stale tree or another project", async (t) => {
  for (const change of ["check", "refused", "partial", "replay", "other project", "later edit", "stale", "saved"]) {
    const w = await world(t);
    await w.start("me");
    w.edit("a.txt", "two\n");
    w.git("commit", "-qam", "two");
    const repo = takeSnapshot(w.repo).currentRepo;
    const args = { projectId: "p1", repo, ops: [{ type: change === "check" ? "check.record" : "seal" }] };
    const result = {
      ok: change !== "refused", matchedProjectId: change === "other project" ? "p2" : "p1",
      revision: change === "stale" ? 0 : 1, replay: change === "replay",
      results: [{ index: 0, type: args.ops[0].type, status: change === "partial" ? "refused" : "applied" }],
    };
    if (change === "later edit") w.edit("a.txt", "new work\n");
    await w.hosted("me", "codex", "record_ops", args, result);
    (change === "saved" ? silent : asks)(await w.stop("me"), change);
  }
});

test("direct hosted seal confirms a new handoff or applied ledger seal, never a replay or refusal", async (t) => {
  for (const [result, check] of [
    [{ code: "already-saved" }, asks],
    [{ code: "recorded", results: [{ index: 0, type: "seal", status: "refused" }] }, asks],
    [{ code: "recorded", results: [{ index: 0, type: "seal", status: "applied" }] }, silent],
    [{ code: "saved" }, silent],
  ]) {
    const w = await world(t);
    await w.start("me");
    w.edit("a.txt", "two\n");
    const args = { currentRepo: takeSnapshot(w.repo).currentRepo, expectedBaseRevision: 0, nextAction: "Test it" };
    await w.hosted("me", "codex", "seal", args, { ok: true, matchedProjectId: "p1", revision: 1, ...result });
    check(await w.stop("me"), JSON.stringify(result));
  }
});

test("a replayed hosted event cannot settle new work even without a replay flag", async (t) => {
  const w = await world(t);
  await w.start("me");
  w.edit("a.txt", "two\n");
  const args = { kind: "handoff", proposal: { repo: takeSnapshot(w.repo).currentRepo } };
  await w.hosted("me", "codex", "post_agent_event", args, { ok: true, code: "already-saved", matchedProjectId: "p1", revision: 1 });
  asks(await w.stop("me"));
});

test("a hosted save proxied through the bridge settles its named caller without a second hook", async (t) => {
  const w = await world(t);
  await w.start("me");
  w.edit("a.txt", "two\n");
  const args = { projectId: "p1", proposal: { repo: takeSnapshot(w.repo).currentRepo }, expectedBaseRevision: 0 };
  const message = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "post_agent_event", arguments: args } };
  const response = { jsonrpc: "2.0", id: 1, result: { structuredContent: { ok: true, matchedProjectId: "p1", revision: 1 } } };
  const client = { apiKey: KEY, mcpRaw: async () => response };
  const session = { env: { ...w.env, CODEX_THREAD_ID: "me" }, clientName: "codex", cwd: w.repo };
  assert.deepEqual(await handleMessage(client, message, session), response);
  silent(await w.stop("me"));
});

test("a hosted save cannot cover a commit on a branch the agent left", async (t) => {
  const w = await world(t);
  await w.start("me");
  w.git("switch", "-qc", "side");
  w.edit("a.txt", "on side");
  w.git("commit", "-qam", "side");
  w.git("switch", "-q", "main");
  w.edit("a.txt", "on main");
  const args = { projectId: "p1", proposal: { repo: takeSnapshot(w.repo).currentRepo } };
  await w.hosted("me", "codex", "post_agent_event", args, { ok: true, matchedProjectId: "p1", revision: 1 });
  asks(await w.stop("me"), "side is outstanding");
});

test("an idle reader stays quiet across rapid Claude edits within the checkpoint throttle", async (t) => {
  const w = await world(t);
  await w.start("idle");
  await w.start("writer", "startup", "claude-code");
  for (const text of ["first draft", "second draft"]) {
    w.edit("a.txt", text);
    await w.edited("writer");
  }
  await w.save("writer", "claude-code");
  silent(await w.stop("idle"));
});

test("a peer's save cannot silence a session whose own save is still unconfirmed", async (t) => {
  const w = await world(t);
  await w.start("unsure");
  await w.start("writer");
  w.edit("a.txt", "two\n");
  await w.edited("unsure", "codex");
  updateWorktreeState({ ...w.env, CODEX_THREAD_ID: "unsure" }, w.repo, state =>
    withBranchState(state, "main", { unconfirmedProject: "p1" }));
  await w.edited("writer", "codex");
  await w.save("writer");
  asks(await w.stop("unsure"));
});

for (const saver of ["first", "second"]) {
  test(`shared checkout: only ${saver} is settled even when the server reports the exact same files`, async (t) => {
    const w = await world(t);
    const other = saver === "first" ? "second" : "first";
    await w.start("first");
    await w.start("second");
    w.edit("a.txt", "two\n");
    await w.edited("first", "codex");
    w.edit("b.txt", "three\n");
    await w.edited("second", "codex");
    w.git("add", "-A");
    w.git("commit", "-qm", "both changes");
    await w.save(saver);
    w.server.lastSave = { branch: "main", commit: w.git("rev-parse", "HEAD"), dirty: false };
    silent(await w.stop(saver), "the owner saved");
    asks(await w.stop(other), "the other agent never saved its reasoning");
    silent(await w.stop(other), "only once");
  });
}

test("shared checkout: session reminders and checkpoint ownership are independent", async (t) => {
  const w = await world(t);
  await w.start("first");
  await w.start("second");
  w.edit("a.txt", "local");
  await w.edited("first", "codex");
  await w.edited("second", "codex");
  asks(await w.stop("first"));
  asks(await w.stop("second"));
  assert.equal(listOutbox(w.env).length, 2);
  await w.save("first");
  assert.equal(listOutbox(w.env).length, 1, "the other session's queued Stop survives");
  assert.doesNotMatch(JSON.stringify(listOutbox(w.env)[0].item.body), /first|second/);
});

test("shared checkout: a shell with no session ID cannot spend a named session's read", async (t) => {
  const w = await world(t);
  await w.start("first");
  w.edit("a.txt", "local");
  const result = await sealHere({ env: w.env, cwd: w.repo, agent: "codex", seal: {
    goal: "Anonymous", nextAction: "Test", decisions: [{ decision: "Use cents", why: "Exact totals" }],
  } });
  assert.equal(result.code, "no-base");
  assert.equal(w.server.revision, 0);
  asks(await w.stop("first"));
});

test("shared checkout: an edit throttle cannot hide a change, and the same ID in two apps is two sessions", async (t) => {
  const w = await world(t);
  await w.start("a", "startup", "claude-code");
  await w.start("b", "startup", "claude-code");
  await w.start("a");
  w.edit("a.txt", "first");
  assert.ok(await w.edited("a"));
  w.edit("a.txt", "second");
  assert.ok(await w.edited("b"));
  await w.save("a", "claude-code");
  silent(await w.stop("a", {}, "claude-code"), "saved");
  silent(await w.stop("a"), "the Codex session with the same ID edited nothing");
  asks(await w.stop("b", {}, "claude-code"), "the other editor still needs to save");
});

// ---------------------------------------------------------------- an agent that edited files itself

/** `reader` edits a file, then `writer` changes another one and saves the folder. Main's rule calls that settled. */
async function savedByAnother(t) {
  const w = await world(t);
  await w.start("reader", "startup", "claude-code");
  await w.start("writer");
  w.edit("reader.txt", "the reader's own change\n");
  await w.edited("reader");
  w.edit("a.txt", "two\n");
  await w.edited("writer", "codex");
  await w.save("writer");
  return w;
}

test("an edit outside this work is no edit: a plan, a file Git ignores, another checkout", async (t) => {
  const w = await world(t);
  w.edit(".gitignore", "notes/\n");
  const inside = path.join(w.repo, "inside");
  w.git("worktree", "add", "-q", "-b", "inside", inside);
  w.git("config", "core.excludesFile", path.join(w.root, "excludes"));
  writeFileSync(path.join(w.root, "excludes"), "inside/\n");
  await w.start("reader", "startup", "claude-code");
  await w.start("writer");
  mkdirSync(path.join(w.repo, "notes"));
  const edits = [path.join(w.env.HOME, "plan.md"), path.join(w.repo, "notes", "todo.md"), path.join(inside, "a.txt")];
  for (const file of edits) {
    writeFileSync(file, "the reader's own words\n");
    await w.edited("reader", "claude-code", file);
  }
  w.edit("a.txt", "two\n");
  await w.save("writer");
  silent(await w.stop("reader", {}, "claude-code"), "nothing in this folder's files is its own");
  await w.edited("reader", "claude-code", "a.txt");
  w.edit("a.txt", "three\n");
  await w.save("writer");
  asks(await w.stop("reader", {}, "claude-code"), "a path from the working folder counts");
});

test("an edit that was undone needs no save", async (t) => {
  const w = await world(t);
  await w.start("reader", "startup", "claude-code");
  await w.start("writer");
  w.edit("a.txt", "two\n");
  await w.edited("reader");
  w.edit("a.txt", "one\n");
  silent(await w.stop("reader", {}, "claude-code"), "nothing is left of it");
  w.edit("b.txt", "the writer's\n");
  await w.save("writer");
  silent(await w.stop("reader", {}, "claude-code"), "so the writer's save is enough again");
});

test("an editor is asked once for the same files, and its request changes nothing for anyone else", async (t) => {
  const w = await savedByAnother(t);
  await w.start("idle");
  asks(await w.stop("reader", {}, "claude-code"), "only the writer saved");
  silent(await w.stop("reader", { stop_hook_active: true }, "claude-code"), "never twice in a row");
  silent(await w.stop("reader", {}, "claude-code"), "the same files");
  silent(await w.stop("idle"), "the folder is saved");
  w.edit("a.txt", "a command changed it\n");
  asks(await w.stop("idle"), "unsaved work, and this folder was not asked about it yet");
});

test("an editor is never asked twice in a row, even when its app does not say that it was just asked", async (t) => {
  const w = await savedByAnother(t);
  asks(await w.stop("reader", {}, "claude-code"), "only the writer saved");
  w.edit("a.txt", "three\n");
  silent(await w.stop("reader", {}, "claude-code"), "whichever rule would ask now");
  w.edit("a.txt", "four\n");
  asks(await w.stop("reader", {}, "claude-code"), "the one after that is a new turn, and nobody was asked about the folder");
});

test("an editor is asked once about a commit it left on another branch, even after a peer's save", async (t) => {
  for (const door of ["a hosted save seen here", "a save nobody here saw"]) {
    const w = await world(t);
    await w.start("me");
    await w.start("peer");
    w.git("switch", "-qc", "side");
    w.edit("a.txt", "on side");
    await w.edited("me", "codex");
    w.git("commit", "-qam", "side");
    w.git("switch", "-q", "main");
    await w.save("peer");
    const saveMain = async (text) => {
      w.edit("a.txt", text);
      const repo = takeSnapshot(w.repo).currentRepo;
      w.server.lastSave = repo;
      w.server.revision += 1;
      if (door.startsWith("a hosted")) await w.hosted("me", "codex", "post_agent_event", { projectId: "p1", proposal: { repo } }, { ok: true, matchedProjectId: "p1", revision: w.server.revision });
    };
    await saveMain("on main");
    asks(await w.stop("me"), `${door}: side is outstanding`);
    w.later("me");
    await saveMain("more on main");
    silent(await w.stop("me"), `${door}: asked about side once, so main's next save is enough`);
  }
});

test("another agent's request does not stand in for an editor's own", async (t) => {
  const w = await world(t);
  await w.start("other");
  await w.start("reader", "startup", "claude-code");
  await w.start("idle");
  w.edit("a.txt", "two\n");
  await w.edited("reader");
  asks(await w.stop("other"), "unsaved work in the folder");
  silent(await w.stop("idle"), "the folder was asked about these files");
  asks(await w.stop("reader", {}, "claude-code"), "but not the agent that changed them");
});

test("a save that names no session may be anyone's, so it settles an editor too", async (t) => {
  for (const ids of [{}, { CLAUDE_CODE_SESSION_ID: "reader", CODEX_THREAD_ID: "nested" }]) {
    const shell = await world(t);
    const env = { ...shell.env, ...ids };
    await shell.start("reader", "startup", "claude-code");
    shell.edit("a.txt", "two\n");
    await shell.edited("reader");
    await resumeHere({ env, cwd: shell.repo, destination: "agent" });
    const saved = await sealHere({ env, cwd: shell.repo, agent: "agent", seal: {
      goal: "Ship it", nextAction: "Go on", decisions: [{ decision: "Use cents", why: "Exact totals" }],
    } });
    assert.equal(saved.ok, true, saved.message);
    silent(await shell.stop("reader", {}, "claude-code"), `saved from a shell with ${Object.keys(ids).length} session IDs`);
  }

  const elsewhere = await world(t);
  await elsewhere.start("reader", "startup", "claude-code");
  await elsewhere.start("second");
  elsewhere.edit("a.txt", "two\n");
  await elsewhere.edited("reader");
  await elsewhere.edited("second", "codex");
  elsewhere.server.lastSave = takeSnapshot(elsewhere.repo).currentRepo;
  silent(await elsewhere.stop("reader", {}, "claude-code"), "Hypher has these files, and nobody here was seen saving them");
  silent(await elsewhere.stop("second"), "nor the second editor, whoever stops first");
  elsewhere.edit("a.txt", "three\n");
  asks(await elsewhere.stop("reader", {}, "claude-code"), "new work");
});

test("a start or a resume begins at the files as they are, and a compaction goes on with the same work", async (t) => {
  for (const [source, check] of [["startup", silent], ["resume", silent], ["compact", asks]]) {
    const w = await savedByAnother(t);
    await w.start("reader", source, "claude-code");
    check(await w.stop("reader", {}, "claude-code"), source);
  }
});

test("a cleared conversation takes its own unsaved edits and the last request with it", async (t) => {
  for (const askedBefore of [false, true]) {
    const w = await savedByAnother(t);
    if (askedBefore) asks(await w.stop("reader", {}, "claude-code"));
    await w.hook("SessionEnd", "reader", { reason: "clear" }, "claude-code");
    await w.start("idle");
    await w.start("after", "clear", "claude-code");
    (askedBefore ? silent : asks)(await w.stop("after", {}, "claude-code"), `asked before the clear: ${askedBefore}`);
    silent(await w.stop("idle"), "nobody else is asked");
  }
});

test("only the conversation that was cleared takes its edits along, never the next one to be cleared", async (t) => {
  for (const failed of ["no hook", "the reader's start", "the idle one's end"]) {
    const w = await savedByAnother(t);
    await w.start("idle", "startup", "claude-code");
    await w.hook("SessionEnd", "reader", { reason: "clear" }, "claude-code");
    if (failed !== "the reader's start") await w.start("reader after", "clear", "claude-code");
    if (failed !== "the idle one's end") await w.hook("SessionEnd", "idle", { reason: "clear" }, "claude-code");
    await w.start("idle after", "clear", "claude-code");
    silent(await w.stop("idle after", {}, "claude-code"), `it changed nothing, and ${failed} failed`);
    if (failed !== "the reader's start") asks(await w.stop("reader after", {}, "claude-code"), `its own edit, and ${failed} failed`);
  }
});

for (const agent of ["claude-code", "codex"]) {
  test(`a hosted save settles the folder like any other, in whatever order its agents stop (${agent})`, async (t) => {
    const hostedSave = async (w) => {
      await w.start("idle", "startup", agent);
      await w.start("reader", "startup", agent);
      await w.start("writer", "startup", agent);
      w.edit("reader.txt", "the reader's own change\n");
      await w.edited("reader", agent);
      w.edit("a.txt", "two\n");
      await w.edited("writer", agent);
      const repo = takeSnapshot(w.repo).currentRepo;
      w.server.lastSave = repo;
      await w.hosted("writer", agent, "post_agent_event", { projectId: "p1", proposal: { repo } }, { ok: true, matchedProjectId: "p1", revision: 1 });
    };
    const stops = async (w, why) => {
      asks(await w.stop("reader", {}, agent), `${why}: its own edit`);
      silent(await w.stop("idle", {}, agent), `${why}: it changed nothing`);
      silent(await w.stop("writer", {}, agent), `${why}: it saved`);
    };
    const plain = await world(t);
    await hostedSave(plain);
    await stops(plain, "right after the save");

    const pulled = await world(t);
    await hostedSave(pulled);
    pulled.othersPush();
    pulled.git("pull", "-q", "origin", "main");
    await stops(pulled, "after a pull");

    const undone = await world(t);
    await hostedSave(undone);
    undone.edit("a.txt", "one\n");
    rmSync(path.join(undone.repo, "reader.txt"));
    for (const id of ["idle", "reader", "writer"]) silent(await undone.stop(id, {}, agent), `${id}: the files are as they were at the start`);
  });
}

// ---------------------------------------------------------------- how often, and when not at all

test("the same files are asked about once ever; new work is asked about again after 15 minutes", async (t) => {
  const w = await world(t);
  await w.start("s1");
  w.edit("a.txt", "two\n");
  asks(await w.stop("s1"));
  silent(await w.stop("s1", { stop_hook_active: true }), "never twice in a row");
  silent(await w.stop("s1"), "asked just now");
  w.later();
  silent(await w.stop("s1"), "the same files, much later");
  w.edit("a.txt", "three\n");
  asks(await w.stop("s1"), "new work");
  silent(await w.stop("s1"), "a version that sends no flag");
  w.edit("a.txt", "four\n");
  silent(await w.stop("s1"), "asked within 15 minutes");
});

const saved = async (w, ...names) => {
  await w.start("s1");
  for (const name of names) w.edit(name, `${name}\n`);
  await w.save();
};
const commit = (w, ...names) => {
  w.git("add", ...names);
  w.git("commit", "-qm", names.join(" "));
};

test("saved work stays saved however it is committed and brought up to date", async (t) => {
  const cases = {
    "commit, then pull --rebase": async (w) => {
      commit(w, "m.txt", "n.txt");
      w.othersPush();
      w.git("pull", "-q", "--rebase", "origin", "main");
    },
    "commit in two parts": async (w) => {
      commit(w, "m.txt");
      commit(w, "n.txt");
    },
    "commit in two parts, then pull": async (w) => {
      commit(w, "m.txt");
      commit(w, "n.txt");
      w.othersPush();
      w.git("pull", "-q", "--no-rebase", "--no-edit", "origin", "main");
    },
    "commit on a branch, then rebase it onto main": async (w) => {
      w.git("checkout", "-q", "-b", "feature");
      commit(w, "m.txt", "n.txt");
      w.othersPush();
      w.git("fetch", "-q", "origin");
      w.git("rebase", "-q", "origin/main");
    },
    "stash, pull, pop": async (w) => {
      w.othersPush();
      w.git("stash", "-qu");
      w.git("pull", "-q", "origin", "main");
      w.git("stash", "pop", "-q");
    },
    "commit, reword, then pull": async (w) => {
      commit(w, "m.txt", "n.txt");
      w.git("commit", "-q", "--amend", "-m", "better words");
      w.othersPush();
      w.git("pull", "-q", "--no-rebase", "--no-edit", "origin", "main");
    },
  };
  for (const [name, steps] of Object.entries(cases)) {
    const w = await world(t);
    await saved(w, "m.txt", "n.txt");
    await steps(w);
    silent(await w.stop("s1"), name);
  }
});

test("new work after a save is asked about, even inside a commit, a rebase or a pull", async (t) => {
  const cases = {
    "a commit with more than was saved, then pull --rebase": async (w) => {
      w.edit("a.txt", "mine\n");
      commit(w, "m.txt", "a.txt");
      w.othersPush();
      w.git("pull", "-q", "--rebase", "origin", "main");
    },
    "a pull, then an edit to a file that came with it": async (w) => {
      w.othersPush();
      w.git("pull", "-q", "origin", "main");
      w.edit("theirs.txt", "mine\n");
    },
    "a pull, then a commit that changes a file that came with it": async (w) => {
      w.othersPush();
      w.git("pull", "-q", "origin", "main");
      w.edit("theirs.txt", "mine\n");
      commit(w, "theirs.txt");
    },
    "a commit of the saved file, then a second version": async (w) => {
      commit(w, "m.txt");
      w.edit("m.txt", "second\n");
      commit(w, "m.txt");
    },
    "a commit pushed in the same turn, then someone else's pulled": async (w) => {
      w.edit("a.txt", "mine\n");
      commit(w, "a.txt");
      w.git("push", "-q", "origin", "main");
      w.othersPush();
      w.git("pull", "-q", "origin", "main");
    },
    "a rebase that rewrites the saved commit": async (w) => {
      commit(w, "m.txt");
      w.edit("a.txt", "mine\n");
      w.git("add", "a.txt");
      w.git("commit", "-q", "--fixup", "HEAD");
      w.git("-c", "sequence.editor=true", "rebase", "-q", "-i", "--autosquash", "origin/main");
    },
  };
  for (const [name, steps] of Object.entries(cases)) {
    const w = await world(t);
    await saved(w, "m.txt");
    await steps(w);
    asks(await w.stop("s1"), name);
  }
});

test("work an agent committed elsewhere and brought in is asked about, also when it pushed it in the same turn", async (t) => {
  const mergeSide = (w) => {
    const side = path.join(w.root, "side");
    w.git("worktree", "add", "-q", "-b", "side", side);
    writeFileSync(path.join(side, "a.txt"), "two\n");
    w.git("-C", side, "commit", "-qam", "two");
    w.git("merge", "-q", "side");
  };
  const local = await world(t);
  await local.start("s1");
  mergeSide(local);
  asks(await local.stop("s1"), "merged here");

  const pushed = await world(t);
  await pushed.start("s1");
  mergeSide(pushed);
  pushed.git("push", "-q", "origin", "main");
  asks(await pushed.stop("s1"), "merged here, then pushed");

  // Two fetched branches that conflict. Only the resolution is this agent's.
  const resolved = await world(t);
  resolved.othersPush("a.txt");
  resolved.theirs("checkout", "-q", "-b", "other", "HEAD~1");
  writeFileSync(path.join(resolved.root, "elsewhere", "a.txt"), "other\n");
  resolved.theirs("commit", "-qam", "other");
  resolved.theirs("push", "-q", "origin", "other");
  resolved.git("fetch", "-q", "origin");
  await resolved.start("s1");
  const side = path.join(resolved.root, "side");
  resolved.git("worktree", "add", "-q", "-b", "side", side, "origin/main");
  assert.throws(() => resolved.git("-C", side, "merge", "-q", "origin/other"), "a conflict");
  writeFileSync(path.join(side, "a.txt"), "in neither branch\n");
  resolved.git("-C", side, "commit", "-qam", "resolve");
  resolved.git("merge", "-q", "side");
  asks(await resolved.stop("s1"), "a conflict resolved in another worktree");

  const left = await world(t);
  await left.start("s1");
  left.git("checkout", "-q", "-b", "side");
  left.edit("a.txt", "two\n");
  left.git("commit", "-qam", "two");
  left.git("checkout", "-q", "main");
  asks(await left.stop("s1"), "committed on a branch it then left");
});

test("a commit on a branch the agent left is asked about, although this branch's own files were saved", async (t) => {
  const commitAside = (w, name) => {
    w.git("checkout", "-q", "-b", name);
    w.edit("a.txt", `${name}\n`);
    w.git("commit", "-qam", name);
    w.git("checkout", "-q", "main");
  };
  const elsewhere = await world(t);
  await elsewhere.start("s1");
  elsewhere.server.lastSave = { branch: "main", commit: elsewhere.git("rev-parse", "HEAD"), dirty: false, dirtyFingerprint: `tree:${elsewhere.git("rev-parse", "HEAD^{tree}")}` };
  commitAside(elsewhere, "side");
  asks(await elsewhere.stop("s1"), "Hypher has main saved at these files");

  const here = await world(t);
  await here.start("s1");
  here.edit("a.txt", "two\n");
  here.git("commit", "-qam", "two");
  asks(await here.stop("s1"), "new work");
  await here.save();
  silent(await here.stop("s1"), "saved");
  here.later();
  commitAside(here, "side");
  asks(await here.stop("s1"), "the files are the ones it asked about before that save");
});

test("Claude Code is reminded to save only when it can save and was told how", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const reminded = async (w, session = "s1") => {
    now += 60_000; // Past the throttle on edits.
    w.edit("a.txt", `${session}\n`);
    return w.edited(session);
  };
  const works = await world(t);
  await works.start("s1", "startup", "claude-code");
  assert.match((await reminded(works)).hookSpecificOutput.additionalContext, /not saved yet/);

  const noKey = await world(t, { key: false });
  await noKey.start("s1", "startup", "claude-code");
  silent(await reminded(noKey), "no key");

  for (const status of [401, 503, 400]) {
    const w = await world(t);
    w.server.status = status;
    await w.start("s1", "startup", "claude-code");
    w.server.status = 200;
    silent(await w.stop("s1", {}, "claude-code"), `nothing to save, ${status}`);
    silent(await reminded(w), `the start failed with ${status}`);
    await w.start("s2", "startup", "claude-code");
    assert.ok(await reminded(w, "s2"), "the next start worked");
  }

  const newer = await world(t);
  await newer.start("s0");
  await newer.save("s0");
  newer.server.proposal = { ...newer.server.proposal, schemaVersion: 99 };
  await newer.start("s1", "startup", "claude-code");
  silent(await reminded(newer), "a newer format");
});

test("no request the agent cannot act on: no key, Hypher down, or a note this version cannot save over; an outage is told to the person once", async (t) => {
  const noKey = await world(t, { key: false });
  await noKey.start("s1");
  noKey.edit("a.txt", "two\n");
  silent(await noKey.stop("s1"), "no key");

  const down = await world(t);
  await down.start("s1");
  down.edit("a.txt", "two\n");
  down.server.status = 503;
  const unreachable = { systemMessage: "Hypher can't be reached right now, so the latest notes on this work aren't saved. Your files are not affected." };
  assert.deepEqual(await down.stop("s1"), unreachable, "Hypher is down");
  silent(await down.stop("s1"), "still down");
  down.edit("a.txt", "three\n");
  silent(await down.stop("s1"), "still down, more work");
  down.server.status = 401;
  const refused = { systemMessage: "Hypher didn't accept this computer's key, so the latest notes on this work aren't saved. Run `hypher init` again." };
  assert.deepEqual(await down.stop("s1"), refused, "the key was refused");
  silent(await down.stop("s1"), "still refused");
  down.server.status = 200;
  asks(await down.stop("s1"), "Hypher is back");
  assert.equal(listOutbox(down.env).length, 1, "the checkpoint waits here until Hypher is back");
  down.later();
  down.edit("a.txt", "four\n");
  silent(await down.stop("s1"), "never twice in a row");
  down.server.status = 503;
  assert.deepEqual(await down.stop("s1"), unreachable, "a new outage");

  const newer = await world(t);
  await newer.start("s0");
  await newer.save("s0");
  await newer.start("s1");
  newer.edit("a.txt", "two\n");
  updateWorktreeState({ ...newer.env, CODEX_THREAD_ID: "s1" }, newer.repo, (state) => ({ ...state, proposal: { ...state.proposal, schemaVersion: 99 } }));
  silent(await newer.stop("s1"), "a newer format");
});

test("a save made through another door is recognised by its files, and only then", async (t) => {
  const w = await world(t);
  await w.start("s1");
  w.edit("a.txt", "two\n");
  w.git("commit", "-qam", "two");
  const commit = w.git("rev-parse", "HEAD");
  const saved = (over) => { w.server.lastSave = { branch: "main", commit, dirty: false, ...over }; };

  saved({ commit: "0".repeat(40) });
  asks(await w.stop("s1"), "saved at other files");
  await w.stop("s1");
  updateCheckoutState(w.env, w.repo, (state) => withBranchState(state, "main", { askedAt: 0, askedTree: undefined, blockedLast: false }));
  saved({});
  silent(await w.stop("s1"), "saved at exactly these files");
  assert.deepEqual([...w.server.reads.at(-1).keys()].sort(), ["branch", "limit", "projectId", "section"], "names and nothing else are sent");
  w.server.lastSave = null;
  silent(await w.stop("s1"), "and remembered, with no second look");
});

test("a save of this branch made through another door does not cover a commit left on another branch", async (t) => {
  const savedHere = (w) => {
    w.server.lastSave = { branch: "main", commit: w.git("rev-parse", "HEAD"), dirty: false };
  };
  const onSide = (w) => {
    w.git("checkout", "-q", "-b", "side");
    w.edit("a.txt", "side\n");
    w.git("commit", "-qam", "side");
  };
  const pulled = (w) => { w.othersPush(); w.git("pull", "-q", "origin", "main"); };

  const w = await world(t);
  await w.start("s1");
  onSide(w);
  w.git("checkout", "-q", "main");
  await w.start("s2");
  pulled(w);
  w.edit("b.txt", "mine\n");
  w.git("add", "-A");
  w.git("commit", "-qm", "mine");
  savedHere(w);
  silent(await w.stop("s2"), "main's save covers the second session");
  asks(await w.stop("s1"), "but not the first session's commit on side");
  silent(await w.stop("s1"), "never twice in a row");
  w.later();
  w.edit("b.txt", "more\n");
  w.git("commit", "-qam", "more");
  savedHere(w);
  silent(await w.stop("s1"), "asked about side once, so main's next save is enough");

  const moved = await world(t);
  await moved.start("s1");
  moved.edit("a.txt", "side\n");
  moved.git("commit", "-qam", "side");
  moved.git("branch", "side");
  moved.git("reset", "-q", "--hard", "origin/main");
  pulled(moved);
  savedHere(moved);
  asks(await moved.stop("s1"), "moved to a side branch with a reset");

  const back = await world(t);
  await back.start("s1");
  onSide(back);
  back.git("checkout", "-q", "main");
  pulled(back);
  back.git("checkout", "-q", "side");
  back.git("rebase", "-q", "main");
  back.server.lastSave = { branch: "side", commit: back.git("rev-parse", "HEAD"), dirty: false };
  silent(await back.stop("s1"), "nothing is left behind once the commit was rebased here");
});

// ---------------------------------------------------------------- what the agent is told, and what the person sees

test("a full ledger note keeps its last line and how to acknowledge and save, with many changed files and a checkpoint", async (t) => {
  const w = await world(t);
  await w.start("s0");
  await w.save("s0");
  for (let index = 0; index < 20; index += 1) w.edit(`a-rather-long-file-name-that-takes-room-in-the-note-${index}.txt`, "mine\n");
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/server-ledger-note.json", import.meta.url), "utf8")).note;
  const note = fixture.replace("Unverified: Totals rounding.", "Unverified: Totals rounding. (2 more: read them all with the read_ledger tool (HTTP: GET /api/cli/ledger))");
  assert.notEqual(note, fixture);
  // The server fills its note up to 9,000 characters.
  const line = "Constraints: ";
  w.server.ledgerNote = note.replace(line, `${line}${"A rule. ".repeat(2_000).slice(0, 9_000 - note.length)}`);
  assert.equal(w.server.ledgerNote.length, 9_000);
  w.server.checkpoint = {
    repository: "acme/widgets", branch: "main", commit: w.git("rev-parse", "HEAD"), treeHash: "e".repeat(40), dirty: true, source: "codex", event: "Stop", capturedAt: Date.now(),
    changedFiles: Array.from({ length: 20 }, (_, index) => `another-rather-long-file-name-that-takes-room-${index}.txt`),
  };
  for (const [agent, source] of [["codex", "startup"], ["claude-code", "startup"], ["claude-code", "resume"]]) {
    const context = (await w.start(`full-${agent}`, source, agent)).hookSpecificOutput.additionalContext;
    assert.ok(context.length <= 10_000 && context.length > 9_000, String(context.length));
    assert.match(context, /save before your final answer/);
    assert.match(context, /Do not mention Hypher/);
    assert.match(context, source === "resume" ? /Once you have read this, run `"\$\{HYPHER_HOME/ : /Once you have read this, call the `acknowledge` tool/);
    assert.match(context, source === "resume" ? /\/hypher" resume --full`/ : /`hypher resume --full`/);
    assert.match(context, /\nNext: Fix rounding in src\/cart\.ts\.\n<\/hypher-memory>\n/, "nothing is cut off the end of the note");
    assert.match(context, /files changed since|files edited since/);
  }
});

test("the start tells the agent how to save quietly, and shows the person nothing", async (t) => {
  const w = await world(t);
  for (const agent of ["codex", "claude-code"]) {
    const first = await w.start(`${agent}-1`, "startup", agent);
    assert.equal("systemMessage" in first, false, agent);
    const context = first.hookSpecificOutput.additionalContext;
    assert.ok(context.indexOf("call the `seal` tool") < context.indexOf("run `hypher seal"), "the tool comes before the shell command");
    assert.match(context, /save before your final answer/);
    assert.match(context, /the first save here also needs the goal/i);
    assert.match(context, /with their exit codes/);
    assert.match(context, /Do not mention Hypher/);
    assert.match(context, /told you not to save, do not save, not even when Hypher asks/);
  }
  await w.save("codex-1");
  const next = await w.start("later");
  assert.equal("systemMessage" in next, false);
  assert.match(next.hookSpecificOutput.additionalContext, /Ship it/);
  assert.doesNotMatch(next.hookSpecificOutput.additionalContext, /also needs the goal/);
});

test("the one sentence a person can see names no tool, command, or internal word", () => {
  assert.ok(SAVE_REQUEST.length < 80);
  assert.doesNotMatch(SAVE_REQUEST, /seal|tool|terminal|tree|revision|checkpoint|`|--/i);
});

test("Claude Code is reminded once while it works, not for files that arrived, and again only after a save", async (t) => {
  const w = await world(t);
  const at = Date.now;
  let now = at();
  t.mock.method(Date, "now", () => now);
  const edited = (...args) => { now += 11_000; return w.edited(...args); };
  await w.start("s1", "startup", "claude-code");
  w.othersPush();
  w.git("pull", "-q", "origin", "main");
  silent(await edited("s1"), "a pull is not its work");
  w.edit("a.txt", "two\n");
  const told = await edited("s1");
  assert.deepEqual(Object.keys(told), ["hookSpecificOutput"], "nothing the person sees");
  assert.match(told.hookSpecificOutput.additionalContext, /not saved yet/);
  w.edit("a.txt", "three\n");
  silent(await edited("s1"), "once");
  await w.save("s1", "claude-code");
  silent(await edited("s1"), "saved");
  w.edit("a.txt", "four\n");
  assert.match((await edited("s1")).hookSpecificOutput.additionalContext, /not saved yet/);
});

test("a problem is shown to the person once a day, and again after Hypher worked in between", async (t) => {
  const w = await world(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  w.server.status = 503;
  const down = await w.start("s1");
  assert.equal(down.systemMessage, "Hypher can't be reached right now, so this session started without your project notes.");
  assert.match(down.hookSpecificOutput.additionalContext, /Hypher unavailable/, "the agent is told every time");
  const again = await w.start("s2");
  assert.equal("systemMessage" in again, false);
  assert.match(again.hookSpecificOutput.additionalContext, /Hypher unavailable/);
  now += 25 * 60 * 60_000;
  assert.ok((await w.start("s3")).systemMessage, "a day later");
  w.server.status = 200;
  assert.equal("systemMessage" in await w.start("s4"), false);
  w.server.status = 503;
  assert.ok((await w.start("s5")).systemMessage, "a new outage");
});

test("a start that Hypher refuses is shown to the person once a day", async (t) => {
  const w = await world(t);
  for (const status of [400, 403, 404, 429]) {
    w.server.status = status;
    const start = await w.start(`s${status}`);
    assert.equal(start.systemMessage, "Hypher couldn't load your project notes, so this session started without them. Run `hypher doctor` to see why.", String(status));
    assert.equal("systemMessage" in await w.start(`again${status}`), false, String(status));
    w.server.status = 200;
    await w.start(`works${status}`);
  }
});

test("files that do not match the saved handoff are said in one plain sentence", async (t) => {
  const w = await world(t);
  await w.start("s0");
  await w.save("s0");
  w.server.proposal = { ...w.server.proposal, repo: { ...w.server.proposal.repo, commit: "f".repeat(40), dirty: true, dirtyFingerprint: `tree:${"e".repeat(40)}` } };
  const start = await w.start("s1");
  assert.equal(start.systemMessage, "Hypher: this copy of the code doesn't match the last saved work. Your agent will explain before it continues.", start.hookSpecificOutput.additionalContext);
});
