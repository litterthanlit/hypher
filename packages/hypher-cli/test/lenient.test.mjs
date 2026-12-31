/**
 * M2 slice 1: read leniently, write strictly. The fixture is a handoff "from the future": an unknown
 * field at the top level and on a decision, a source, and an evidence item, one inside `repo`, nine
 * decisions, and a goal over the write cap (test/fixtures/future-handoff.json).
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
import { main } from "../src/cli.mjs";
import { handleMessage } from "../src/commands/mcp.mjs";
import { sealFromJson } from "../src/commands/seal.mjs";
import { readOnlyNotice, resumeHere, sealHere } from "../src/session.mjs";
import { readWorktreeState } from "../src/state.mjs";
import { CLI_UPDATE_COMMAND } from "../vendor/handoffSeal.mjs";
import {
  knownFieldsV1,
  parseHandoffProposal,
  parseHandoffProposalLenient,
  readHandoffCommand,
} from "../vendor/structuredHandoff.mjs";
import { parseHandoffProposal as parseHandoffProposalOf016 } from "./fixtures/cli-0.1.6/structuredHandoff.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/future-handoff.json", import.meta.url), "utf8"));
const UPDATE = "npx @litterthanlit/hypher-cli@latest init";

// What a newer Hypher server would know. Anything else is refused by name, as the strict parser does.
const KNOWN = {
  top: ["schemaVersion", "goal", "constraints", "decisions", "completed", "unverified", "blockers", "nextAction", "sources", "repo", "evidence", "ledger"],
  decision: ["decision", "reason", "status", "sourceRefs", "supersedes", "ledgerId", "disputes"],
  source: ["ref", "label", "kind", "sourceId", "origin"],
  evidence: ["command", "exitCode", "tree", "capturedBy", "capturedAt", "durationMs"],
  repo: ["repository", "branch", "commit", "dirty", "worktreePath", "dirtyFingerprint"],
};

/** A save as a server that knows the fixture's extra fields judges it: the known fields strictly, the extras by name. */
function futureServerParse(proposal) {
  const read = parseHandoffProposalLenient(proposal);
  if (!read.ok) return read;
  const refuse = (where, object, allowed) => {
    const extra = Object.keys(object ?? {}).find((key) => !allowed.includes(key));
    return extra ? { ok: false, error: `${where}.${extra} is not allowed` } : null;
  };
  const bad = refuse("proposal", proposal, KNOWN.top)
    ?? proposal.decisions.map((item) => refuse("decisions", item, KNOWN.decision)).find(Boolean)
    ?? proposal.sources.map((item) => refuse("sources", item, KNOWN.source)).find(Boolean)
    ?? (proposal.evidence ?? []).map((item) => refuse("evidence", item, KNOWN.evidence)).find(Boolean)
    ?? refuse("repo", proposal.repo, KNOWN.repo);
  if (bad) return bad;
  const strict = parseHandoffProposal(knownFieldsV1(read.value));
  return strict.ok ? { ok: true, value: proposal } : strict;
}

/**
 * A fake Hypher that keeps one handoff. `accepts: "strict"` is the server today; `"future"` knows the
 * fixture's extra fields and stores a save exactly as sent.
 */
async function fakeHypher({ head = null, accepts = "strict" } = {}) {
  const calls = [];
  const store = { head };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.method === "GET") return res.end(JSON.stringify({ ok: true, checkpoint: null }));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const { name, arguments: args } = body.params ?? {};
      calls.push({ name, args, raw: Buffer.concat(chunks).toString("utf8") });
      const answer = (structuredContent) => res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { structuredContent, content: [{ type: "text", text: "ok" }] } }));
      if (name === "prepare_handoff") {
        if (!store.head) return answer({ ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." });
        return answer({ ok: true, code: "prepared", revision: store.head.revision, proposal: store.head.proposal, savedAt: Date.now(), sourceAgent: "codex", receiptId: "r1" });
      }
      if (name === "post_agent_event") {
        const parsed = accepts === "future" ? futureServerParse(args.proposal) : parseHandoffProposal(args.proposal);
        if (!parsed.ok) return answer({ ok: false, code: "invalid", error: parsed.error });
        store.head = { revision: (store.head?.revision ?? 0) + 1, proposal: parsed.value };
        return answer({ ok: true, code: "saved", revision: store.head.revision });
      }
      return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32000, message: "unknown-tool" } }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    store,
    saves: () => calls.filter((call) => call.name === "post_agent_event"),
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
  };
}

/** A linked repository with one commit and a credential. */
function world(hypher) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-lenient-test-"));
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
  const env = { HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: hypher.url, HYPHER_AGENT: "codex" };
  saveCredential(KEY, env);
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  return { env, repo, commit: git("rev-parse", "HEAD") };
}

/** The fixture as this repository's handoff. */
function future(commit, overrides = {}) {
  return { ...structuredClone(FIXTURE), repo: { ...FIXTURE.repo, commit }, ...overrides };
}

/** What a strict writer can save over: eight decisions and a goal within the cap. The extras stay. */
function sealable(commit, overrides = {}) {
  return future(commit, { goal: "Ship guest checkout", decisions: structuredClone(FIXTURE.decisions.slice(0, 8)), ...overrides });
}

function capture() {
  const out = [];
  const err = [];
  return { out, err, stdout: { write: (text) => out.push(text) }, stderr: { write: (text) => err.push(text) } };
}

async function withHypher(options, body) {
  const hypher = await fakeHypher(options);
  try {
    return await body(hypher);
  } finally {
    await hypher.close();
  }
}

test("proof 1: the CLI parses a handoff from the future and the note renders every known line, none of the unknown fields", async () => {
  const read = parseHandoffProposalLenient(FIXTURE);
  assert.equal(read.ok, true);
  assert.equal(read.readOnly, false);
  assert.equal(read.value.decisions.length, 9);
  assert.ok(read.value.goal.length > 600);
  assert.equal(parseHandoffProposal(FIXTURE).ok, false, "the strict parser still refuses it");

  await withHypher({ head: { revision: 4, proposal: null } }, async (hypher) => {
    const { env, repo, commit } = world(hypher);
    hypher.store.head.proposal = future(commit);
    const opened = await resumeHere({ env, cwd: repo, destination: "claude-code" });
    assert.equal(opened.status, "ready", opened.note);
    assert.equal(opened.revision, 4);
    const lines = opened.note.split("\n");
    for (const label of ["Hypher handoff", "Tree:", "Constraints:", "Goal:", "Decisions:", "Completed (agent-reported, not verified):", "Unverified:", "Blockers:", "Evidence:", "Sources:", "Next:"]) {
      assert.ok(lines.some((line) => line.startsWith(label)), `the note has a ${label} line`);
    }
    assert.match(opened.note, /Guest checkout only \(agent report\), because Accounts block the pilot\./);
    // The one declared change since 0.1.8: `--full` prints the rest, so the note says to run it (mismatch 8 of the M2 design).
    assert.match(opened.note, /\(1 more: run `hypher resume --full`\)/);
    assert.match(opened.note, /`npm test` exit 0, agent report/);
    assert.match(opened.note, /Next: Fix rounding in src\/cart\/totals\.ts\./);
    assert.doesNotMatch(opened.note, /read-only|cannot read/);
    for (const unknown of ["ledger", "ledgerId", "d-1", "disputes", "Stripe or PayPal", "durationMs", "remoteUrl", "café"]) {
      assert.equal(opened.note.includes(unknown), false, `the note shows ${unknown}`);
    }
    // The local copy keeps what the note does not show, so a save can carry it.
    const state = readWorktreeState(env, repo);
    assert.equal(JSON.stringify(state.proposal.ledger), JSON.stringify(FIXTURE.ledger));
    assert.equal(state.proposal.decisions[0].ledgerId, "d-1");
    assert.equal("remoteUrl" in state.proposal.repo, false);

    // The same through the command an agent runs.
    const io = capture();
    assert.equal(await main(["resume"], { env, cwd: repo, ...io }), 0, io.err.join(""));
    assert.match(io.out.join(""), /Goal: Ship guest checkout for the pilot customers/);
  });
});

test("proof 2: a save carries the unknown fields unchanged, and a replaced item takes its own with it", async () => {
  await withHypher({ accepts: "future", head: { revision: 4, proposal: null } }, async (hypher) => {
    const { env, repo, commit } = world(hypher);
    hypher.store.head.proposal = sealable(commit);
    assert.equal((await resumeHere({ env, cwd: repo, destination: "codex" })).status, "ready");
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const sealed = await sealHere({ env, cwd: repo, agent: "codex", now: 1_760_000_100_000, seal: {
      nextAction: "Polish the receipt copy",
      decisions: [{ decision: "Guests may save a cart", why: "Pilot feedback", replaces: "D1" }],
      evidence: [{ command: "npm run build", exitCode: 0 }],
    } });
    assert.equal(sealed.ok, true, sealed.message);
    assert.equal(hypher.store.head.revision, 5, "the server accepted it");

    const [save] = hypher.saves();
    const sent = save.args.proposal;
    // Top level: byte for byte, in the request as it went out.
    assert.equal(JSON.stringify(sent.ledger), JSON.stringify(FIXTURE.ledger));
    assert.ok(save.raw.includes(JSON.stringify(FIXTURE.ledger)), "the raw request holds the field exactly as the fixture spells it");
    // A carried decision keeps its fields; the replaced one's are gone, and the new one has none.
    assert.deepEqual(sent.decisions.map((item) => item.ledgerId), ["d-2", "d-3", "d-4", "d-5", "d-6", "d-7", "d-8", undefined]);
    assert.equal(JSON.stringify(sent.decisions[0].disputes), JSON.stringify(FIXTURE.decisions[1].disputes));
    assert.equal(JSON.stringify(sent).includes('"d-1"'), false);
    assert.deepEqual(Object.keys(sent.decisions[7]).sort(), ["decision", "reason", "sourceRefs", "supersedes"]);
    assert.equal(sent.decisions[7].supersedes, "Guest checkout only");
    // Sources and evidence: carried ones keep theirs, this session's own have none.
    assert.deepEqual(sent.sources.map((item) => item.origin), ["agent", "agent", undefined]);
    assert.deepEqual(sent.evidence.map((item) => [item.command, item.durationMs]), [["npm run build", undefined], ["npm test", 4210], ["npm run lint", 960]]);
    // repo is this save's own: the extra field inside it is not carried, and the server (strict on repo) accepted.
    assert.equal("remoteUrl" in sent.repo, false);
    assert.ok(Object.keys(sent.repo).every((key) => KNOWN.repo.includes(key)), JSON.stringify(sent.repo));
    // What the CLI keeps locally is what the server holds.
    assert.deepEqual(readWorktreeState(env, repo).proposal, hypher.store.head.proposal);

    // The next save carries them again, from the local copy.
    writeFileSync(path.join(repo, "a.txt"), "three\n");
    const again = await sealHere({ env, cwd: repo, agent: "codex", now: 1_760_000_200_000, seal: { nextAction: "Ship it" } });
    assert.equal(again.ok, true, again.message);
    assert.equal(JSON.stringify(hypher.saves()[1].args.proposal.ledger), JSON.stringify(FIXTURE.ledger));
    assert.equal(hypher.saves()[1].args.proposal.decisions[0].ledgerId, "d-2");
  });
});

test("proof 2, backstop: a server that does not know a carried field refuses it by name, in one line, and nothing is dropped quietly", async () => {
  await withHypher({ head: { revision: 4, proposal: null } }, async (hypher) => {
    const { env, repo, commit } = world(hypher);
    hypher.store.head.proposal = sealable(commit);
    assert.equal((await resumeHere({ env, cwd: repo, destination: "codex" })).status, "ready");
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const sealed = await sealHere({ env, cwd: repo, agent: "codex", seal: { nextAction: "Polish" } });
    assert.equal(sealed.ok, false);
    assert.equal(sealed.message, "Hypher refused the handoff: proposal.ledger is not allowed");
    assert.equal(hypher.saves().length, 1, "no second try with the field cut off");
    assert.equal(hypher.store.head.revision, 4, "nothing was stored");
  });
});

test("proof 3: a handoff newer than version 1 is shown and says it is read-only; a save sends nothing and names the update command", async () => {
  await withHypher({ accepts: "future", head: { revision: 6, proposal: null } }, async (hypher) => {
    const { env, repo, commit } = world(hypher);
    hypher.store.head.proposal = sealable(commit, { schemaVersion: 2 });
    const opened = await resumeHere({ env, cwd: repo, destination: "claude-code" });
    assert.equal(opened.status, "ready", opened.note);
    assert.match(opened.note, /\nGoal: Ship guest checkout\n/);
    assert.match(opened.note, /Next: Fix rounding in src\/cart\/totals\.ts\./);
    assert.ok(opened.note.includes(readOnlyNotice(2)));
    assert.match(opened.note, /this handoff is read-only here\. It is format version 2/);
    assert.ok(opened.note.includes(`\`${UPDATE}\``));
    // The read-only line sits with Hypher's own lines, before the data.
    const lines = opened.note.split("\n");
    assert.ok(lines.findIndex((line) => line.includes("read-only here")) < lines.findIndex((line) => line.startsWith("Constraints:")));

    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const sealed = await sealHere({ env, cwd: repo, agent: "claude-code", seal: { nextAction: "Polish", goal: "Ship it", decisions: [{ decision: "A new one", why: "Because" }] } });
    assert.equal(sealed.ok, false);
    assert.equal(sealed.code, "read-only");
    assert.ok(sealed.message.includes(UPDATE), sealed.message);
    assert.equal(sealed.message.split("\n").length, 1);
    assert.equal(hypher.saves().length, 0, "nothing was sent");
    assert.equal(hypher.store.head.revision, 6);

    // The same through the commands and the MCP tool an agent uses.
    const io = capture();
    assert.equal(await main(["resume"], { env, cwd: repo, ...io }), 0);
    assert.match(io.out.join(""), /read-only here/);
    const refused = capture();
    assert.equal(await main(["seal", "--next", "Polish"], { env, cwd: repo, ...refused }), 1);
    assert.ok(refused.out.join("").includes(UPDATE));
    const session = { env, cwd: repo, clientName: "codex-mcp-client" };
    const viaTool = await handleMessage({ apiKey: null }, { jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "seal", arguments: { nextAction: "Polish" } } }, session);
    assert.equal(viaTool.result.isError, true);
    assert.ok(viaTool.result.content[0].text.includes(UPDATE));
    assert.equal(hypher.saves().length, 0);
  });
});

test("a handoff this CLI cannot read at all says to update with the command that does, not hypher init", async () => {
  await withHypher({ head: { revision: 2, proposal: { schemaVersion: 1, goal: 42 } } }, async (hypher) => {
    const { env, repo } = world(hypher);
    const opened = await resumeHere({ env, cwd: repo, destination: "claude-code" });
    assert.equal(opened.status, "rejected");
    assert.equal(opened.note, `Hypher returned a handoff this CLI cannot read. Update with \`${UPDATE}\`.`);
    assert.equal(opened.note.includes("`hypher init`"), false);
    // A missing or malformed schemaVersion is an error too, never read-only.
    for (const schemaVersion of [undefined, 0, 1.5, "2"]) {
      hypher.store.head.proposal = { ...sealable("a".repeat(40)), schemaVersion };
      assert.equal((await resumeHere({ env, cwd: repo, destination: "claude-code" })).status, "rejected", String(schemaVersion));
    }
  });
});

test("proof 4: writers stay strict; a typo in the seal input is refused and nothing is sent", async () => {
  await withHypher({ accepts: "future", head: { revision: 4, proposal: null } }, async (hypher) => {
    const { env, repo, commit } = world(hypher);
    hypher.store.head.proposal = sealable(commit);
    assert.equal((await resumeHere({ env, cwd: repo, destination: "codex" })).status, "ready");
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const seal = (input) => sealHere({ env, cwd: repo, agent: "codex", seal: input });

    const noNext = await seal({ nextActoin: "Polish" });
    assert.equal(noNext.ok, false);
    assert.match(noNext.message, /The next action is required/);
    const noWhy = await seal({ nextAction: "Polish", decisions: [{ decision: "A new one", becuase: "typo" }] });
    assert.equal(noWhy.ok, false);
    assert.match(noWhy.message, /Say why for "A new one"/);
    const noMatch = await seal({ nextAction: "Polish", decisions: [{ decision: "Replacement", why: "Because", replaces: "D12" }] });
    assert.equal(noMatch.ok, false);
    assert.match(noMatch.message, /No earlier decision matches "D12"/);
    assert.equal(hypher.saves().length, 0, "refused before anything was sent");

    // Only the named input fields are read: an extra one is not copied into the save.
    const parsed = sealFromJson({ nextAction: "Polish", ledger: { revision: 99 }, decisions: [{ decision: "New", why: "Because", ledgerId: "d-99" }] });
    // `open` and `ops` are the ledger inputs (slice 6), `branchRules` and `retireConstraints` the rule upkeep; nothing the agent invents is among the named fields.
    assert.deepEqual(Object.keys(parsed.seal).sort(), ["blockers", "branchRules", "completed", "constraints", "decisions", "evidence", "goal", "nextAction", "open", "ops", "retireConstraints", "unverified"]);
    assert.deepEqual(Object.keys(parsed.seal.decisions[0]).sort(), ["decision", "replaces", "why"]);
    const sealed = await seal({ ...parsed.seal, decisions: [{ decision: "A new one", why: "Because", replaces: "D1", ledgerId: "d-99" }], ledger: { revision: 99 }, extra: 1 });
    assert.equal(sealed.ok, true, sealed.message);
    const sent = hypher.saves()[0].args.proposal;
    assert.equal(JSON.stringify(sent.ledger), JSON.stringify(FIXTURE.ledger), "the carried field, not the one in the input");
    assert.equal("extra" in sent, false);
    assert.equal(sent.decisions.at(-1).ledgerId, undefined);

    // The strict parser and the command reader the server uses stay as strict as they were.
    const valid = knownFieldsV1(parseHandoffProposalLenient(sealable(commit)).value);
    assert.equal(parseHandoffProposal(valid).ok, true);
    assert.deepEqual(parseHandoffProposal({ ...valid, goall: "typo" }), { ok: false, error: "proposal.goall is not allowed" });
    assert.deepEqual(parseHandoffProposal({ ...valid, schemaVersion: 2 }), { ok: false, error: "proposal.schemaVersion must be 1" });
    assert.deepEqual(readHandoffCommand({ proposal: sealable(commit), expectedBaseRevision: 0 }), { ok: false, error: "proposal.ledger is not allowed" });
    assert.match(parseHandoffProposal({ ...valid, decisions: [...valid.decisions, ...FIXTURE.decisions.map(({ decision, reason }) => ({ decision: `${decision} again`, reason }))] }).error, /keeps at most 8 decisions/);
  });
});

test("proof 4, size: a base with nine decisions or a long goal is readable but not saveable, and nothing is sent", async () => {
  await withHypher({ accepts: "future", head: { revision: 4, proposal: null } }, async (hypher) => {
    const { env, repo, commit } = world(hypher);
    hypher.store.head.proposal = future(commit);
    assert.equal((await resumeHere({ env, cwd: repo, destination: "codex" })).status, "ready");
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const nine = await sealHere({ env, cwd: repo, agent: "codex", seal: { nextAction: "Polish", goal: "A short goal" } });
    assert.equal(nine.ok, false);
    assert.match(nine.message, /A handoff keeps at most 8 decisions; this one would have 9/);

    hypher.store.head.proposal = sealable(commit, { goal: FIXTURE.goal });
    assert.equal((await resumeHere({ env, cwd: repo, destination: "codex" })).status, "ready");
    const long = await sealHere({ env, cwd: repo, agent: "codex", seal: { nextAction: "Polish" } });
    assert.equal(long.ok, false);
    assert.equal(long.message, "goal is too long");
    assert.equal(hypher.saves().length, 0);
  });
});

test("proof 6: the 0.1.6 parser, kept as a fixture, still refuses a handoff with evidence; that limit cannot be fixed for installed CLIs", () => {
  const source = readFileSync(new URL("./fixtures/cli-0.1.6/structuredHandoff.mjs", import.meta.url), "utf8");
  assert.equal(/evidence/i.test(source), false, "the fixture is the 0.1.6 file: it has never heard of evidence");
  const withEvidence = knownFieldsV1(parseHandoffProposalLenient(sealable("a".repeat(40))).value);
  assert.equal(withEvidence.evidence.length, 2);
  assert.deepEqual(parseHandoffProposalOf016(withEvidence), { ok: false, error: "proposal.evidence is not allowed" });
  const { evidence: _evidence, ...without } = withEvidence;
  assert.equal(parseHandoffProposalOf016(without).ok, true, "the same handoff without it reads fine");
  // The other two ways a pinned CLI is bricked, which 0.1.8 and later close for themselves.
  assert.deepEqual(parseHandoffProposalOf016({ ...without, ledger: {} }), { ok: false, error: "proposal.ledger is not allowed" });
  assert.deepEqual(parseHandoffProposalOf016({ ...without, schemaVersion: 2 }), { ok: false, error: "proposal.schemaVersion must be 1" });
  assert.match(parseHandoffProposalOf016({ ...without, decisions: FIXTURE.decisions.map(({ decision, reason }) => ({ decision, reason })) }).error, /keeps at most 8 decisions/);
  // The current reader takes all of them.
  assert.equal(parseHandoffProposalLenient(FIXTURE).ok, true);
  assert.equal(CLI_UPDATE_COMMAND, UPDATE);
});
