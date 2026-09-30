#!/usr/bin/env node
/**
 * npm run baton:rehearse [-- --part 1] [-- --sabotage] [-- --only <check>]
 *
 * A hermetic rehearsal of Baton: a temp HOME, temp git repositories with a
 * GitHub remote, the npm-pack copy of the CLI that `init` installs, hooks run
 * from settings.json the way Claude Code runs them, and a stub of the Hypher
 * API that reuses hypher-web/shared. `claude` runs only for config commands,
 * as a shim when absent. It proves the code, not the switch: the recording on
 * a Mac still decides what may be claimed.
 */
import { parseArgs } from "node:util";
import { rmSync } from "node:fs";
import path from "node:path";
import { CHECKS, CheckFailed } from "./baton/checks.mjs";
import {
  claudeBinary,
  codexBinary,
  codexHooksList,
  initWithApproval,
  makeRepo,
  makeWorld,
  packCli,
  runHypher,
  seedBuilderConfig,
  snapshotFiles,
  startStub,
  stopAllStubs,
  trustCodexHooks,
  withTools,
  write,
} from "./baton/lib.mjs";

const { values } = parseArgs({
  options: {
    part: { type: "string" },
    sabotage: { type: "boolean" },
    only: { type: "string", multiple: true },
    keep: { type: "boolean" },
  },
});

const part = values.part ? Number(values.part) : null;
const sabotage = Boolean(values.sabotage);
const selected = CHECKS.filter((check) => (part === null || check.part === part)
  && (!values.only || values.only.includes(check.name)));

const SEED = {
  goal: "Ship guest checkout",
  constraint: "No new payment provider in v1",
  oldDecision: "Accounts required in v1",
  decision: "Guest checkout only",
  nextAction: "Fix rounding in src/cart/totals.ts",
};

let worldRoot = null;

async function setup() {
  const world = makeWorld("main");
  worldRoot = world.root;
  const claude = claudeBinary(world.env);
  const codex = codexBinary(world.env);
  world.env = withTools(world.env, claude, codex);
  seedBuilderConfig(world);
  const preInstall = snapshotFiles(world.home);
  const pack = packCli(world);
  let stub = await startStub(world);
  const repo = makeRepo(world, "checkout", "acme/checkout");
  const ctx = {
    world, claude, codex, pack, repo, preInstall, seed: SEED, transcripts: {}, codexTrust: null, init: null,
    get stub() { return stub; },
    async restartStub() { stub = await startStub(world, { port: stub.port }); },
    transcript(sessionId) {
      if (!ctx.transcripts[sessionId]) {
        const file = path.join(world.root, "transcripts", `${sessionId}.jsonl`);
        write(file, `${JSON.stringify({ type: "user", message: { content: "continue" } })}\n`);
        ctx.transcripts[sessionId] = file;
      }
      return ctx.transcripts[sessionId];
    },
  };
  console.log(`world    ${world.root} (temp HOME, CLAUDE_CONFIG_DIR, CODEX_HOME, XDG dirs)`);
  console.log(`claude   ${claude.kind === "real" ? `real ${claude.version}, config commands only` : "shim (claude not installed), config commands only"}`);
  console.log(`codex    ${codex.kind === "real" ? `real ${codex.version}, config commands only` : "shim (codex not installed), config commands only"}`);
  console.log(`cli      npm pack → ${path.basename(pack.tarball)}`);
  console.log(`stub     ${stub.url} (reuses hypher-web/shared validators and note renderer)`);

  const init = await initWithApproval(world, pack.bin, { cwd: repo, stub, projectId: "p_checkout" });
  if (init.status !== 0) {
    const reason = (init.stdout + init.stderr).split("\n").filter((line) => /✗|Error|error/.test(line)).join(" | ");
    throw new Error(`init failed (exit ${init.status}): ${reason || init.stdout.slice(-300)}`);
  }
  console.log(`init     exit 0 in ${init.ms} ms · one simulated browser approval`);
  ctx.init = init;

  // The one human step in Codex, simulated: /hooks, approve Hypher. Codex's own view before and after.
  const before = (await codexHooksList(world, repo)) ?? [];
  const trusted = await trustCodexHooks(world, repo);
  const after = (await codexHooksList(world, repo)) ?? [];
  ctx.codexTrust = { before, trusted, after };
  console.log(`codex    /hooks simulated: ${trusted.length} Hypher hooks trusted (Codex reported ${before.filter((hook) => hook.command.includes("hook codex") && hook.trustStatus !== "trusted").length} untrusted before)`);

  // The seed: a Codex session through the shell door writes the first handoff,
  // and a second one changes a decision. Claude Code sessions resume from it.
  const codexShell = { ...world.env, HYPHER_AGENT: "codex" };
  for (const [label, args] of [
    ["first", ["--goal", SEED.goal, "--constraint", SEED.constraint, "--decision", SEED.oldDecision, "--why", "Simpler fraud checks",
      "--unverified", "totals rounding", "--next", "Decide on accounts"]],
    ["second", ["--decision", SEED.decision, "--why", "Accounts block the pilot", "--replaces", "accounts", "--next", SEED.nextAction]],
  ]) {
    const opened = runHypher(world, ["resume"], { cwd: repo, env: codexShell });
    if (opened.status !== 0) throw new Error(`seed resume (${label}) failed: ${opened.stdout}${opened.stderr}`);
    if (label === "first") write(path.join(repo, "src/cart/totals.ts"), "export const total = (a: number, b: number) => a + b; // rounding next\n");
    const sealed = runHypher(world, ["seal", ...args], { cwd: repo, env: codexShell });
    if (sealed.status !== 0) throw new Error(`seed seal (${label}) failed: ${sealed.stdout}${sealed.stderr}`);
  }
  return ctx;
}

async function main() {
  console.log(`Baton rehearsal${part ? ` · part ${part}` : ""}${sabotage ? " · SABOTAGE (every check must FAIL)" : ""}`);
  let ctx = null;
  let setupError = null;
  try {
    ctx = await setup();
  } catch (error) {
    setupError = error instanceof Error ? error.message : String(error);
    console.log(`setup    FAILED: ${setupError}`);
  }
  console.log("");
  const results = [];
  for (const check of selected) {
    let line;
    try {
      if (setupError) throw new CheckFailed(`setup failed: ${setupError}`);
      const detail = await check.run(ctx, sabotage);
      line = { name: check.name, pass: true, detail };
    } catch (error) {
      const message = error instanceof CheckFailed ? error.message : `error: ${error instanceof Error ? error.stack?.split("\n").slice(0, 2).join(" ") : String(error)}`;
      line = { name: check.name, pass: false, detail: message };
    }
    results.push(line);
    console.log(`${line.pass ? "PASS" : "FAIL"} ${line.name.padEnd(13)} ${String(line.detail).replace(/\s+/g, " ").slice(0, 1200)}`);
  }
  await stopAllStubs();
  const failed = results.filter((result) => !result.pass).length;
  console.log("");
  console.log(`${results.length - failed} passed, ${failed} failed${sabotage ? " (sabotage: all must fail)" : ""}`);
  if (worldRoot && !values.keep) rmSync(worldRoot, { recursive: true, force: true });
  return failed === 0 ? 0 : 1;
}

process.exitCode = await main();
