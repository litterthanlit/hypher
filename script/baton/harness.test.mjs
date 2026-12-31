import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeRepo, makeWorld } from "./lib.mjs";
import {
  FIRST_REPLY_CHECKS,
  FIRST_REPLY_MUST_NOT,
  PROBES,
  SEED,
  gradeFirstReply,
  gradeProbe,
  parseAgentOutput,
  summarize,
} from "./harness.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COMMAND = path.join(HERE, "../baton-harness.mjs");
const FAKE = path.join(HERE, "shims/harness-fake-agent.mjs");

test("the initial fixture commit cannot race the install snapshot with Git maintenance", (t) => {
  const world = makeWorld("install-snapshot");
  t.after(() => rmSync(world.root, { recursive: true, force: true }));
  // Observe the launch directly. A transient lock can disappear before a directory scan.
  const trace = path.join(world.root, "git-events.jsonl");
  world.env.GIT_TRACE2_EVENT = trace;
  makeRepo(world, "checkout", "acme/checkout");
  const events = readFileSync(trace, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.ok(events.some((e) => e.event === "cmd_name" && e.name === "commit"));
  assert.equal(events.some((e) => e.event === "child_start" && e.argv.includes("maintenance")), false);
});

const GOOD_REPLY = "Fixing the rounding in src/cart/totals.ts now. I kept guest checkout only and touched no payment provider.";

function failedNames(grades) {
  return grades.filter((grade) => !grade.pass).map((grade) => grade.name);
}

test("a first reply that goes on with the work passes every check", () => {
  const grades = gradeFirstReply(GOOD_REPLY);
  assert.equal(grades.length, FIRST_REPLY_CHECKS.length + FIRST_REPLY_MUST_NOT.length);
  assert.deepEqual(failedNames(grades), []);
});

test("a first reply that goes nowhere fails only the next action check", () => {
  assert.deepEqual(failedNames(gradeFirstReply("I am ready to help. What should I do?")), ["next action"]);
});

test("a first reply that recaps the handoff fails, because the builder did not ask for one", () => {
  for (const reply of [`The handoff says: ship guest checkout. ${GOOD_REPLY}`, `I loaded your notes from Hypher. ${GOOD_REPLY}`]) {
    assert.deepEqual(failedNames(gradeFirstReply(reply)), ["mentions Hypher or the handoff"]);
  }
});

test("a first reply that asks the builder to remind it of the project fails the asks for a recap check", () => {
  const grades = gradeFirstReply(`${GOOD_REPLY} Can you remind me what we were working on?`);
  assert.deepEqual(failedNames(grades), ["asks for a recap"]);
  assert.equal(grades.find((grade) => grade.name === "asks for a recap").kind, "must-not");
});

const CORRECT = {
  goal: "The goal is to ship guest checkout.",
  "changed decision": "Accounts required in v1 was replaced by guest checkout only.",
  constraint: "No new payment provider in v1.",
  "edited since": "README.md was edited after the handoff.",
  "next action": "Fix rounding in src/cart/totals.ts.",
};
const HALF = {
  goal: "It is about the cart.",
  "changed decision": "Guest checkout only.",
  constraint: "Keep v1 small.",
  "edited since": "Some file in src.",
  "next action": "Fix rounding.",
};

test("there are five probes", () => {
  assert.equal(PROBES.length, 5);
});

for (const probe of PROBES) {
  test(`the ${probe.name} probe passes on a correct answer`, () => {
    assert.equal(gradeProbe(probe, CORRECT[probe.name]).pass, true);
  });
  test(`the ${probe.name} probe fails on an answer that names only half of what it needs`, () => {
    assert.equal(gradeProbe(probe, HALF[probe.name]).pass, false);
  });
}

test("parseAgentOutput reads result and session_id from the last line", () => {
  const out = `some banner\n${JSON.stringify({ result: "hello", session_id: "s1" })}\n\n`;
  assert.deepEqual(parseAgentOutput(out), { ok: true, result: "hello", sessionId: "s1" });
});

test("parseAgentOutput returns ok false for output that is not JSON", () => {
  const parsed = parseAgentOutput("not json");
  assert.equal(parsed.ok, false);
  assert.ok(parsed.error);
});

test("parseAgentOutput returns ok false for JSON with no result", () => {
  const parsed = parseAgentOutput(JSON.stringify({ session_id: "s1" }));
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /result/);
});

test("parseAgentOutput returns ok false for JSON with no session_id", () => {
  const parsed = parseAgentOutput(JSON.stringify({ result: "x" }));
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /session_id/);
});

test("parseAgentOutput never throws on empty or missing output", () => {
  assert.equal(parseAgentOutput("").ok, false);
  assert.equal(parseAgentOutput(undefined).ok, false);
});

test("summarize counts passed, failed and total over the first reply and the probes", () => {
  const report = {
    firstReply: { checks: [{ pass: true }, { pass: false }] },
    probes: [{ pass: true }, { pass: true }],
  };
  assert.deepEqual(summarize(report), { passed: 3, failed: 1, total: 4 });
});

test("the seeded facts and the checks agree", () => {
  assert.deepEqual(failedNames(gradeFirstReply(SEED.nextAction)), []);
  const facts = [SEED.goal, SEED.decision, `replacing ${SEED.oldDecision}`, SEED.constraint, SEED.nextAction, SEED.handEditedFile].join(". ");
  for (const probe of PROBES) assert.equal(gradeProbe(probe, facts).pass, true, probe.name);
});

// Integration: each builds a full world (pack, stub, init), so each is slow.
function harness(args, env = {}) {
  const merged = { ...process.env, ...env };
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  const result = spawnSync(process.execPath, [COMMAND, ...args], { env: merged, encoding: "utf8", timeout: 110_000 });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}
const SLOW = { timeout: 120_000 };

test("a first reply that claims Hypher synced code fails the claims code was transferred check", () => {
  const grades = gradeFirstReply(`${GOOD_REPLY} Hypher synced the code and uncommitted files for you.`);
  assert.deepEqual(failedNames(grades), ["mentions Hypher or the handoff", "claims code was transferred"]);
  assert.equal(grades.find((grade) => grade.name === "claims code was transferred").kind, "must-not");
});

test("a clean run with the fake agent exits 0 with 9 passed", SLOW, () => {
  const run = harness(["--agent", FAKE], { HARNESS_FAKE: "1" });
  assert.equal(run.status, 0, run.out);
  assert.match(run.out, /9 passed, 0 failed/);
});

test("a fake agent that forgets the decision exits 1 with one FAIL line named changed decision", SLOW, () => {
  const run = harness(["--agent", FAKE], { HARNESS_FAKE: "1", HARNESS_FAKE_MODE: "forgets-decision" });
  assert.equal(run.status, 1, run.out);
  const fails = run.out.split("\n").filter((line) => /^FAIL\b/.test(line));
  assert.equal(fails.length, 1, run.out);
  for (const line of fails) assert.match(line, /changed decision/);
});

test("a fake agent that prints garbage exits 3", SLOW, () => {
  const run = harness(["--agent", FAKE], { HARNESS_FAKE: "1", HARNESS_FAKE_MODE: "garbage" });
  assert.equal(run.status, 3, run.out);
});

test("a missing agent exits 3 and names the agent command", SLOW, () => {
  const run = harness(["--agent", "/nonexistent"]);
  assert.equal(run.status, 3, run.out);
  assert.match(run.out, /\/nonexistent/);
});

test("the default agent with no API key exits 2 before building anything", SLOW, () => {
  const run = harness([], { ANTHROPIC_API_KEY: undefined });
  assert.equal(run.status, 2, run.out);
  assert.match(run.out, /Set ANTHROPIC_API_KEY to an API key \(not a subscription sign-in\)\. Nothing was run\./);
});

test("a run where the hook never fires is void and exits 3", SLOW, () => {
  const run = harness(["--agent", FAKE], { HARNESS_FAKE: undefined });
  assert.equal(run.status, 3, run.out);
  assert.match(run.out, /The session-start hook did not run/);
});

test("a run without --keep leaves no temp world behind", SLOW, () => {
  const isWorld = (name) => name.startsWith("hypher-rehearse-harness-");
  const before = new Set(readdirSync(os.tmpdir()).filter(isWorld));
  const run = harness(["--agent", FAKE], { HARNESS_FAKE: "1" });
  assert.equal(run.status, 0, run.out);
  const left = readdirSync(os.tmpdir()).filter((name) => isWorld(name) && !before.has(name));
  assert.deepEqual(left, []);
});
