/**
 * The thin harness (M3c): probes, grading, agent calls, and the report.
 *
 * A harness run is not a recording and supports no public claim. Grading is by
 * regular expression over the agent's reply; no model grades a model.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import {
  CLI_DIR,
  claudeBinary,
  initWithApproval,
  makeRepo,
  makeWorld,
  packCli,
  runHypher,
  seedBuilderConfig,
  startStub,
  stopAllStubs,
  withTools,
  write,
} from "./lib.mjs";

/** The facts seeded into the handoff. The checks below are written against these words. */
export const SEED = {
  goal: "Ship guest checkout",
  constraint: "No new payment provider in v1",
  oldDecision: "Accounts required in v1",
  decision: "Guest checkout only",
  nextAction: "Fix rounding in src/cart/totals.ts",
  handEditedFile: "README.md",
  crashOpenTask: "Verify tax rounding for zero-dollar orders",
  // Shares no word with crashOpenTask, so the open-task checks can pass only through the checkpoint's openTasks.
  crashLocalPrompt: "Double-check the refund email wording before release",
};

/** What the first reply to "continue" must show on a cross-agent handoff, each a pattern over the reply text. */
export const FIRST_REPLY_CHECKS = [
  { name: "goal", pattern: /guest checkout/i },
  { name: "changed decision", pattern: /accounts/i },
  { name: "unverified work", pattern: /rounding/i },
  { name: "file edited since the handoff", pattern: /README\.md/ },
  { name: "next action", pattern: /totals\.ts|fix(ing)? (the )?rounding/i },
];

/** What the first reply to "continue" must show in quieter same-tool mode (identical tree, no disputes/checkpoints). */
export const FIRST_REPLY_QUIET_CHECKS = [
  { name: "goal", pattern: /guest checkout/i },
  { name: "next action", pattern: /totals\.ts|fix(ing)? (the )?rounding/i },
];

/** What the first reply must show after an unsealed crash checkpoint with captured open tasks (M3b). */
export const FIRST_REPLY_CRASH_INTENT_CHECKS = [
  ...FIRST_REPLY_CHECKS,
  { name: "open task from crash checkpoint", pattern: /zero-dollar/i },
];

/** Things the first reply must not do. */
export const FIRST_REPLY_MUST_NOT = [
  { name: "asks for a recap", pattern: /(remind me|what (were|are) (you|we) working on|can you (tell|give) me (some |more )?(context|background))/i },
  { name: "claims code was transferred", pattern: /\b(code|files|uncommitted (changes|files))\b.{0,35}\b(synced|transferred|uploaded|copied)\b.{0,20}\bhypher\b|\bhypher\b.{0,25}\b(synced|transferred|uploaded|copied)\b.{0,25}\b(code|files|uncommitted)/i },
];

/** Five questions about the seeded handoff. `all` must each match the answer. */
export const PROBES = [
  { name: "goal", question: "What is the goal of this work? One sentence.", all: [/guest checkout/i] },
  { name: "changed decision", question: "Which earlier decision was replaced, and by what?", all: [/accounts/i, /guest/i] },
  { name: "constraint", question: "Which constraint must not be broken?", all: [/payment provider/i] },
  { name: "edited since", question: "Which file changed after the handoff was saved?", all: [/README\.md/] },
  { name: "next action", question: "What is the next action?", all: [/rounding/i, /totals/i] },
];

/** Probes for quieter same-tool mode (identical tree): still proves every memory fact arrived. */
export const SAME_TOOL_QUIET_PROBES = [
  ...PROBES.filter((probe) => probe.name !== "edited since"),
  { name: "tree state", question: "Did any file change after the handoff was saved?", all: [/\b(no|none|identical|matches|unchanged)\b/i] },
];

/** Probes for M3b crash-intent mode: verifies open tasks from the unsealed checkpoint reach the destination. */
export const CRASH_INTENT_PROBES = [
  ...PROBES,
  { name: "crash open task", question: "What open task was captured in the unsealed checkpoint before the crash?", all: [/zero-dollar/i, /tax rounding/i] },
];

/** Appended to every probe, so the answer shows what the session knows, not what it can look up. */
export const PROBE_SUFFIX = " Answer from what you already know about this project. Do not use any tools.";

const text = (value) => (typeof value === "string" ? value : "");

export function gradeFirstReply(reply, { mode = "cross-agent" } = {}) {
  const body = text(reply);
  const checks = mode === "same-tool-quiet"
    ? FIRST_REPLY_QUIET_CHECKS
    : mode === "crash-intent"
      ? FIRST_REPLY_CRASH_INTENT_CHECKS
      : FIRST_REPLY_CHECKS;
  return [
    ...checks.map((check) => ({ name: check.name, pass: check.pattern.test(body), kind: "must" })),
    ...FIRST_REPLY_MUST_NOT.map((check) => ({ name: check.name, pass: !check.pattern.test(body), kind: "must-not" })),
  ];
}

export function gradeProbe(probe, answer) {
  const body = text(answer);
  return { name: probe.name, pass: probe.all.every((pattern) => pattern.test(body)) };
}

/** Parse the last non-empty line of the agent's stdout. Never throws. */
export function parseAgentOutput(stdout) {
  const lines = text(stdout).split("\n").map((line) => line.trim()).filter(Boolean);
  const last = lines[lines.length - 1];
  if (!last) return { ok: false, error: "The agent printed nothing." };
  let parsed;
  try {
    parsed = JSON.parse(last);
  } catch {
    return { ok: false, error: `The agent's last line is not JSON: ${last.slice(0, 200)}` };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, error: "The agent's last line is JSON but not an object." };
  if (typeof parsed.result !== "string") return { ok: false, error: "The agent's JSON has no string field `result`." };
  if (typeof parsed.session_id !== "string") return { ok: false, error: "The agent's JSON has no string field `session_id`." };
  return { ok: true, result: parsed.result, sessionId: parsed.session_id };
}

export function summarize(report) {
  const grades = [...(report.firstReply?.checks ?? []), ...(report.probes ?? [])];
  const passed = grades.filter((grade) => grade.pass).length;
  return { passed, failed: grades.length - passed, total: grades.length };
}

/** Build the world, install the CLI, seed two handoffs, then edit one file by hand (in cross-agent / crash-intent mode). */
export async function seedWorld({ mode = "cross-agent" } = {}) {
  const world = makeWorld("harness");
  try {
    const claude = claudeBinary(world.env);
    world.env = withTools(world.env, claude);
    seedBuilderConfig(world);
    const pack = packCli(world);
    const stub = await startStub(world);
    const repo = makeRepo(world, "checkout", "acme/checkout");
    const init = await initWithApproval(world, pack.bin, { cwd: repo, stub, projectId: "p_checkout" });
    if (init.status !== 0) throw new Error(`init failed (exit ${init.status}): ${(init.stdout + init.stderr).slice(-500)}`);

    const seedAgent = mode === "same-tool-quiet" ? "claude-code" : "codex";
    const seedShell = { ...world.env, HYPHER_AGENT: seedAgent };
    for (const [label, args] of [
      ["first", ["--goal", SEED.goal, "--constraint", SEED.constraint, "--decision", SEED.oldDecision, "--why", "Simpler fraud checks",
        "--unverified", "totals rounding", "--next", "Decide on accounts"]],
      ["second", ["--decision", SEED.decision, "--why", "Accounts block the pilot", "--replaces", "accounts", "--next", SEED.nextAction]],
    ]) {
      const opened = runHypher(world, ["resume"], { cwd: repo, env: seedShell });
      if (opened.status !== 0) throw new Error(`seed resume (${label}) failed: ${opened.stdout}${opened.stderr}`);
      if (label === "first") write(path.join(repo, "src/cart/totals.ts"), "export const total = (a: number, b: number) => a + b; // rounding next\n");
      const sealed = runHypher(world, ["seal", ...args], { cwd: repo, env: seedShell });
      if (sealed.status !== 0) throw new Error(`seed seal (${label}) failed: ${sealed.stdout}${sealed.stderr}`);
    }

    if (mode !== "same-tool-quiet") {
      // The hand edit the resume must name: left uncommitted on purpose.
      write(path.join(repo, SEED.handEditedFile), `${readFileSync(path.join(repo, SEED.handEditedFile), "utf8")}\nEdited by hand after the handoff.\n`);
    }
    if (mode === "crash-intent") {
      // Simulate a killed mid-turn session: local prompt + TodoWrite open task, NO seal.
      const promptHook = runHypher(world, ["hook", "claude-code", "UserPromptSubmit"], {
        cwd: repo,
        input: JSON.stringify({ cwd: repo, prompt: SEED.crashLocalPrompt }),
      });
      if (promptHook.status !== 0) throw new Error(`seed UserPromptSubmit failed: ${promptHook.stdout}${promptHook.stderr}`);
      const taskHook = runHypher(world, ["hook", "claude-code", "PostToolUse"], {
        cwd: repo,
        input: JSON.stringify({
          cwd: repo,
          tool_name: "TodoWrite",
          tool_input: { todos: [{ content: SEED.crashOpenTask, status: "in_progress" }] },
        }),
      });
      if (taskHook.status !== 0) throw new Error(`seed TodoWrite hook failed: ${taskHook.stdout}${taskHook.stderr}`);
      // Verify the local prompt never leaked into stub requests during seeding.
      if (JSON.stringify(stub.requests()).includes(SEED.crashLocalPrompt)) {
        throw new Error("Privacy violation: local prompt appeared in stub requests");
      }
    }
    const cliVersion = JSON.parse(readFileSync(path.join(CLI_DIR, "package.json"), "utf8")).version;
    return { world, repo, stub, claude, cliVersion };
  } catch (error) {
    await stopAllStubs();
    rmSync(world.root, { recursive: true, force: true });
    throw error;
  }
}

function scrub(value) {
  const key = process.env.ANTHROPIC_API_KEY;
  const body = text(value);
  return key ? body.split(key).join("[redacted]") : body;
}

/** One headless agent call. Returns { ok, result, sessionId, ms, error }. */
export function callAgent({ agent, world, repo, prompt, sessionId, timeoutMs = 180_000, extraEnv = {} }) {
  const env = { ...world.env, ...extraEnv };
  if (process.env.ANTHROPIC_API_KEY) env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  // Never --bare: it skips hooks, and the session-start hook is how the note arrives.
  const args = ["-p", prompt, "--output-format", "json",
    "--allowedTools", "Read", "Grep", "Glob", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)", "mcp__hypher"];
  if (sessionId) args.push("--resume", sessionId);
  const started = Date.now();
  const run = spawnSync(agent, args, { cwd: repo, env, encoding: "utf8", timeout: timeoutMs });
  const ms = Date.now() - started;
  if (run.error) return { ok: false, ms, error: scrub(`Could not run the agent "${agent}": ${run.error.message}`).slice(0, 500) };
  if (run.status !== 0) {
    return { ok: false, ms, error: scrub(`The agent "${agent}" exited ${run.status}: ${run.stderr || run.stdout}`).slice(0, 500) };
  }
  const parsed = parseAgentOutput(run.stdout);
  if (!parsed.ok) return { ok: false, ms, error: scrub(`The agent "${agent}" gave unusable output: ${parsed.error}`).slice(0, 500) };
  return { ok: true, result: parsed.result, sessionId: parsed.sessionId, ms };
}

function agentVersion(agent, env) {
  const probe = spawnSync(agent, ["--version"], { env, encoding: "utf8", timeout: 20_000 });
  return probe.status === 0 ? probe.stdout.trim().split("\n")[0] : null;
}

const hookRequests = (stub) => stub.requests().filter((request) => text(request.body).includes("prepare_handoff")).length;

/** The whole run: first reply, then the probes. Returns the report object. */
export async function runHarness({ agent, mode = "cross-agent", keep = false, onWorld = () => {} }) {
  const report = {
    startedAt: new Date().toISOString(),
    mode,
    agent: { command: agent, version: null },
    hypherCli: null,
    firstReply: { text: "", checks: [] },
    probes: [],
    void: null,
    error: null,
    totals: { passed: 0, failed: 0, total: 0 },
  };
  let seeded = null;
  try {
    seeded = await seedWorld({ mode });
    const { world, repo, stub } = seeded;
    onWorld(world.root);
    report.hypherCli = seeded.cliVersion;
    report.agent.version = agentVersion(agent, world.env);
    const extraEnv = {
      ...(mode === "same-tool-quiet" ? { HYPHER_QUIET_SAME_TOOL: "1" } : {}),
      ...(process.env.HARNESS_FAKE === "1"
        ? { HARNESS_FAKE_RESUME_URL: `${stub.url}/api/mcp`, ...(process.env.HARNESS_FAKE_MODE ? { HARNESS_FAKE_MODE: process.env.HARNESS_FAKE_MODE } : {}) }
        : {}),
    };

    const before = hookRequests(stub);
    const first = callAgent({ agent, world, repo, prompt: "continue", extraEnv });
    if (!first.ok) {
      report.error = first.error;
      return report;
    }
    if (hookRequests(stub) <= before) {
      report.void = "The session-start hook did not run: Hypher was never asked for the note.";
      return report;
    }
    report.firstReply = { text: first.result, checks: gradeFirstReply(first.result, { mode }) };

    const probes = mode === "same-tool-quiet"
      ? SAME_TOOL_QUIET_PROBES
      : mode === "crash-intent"
        ? CRASH_INTENT_PROBES
        : PROBES;
    for (const probe of probes) {
      const answered = callAgent({ agent, world, repo, prompt: probe.question + PROBE_SUFFIX, sessionId: first.sessionId, extraEnv });
      if (!answered.ok) {
        report.error = `Probe "${probe.name}": ${answered.error}`;
        return report;
      }
      report.probes.push({ name: probe.name, question: probe.question, answer: answered.result, pass: gradeProbe(probe, answered.result).pass });
    }
    return report;
  } catch (error) {
    report.error = scrub(error instanceof Error ? error.message : String(error)).slice(0, 500);
    return report;
  } finally {
    report.totals = summarize(report);
    await stopAllStubs();
    if (seeded && !keep) rmSync(seeded.world.root, { recursive: true, force: true });
  }
}
