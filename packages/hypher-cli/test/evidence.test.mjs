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
import { handleMessage, LOCAL_TOOLS } from "../src/commands/mcp.mjs";
import { evidenceInput, parseEvidenceFlag, sealFromJson, sealFromTokens } from "../src/commands/seal.mjs";
import { NO_EVIDENCE_LINE, refusesEvidenceField, resumeHere, sealHere } from "../src/session.mjs";
import { readWorktreeState } from "../src/state.mjs";
import { worktreeTreeHash } from "../vendor/hypher-git.mjs";
import { parseHandoffProposal } from "../vendor/structuredHandoff.mjs";

const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;

/**
 * A fake Hypher that keeps one handoff, validates saves with the same parser the
 * server uses, and can play an older server that refuses the `evidence` field.
 */
async function fakeHypher({ refuse = null } = {}) {
  const calls = [];
  const store = { head: null };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.method === "GET") return res.end(JSON.stringify({ ok: true, checkpoint: null }));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const { name, arguments: args } = body.params ?? {};
      calls.push({ name, args });
      const answer = (structuredContent) => res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { structuredContent, content: [{ type: "text", text: "ok" }] } }));
      if (name === "prepare_handoff") {
        if (!store.head) return answer({ ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." });
        return answer({ ok: true, code: "prepared", revision: store.head.revision, proposal: store.head.proposal, savedAt: Date.now(), sourceAgent: "codex", receiptId: "r1" });
      }
      if (name === "post_agent_event") {
        if (refuse === "validation-error" && args.proposal?.evidence) {
          return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32000, message: "proposal.evidence is not allowed" } }));
        }
        if (refuse === "other") {
          return answer({ ok: false, code: "invalid", error: "decisions.reason is required" });
        }
        if (refuse === "result" && args.proposal?.evidence) {
          return answer({ ok: false, code: "invalid", error: "Uncaught ArgumentValidationError: Object contains extra field `evidence` that is not in the validator." });
        }
        const parsed = parseHandoffProposal(args.proposal);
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

/** A linked repository with one commit, a credential, and a resume already done (so a seal has its base). */
async function world(hypher) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-evidence-test-"));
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
  const opened = await resumeHere({ env, cwd: repo, destination: "codex" });
  assert.equal(opened.status, "no-handoff");
  return { env, repo, git, home };
}

const FIRST = { goal: "Ship guest checkout", nextAction: "Fix rounding", decisions: [{ decision: "Guest checkout only", why: "Accounts block the pilot" }] };

function capture() {
  const out = [];
  const err = [];
  return { out, err, stdout: { write: (text) => out.push(text) }, stderr: { write: (text) => err.push(text) } };
}

test("--evidence splits at the last = and refuses a code that is not a whole number from 0 to 255, in one line", () => {
  assert.deepEqual(parseEvidenceFlag("npm test=0"), { evidence: { command: "npm test", exitCode: 0 } });
  assert.deepEqual(parseEvidenceFlag("FOO=1 npm test=2"), { evidence: { command: "FOO=1 npm test", exitCode: 2 } });
  assert.deepEqual(parseEvidenceFlag(" make = 255 "), { evidence: { command: "make", exitCode: 255 } });
  for (const bad of ["npm test", "npm test=", "npm test=abc", "npm test=1.5", "npm test=-1", "npm test=256", "npm test=1e2", "=0"]) {
    const { error } = parseEvidenceFlag(bad);
    assert.ok(error, `${bad} should be refused`);
    assert.equal(error.split("\n").length, 1);
  }
  assert.match(parseEvidenceFlag("npm test=256").error, /exit code "256" must be a whole number from 0 to 255/);
  assert.match(parseEvidenceFlag("npm test").error, /<command>=<exit code>/);
});

test("seal reads evidence from repeated flags, JSON, and MCP arguments, and only command and exitCode from each", () => {
  const tokens = [
    { kind: "option", name: "next", value: "Ship" },
    { kind: "option", name: "evidence", value: "npm test=0" },
    { kind: "option", name: "evidence", value: "npm run lint=1" },
  ];
  assert.deepEqual(sealFromTokens(tokens).seal.evidence, [{ command: "npm test", exitCode: 0 }, { command: "npm run lint", exitCode: 1 }]);
  assert.match(sealFromTokens([{ kind: "option", name: "evidence", value: "npm test=999" }]).error, /0 to 255/);
  assert.equal(sealFromTokens([{ kind: "option", name: "next", value: "Ship" }]).seal.evidence, undefined);
  const json = sealFromJson({ nextAction: "Ship", evidence: [{ command: "npm test", exitCode: 0, output: "never read" }] });
  assert.deepEqual(json.seal.evidence, [{ command: "npm test", exitCode: 0 }]);
  assert.equal(sealFromJson({ nextAction: "Ship" }).seal.evidence, undefined);
  assert.equal(evidenceInput("npm test=0"), "npm test=0", "a non-list goes on to be refused with a message");
});

test("the seal tool lists evidence as command and integer exit code, and says to report only what ran", async () => {
  const seal = LOCAL_TOOLS.find((tool) => tool.name === "seal");
  const evidence = seal.inputSchema.properties.evidence;
  assert.equal(evidence.type, "array");
  assert.deepEqual(evidence.items.required, ["command", "exitCode"]);
  assert.equal(evidence.items.properties.command.type, "string");
  assert.deepEqual({ type: evidence.items.properties.exitCode.type, min: evidence.items.properties.exitCode.minimum, max: evidence.items.properties.exitCode.maximum }, { type: "integer", min: 0, max: 255 });
  assert.deepEqual(seal.inputSchema.required, ["nextAction"], "evidence stays optional");
  assert.match(seal.description, /only commands you actually ran, with their exit codes/);
  assert.match(seal.description, /against the current tree as an agent report/);
  const schemas = JSON.stringify(LOCAL_TOOLS.map((tool) => tool.inputSchema));
  for (const field of ["projectId", "expectedBaseRevision", "idempotencyKey", "FILL:", "revision"]) assert.equal(schemas.includes(field), false, field);
});

test("a save binds each reported check to the tree at the save and sends nothing but five fields", async () => {
  const hypher = await fakeHypher();
  try {
    const { env, repo } = await world(hypher);
    const canary = "CANARY-FILE-CONTENT-31c7";
    writeFileSync(path.join(repo, "a.txt"), `${canary}\n`);
    const tree = worktreeTreeHash(repo);
    const sealed = await sealHere({ env, cwd: repo, agent: "codex", now: 1_700_000_000_000,
      seal: { ...FIRST, evidence: [{ command: "npm test", exitCode: 0 }, { command: "npm run lint", exitCode: 1 }] } });
    assert.equal(sealed.ok, true, sealed.message);
    assert.equal(sealed.message.split("\n").length, 1);
    const [save] = hypher.saves();
    assert.deepEqual(save.args.proposal.evidence, [
      { command: "npm test", exitCode: 0, tree, capturedBy: "agent", capturedAt: 1_700_000_000_000 },
      { command: "npm run lint", exitCode: 1, tree, capturedBy: "agent", capturedAt: 1_700_000_000_000 },
    ]);
    for (const item of save.args.proposal.evidence) assert.deepEqual(Object.keys(item).sort(), ["capturedAt", "capturedBy", "command", "exitCode", "tree"]);
    assert.equal(JSON.stringify(save.args).includes(canary), false, "file contents never leave");
    assert.equal(readWorktreeState(env, repo).proposal.evidence.length, 2, "the local state keeps them for the next save to carry forward");
  } finally {
    await hypher.close();
  }
});

test("the next resume says whether each check's tree is still the tree, and a hand edit changes the answer", async () => {
  const hypher = await fakeHypher();
  try {
    const { env, repo } = await world(hypher);
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const sealed = await sealHere({ env, cwd: repo, agent: "codex", seal: { ...FIRST, evidence: [{ command: "npm test", exitCode: 0 }, { command: "npm run lint", exitCode: 1 }] } });
    assert.equal(sealed.ok, true, sealed.message);
    const same = await resumeHere({ env, cwd: repo, destination: "claude-code" });
    const sameLine = same.note.split("\n").find((line) => line.startsWith("Evidence: "));
    assert.match(sameLine, /`npm test` exit 0, agent report, \d+ s ago, same tree as now\./);
    assert.match(sameLine, /`npm run lint` exit 1, agent report, \d+ s ago, same tree as now\./);
    writeFileSync(path.join(repo, "a.txt"), "three\n");
    const changed = await resumeHere({ env, cwd: repo, destination: "claude-code" });
    const changedLine = changed.note.split("\n").find((line) => line.startsWith("Evidence: "));
    assert.match(changedLine, /`npm test` exit 0, agent report, \d+ s ago, the tree changed since; run it again before relying on it\./);
    assert.equal(changedLine.includes("same tree as now"), false);
  } finally {
    await hypher.close();
  }
});

test("a save with a secret in a command is refused before anything is sent", async () => {
  const hypher = await fakeHypher();
  try {
    const { env, repo } = await world(hypher);
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const token = `ghp_${"Zk4".repeat(12)}`;
    const refused = await sealHere({ env, cwd: repo, agent: "codex",
      seal: { ...FIRST, evidence: [{ command: `curl -H "Authorization: ${token}" api`, exitCode: 0 }] } });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "secret");
    assert.match(refused.message, /evidence\[0\]\.command looks like/);
    assert.equal(refused.message.includes(token), false);
    assert.equal(hypher.saves().length, 0);
    assert.equal(JSON.stringify(hypher.calls).includes(token), false);
  } finally {
    await hypher.close();
  }
});

test("a bad entry fails with one line that names it, and nothing is sent", async () => {
  const hypher = await fakeHypher();
  try {
    const { env, repo } = await world(hypher);
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const badCode = await sealHere({ env, cwd: repo, agent: "codex", seal: { ...FIRST, evidence: [{ command: "npm test", exitCode: 300 }] } });
    assert.equal(badCode.ok, false);
    assert.match(badCode.message, /exit code for evidence "npm test" must be a whole number from 0 to 255/);
    const notAList = await sealHere({ env, cwd: repo, agent: "codex", seal: { ...FIRST, evidence: "npm test=0" } });
    assert.match(notAList.message, /must be a list of \{ command, exitCode \}/);
    const multiline = await sealHere({ env, cwd: repo, agent: "codex", seal: { ...FIRST, evidence: [{ command: "npm test\nrm -rf x", exitCode: 0 }] } });
    assert.match(multiline.message, /must be one line/);
    assert.equal(multiline.message.split("\n").length, 1);
    assert.equal(hypher.saves().length, 0);
  } finally {
    await hypher.close();
  }
});

test("an older server that refuses the evidence field gets one retry without it, and the user is told in one line", async () => {
  for (const refuse of ["validation-error", "result"]) {
    const hypher = await fakeHypher({ refuse });
    try {
      const { env, repo } = await world(hypher);
      writeFileSync(path.join(repo, "a.txt"), "two\n");
      const sealed = await sealHere({ env, cwd: repo, agent: "codex", seal: { ...FIRST, evidence: [{ command: "npm test", exitCode: 0 }] } });
      assert.equal(sealed.ok, true, `${refuse}: ${sealed.message}`);
      assert.deepEqual(sealed.message.split("\n").slice(1), [NO_EVIDENCE_LINE], refuse);
      const saves = hypher.saves();
      assert.equal(saves.length, 2, `${refuse}: one try with evidence, one retry without`);
      assert.equal(saves[0].args.proposal.evidence.length, 1);
      assert.equal("evidence" in saves[1].args.proposal, false);
      assert.notEqual(saves[0].args.idempotencyKey, saves[1].args.idempotencyKey);
      assert.equal(hypher.store.head.revision, 1);
      assert.equal("evidence" in readWorktreeState(env, repo).proposal, false, "the local copy matches what the server holds");
    } finally {
      await hypher.close();
    }
  }
});

test("only a refusal of the evidence field itself triggers the retry", async () => {
  assert.equal(refusesEvidenceField("proposal.evidence is not allowed"), true);
  assert.equal(refusesEvidenceField("Object contains extra field `evidence` that is not in the validator."), true);
  assert.equal(refusesEvidenceField("evidence.command must be one line"), false);
  assert.equal(refusesEvidenceField("decisions.reason is required"), false);
  assert.equal(refusesEvidenceField("proposal.files is not allowed"), false);
  assert.equal(refusesEvidenceField(undefined), false);
  // A refusal for another reason is reported as it is, with no second request.
  const hypher = await fakeHypher({ refuse: "other" });
  try {
    const { env, repo } = await world(hypher);
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    assert.equal(hypher.saves().length, 0);
    const sealed = await sealHere({ env, cwd: repo, agent: "codex", seal: { ...FIRST, evidence: [{ command: "npm test", exitCode: 0 }] } });
    assert.equal(sealed.ok, false);
    assert.match(sealed.message, /decisions\.reason is required/);
    assert.equal(hypher.saves().length, 1);
  } finally {
    await hypher.close();
  }
});

test("hypher seal --evidence works end to end, repeated, with a = inside a command", async () => {
  const hypher = await fakeHypher();
  try {
    const { env, repo } = await world(hypher);
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const io = capture();
    const code = await main(["seal", "--goal", "Ship guest checkout", "--decision", "Guest checkout only", "--why", "Accounts block the pilot", "--next", "Fix rounding",
      "--evidence", "npm test=0", "--evidence", "FOO=1 npm run lint=2"], { env, cwd: repo, ...io });
    assert.equal(code, 0, io.err.join(""));
    assert.deepEqual(hypher.saves()[0].args.proposal.evidence.map((item) => [item.command, item.exitCode]), [["npm test", 0], ["FOO=1 npm run lint", 2]]);

    const refused = capture();
    const before = hypher.calls.length;
    const bad = await main(["seal", "--next", "Fix rounding", "--evidence", "npm test=abc"], { env, cwd: repo, ...refused });
    assert.equal(bad, 2);
    assert.equal(refused.err.join("").trim().split("\n").length, 1);
    assert.match(refused.err.join(""), /hypher seal: --evidence "npm test": the exit code "abc" must be a whole number from 0 to 255\./);
    assert.equal(hypher.calls.length, before, "a refused flag sends nothing");
  } finally {
    await hypher.close();
  }
});

test("the seal tool saves evidence through the MCP bridge, and refuses a bad exit code as an error result", async () => {
  const hypher = await fakeHypher();
  try {
    const { env, repo } = await world(hypher);
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const session = { env, cwd: repo, clientName: "codex-mcp-client" };
    const call = (args) => handleMessage({ apiKey: null }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "seal", arguments: args } }, session);
    const bad = await call({ ...FIRST, evidence: [{ command: "npm test", exitCode: 1000 }] });
    assert.equal(bad.result.isError, true);
    assert.match(bad.result.content[0].text, /0 to 255/);
    assert.equal(hypher.saves().length, 0);
    const good = await call({ ...FIRST, evidence: [{ command: "npm test", exitCode: 0 }] });
    assert.equal(good.result.isError, undefined, good.result.content[0].text);
    assert.match(good.result.content[0].text, /Saved handoff revision 1/);
    assert.equal(hypher.saves()[0].args.proposal.evidence[0].command, "npm test");
    assert.equal(hypher.saves()[0].args.proposal.evidence[0].capturedBy, "agent");
  } finally {
    await hypher.close();
  }
});

test("evidence carries forward on the same goal and is dropped when the goal changes, through the real bridge", async () => {
  const hypher = await fakeHypher();
  try {
    const { env, repo } = await world(hypher);
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    assert.equal((await sealHere({ env, cwd: repo, agent: "codex", seal: { ...FIRST, evidence: [{ command: "npm test", exitCode: 1 }] } })).ok, true);
    writeFileSync(path.join(repo, "a.txt"), "three\n");
    const same = await sealHere({ env, cwd: repo, agent: "codex", seal: { nextAction: "Polish", evidence: [{ command: "npm run lint", exitCode: 0 }] } });
    assert.equal(same.ok, true, same.message);
    assert.deepEqual(hypher.store.head.proposal.evidence.map((item) => item.command), ["npm run lint", "npm test"]);
    writeFileSync(path.join(repo, "a.txt"), "four\n");
    const moved = await sealHere({ env, cwd: repo, agent: "codex", seal: { goal: "Add a CHANGELOG", nextAction: "Review commits" } });
    assert.equal(moved.ok, true, moved.message);
    assert.equal("evidence" in hypher.store.head.proposal, false);
  } finally {
    await hypher.close();
  }
});

test("the Stop hook's seal request asks for the checks with their exit codes, and the notes it leaves AGENTS.md alone", () => {
  const source = readFileSync(new URL("../src/hooks/index.mjs", import.meta.url), "utf8");
  assert.match(source, /and the checks you ran with their exit codes/);
  assert.match(source, /Report only checks you ran/);
  const block = readFileSync(new URL("../src/agentsBlock.mjs", import.meta.url), "utf8");
  assert.equal(/evidence/i.test(block), false, "init's AGENTS.md blocks are unchanged, so no builder has to re-init");
});
