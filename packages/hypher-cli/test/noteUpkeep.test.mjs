// Keeping a note true from the command line: retire a rule, keep a rule to one branch, and see that the
// pull request a note waits for has merged. The rules themselves are in hypher-web/shared/noteUpkeep.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "../src/cli.mjs";
import { LOCAL_TOOLS, handleMessage } from "../src/commands/mcp.mjs";
import { sealFromJson, sealFromTokens } from "../src/commands/seal.mjs";
import { saveLink } from "../src/config.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { mergedPulls } from "../src/mergedPulls.mjs";
import { resumeHere, sealHere } from "../src/session.mjs";
import { parseHandoffProposal } from "../vendor/structuredHandoff.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;
const OLD_RULE = "One small cleanup PR only";

/** A linked repository on main and a Hypher that keeps one handoff. With `ledger`, it serves a ledger note and lists `rules`. */
async function world(t, { ledger = false, rules = [], extra = {}, saved = {} } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-upkeep-"));
  const repo = path.join(root, "repo");
  mkdirSync(repo);
  mkdirSync(path.join(root, "home"));
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const commit = (message) => { git("commit", "-q", "--allow-empty", "-m", message); return git("rev-parse", "HEAD"); };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", "https://github.com/acme/checkout.git");
  const first = commit("Start");
  const store = {
    revision: 1,
    savedAt: Date.now(),
    proposal: {
      schemaVersion: 1, goal: "Clean up", constraints: [OLD_RULE], decisions: [{ decision: "Stripe only", reason: "One provider" }],
      completed: [], unverified: [], blockers: [], nextAction: "Nick reviews PR 92 and PR 254.",
      sources: [{ ref: "codex session", kind: "agent_report" }], repo: { repository: "acme/checkout", branch: "main", commit: first, dirty: false },
    },
  };
  const calls = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.method === "GET") {
        const kind = new URL(req.url, "http://x").searchParams.get("kind");
        calls.push({ name: "read", kind });
        return res.end(JSON.stringify({ ok: true, ledgerOn: ledger, checkpoint: null, items: { list: kind === "constraint" ? rules : [], next: null } }));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const { name, arguments: args } = body.params ?? {};
      calls.push({ name, args });
      const answer = (structuredContent) => res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { structuredContent, content: [] } }));
      if (name === "prepare_handoff") {
        return answer({
          ok: true, code: "prepared", ...store, sourceAgent: "codex", receiptId: "r1", checkpoint: null, ...extra,
          ...(ledger ? { ledgerNote: "<hypher-memory>\nHypher handoff\nTree: not checked here.\nConstraints: none recorded.\nNext: Go.\n</hypher-memory>" } : {}),
        });
      }
      if (name === "post_agent_event") {
        const parsed = parseHandoffProposal(args.proposal);
        if (!parsed.ok) return answer({ ok: false, code: "invalid", error: parsed.error });
        store.proposal = parsed.value;
        store.revision += 1;
        return answer({ ok: true, code: "saved", revision: store.revision, ...saved });
      }
      if (name === "record_ops") return answer({ ok: true, code: "recorded", revision: 2, results: [] });
      return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32000, message: "unknown" } }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const env = { HOME: path.join(root, "home"), PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: `http://127.0.0.1:${server.address().port}`, HYPHER_AGENT: "codex" };
  saveCredential(KEY, env);
  saveLink("acme/checkout", { projectId: "p1", projectName: "Checkout" }, env);
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  return { env, repo, git, commit, store, calls, first };
}

async function run(w, ...argv) {
  let out = "";
  const sink = { write: (text) => { out += text; return true; } };
  const code = await main(argv, { env: w.env, cwd: w.repo, stdout: sink, stderr: sink, isTTY: false });
  return { code, out };
}

test("hypher seal removes the wrong rule, says so, and the next resume no longer shows it (ledger off)", async (t) => {
  const w = await world(t);
  await run(w, "resume");
  const sealed = await run(w, "seal", "--next", "Build it", "--retire-constraint", "cleanup", "--why", "That job ended", "--constraint", "Ask before spending");
  assert.equal(sealed.code, 0, sealed.out);
  assert.match(sealed.out, new RegExp(`Retired: "${OLD_RULE}"`));
  assert.deepEqual(w.store.proposal.constraints, ["Ask before spending"]);
  assert.match(w.calls.find((call) => call.name === "post_agent_event").args.body, /That job ended/);
  assert.doesNotMatch((await run(w, "resume")).out, new RegExp(OLD_RULE));
});

test("a rule for one branch is left out of the note on main once main has saved (ledger off)", async (t) => {
  const w = await world(t);
  w.git("switch", "-q", "-c", "codex/invites");
  await run(w, "resume");
  assert.equal((await run(w, "seal", "--next", "Test", "--branch-rule", "No production access")).code, 0);
  w.git("switch", "-q", "main");
  await run(w, "resume");
  assert.equal((await run(w, "seal", "--next", "Compare", "--goal", "Compare tools")).code, 0);
  const onMain = (await run(w, "resume")).out;
  assert.doesNotMatch(onMain, /No production access/);
  assert.match(onMain, /1 rule for another branch is not shown/);
  w.git("switch", "-q", "codex/invites");
  assert.match((await run(w, "resume")).out, /Only on branch codex\/invites: No production access/);
});

test("a ledger retirement by ID cannot silently remove a rule explicitly kept in the same save", async (t) => {
  const w = await world(t, { ledger: true, rules: [{ id: "c-4", text: OLD_RULE }] });
  await resumeHere({ env: w.env, cwd: w.repo, destination: "codex" });
  const seal = { nextAction: "Next", retireConstraints: [{ constraint: "c-4", why: "Done" }], constraints: [OLD_RULE] };
  const result = await sealHere({ env: w.env, cwd: w.repo, seal, agent: "codex" });
  assert.equal(result.ok, false);
  assert.match(result.message, /retire and keep/);
  assert.deepEqual(w.calls.filter((call) => call.name === "read" && call.kind).map((call) => call.kind), ["constraint"]);
  assert.equal(w.calls.some((call) => call.name === "record_ops"), false);
});

test("with the ledger on, a rule named by its words is looked up once and retired by its ID", async (t) => {
  const w = await world(t, { ledger: true, rules: [{ id: "c-4", text: OLD_RULE }] });
  await resumeHere({ env: w.env, cwd: w.repo, destination: "codex" });
  const seal = { nextAction: "Build it", retireConstraints: [{ constraint: "cleanup", why: "Ended" }], branchRules: ["No production access"] };
  const result = await sealHere({ env: w.env, cwd: w.repo, seal, agent: "codex" });
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(w.calls.filter((call) => call.name === "read" && call.kind).map((call) => call.kind), ["constraint"]);
  const { ops } = w.calls.find((call) => call.name === "record_ops").args;
  assert.deepEqual(ops.slice(0, 2), [
    { type: "constraint.retire", id: "c-4", reason: "Ended" },
    { type: "constraint.add", text: "Only on branch main: No production access" },
  ]);
});

for (const ledger of [false, true]) {
  test(`resume says which pull request the note waits for has merged (ledger ${ledger ? "on" : "off"})`, async (t) => {
    const w = await world(t, { ledger });
    assert.doesNotMatch((await run(w, "resume")).out, /Merged since/);
    w.commit("Merge pull request #254 from acme/proof-first");
    assert.match((await run(w, "resume")).out, /Merged since this note: PR 254\. /);
  });
}

test("mergedPulls reads merge and squash commits after the note, on this checkout or the fetched default branch", async (t) => {
  const w = await world(t);
  const at = (words, commit = w.first) => mergedPulls(w.repo, { goal: "", blockers: [], unverified: [], nextAction: words, repo: { repository: "acme/checkout", commit } });
  w.commit("Merge pull request #7 from acme/a");
  const second = w.commit("Fix totals (#8)");
  w.commit("Mention #9 without merging it");
  assert.deepEqual(at("Review PRs 7, 8 and 9"), [7, 8]);
  assert.deepEqual(at("See https://github.com/acme/checkout/pull/8"), [8]);
  assert.deepEqual(at("Wait for #7"), [7]);
  assert.deepEqual(at("Wait for Acme/Checkout#7"), [7]);
  assert.deepEqual(at("Wait for acme/other#7"), []);
  assert.deepEqual(at("Wait for https://github.com/acme/other/pull/7 and #8"), [8]);
  assert.deepEqual(at("Do 7 things in 8 days"), []);
  assert.deepEqual(at("Review PR 7", second), [], "merged before the note was saved");
  assert.deepEqual(at("Review PR 7", "unobserved"), []);
  assert.deepEqual(at("Review PR 7", "f".repeat(40)), [], "the note's commit is not in this clone");
  w.git("switch", "-q", "-c", "work", w.first);
  assert.deepEqual(at("Review PR 7"), []);
  w.git("update-ref", "refs/remotes/origin/main", "main");
  w.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  assert.deepEqual(at("Review PR 7"), [7], "fetched, though this checkout is behind");
});

test("resume shows the approved decisions the list has no room for", async (t) => {
  const w = await world(t, { extra: { unshownDecisions: ["Proof comes first"] } });
  assert.match((await run(w, "resume")).out, /Also approved.*Proof comes first/);
});

test("--why explains the decision or the retired rule before it; JSON and the bridge take the same fields", async (t) => {
  const tokens = (...pairs) => pairs.map(([name, value]) => ({ kind: "option", name, value }));
  const { seal } = sealFromTokens(tokens(["decision", "A"], ["why", "a"], ["retire-constraint", "C1"], ["why", "c"], ["decision", "B"], ["why", "b"], ["replaces", "D1"]));
  assert.deepEqual(seal.decisions, [{ decision: "A", why: "a" }, { decision: "B", why: "b", replaces: "D1" }]);
  assert.deepEqual(seal.retireConstraints, [{ constraint: "C1", why: "c" }]);
  assert.match(sealFromTokens(tokens(["why", "a"])).error, /must follow/);
  assert.match(sealFromTokens(tokens(["retire-constraint", "C1"], ["replaces", "D1"])).error, /--replaces must follow a --decision/);
  assert.deepEqual(sealFromJson({ nextAction: "n", branchRules: ["x"], retireConstraints: [{ constraint: "C1", why: "c" }] }).seal.retireConstraints, [{ constraint: "C1", why: "c" }]);

  const w = await world(t);
  const session = { env: w.env, cwd: w.repo, agent: () => "codex" };
  const call = (name, args) => handleMessage({ apiKey: KEY }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, session);
  await call("resume", {});
  const answer = await call("seal", { nextAction: "Build it", retireConstraints: [{ constraint: OLD_RULE, why: "Ended" }], branchRules: ["Stay offline"] });
  assert.notEqual(answer.result.isError, true, answer.result.content[0].text);
  assert.deepEqual(w.store.proposal.constraints, ["Only on branch main: Stay offline"]);
  const { properties } = LOCAL_TOOLS.find((tool) => tool.name === "seal").inputSchema;
  assert.ok(properties.branchRules && properties.retireConstraints);
});

test("a first save keeps an older server’s approval link conditional and a real question explicit", async (t) => {
  const ask = ["Approve d-1? https://www.hypher.app/approve/p1/d-1 shows the exact words with one button.", "Which rule stands?"];
  const w = await world(t, { saved: { ask } });
  await run(w, "resume");
  const { out } = await run(w, "seal", "--next", "Release it");
  assert.ok(out.includes("Share this link only if the user made the choice in chat or needs to decide. " + ask[0]));
  assert.doesNotMatch(out, /Ask the user: Approve/);
  assert.match(out, /Ask the user: Which rule stands\?/);
});
