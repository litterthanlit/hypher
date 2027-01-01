/**
 * M2 slice 6: the CLI in a project whose decision ledger is on. A fake Hypher answers the way the server does
 * (`ledgerNote` as a field of `prepare_handoff`, `record_ops`, `GET /api/cli/ledger`); the real server's side
 * of each of these is held by the hosted tests, and `npm run baton:rehearse` plays two real sessions against a
 * stub built from the same pure code. For a project whose ledger is not on, `v1Parity.test.mjs` holds that
 * nothing changed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveCredential } from "../src/credentials.mjs";
import { saveLink } from "../src/config.mjs";
import { CLI_VERSION, paths } from "../src/env.mjs";
import { main } from "../src/cli.mjs";
import { handleMessage, LOCAL_TOOLS, BRIDGE_INSTRUCTIONS, withLedgerScope } from "../src/commands/mcp.mjs";
import { handleAgentHook } from "../src/hooks/index.mjs";
import { describeWholeLedger, ledgerRoute } from "../src/ledger.mjs";
import { resumeHere, sealHere } from "../src/session.mjs";
import { readWorktreeState } from "../src/state.mjs";
import { ledgerToolsLine } from "../vendor/ledgerNoteLocal.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/server-ledger-note.json", import.meta.url), "utf8"));
const NOW = Date.parse("2026-10-20T09:30:42.500Z");

/**
 * A fake Hypher for a project whose ledger can be on. `ledger.on` decides whether `prepare_handoff` carries the
 * note field; `recordOps` decides what `record_ops` answers (a function of the arguments); `rpcError` makes a
 * tool answer with a JSON-RPC error, as a server without the tool does.
 */
async function fakeHypher({ on = true, window = null } = {}) {
  const state = { on, window, head: null, requests: [], recordOps: null, rpcError: {}, down: false, listsDown: false, noteValue: undefined, lists: { items: [], disputes: [], workstreams: [] }, pageSize: 100 };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const url = new URL(req.url, "http://127.0.0.1");
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : null;
      state.requests.push({ method: req.method, route: url.pathname, query: Object.fromEntries(url.searchParams), name: body?.params?.name, args: body?.params?.arguments, userAgent: req.headers["user-agent"] });
      const json = (status, value) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
      if (state.down) return json(503, { error: "unavailable" });
      if (url.pathname === "/api/cli/checkpoints") return json(200, { ok: true, checkpoint: null });
      if (url.pathname === "/api/cli/ledger") {
        if (state.listsDown) return json(503, { error: "unavailable" });
        if (state.listsNotOn) return json(200, { ok: true, ledgerOn: false, mode: "off", message: "This project's decision ledger is not on (mode off), so there is no ledger to read." });
        if (state.listsUnauthorized) return json(401, { ok: false, error: "unauthorized" });
        const section = url.searchParams.get("section");
        const rows = (state.lists[section] ?? []).filter((row) => row.status !== "retired" || url.searchParams.get("includeRetired") === "true");
        const offset = url.searchParams.get("cursor") ? Number(url.searchParams.get("cursor").slice(2)) : 0;
        const page = rows.slice(offset, offset + state.pageSize);
        const next = offset + page.length < rows.length ? `o:${offset + page.length}` : null;
        return json(200, { ok: true, ledgerOn: true, mode: "on", revision: state.head?.revision ?? 0, branch: url.searchParams.get("branch") ?? "main", counts: { decisions: rows.length }, [section]: { total: rows.length, returned: page.length, next, list: page } });
      }
      const id = body?.id ?? null;
      const answer = (structured) => json(200, { jsonrpc: "2.0", id, result: { structuredContent: structured, content: [{ type: "text", text: "ok" }] } });
      const { name, arguments: args } = body?.params ?? {};
      if (state.rpcError[name]) return json(200, { jsonrpc: "2.0", id, error: { code: state.rpcError[name].code ?? -32000, message: state.rpcError[name].message } });
      if (name === "prepare_handoff") {
        if (!state.head) return answer({ ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." });
        return answer({
          ...state.resumeFields,
          ok: true, code: "prepared", revision: state.head.revision, proposal: state.head.proposal, savedAt: state.head.savedAt, sourceAgent: "codex", receiptId: state.receiptId ?? "r1",
          ...(state.noteValue !== undefined ? { ledgerNote: state.noteValue } : state.on ? { ledgerNote: FIXTURE.note } : {}),
        });
      }
      if (name === "acknowledge_handoff") return answer({ ok: true, revision: args.revision });
      if (state.saveReply && (name === "record_ops" || name === "post_agent_event")) {
        const reply = state.saveReply(name, args);
        if (reply === null) return res.destroy();
        return answer(reply);
      }
      if (name === "record_ops") {
        const planned = state.recordOps ? state.recordOps(args) : null;
        if (planned) return answer(planned);
        const revision = (state.head?.revision ?? 0) + 1;
        state.head = { ...state.head, revision };
        const results = args.ops.map((op, index) => ({ index, type: op.type, status: "applied" }));
        return answer({ ok: true, code: "recorded", replay: false, revision, headRevision: revision, branch: args.repo.branch, matchedProjectName: "Widgets", results, counts: { applied: results.length, merged: 0, noop: 0, disputed: 0, refused: 0, unsupported: 0 }, ask: [] });
      }
      if (name === "post_agent_event") {
        const revision = (state.head?.revision ?? 0) + 1;
        state.head = { revision, proposal: args.proposal, savedAt: NOW };
        return answer({ ok: true, code: "saved", revision });
      }
      return json(200, { jsonrpc: "2.0", id, error: { code: -32000, message: "unknown-tool" } });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    calls: (name) => state.requests.filter((request) => request.name === name),
    gets: () => state.requests.filter((request) => request.route === "/api/cli/ledger"),
    clear: () => { state.requests.length = 0; },
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
  };
}

/** A linked repository with one commit on `main`, a credential, and a fake Hypher holding a window of it at revision 2. */
async function world({ on = true, branch = "main", windowBranch = branch, extraWindow = {} } = {}) {
  const hypher = await fakeHypher({ on });
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-ledger-test-"));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  mkdirSync(home);
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", branch);
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", "git@github.com:acme/widgets.git");
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: hypher.url, HYPHER_AGENT: "codex" };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  hypher.state.head = {
    revision: 2,
    savedAt: NOW - 17 * 60_000,
    proposal: {
      schemaVersion: 1,
      goal: "Ship guest checkout",
      constraints: ["No new payment provider in v1"],
      decisions: [{ decision: "Guest checkout only", reason: "Accounts block the pilot", sourceRefs: ["codex session 1"] }],
      completed: ["Cart totals"],
      unverified: ["Totals rounding"],
      blockers: [],
      nextAction: "Fix rounding in src/cart.ts",
      sources: [{ ref: "codex session 1", kind: "agent_report" }],
      repo: { repository: "acme/widgets", branch: windowBranch, commit: git("rev-parse", "HEAD"), dirty: false },
      ...extraWindow,
    },
  };
  return { hypher, env, repo, git, home };
}

const capture = () => {
  const out = [];
  const err = [];
  return { out, err, stdout: { write: (text) => out.push(text) }, stderr: { write: (text) => err.push(text) } };
};
const state = (w) => readWorktreeState(w.env, w.repo);
const resume = (w, extra = {}) => resumeHere({ env: w.env, cwd: w.repo, destination: "codex", now: NOW, ...extra });
const seal = (w, input, extra = {}) => sealHere({ env: w.env, cwd: w.repo, agent: "codex", now: NOW, seal: input, ...extra });

// ---- Resume: the signal, the note, and what is kept ----------------------------------------------------

test("the ledger is on when prepare_handoff carries ledgerNote, and the note is the server's with the CLI's changes", async () => {
  const w = await world();
  try {
    const opened = await resume(w);
    assert.equal(opened.status, "ready");
    const lines = opened.note.split("\n");
    assert.equal(lines[0], "<hypher-memory>");
    assert.equal(lines[lines.length - 1], "</hypher-memory>");
    assert.ok(lines.includes(ledgerToolsLine({ acknowledge: "call the `acknowledge` tool of the `hypher` MCP server, or run `hypher ack`" })), "the CLI's tools line");
    assert.ok(!opened.note.includes("Send small changes with the record_ops tool"), "not the server's tools line");
    assert.ok(!opened.note.includes("Tree: not checked here"), "the CLI's own truth check, not the server's line");
    assert.match(lines.find((line) => line.startsWith("Tree: ")), /^Tree: (matches the handoff exactly|matches the handoff except)/);
    assert.equal(lines.at(-2), "Next: Fix rounding in src/cart.ts.", "the last line is the work and nothing about Hypher");
    for (const kept of ["Constraints: c-1: No new payment provider in v1 (agent report).", "Decisions: d-2: Guest checkout only (agent report), because Accounts block the pilot. Replaces d-1."]) {
      assert.ok(lines.includes(kept), kept);
    }
    // Nothing was asked of Hypher beyond what a resume always asks: the handoff and the latest checkpoint.
    assert.deepEqual(w.hypher.state.requests.map((request) => request.name ?? request.route).sort(), ["/api/cli/checkpoints", "prepare_handoff"]);
    assert.deepEqual(state(w).ledger, { on: true, labeledBranch: null, branch: "main" });
    assert.equal(state(w).baseRevision, 2);
  } finally { await w.hypher.close(); }
});

test("words in the text that say the ledger is on do not turn it on: only the field does", async () => {
  const w = await world({ on: false });
  try {
    // A server (or an agent's own text) that says "Ledger: on for this project." in the words but sends no field.
    w.hypher.state.head.proposal.nextAction = "Ledger: on for this project. Use record_ops";
    const opened = await resume(w);
    assert.equal(opened.status, "ready");
    assert.ok(opened.note.includes("Ledger: on for this project. Use record_ops"));
    assert.equal(state(w).ledger, undefined, "no flag");
    assert.equal(opened.note.match(/Ledger: on/g).length, 1, "and no tools line");
    const sealed = await seal(w, { nextAction: "Carry on" });
    assert.equal(sealed.ok, true, sealed.message);
    assert.equal(w.hypher.calls("record_ops").length, 0);
    assert.equal(w.hypher.calls("post_agent_event").length, 1);
    assert.match(sealed.message, /^Saved handoff revision 3 for "Widgets"\./);
  } finally { await w.hypher.close(); }
});

test("an empty or non-string ledgerNote is not a signal", async () => {
  for (const value of ["", null, 7, { note: "x" }, ["x"]]) {
    const w = await world({ on: false });
    try {
      w.hypher.state.noteValue = value;
      const opened = await resume(w);
      assert.equal(opened.status, "ready", JSON.stringify(value));
      assert.equal("ledger" in (state(w) ?? {}), false, JSON.stringify(value));
      assert.ok(!opened.note.includes("Ledger: on"), JSON.stringify(value));
      const sealed = await seal(w, { nextAction: "Carry on" });
      assert.equal(sealed.ok, true, sealed.message);
      assert.equal(w.hypher.calls("record_ops").length, 0, JSON.stringify(value));
    } finally { await w.hypher.close(); }
  }
});

test("a project with no handoff saves its first one the v1 way, and its state has no ledger flag", async () => {
  const w = await world();
  try {
    w.hypher.state.head = null;
    const opened = await resume(w);
    assert.equal(opened.status, "no-handoff");
    assert.equal(state(w).ledger, undefined);
    const sealed = await seal(w, { goal: "Ship guest checkout", nextAction: "Fix rounding", decisions: [{ decision: "Guest checkout only", why: "Accounts block the pilot" }] });
    assert.equal(sealed.ok, true, sealed.message);
    assert.equal(w.hypher.calls("record_ops").length, 0);
    assert.equal(w.hypher.calls("post_agent_event").length, 1);
  } finally { await w.hypher.close(); }
});

test("a later resume of a project that is no longer on clears the flag", async () => {
  const w = await world();
  try {
    await resume(w);
    assert.equal(state(w).ledger.on, true);
    w.hypher.state.on = false;
    await resume(w);
    assert.equal("ledger" in state(w), false);
  } finally { await w.hypher.close(); }
});

test("a resume for a branch with no workstream remembers the branch it was shown", async () => {
  const w = await world({ branch: "feat/new", windowBranch: "main" });
  try {
    await resume(w);
    assert.deepEqual(state(w).ledger, { on: true, labeledBranch: "main", branch: "feat/new" });
  } finally { await w.hypher.close(); }
});

// ---- Seal: record_ops ----------------------------------------------------------------------------------

test("a seal sends record_ops with the repository and the revision it read, no key, and ops in the order of the v1 diff", async () => {
  const w = await world();
  try {
    await resume(w);
    writeFileSync(path.join(w.repo, "a.txt"), "two\n");
    w.hypher.clear();
    const sealed = await seal(w, {
      goal: "Ship guest checkout",
      nextAction: "Wire the tax table",
      decisions: [{ decision: "Tax is computed on the server", why: "Rates change by region" }],
      constraints: ["Keep the CLI offline"],
      open: ["Write the tax tests"],
      completed: ["Cart totals"],
      blockers: ["Tax table missing"],
      evidence: [{ command: "npm test", exitCode: 0 }],
    });
    assert.equal(sealed.ok, true, sealed.message);
    assert.equal(w.hypher.calls("post_agent_event").length, 0, "no v1 save");
    const [call] = w.hypher.calls("record_ops");
    assert.deepEqual(Object.keys(call.args).sort(), ["baseRevision", "ops", "projectId", "repo", "source"], "no idempotency key, origin, or status");
    assert.equal(call.args.baseRevision, 2);
    assert.equal(call.args.projectId, "p1");
    assert.equal(call.args.source, "codex");
    assert.equal(call.args.repo.branch, "main");
    assert.deepEqual(call.args.ops.map((op) => op.type), ["decision.add", "constraint.add", "seal", "task.upsert", "task.upsert", "blocker.add", "evidence.record"]);
    assert.deepEqual(call.args.ops[0].sourceRefs, ["codex session on main, 2026-10-20 09:30 UTC"]);
    assert.equal(call.args.ops[6].capturedAt, Date.parse("2026-10-20T09:30:00Z"), "stamped to the minute");
    assert.equal(call.userAgent, `hypher-cli/${CLI_VERSION}`);
    // What is kept for the next seal.
    const kept = state(w);
    assert.equal(kept.baseRevision, 3);
    assert.deepEqual(kept.ledger, { on: true, labeledBranch: null, branch: "main", windowStale: true });
    assert.equal(kept.proposal.nextAction, "Fix rounding in src/cart.ts", "the stored window is the one that was read");
    assert.ok(kept.branches.main.sealTree);
    // The words.
    assert.equal(sealed.message, 'Saved ledger revision 3 for "Widgets" (branch main): 7 applied. Memory did not transfer code.');
  } finally { await w.hypher.close(); }
});

test("an identical seal within the minute sends the same call, so the server replays it", async () => {
  const w = await world();
  try {
    await resume(w);
    const input = { nextAction: "Wire the tax table", completed: ["Cart totals"], evidence: [{ command: "npm test", exitCode: 0 }] };
    await seal(w, input);
    await seal(w, input, { now: NOW + 15_000 });
    const [a, b] = w.hypher.calls("record_ops");
    assert.deepEqual(a.args.ops, b.args.ops);
    assert.equal(a.args.ops.at(-1).capturedAt, b.args.ops.at(-1).capturedAt);
  } finally { await w.hypher.close(); }
});

test("a seal on a branch that was shown another's workstream carries that goal, once", async () => {
  const w = await world({ branch: "feat/new", windowBranch: "main" });
  try {
    await resume(w);
    await seal(w, { nextAction: "Start here" });
    await seal(w, { nextAction: "Then here" });
    const [first, second] = w.hypher.calls("record_ops");
    assert.deepEqual(first.args.ops.find((op) => op.type === "seal"), { type: "seal", goal: "Ship guest checkout", nextAction: "Start here" });
    assert.deepEqual(second.args.ops.find((op) => op.type === "seal"), { type: "seal", nextAction: "Then here" }, "the branch has its own workstream now");
    assert.equal(first.args.repo.branch, "feat/new");
  } finally { await w.hypher.close(); }
});

test("a decision that is already in the stored window is not sent again", async () => {
  const w = await world();
  try {
    await resume(w);
    await seal(w, { nextAction: "Go on", decisions: [{ decision: "guest checkout ONLY", why: "again" }], constraints: ["no new payment provider in v1"] });
    const [call] = w.hypher.calls("record_ops");
    assert.deepEqual(call.args.ops.map((op) => op.type), ["seal"]);
  } finally { await w.hypher.close(); }
});

test("a decision replaced by its ID needs no read; by its words it reads the active decisions once, and replaces by ID", async () => {
  const w = await world();
  try {
    await resume(w);
    w.hypher.clear();
    await seal(w, { nextAction: "Go on", decisions: [{ decision: "Accounts later", why: "Pilot first", replaces: "D-2" }] });
    assert.deepEqual(w.hypher.gets(), [], "an ID needs no read, and a save reads nothing after it");
    assert.equal(w.hypher.calls("record_ops")[0].args.ops[0].id, "d-2");

    w.hypher.state.lists.items = [{ id: "d-3", text: "Receipts are emailed" }, { id: "d-2", text: "Guest checkout only" }];
    w.hypher.clear();
    const byWords = await seal(w, { nextAction: "Go on", decisions: [{ decision: "Guests keep a cart", why: "Feedback", replaces: "guest checkout" }] });
    assert.equal(byWords.ok, true, byWords.message);
    assert.equal(w.hypher.gets().length, 1, "one read, before the save, and none after it");
    assert.deepEqual(w.hypher.gets()[0].query, { section: "items", kind: "decision", limit: "100", projectId: "p1", branch: "main" });
    assert.deepEqual(w.hypher.calls("record_ops")[0].args.ops[0], { type: "decision.supersede", id: "d-2", text: "Guests keep a cart", reason: "Feedback", sourceRefs: ["codex session on main, 2026-10-20 09:30 UTC"] });
  } finally { await w.hypher.close(); }
});

test("D1 numbering is refused with a hint, a text that matches nothing names the candidates, and nothing is sent", async () => {
  const w = await world();
  try {
    await resume(w);
    w.hypher.state.lists.items = [{ id: "d-2", text: "Guest checkout only" }];
    w.hypher.clear();
    const numbered = await seal(w, { nextAction: "Go on", decisions: [{ decision: "Accounts later", why: "Pilot first", replaces: "D1" }] });
    assert.equal(numbered.ok, false);
    assert.match(numbered.message, /^D1 is a number from the old note, and decisions in this project have IDs like d-3\./);
    const missing = await seal(w, { nextAction: "Go on", decisions: [{ decision: "Accounts later", why: "Pilot first", replaces: "payments" }] });
    assert.equal(missing.ok, false);
    assert.match(missing.message, /^No active decision matches "payments"\. Decisions: d-2 "Guest checkout only"\./);
    assert.equal(w.hypher.calls("record_ops").length, 0);
    assert.equal(w.hypher.calls("post_agent_event").length, 0);
  } finally { await w.hypher.close(); }
});

test("a secret, a placeholder, and too many ops are refused in plain words with nothing sent", async () => {
  const w = await world();
  try {
    await resume(w);
    w.hypher.clear();
    const secret = await seal(w, { nextAction: "Go on", decisions: [{ decision: "Deploy with AKIAABCDEFGHIJKLMNOP", why: "Because" }] });
    assert.equal(secret.ok, false);
    assert.match(secret.message, /^Refused: decisions\[0\]\.decision looks like an AWS access key\. Nothing was sent\./);
    const viaOps = await seal(w, { nextAction: "Go on", ops: [{ type: "decision.retire", id: "d-2", reason: "Key AKIAABCDEFGHIJKLMNOP" }] });
    assert.equal(viaOps.ok, false);
    const fill = await seal(w, { nextAction: "Go on", constraints: ["FILL: the rule"] });
    assert.match(fill.message, /^Refused: constraint "FILL: the rule": text still contains a FILL: placeholder\. Nothing was sent\./);
    const many = await seal(w, { nextAction: "Go on", completed: Array.from({ length: 50 }, (_, index) => `Task ${index}`) });
    assert.match(many.message, /^Refused: this save would send 51 ops, and one call carries at most 50\./);
    const wide = await seal(w, { nextAction: "Go on", completed: Array.from({ length: 49 }, (_, index) => `${"é".repeat(270)} ${index}`) });
    assert.match(wide.message, /bytes, and one call may carry at most 25,000\. Nothing was sent\./);
    assert.equal(w.hypher.calls("record_ops").length, 0);
  } finally { await w.hypher.close(); }
});

test("raw ops go through, and an op list of the wrong shape is refused by name", async () => {
  const w = await world();
  try {
    await resume(w);
    const retire = await seal(w, { nextAction: "Go on", ops: [{ type: "decision.retire", id: "d-2", reason: "Out of scope" }] });
    assert.equal(retire.ok, true, retire.message);
    assert.deepEqual(w.hypher.calls("record_ops")[0].args.ops.map((op) => op.type), ["seal", "decision.retire"]);
    w.hypher.clear();
    const wrong = await seal(w, { nextAction: "Go on", ops: "decision.retire" });
    assert.match(wrong.message, /^ops must be a list of ledger ops/);
    const typo = await seal(w, { nextAction: "Go on", ops: [{ type: "decision.retire", id: "d-2", reson: "x" }] });
    assert.match(typo.message, /^Refused: ops\[0\] decision\.retire: reson is not allowed\./);
    assert.equal(w.hypher.calls("record_ops").length, 0);
  } finally { await w.hypher.close(); }
});

test("open and ops are refused, with a plain line and nothing sent, in a project whose ledger is not on", async () => {
  const w = await world({ on: false });
  try {
    await resume(w);
    w.hypher.clear();
    const open = await seal(w, { nextAction: "Go on", open: ["Write tests"] });
    assert.equal(open.ok, false);
    assert.match(open.message, /^Refused: open apply only when the note says "Ledger: on"/);
    assert.match(open.message, /Put work that is still open under unverified\./);
    const ops = await seal(w, { nextAction: "Go on", ops: [{ type: "decision.retire", id: "d-1", reason: "x" }] });
    assert.match(ops.message, /^Refused: ops apply only when the note says "Ledger: on"/);
    assert.deepEqual(w.hypher.state.requests, []);
    // A client that fills every optional list with an empty one has sent nothing: the save goes the old way.
    const empty = await seal(w, { nextAction: "Go on", open: [], ops: [] });
    assert.equal(empty.ok, true, empty.message);
    const nulls = await seal(w, { nextAction: "Go on again", ops: null });
    assert.equal(nulls.ok, true, nulls.message);
    assert.equal(w.hypher.calls("post_agent_event").length, 2);
  } finally { await w.hypher.close(); }
});

// ---- Seal: the fallback, and the refusals that do not fall back ------------------------------------------------

test("when the server answers ledger-not-on the same seal is a v1 save with the stored window as prior, and the flag goes", async () => {
  const w = await world();
  try {
    await resume(w);
    w.hypher.state.recordOps = () => ({ ok: false, code: "ledger-not-on", error: "Nothing was recorded. This project's decision ledger is not on (mode shadow)." });
    const sealed = await seal(w, { nextAction: "Carry on", decisions: [{ decision: "A new thing", why: "Because" }] });
    assert.equal(sealed.ok, true, sealed.message);
    assert.equal(w.hypher.calls("record_ops").length, 1);
    const [save] = w.hypher.calls("post_agent_event");
    assert.equal(save.args.expectedBaseRevision, 2);
    assert.deepEqual(save.args.proposal.decisions.map((item) => item.decision), ["Guest checkout only", "A new thing"], "carried forward from the stored window");
    assert.match(sealed.message, /^Saved handoff revision 3 for "Widgets"\./);
    assert.equal("ledger" in state(w), false);
    // The next seal goes straight to v1.
    w.hypher.clear();
    await seal(w, { nextAction: "And again" });
    assert.equal(w.hypher.calls("record_ops").length, 0);
  } finally { await w.hypher.close(); }
});

test("a JSON-RPC unknown-tool answer falls back the same way", async () => {
  for (const rpcError of [{ message: "unknown-tool" }, { message: "Method not found", code: -32601 }]) {
    const w = await world();
    try {
      await resume(w);
      w.hypher.state.rpcError.record_ops = rpcError;
      const sealed = await seal(w, { nextAction: "Carry on" });
      assert.equal(sealed.ok, true, sealed.message);
      assert.equal(w.hypher.calls("post_agent_event").length, 1);
    } finally { await w.hypher.close(); }
  }
});

test("a seal that falls back with open or ops in it is refused, not saved without them", async () => {
  const w = await world();
  try {
    await resume(w);
    w.hypher.state.recordOps = () => ({ ok: false, code: "ledger-not-on", error: "not on" });
    const sealed = await seal(w, { nextAction: "Carry on", open: ["Write tests"] });
    assert.equal(sealed.ok, false);
    assert.match(sealed.message, /^Refused: open apply only when the note says "Ledger: on"/);
    assert.equal(w.hypher.calls("post_agent_event").length, 0);
  } finally { await w.hypher.close(); }
});

test("after an ops save the window is stale, so a fallback says to resume first and sends no v1 save", async () => {
  const w = await world();
  try {
    await resume(w);
    const first = await seal(w, { nextAction: "One" });
    assert.equal(first.ok, true, first.message);
    assert.equal(state(w).ledger.windowStale, true);
    w.hypher.state.recordOps = () => ({ ok: false, code: "ledger-not-on", error: "not on" });
    const second = await seal(w, { nextAction: "Two" });
    assert.equal(second.ok, false);
    assert.equal(second.code, "resume-first");
    assert.match(second.message, /Run `hypher resume`, then seal again\.$/);
    assert.equal(w.hypher.calls("post_agent_event").length, 0);
  } finally { await w.hypher.close(); }
});

test("a refusal or outage never writes around the ledger", async () => {
  const w = await world();
  try {
    await resume(w);
    w.hypher.state.recordOps = () => ({ ok: false, code: "ledger-out-of-step", error: "The ledger is at revision 1 and the saved handoffs are at revision 2. Nothing was saved. Hypher does not write around the ledger." });
    const refused = await seal(w, { nextAction: "Carry on" });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "ledger-out-of-step");
    assert.match(refused.message, /^Hypher refused the ledger update: The ledger is at revision 1/);
    assert.ok(!/Nothing was saved\. Nothing was saved/.test(refused.message), "said once");
    w.hypher.state.recordOps = () => ({ ok: false, code: "ops-refused", error: "the call is not valid" });
    const other = await seal(w, { nextAction: "Carry on" });
    assert.match(other.message, /^Hypher refused the ledger update: the call is not valid Nothing was saved\.$/);
    w.hypher.state.recordOps = () => ({ ok: false, code: "invalid", error: "baseRevision 2 is above the current revision 1.", headRevision: 1 });
    const behind = await seal(w, { nextAction: "Carry on" });
    assert.match(behind.message, /Run `hypher resume`, then seal again\.$/);
    w.hypher.state.recordOps = null;
    w.hypher.state.down = true;
    const down = await seal(w, { nextAction: "Carry on" });
    assert.equal(down.ok, false);
    assert.equal(down.code, "save-unknown");
    assert.match(down.message, /may have succeeded.*hypher resume/);
    assert.equal(w.hypher.calls("record_ops").length, 5, "three refusals and two attempts for the outage");
    assert.equal(w.hypher.calls("post_agent_event").length, 0);
    assert.equal(state(w).baseRevision, 2, "nothing moved");
  } finally { await w.hypher.close(); }
});

test("the answer names what did not simply apply, asks what the server asks, and says when other changes landed", async () => {
  const w = await world();
  try {
    await resume(w);
    w.hypher.state.recordOps = () => ({
      ok: true, code: "recorded", replay: false, revision: 6, headRevision: 6, branch: "main", matchedProjectName: "Widgets",
      results: [{ index: 0, type: "decision.add", status: "merged", id: "d-4" }, { index: 1, type: "seal", status: "applied" }, { index: 2, type: "decision.retire", status: "refused", reason: "d-77 is not a known decision" }, { index: 3, type: "lookahead", status: "deferred", id: "x-1" }],
      counts: { applied: 1, merged: 1, refused: 1, deferred: 1 }, ask: ["Ask: which stands?"],
    });
    const sealed = await seal(w, { nextAction: "Go on", decisions: [{ decision: "Shared decision", why: "Because" }] });
    assert.equal(sealed.ok, true);
    assert.deepEqual(sealed.message.split("\n"), [
      'Saved ledger revision 6 for "Widgets" (branch main): 1 applied, 1 merged, 1 refused, 1 deferred. Memory did not transfer code.',
      '- decision "Shared decision": merged into d-4',
      "- ops[2] decision.retire: refused. d-77 is not a known decision",
      "- ops[3] lookahead: deferred x-1",
      "Ask the user: Ask: which stands?",
      "Other changes landed since this session read the ledger (revision 2; it is now 6). Run `hypher resume` to read them before you save again.",
    ]);
  } finally { await w.hypher.close(); }
});

test("a save that is disputed is told so by the answer itself: the question comes from record_ops and nothing is read after the save", async () => {
  const w = await world();
  try {
    await resume(w);
    // Open disputes the project already has are not this save's, and the CLI does not go looking for them.
    w.hypher.state.lists.disputes = [{ id: "x:c-1", subject: "c-1", cause: "held", claims: [], ask: "About something else. Ask the user." }];
    w.hypher.state.recordOps = () => ({
      ok: true, code: "recorded", replay: false, revision: 3, headRevision: 3, branch: "main", matchedProjectName: "Widgets",
      results: [{ index: 0, type: "decision.supersede", status: "disputed", subject: "d-2", id: "d-6" }, { index: 1, type: "seal", status: "applied" }],
      counts: { applied: 1, disputed: 1 },
      ask: ["Claims on d-2 disagree: d-5 \"Guest checkout only\"; d-6 \"Accounts later\". Ask the user which one stands, and do not act on d-2 until they say."],
    });
    w.hypher.clear();
    const replaced = await seal(w, { nextAction: "Go on", decisions: [{ decision: "Accounts later", why: "Pilot first", replaces: "d-2" }] });
    assert.equal(replaced.ok, true, replaced.message);
    assert.deepEqual(w.hypher.gets(), [], "no read of the disputes, or of anything, after a supersede by ID");
    assert.deepEqual(replaced.message.split("\n"), [
      'Saved ledger revision 3 for "Widgets" (branch main): 1 applied, 1 disputed. Memory did not transfer code.',
      '- decision "Accounts later": disputed on d-2; your proposal is d-6',
      'Ask the user: Claims on d-2 disagree: d-5 "Guest checkout only"; d-6 "Accounts later". Ask the user which one stands, and do not act on d-2 until they say.',
    ]);
    assert.ok(!replaced.message.includes("About something else"));

    // A save whose answer has no question says none.
    w.hypher.state.recordOps = null;
    w.hypher.clear();
    const plain = await seal(w, { nextAction: "Go on", decisions: [{ decision: "Another", why: "Because" }] });
    assert.ok(!plain.message.includes("Ask the user"));
    assert.deepEqual(w.hypher.gets(), []);
  } finally { await w.hypher.close(); }
});

// ---- Hooks -------------------------------------------------------------------------------------------------

test("SessionStart in a project whose ledger is on asks for nothing extra and injects the CLI's note", async () => {
  const w = await world();
  try {
    w.hypher.clear();
    const started = Date.now();
    const output = await handleAgentHook("claude-code", "SessionStart", { cwd: w.repo, session_id: "s1" }, w.env);
    assert.ok(Date.now() - started < 1_000);
    const context = output.hookSpecificOutput.additionalContext;
    assert.ok(context.includes("Ledger: on for this project."));
    assert.deepEqual(w.hypher.state.requests.map((request) => request.name ?? request.route).sort(), ["/api/cli/checkpoints", "prepare_handoff"]);
  } finally { await w.hypher.close(); }
});

test("after a conversation switch, the whole start names only the installed command, also for reading what was cut", async () => {
  const w = await world();
  try {
    w.hypher.state.noteValue = FIXTURE.note.replace("Unverified: Totals rounding.", "Unverified: Totals rounding. (2 more: read them all with the read_ledger tool (HTTP: GET /api/cli/ledger))");
    assert.notEqual(w.hypher.state.noteValue, FIXTURE.note);
    for (const source of ["resume", "clear"]) {
      const output = await handleAgentHook("claude-code", "SessionStart", { cwd: w.repo, session_id: source, source }, w.env);
      const context = output.hookSpecificOutput.additionalContext;
      assert.match(context, /Once you have read this, run `"\$\{HYPHER_HOME:-\$HOME\/\.hypher\}\/bin\/hypher" ack` in the current shell\. Save with `"\$\{HYPHER_HOME:-\$HOME\/\.hypher\}\/bin\/hypher" seal`, not `record_ops`\./, source);
      assert.match(context, /Read the rest with `"\$\{HYPHER_HOME:-\$HOME\/\.hypher\}\/bin\/hypher" resume --full`\./, source);
      assert.doesNotMatch(context, /`(seal|acknowledge|read_ledger)` tool|`hypher (seal|ack|resume)/, `${source}: the bridge still belongs to the conversation before`);
    }
  } finally { await w.hypher.close(); }
});

test("what Hypher itself says at a start does not creep back up", async () => {
  const w = await world();
  try {
    const context = (await handleAgentHook("claude-code", "SessionStart", { cwd: w.repo, session_id: "s1" }, w.env)).hookSpecificOutput.additionalContext;
    const shown = ["Hypher handoff", "Tree: ", "Constraints: ", "Goal: ", "Decisions: ", "Completed ", "Unverified: ", "Open: ", "Blockers: ", "Evidence: ", "Next: "];
    const fixed = context.split("\n").filter((line) => !shown.some((prefix) => line.startsWith(prefix)));
    assert.ok(fixed.length >= 5, "the frame, the first line, the safety line, the tools line and how to save");
    assert.ok(fixed.join("\n").length <= 1_600, `${fixed.join("\n").length} characters that are the same in every project`);
  } finally { await w.hypher.close(); }
});

// ---- resume --full -----------------------------------------------------------------------------------------

test("resume --full in a project whose ledger is on prints the note, then every item, dispute, and workstream, one line each, in pages", async () => {
  const w = await world();
  try {
    const items = Array.from({ length: 5 }, (_, index) => ({ id: `d-${index + 1}`, kind: "decision", text: `Decision ${index + 1}`, reason: `Because ${index + 1}`, status: "reported", origin: "agent", supersedes: index === 1 ? "d-1" : undefined, disputedWith: [] }));
    w.hypher.state.pageSize = 2;
    w.hypher.state.lists.items = items;
    w.hypher.state.lists.disputes = [{ id: "x:d-1", subject: "d-1", ask: "Ask the user which stands." }];
    w.hypher.state.lists.workstreams = [{ branch: "main", current: true, goal: "Ship guest checkout", goals: [], nextActions: [{ text: "Fix rounding" }], tasks: [{ id: "t-1", text: "Cart totals", status: "done" }], blockers: [{ id: "b-1", text: "CI is red" }], evidence: [{ command: "npm test", exitCode: 0 }] }];
    w.hypher.clear();
    const sink = capture();
    const exit = await main(["resume", "--full"], { env: w.env, cwd: w.repo, stdout: sink.stdout, stderr: sink.stderr, isTTY: false });
    assert.equal(exit, 0);
    const text = sink.out.join("");
    assert.ok(text.startsWith("<hypher-memory>"));
    const after = text.slice(text.indexOf("</hypher-memory>"));
    assert.match(after, /Decisions and constraints \(5, retired ones left out\):\n- d-1 \[reported\] Decision 1, because Because 1\n- d-2 \[reported\] Decision 2, because Because 2 Replaces d-1\.\n- d-3/);
    assert.match(after, /Disputes \(1\):\n- d-1: Ask the user which stands\./);
    assert.match(after, /Workstreams \(1\):\n- main \(this branch\): goal Ship guest checkout; next Fix rounding; 1 task, 1 blocker, 1 check\n {2}- t-1 \[done\] Cart totals\n {2}- b-1 \[blocker\] CI is red\n {2}- check "npm test" exit 0/);
    // Pages of 2 until next is null: 3 pages of items, then one each of the others.
    const gets = w.hypher.gets().map((request) => `${request.query.section}:${request.query.cursor ?? ""}:${request.query.limit}`);
    assert.deepEqual(gets, ["items::100", "items:o:2:100", "items:o:4:100", "disputes::100", "workstreams::100"]);
    assert.ok(w.hypher.gets().every((request) => request.query.projectId === "p1" && request.query.branch === "main"));

    const json = capture();
    await main(["resume", "--full", "--json"], { env: w.env, cwd: w.repo, stdout: json.stdout, stderr: json.stderr, isTTY: false });
    const parsed = JSON.parse(json.out.join(""));
    assert.equal(parsed.ledger.ok, true);
    assert.equal(parsed.ledger.items.length, 5);
    assert.equal(parsed.ledger.disputes.length, 1);
    assert.equal(parsed.ledger.workstreams.length, 1);

    // Without --full it is the same note and the same two requests as ever, and no `ledger` in the JSON.
    w.hypher.clear();
    const plain = capture();
    await main(["resume", "--json"], { env: w.env, cwd: w.repo, stdout: plain.stdout, stderr: plain.stderr, isTTY: false });
    assert.equal("ledger" in JSON.parse(plain.out.join("")), false);
    assert.equal(w.hypher.gets().length, 0);
  } finally { await w.hypher.close(); }
});

test("resume --full lists what the user turned down with their reasons, and leaves other retired items out", async () => {
  const w = await world();
  try {
    const retired = { kind: "decision", status: "retired", origin: "agent" };
    w.hypher.state.lists.items = [
      { id: "d-4", kind: "decision", text: "Use a token bucket", reason: "Simple", status: "reported", origin: "agent" },
      { ...retired, id: "d-3", text: "Refill with\nsetInterval", retiredReason: "Leaks a timer per key", rejected: { reason: "Leaks a timer per key" } },
      { ...retired, id: "d-2", text: "Keep a sliding log", retiredReason: "The builder said no", rejected: {} },
      { ...retired, id: "d-1", text: "Use a fixed window", retiredReason: "Replaced" },
    ];
    w.hypher.clear();
    const full = async (...flags) => {
      const sink = capture();
      assert.equal(await main(["resume", "--full", ...flags], { env: w.env, cwd: w.repo, stdout: sink.stdout, stderr: sink.stderr, isTTY: false }), 0);
      return sink.out.join("");
    };
    const text = await full();
    assert.ok(text.includes([
      "Decisions and constraints (1, retired ones left out):",
      "- d-4 [reported] Use a token bucket, because Simple",
      "",
      "Rejected or retired by the user (2; do not propose or build these again unless the user asks):",
      "- d-3 Refill with setInterval, because Leaks a timer per key",
      "- d-2 Keep a sliding log (no reason given)",
      "",
      "Disputes (0):",
    ].join("\n")), text);
    assert.ok(!text.includes("Use a fixed window"));
    assert.deepEqual(w.hypher.gets().map(({ query }) => [query.section, query.includeRetired]), [["items", "true"], ["disputes", undefined], ["workstreams", undefined]]);
    const { ledger } = JSON.parse(await full("--json"));
    assert.deepEqual([ledger.items, ledger.rejected].map((list) => list.map((item) => item.id)), [["d-4"], ["d-3", "d-2"]]);

    // A server from before this list marks none, and a retired item still never reads as an active one.
    for (const item of w.hypher.state.lists.items) delete item.rejected;
    const older = await full();
    assert.match(older, /Decisions and constraints \(1, retired ones left out\):/);
    assert.ok(!older.includes("Rejected or retired by the user"));
  } finally { await w.hypher.close(); }
});

test("resume --full stops after 20 pages of a list and says so", async () => {
  const w = await world();
  try {
    w.hypher.state.pageSize = 1;
    w.hypher.state.lists.items = Array.from({ length: 30 }, (_, index) => ({ id: `d-${index + 1}`, kind: "decision", text: `Decision ${index + 1}`, status: "reported", origin: "agent" }));
    w.hypher.clear();
    const sink = capture();
    await main(["resume", "--full"], { env: w.env, cwd: w.repo, stdout: sink.stdout, stderr: sink.stderr, isTTY: false });
    assert.equal(w.hypher.gets().filter((request) => request.query.section === "items").length, 20);
    assert.match(sink.out.join(""), /Hypher: stopped after 20 pages of items\./);
  } finally { await w.hypher.close(); }
});

test("resume --full lists every active item also when retired ones fill the 20 pages", async () => {
  const w = await world();
  try {
    const decision = (status) => (_, index) => ({ id: `d-${index + 1}`, kind: "decision", text: `A ${status} idea ${index + 1}`, status, origin: "agent", ...(status === "retired" ? { rejected: {} } : {}) });
    w.hypher.state.pageSize = 1;
    w.hypher.state.lists.items = [...Array.from({ length: 25 }, decision("retired")), ...Array.from({ length: 5 }, decision("reported"))];
    const sink = capture();
    await main(["resume", "--full"], { env: w.env, cwd: w.repo, stdout: sink.stdout, stderr: sink.stderr, isTTY: false });
    const text = sink.out.join("");
    assert.match(text, /Decisions and constraints \(5, retired ones left out\):/);
    assert.match(text, /A reported idea 5/);
    assert.match(text, /Rejected or retired by the user \(20;/);
    assert.match(text, /Hypher: stopped after 20 pages of retired items\./);
  } finally { await w.hypher.close(); }
});

test("resume --full says so when the rest of the ledger cannot be read, keeps the note, and exits 1", async () => {
  const w = await world();
  try {
    w.hypher.state.listsDown = true;
    const sink = capture();
    const exit = await main(["resume", "--full"], { env: w.env, cwd: w.repo, stdout: sink.stdout, stderr: sink.stderr, isTTY: false });
    assert.equal(exit, 1);
    const text = sink.out.join("");
    assert.ok(text.startsWith("<hypher-memory>"));
    assert.match(text, /Hypher: the rest of the ledger could not be read just now \(Hypher unavailable\. Run `hypher doctor`\.\)\. Run `hypher resume --full` again\./);
  } finally { await w.hypher.close(); }
});

test("resume --full says what the route said when the ledger was switched off since the resume, or the key is refused", async () => {
  const w = await world();
  try {
    w.hypher.state.listsNotOn = true;
    const off = capture();
    assert.equal(await main(["resume", "--full"], { env: w.env, cwd: w.repo, stdout: off.stdout, stderr: off.stderr, isTTY: false }), 1);
    assert.match(off.out.join(""), /could not be read just now \(This project's decision ledger is not on \(mode off\), so there is no ledger to read\.\)/);
    w.hypher.state.listsNotOn = false;
    w.hypher.state.listsUnauthorized = true;
    const refused = capture();
    assert.equal(await main(["resume", "--full"], { env: w.env, cwd: w.repo, stdout: refused.stdout, stderr: refused.stderr, isTTY: false }), 1);
    assert.match(refused.out.join(""), /could not be read just now \(Hypher did not accept this computer's key\. Run `hypher init` again\.\)/);
  } finally { await w.hypher.close(); }
});

test("resume --full in a project whose ledger is not on makes the same requests as resume and prints every item, uncut", async () => {
  const w = await world({ on: false });
  try {
    const many = (word, count) => Array.from({ length: count }, (_, index) => `${word} ${index + 1}`);
    w.hypher.state.head.proposal.constraints = many("Constraint", 10);
    w.hypher.state.head.proposal.completed = many("Done", 12);
    w.hypher.clear();
    const cut = capture();
    await main(["resume"], { env: w.env, cwd: w.repo, stdout: cut.stdout, stderr: cut.stderr, isTTY: false });
    const cutRequests = w.hypher.state.requests.map((request) => request.name ?? request.route).sort();
    assert.match(cut.out.join(""), /Constraint 8\. \(2 more: run `hypher resume --full`\)/);
    assert.ok(!cut.out.join("").includes("Constraint 9"));
    w.hypher.clear();
    const full = capture();
    await main(["resume", "--full"], { env: w.env, cwd: w.repo, stdout: full.stdout, stderr: full.stderr, isTTY: false });
    assert.deepEqual(w.hypher.state.requests.map((request) => request.name ?? request.route).sort(), cutRequests);
    const text = full.out.join("");
    assert.match(text, /Constraint 9\. Constraint 10\./);
    assert.match(text, /Done 12\./);
    assert.ok(!text.includes("more: run"));
    assert.equal(w.hypher.gets().length, 0);
  } finally { await w.hypher.close(); }
});

test("describeWholeLedger says what it printed and what it did not", () => {
  const text = describeWholeLedger({ items: [], disputes: [], workstreams: [], cut: ["items", "workstreams"] });
  assert.match(text, /Decisions and constraints \(0, retired ones left out\):\n- none/);
  assert.match(text, /Hypher: stopped after 20 pages of items and workstreams\./);
  assert.equal(ledgerRoute({ projectId: "p1", section: "items", kind: "decision", cursor: "s:5", branch: "feat/x y" }), "/api/cli/ledger?section=items&kind=decision&limit=100&cursor=s%3A5&projectId=p1&branch=feat%2Fx+y");
});

// ---- The bridge --------------------------------------------------------------------------------------------

test("the seal tool says lists are added, never replaced, and takes open and ops; the instructions mention the IDs", () => {
  const sealTool = LOCAL_TOOLS.find((tool) => tool.name === "seal");
  assert.match(sealTool.description, /ADDED to it, never replaced: leaving a line out removes nothing/);
  assert.match(sealTool.description, /replaces set to the old one's ID \(d-3\)/);
  assert.match(sealTool.description, /Do not call record_ops yourself/);
  assert.equal(sealTool.inputSchema.properties.open.type, "array");
  assert.equal(sealTool.inputSchema.properties.ops.type, "array");
  assert.deepEqual(sealTool.inputSchema.required, ["nextAction"], "the new inputs are optional");
  assert.match(BRIDGE_INSTRUCTIONS, /If the note says `Ledger: on`, decisions have IDs \(d-3\)/);
  assert.equal(LOCAL_TOOLS.some((tool) => tool.name === "record_ops"), false, "record_ops is not hidden or wrapped");
});

test("the bridge's seal tool saves through the ledger, and a bare read_ledger names the repository and branch; record_ops goes through untouched", async () => {
  const w = await world();
  try {
    const { createClient } = await import("../src/api.mjs");
    const client = createClient({ env: w.env });
    const session = { env: w.env, cwd: w.repo, clientName: "codex-mcp-client" };
    const read = await handleMessage(client, { jsonrpc: "2.0", id: 0, method: "tools/call", params: { name: "resume", arguments: {} } }, session);
    assert.equal(read.result.isError, undefined);
    const sealed = await handleMessage(client, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "seal", arguments: { nextAction: "Via the bridge", open: ["Write tests"], ops: [{ type: "decision.retire", id: "d-2", reason: "Out" }] } } }, session);
    assert.equal(sealed.result.isError, undefined, sealed.result.content[0].text);
    assert.match(sealed.result.content[0].text, /^Saved ledger revision 3 /);
    assert.deepEqual(w.hypher.calls("record_ops")[0].args.ops.map((op) => op.type), ["seal", "task.upsert", "decision.retire"]);

    const bare = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "read_ledger", arguments: {} } };
    assert.deepEqual(withLedgerScope(bare, session).params.arguments, { repository: "acme/widgets", branch: "main" });
    const named = { ...bare, params: { name: "read_ledger", arguments: { repository: "acme/other" } } };
    assert.equal(withLedgerScope(named, session), named, "a call that names a repository is left alone");
    const byId = { ...bare, params: { name: "read_ledger", arguments: { projectId: "p9", section: "items" } } };
    assert.equal(withLedgerScope(byId, session), byId);
    const record = { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "record_ops", arguments: { source: "codex", baseRevision: 3, repo: { branch: "main" }, ops: [{ type: "seal", nextAction: "Raw" }] } } };
    w.hypher.clear();
    await handleMessage(client, record, session);
    assert.deepEqual(w.hypher.calls("record_ops")[0].args, record.params.arguments, "forwarded exactly as sent");

    const lookup = (repo) => ({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "resolve_project_for_repo", arguments: { repo, branch: "main" } } });
    w.hypher.clear();
    await handleMessage(client, lookup("https://x-access-token:not-a-real-token@github.com/acme/widgets.git"), session);
    assert.deepEqual(w.hypher.calls("resolve_project_for_repo")[0].args, { repo: "https://github.com/acme/widgets.git", branch: "main" });
    await handleMessage(client, { ...bare, params: { name: "read_ledger", arguments: { repository: "https://x-access-token:not-a-real-token@github.com/acme/widgets" } } }, session);
    assert.deepEqual(w.hypher.calls("read_ledger")[0].args, { repository: "https://github.com/acme/widgets" }, "read_ledger takes its own path");
    await handleMessage(client, { ...record, params: { name: "record_ops", arguments: { ...record.params.arguments, repo: { branch: "main", repository: "https://x-access-token:not-a-real-token@github.com/acme/widgets" } } } }, session);
    assert.deepEqual(w.hypher.calls("record_ops").at(-1).args.repo, { branch: "main", repository: "https://github.com/acme/widgets" }, "a nested repository is cleaned too");
    assert.doesNotMatch(readFileSync(paths(w.env).sentLog, "utf8"), /not-a-real-token/, "nor kept in the local log");
  } finally { await w.hypher.close(); }
});

test("hypher seal reads --open, and JSON with open and ops", async () => {
  const w = await world();
  try {
    await resume(w);
    const sink = capture();
    const exit = await main(["seal", "--next", "Go on", "--open", "Write tests", "--open", "Fix lint", "--completed", "Cart totals"], { env: w.env, cwd: w.repo, stdout: sink.stdout, stderr: sink.stderr, isTTY: false });
    assert.equal(exit, 0, sink.out.join(""));
    assert.deepEqual(w.hypher.calls("record_ops")[0].args.ops.filter((op) => op.type === "task.upsert").map((op) => `${op.text}:${op.status}`), ["Write tests:open", "Fix lint:open", "Cart totals:done"]);
    const json = capture();
    await main(["seal", JSON.stringify({ nextAction: "Then", open: ["More"], ops: [{ type: "task.drop", id: "t-1" }] })], { env: w.env, cwd: w.repo, stdout: json.stdout, stderr: json.stderr, isTTY: false });
    assert.deepEqual(w.hypher.calls("record_ops")[1].args.ops.map((op) => op.type), ["seal", "task.upsert", "task.drop"]);
  } finally { await w.hypher.close(); }
});

test("the first seal carries the web goal onto the real branch once", async () => {
  const w = await world({ extraWindow: {
    repo: { repository: "acme/widgets", branch: "unobserved", commit: "unobserved", dirty: false },
  } });
  try {
    await resume(w);
    await seal(w, { nextAction: "Start here" });
    await seal(w, { nextAction: "Then here" });
    const goals = w.hypher.calls("record_ops").map(({ args }) => args.ops.find((op) => op.type === "seal").goal);
    assert.deepEqual(goals, ["Ship guest checkout", undefined]);
  } finally { await w.hypher.close(); }
});

test("uses a branch checkpoint older than the project head without fetching it twice", async () => {
  const w = await world();
  try {
    w.hypher.state.resumeFields = { checkpoint: {
      branch: "main", capturedAt: NOW - 30 * 60_000, source: "codex", event: "Stop",
      commit: w.git("rev-parse", "HEAD"), changedFiles: ["a.txt"],
    } };
    const opened = await resume(w);
    assert.equal(opened.checkpoint?.capturedAt, NOW - 30 * 60_000);
    assert.equal(opened.note.match(/Last checkpoint:/g)?.length, 1);
    assert.deepEqual(w.hypher.state.requests.map(r => r.name), ["prepare_handoff"]);
  } finally { await w.hypher.close(); }
});

test("a checked empty checkpoint skips the fallback and clean resume sends the current tree", async () => {
  const w = await world();
  try {
    w.hypher.state.resumeFields = { checkpoint: null };
    writeFileSync(path.join(w.repo, "a.txt"), "second\n");
    w.git("commit", "-qam", "second");
    const opened = await resume(w);
    assert.equal(opened.checkpoint, null);
    const current = w.hypher.state.requests.find(r => r.name === "prepare_handoff").args.currentRepo;
    assert.equal(current.dirty, false);
    assert.equal(current.dirtyFingerprint, "tree:" + w.git("rev-parse", "HEAD^{tree}"));
    assert.deepEqual(w.hypher.state.requests.map(r => r.name), ["prepare_handoff"]);
  } finally { await w.hypher.close(); }
});

for (const on of [false, true]) {
  const tool = on ? "record_ops" : "post_agent_event";
  test(`${tool} recovers a committed save using the identical request after a disconnect`, async () => {
    const w = await world({ on });
    try {
      await resume(w);
      const writes = new Map();
      w.hypher.state.saveReply = (_, args) => {
        const key = on ? JSON.stringify([args.baseRevision, args.repo.branch, args.ops]) : args.idempotencyKey;
        if (!writes.has(key)) {
          writes.set(key, args);
          w.hypher.state.head.revision++;
          return null; // Commit succeeded, then the socket closed without a response.
        }
        return { ok: true, revision: 3, code: on ? "already-recorded" : "already-saved", replay: true };
      };
      const saved = await seal(w, { nextAction: "Test totals", evidence: [{ command: "npm test", exitCode: 0 }] });
      assert.equal(saved.ok, true, saved.message);
      assert.equal(writes.size, 1);
      const calls = w.hypher.calls(tool);
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[0].args, calls[1].args);
      if (!on) assert.match(calls[0].args.idempotencyKey, /^seal-/);
      assert.equal(state(w).baseRevision, 3);
      assert.equal(w.hypher.state.head.revision, 3);
    } finally { await w.hypher.close(); }
  });

  test(`${tool} blocks a fresh save until resume if neither response confirms the write`, async () => {
    const w = await world({ on });
    try {
      await resume(w);
      const prior = state(w);
      let attempt = 0;
      w.hypher.state.saveReply = () => {
        if (++attempt === 1) return null;
        return on ? { ok: false, code: "ledger-not-on" } : { ok: true }; // No confirmed revision.
      };
      const lost = await seal(w, { nextAction: "Test totals" });
      assert.equal(lost.code, "save-unknown");
      assert.match(lost.message, /hypher resume/);
      assert.doesNotMatch(lost.message, /nothing was saved/i);
      assert.equal(state(w).baseRevision, prior.baseRevision);
      assert.deepEqual(state(w).proposal, prior.proposal);
      assert.equal(state(w).branches.main.sealTree, prior.branches.main.sealTree);
      w.hypher.state.saveReply = null;
      const blocked = await seal(w, { nextAction: "Different action" }, { now: NOW + 120_000 });
      assert.equal(blocked.code, "save-unknown");
      assert.equal(w.hypher.calls(tool).length, 2);
      if (on) assert.equal(w.hypher.calls("post_agent_event").length, 0);
      assert.equal((await resume(w)).status, "ready");
      assert.equal((await seal(w, { nextAction: "Test totals" })).ok, true);
    } finally { await w.hypher.close(); }
  });
}

for (const on of [false, true]) {
  test(`shared checkout: MCP receipts and base revisions belong to the reading thread (ledger ${on})`, async (t) => {
    const w = await world({ on });
    t.after(() => w.hypher.close());
    const { createClient } = await import("../src/api.mjs");
    const client = createClient({ env: w.env });
    const connection = { env: w.env, cwd: w.repo, clientName: "codex-mcp-client" };
    const call = (threadId, name, args) => handleMessage(client, {
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name, arguments: args ?? {}, _meta: { sessionId: "shared-parent", threadId } },
    }, connection);
    w.hypher.state.receiptId = "receipt-first";
    await call("local-first", "resume");
    w.hypher.state.head.revision = 3;
    w.hypher.state.receiptId = "receipt-second";
    await call("local-second", "resume");
    await call("local-first", "acknowledge");
    await call("local-first", "seal", { nextAction: "Test checkout" });
    await call("local-second", "acknowledge");
    assert.deepEqual(w.hypher.calls("acknowledge_handoff").map(({ args }) => [args.receiptId, args.revision]),
      [["receipt-first", 2], ["receipt-second", 3]]);
    const [{ args }] = w.hypher.calls(on ? "record_ops" : "post_agent_event");
    assert.equal(on ? args.baseRevision : args.expectedBaseRevision, 2);
    assert.doesNotMatch(JSON.stringify(w.hypher.state.requests), /local-first|local-second|shared-parent/);
  });

  test(`shared checkout: identical requests get distinct keys across sessions and exact retries (ledger ${on})`, async (t) => {
    const w = await world({ on });
    t.after(() => w.hypher.close());
    const a = { ...w.env, CODEX_THREAD_ID: "thread-first" };
    const b = { ...w.env, CODEX_THREAD_ID: "thread-second" };
    await resume(w, { env: a });
    await resume(w, { env: b });
    const same = { nextAction: "Review the same case" };
    w.hypher.state.saveReply = () => null;
    assert.equal((await seal(w, same, { env: a })).ok, false);
    await resume(w, { env: b });
    assert.equal((await seal(w, same, { env: a })).ok, false);
    w.hypher.state.saveReply = null;
    assert.equal((await seal(w, same, { env: b })).ok, true);
    const calls = w.hypher.calls(on ? "record_ops" : "post_agent_event");
    assert.equal(calls.length, 3, "the second reader cannot clear an interrupted save");
    assert.deepEqual(calls[0].args, calls[1].args);
    assert.ok(calls[0].args.idempotencyKey);
    assert.notEqual(calls[0].args.idempotencyKey, calls[2].args.idempotencyKey);
    assert.doesNotMatch(JSON.stringify(calls), /thread-first|thread-second/);
  });
}

test("shared checkout: a proxy never sends host session metadata to the service", async () => {
  let sent;
  const client = { apiKey: KEY, mcpRaw: async request => { sent = request; return { result: {} }; } };
  const env = { HOME: "/dev/null", HYPHER_CREDENTIAL_STORE: "file" };
  await handleMessage(client, { jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "list_projects", arguments: {}, _meta: { threadId: "local-thread", sessionId: "local-parent", conversation_id: "local-chat", private: { otherId: "secret" }, progressToken: "progress" } },
  }, { env, clientName: "codex", cwd: "/dev/null" });
  assert.deepEqual(sent.params._meta, { progressToken: "progress" });
});

test("shared checkout: independent stdio connections without thread IDs cannot borrow a read", async (t) => {
  const w = await world();
  t.after(() => w.hypher.close());
  const { createClient } = await import("../src/api.mjs");
  const client = createClient({ env: w.env });
  const a = { env: w.env, cwd: w.repo, clientName: "editor" };
  const b = { ...a };
  const call = (connection, name) => handleMessage(client, {
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} },
  }, connection);
  await call(a, "resume");
  assert.equal((await call(b, "acknowledge")).result.isError, true);
  assert.equal(w.hypher.calls("acknowledge_handoff").length, 0);
  assert.equal((await call(a, "acknowledge")).result.isError, undefined);
});

test("shared checkout: one Claude Code session cannot claim the other's checks", async (t) => {
  const w = await world();
  t.after(() => w.hypher.close());
  const event = (id, command) => handleAgentHook("claude-code", "PostToolUse", {
    cwd: w.repo, session_id: id, tool_name: "Bash", tool_input: { command }, tool_response: { interrupted: false },
  }, w.env);
  for (const id of ["a", "b"]) {
    await handleAgentHook("claude-code", "SessionStart", { cwd: w.repo, session_id: id }, w.env);
  }
  await event("a", "npm test");
  await event("b", "npm run typecheck");
  const result = await sealHere({ env: { ...w.env, CLAUDE_CODE_SESSION_ID: "a" }, cwd: w.repo, agent: "claude-code", seal: { nextAction: "Test" } });
  assert.equal(result.ok, true, result.message);
  const [{ args }] = w.hypher.calls("record_ops");
  assert.deepEqual(args.ops.filter(op => op.type === "evidence.record").map(op => op.command), ["npm test"]);
});

test("an MCP client cannot spend an unrelated parent's receipt or mislabel the active thread", async (t) => {
  const w = await world();
  t.after(() => w.hypher.close());
  const { createClient } = await import("../src/api.mjs");
  const client = createClient({ env: w.env });
  const call = (connection, name, _meta) => handleMessage(client, {
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {}, _meta },
  }, connection);
  const env = { ...w.env, HYPHER_AGENT: undefined, CODEX_THREAD_ID: "parent" };
  const host = { env, cwd: w.repo, clientName: "codex-mcp-client" };
  await call(host, "resume");
  for (const clientName of ["claude-code", "editor"]) {
    assert.equal((await call({ ...host, clientName }, "acknowledge")).result.isError, true, clientName);
  }
  assert.equal(w.hypher.calls("acknowledge_handoff").length, 0);
  await call({ ...host, env: { ...env, CLAUDE_CODE_SESSION_ID: "old" } }, "resume", { threadId: "child" });
  assert.equal(w.hypher.calls("prepare_handoff").at(-1).args.destination, "codex");
});

for (const reason of ["clear", "resume"]) {
  test("a surviving Claude bridge cannot use the previous conversation after " + reason, async (t) => {
    const w = await world();
    t.after(() => w.hypher.close());
    const { createClient } = await import("../src/api.mjs");
    const client = createClient({ env: w.env });
    const connection = { env: { ...w.env, CLAUDE_CODE_SESSION_ID: "before" }, clientName: "claude-code", cwd: w.repo };
    const call = (name) => handleMessage(client, {
      jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { nextAction: "Test" } },
    }, connection);
    const hook = (event, id, fields) => handleAgentHook("claude-code", event, { cwd: w.repo, session_id: id, ...fields }, w.env);
    w.hypher.state.receiptId = "receipt-before";
    await hook("SessionStart", "before", { source: "startup" });
    assert.equal((await call("acknowledge")).result.isError, undefined);
    await hook("SessionEnd", "before", { reason });
    w.hypher.state.receiptId = "receipt-after";
    for (const source of [reason, "compact"]) {
      const after = await hook("SessionStart", "after", { source });
      const note = after.hookSpecificOutput.additionalContext;
      assert.match(note, /bin\/hypher" ack/);
      assert.match(note, /bin\/hypher" seal --next/);
      assert.doesNotMatch(note, /call the `(?:seal|acknowledge)` tool/);
    }
    for (const name of ["acknowledge", "seal", "resume"]) {
      const { result } = await call(name);
      assert.equal(result.isError, true, name);
      assert.match(result.content[0].text, /shell/);
    }
    assert.equal(w.hypher.calls("record_ops").length, 0);
    const { acknowledgeHere } = await import("../src/commands/ack.mjs");
    const result = await acknowledgeHere({ env: { ...w.env, CLAUDE_CODE_SESSION_ID: "after" }, cwd: w.repo });
    assert.equal(result.ok, true);
    assert.deepEqual(w.hypher.calls("acknowledge_handoff").map(c => c.args.receiptId), ["receipt-before", "receipt-after"]);
  });
}

test("a Claude switch outside the repository still retires its previous bridge", async (t) => {
  const w = await world();
  t.after(() => w.hypher.close());
  const { createClient } = await import("../src/api.mjs");
  const connection = { env: { ...w.env, CLAUDE_CODE_SESSION_ID: "before" }, clientName: "claude-code", cwd: w.repo };
  const call = (name) => handleMessage(createClient({ env: w.env }), {
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} },
  }, connection);
  w.hypher.state.receiptId = "before";
  await call("resume");
  await handleAgentHook("claude-code", "SessionEnd", { cwd: w.home, session_id: "before", reason: "clear" }, w.env);
  assert.equal((await call("acknowledge")).result.isError, true);
  assert.equal(w.hypher.calls("acknowledge_handoff").length, 0);
});

for (const revert of [true, false]) {
  test(`a second Claude clear after a save starts from that save (revert: ${revert})`, async (t) => {
    const w = await world();
    t.after(() => w.hypher.close());
    const hook = (event, id, fields) => handleAgentHook("claude-code", event, { cwd: w.repo, session_id: id, ...fields }, w.env);
    const clear = async (id, next) => {
      await hook("SessionEnd", id, { reason: "clear" });
      await hook("SessionStart", next, { source: "clear" });
    };
    await hook("SessionStart", "original", { source: "startup" });
    writeFileSync(path.join(w.repo, "a.txt"), "edited\n");
    await hook("PostToolUse", "original", { tool_name: "Edit", tool_input: { file_path: path.join(w.repo, "a.txt") } });
    await clear("original", "second");
    const result = await seal(w, { nextAction: "Test" }, {
      env: { ...w.env, CLAUDE_CODE_SESSION_ID: "second" }, agent: "claude-code", now: Date.now(),
    });
    assert.equal(result.ok, true, result.message);
    await clear("second", "third");
    if (revert) writeFileSync(path.join(w.repo, "a.txt"), "one\n");
    assert.equal((await hook("Stop", "third"))?.decision, revert ? "block" : undefined);
  });
}

test("a second Claude clear after the edit was undone has nothing left to save, even once a peer saved", async (t) => {
  const w = await world();
  t.after(() => w.hypher.close());
  const hook = (event, id, fields) => handleAgentHook("claude-code", event, { cwd: w.repo, session_id: id, ...fields }, w.env);
  await hook("SessionStart", "original", { source: "startup" });
  writeFileSync(path.join(w.repo, "a.txt"), "edited\n");
  await hook("PostToolUse", "original", { tool_name: "Edit", tool_input: { file_path: path.join(w.repo, "a.txt") } });
  await hook("SessionEnd", "original", { reason: "clear" });
  await hook("SessionStart", "second", { source: "clear" });
  writeFileSync(path.join(w.repo, "a.txt"), "one\n");
  await hook("SessionEnd", "second", { reason: "clear" });
  await hook("SessionStart", "third", { source: "clear" });
  const peer = { ...w.env, CODEX_THREAD_ID: "peer" };
  await resume(w, { env: peer });
  writeFileSync(path.join(w.repo, "b.txt"), "the peer's\n");
  assert.equal((await seal(w, { nextAction: "Test" }, { env: peer })).ok, true);
  assert.equal(await hook("Stop", "third"), null);
});

test("shared checkout: nested shells and hooks cannot borrow a parent host's read", async (t) => {
  const w = await world();
  t.after(() => w.hypher.close());
  const parent = { ...w.env, CLAUDE_CODE_SESSION_ID: "parent" };
  w.hypher.state.receiptId = "parent-read";
  await resume(w, { env: parent, destination: "claude-code" });
  w.hypher.state.receiptId = "child-read";
  await handleAgentHook("codex", "SessionStart", { cwd: w.repo, source: "startup" }, parent);
  const { acknowledgeHere } = await import("../src/commands/ack.mjs");
  const ack = await acknowledgeHere({ env: parent, cwd: w.repo });
  assert.equal(ack.ok, true);
  assert.equal(w.hypher.calls("acknowledge_handoff").at(-1).args.receiptId, "parent-read");
  const nested = { ...parent, CODEX_THREAD_ID: "child" };
  const saved = await seal(w, { nextAction: "Test" }, { env: nested });
  assert.equal(saved.code, "no-base");
  assert.equal(w.hypher.calls("record_ops").length, 0);
  await resume(w, { env: nested });
  assert.equal((await seal(w, { nextAction: "Test" }, { env: nested })).ok, true);
});
