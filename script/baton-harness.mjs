#!/usr/bin/env node
/**
 * npm run baton:harness [-- --agent <path>] [-- --json] [-- --out <file>] [-- --keep]
 *
 * The thin harness (M3c). It builds the rehearsal's throwaway world (a temp
 * HOME, a repository with a GitHub remote, the npm-pack copy of the CLI, a
 * stub of the Hypher API), seeds two handoffs, edits one file by hand, and then
 * runs a real headless `claude -p` in it. Claude Code's own session-start hook
 * delivers the note. The first reply to "continue" and five probe questions are
 * graded by regular expression: no model grades a model.
 *
 * It needs an Anthropic API key in ANTHROPIC_API_KEY, never a subscription
 * sign-in. Each run makes six model calls. The key is passed to the agent
 * only, and is written to no output.
 *
 * A harness run is not a recording and supports no public claim. One run is
 * one sample; the failures it lists are the result.
 *
 * `--agent` swaps the agent command, so the tests can use a fake agent with no
 * key and no model. Never pass `--bare` to `claude` here: it skips hooks.
 *
 * Exit: 0 every check passed, 1 a check failed, 2 no API key, 3 void or error.
 */
import { parseArgs } from "node:util";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { runHarness } from "./baton/harness.mjs";

const { values } = parseArgs({
  options: {
    agent: { type: "string", default: "claude" },
    mode: { type: "string", default: "cross-agent" },
    json: { type: "boolean" },
    out: { type: "string" },
    keep: { type: "boolean" },
  },
});

if (values.mode !== "cross-agent" && values.mode !== "same-tool-quiet" && values.mode !== "crash-intent") {
  console.error(`Unknown --mode "${values.mode}". Use "cross-agent", "same-tool-quiet", or "crash-intent".`);
  process.exit(3);
}

if (values.agent === "claude" && !process.env.ANTHROPIC_API_KEY) {
  console.error("Set ANTHROPIC_API_KEY to an API key (not a subscription sign-in). Nothing was run.");
  process.exit(2);
}

// A path with a slash is resolved here, because the agent runs in another directory.
const agent = values.agent.includes("/") ? path.resolve(values.agent) : values.agent;
const report = await runHarness({
  agent,
  mode: values.mode,
  keep: Boolean(values.keep),
  onWorld: (root) => { if (values.keep && !values.json) console.log(`world    ${root} (kept)`); },
});
report.agent.command = values.agent;

if (values.out) writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);

if (values.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const line = (grade, reply) => {
    console.log(`${grade.pass ? "PASS" : "FAIL"} ${grade.name}`);
    if (!grade.pass) console.log(`     ${String(reply).replace(/\s+/g, " ").slice(0, 200)}`);
  };
  console.log(`agent    ${report.agent.command}${report.agent.version ? ` (${report.agent.version})` : ""} · hypher-cli ${report.hypherCli ?? "?"} · mode ${report.mode}`);
  for (const check of report.firstReply.checks) line(check, report.firstReply.text);
  for (const probe of report.probes) line(probe, probe.answer);
  if (report.void) console.log(`VOID     ${report.void}`);
  if (report.error) console.log(`ERROR    ${report.error}`);
  console.log(`${report.totals.passed} passed, ${report.totals.failed} failed`);
}

if (report.void || report.error) process.exit(3);
process.exit(report.totals.failed > 0 ? 1 : 0);
