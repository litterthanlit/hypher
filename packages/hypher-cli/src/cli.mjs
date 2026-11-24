/**
 * `hypher` entry point. Each command gets an `io` object so tests can run it
 * in process with a temp HOME.
 */
import { parseArgs } from "node:util";
import { CLI_VERSION } from "./env.mjs";

const COMMANDS = {
  init: () => import("./commands/init.mjs"),
  link: () => import("./commands/link.mjs"),
  uninstall: () => import("./commands/uninstall.mjs"),
  doctor: () => import("./commands/doctor.mjs"),
  status: () => import("./commands/status.mjs"),
  resume: () => import("./commands/resume.mjs"),
  seal: () => import("./commands/seal.mjs"),
  verify: () => import("./commands/verify.mjs"),
  approve: () => import("./commands/approve.mjs"),
  retire: () => import("./commands/retire.mjs"),
  note: () => import("./commands/note.mjs"),
  dont: () => import("./commands/dont.mjs"),
  search: () => import("./commands/search.mjs"),
  seed: () => import("./commands/seed.mjs"),
  ack: () => import("./commands/ack.mjs"),
  mcp: () => import("./commands/mcp.mjs"),
  hook: () => import("./commands/hook.mjs"),
};

const OPTIONS = {
  yes: { type: "boolean", short: "y" },
  json: { type: "boolean" },
  last: { type: "boolean" },
  full: { type: "boolean" },
  "dry-run": { type: "boolean" },
  "no-browser": { type: "boolean" },
  "no-path": { type: "boolean" },
  reconnect: { type: "boolean" },
  retired: { type: "boolean" },
  all: { type: "boolean" },
  repo: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  goal: { type: "string" },
  next: { type: "string" },
  run: { type: "string" },
  reason: { type: "string" },
  decision: { type: "string", multiple: true },
  why: { type: "string", multiple: true },
  replaces: { type: "string", multiple: true },
  constraint: { type: "string", multiple: true },
  completed: { type: "string", multiple: true },
  unverified: { type: "string", multiple: true },
  blocker: { type: "string", multiple: true },
  open: { type: "string", multiple: true },
  evidence: { type: "string", multiple: true },
  source: { type: "string" },
  agent: { type: "string" },
  session: { type: "string" },
  stdin: { type: "boolean" },
};

export const HELP = `hypher ${CLI_VERSION} · Pilot · M0 switch & M2 ledger recorded; Pull the plug not yet recorded

Usage: hypher <command>

  init        Connect this computer (one browser approval); add Claude Code and Codex hooks
              [--yes: never ask in the terminal] [--json: one JSON summary] [--no-browser]
              [--no-path: leave your shell's PATH alone] [--reconnect: replace a revoked key]
              [--repo: write the cloud kit into this repository for Claude Code cloud sessions; commit it yourself]
  link        Bind this repository to a Hypher project (one browser approval)
  doctor      Check every piece and print the fix for anything red
  status      What is installed; --last shows exactly what was last sent
  resume      Print the handoff note for this repository and its truth check
              [--full: every item the note cut; with a decision ledger, all of it] [--json]
  seal        Save a handoff: --next "…" [--decision "…" --why "…" [--replaces "…"]]
              [--evidence "<command>=<exit code>": a check you ran] or JSON on stdin
              [--open "…": a task still open; with a decision ledger, --replaces takes an ID like d-3]
  verify      Opt-in re-runner for checks recorded on the latest handoff or checkpoint
              [--dry-run: list runnable checks without executing] [--yes: run without prompting] [--run <N>]
  approve     Approve a ledger decision (d-N) or promote an agent constraint (c-N) to human standing
  retire      Retire an active ledger decision (d-N) or constraint (c-N) [--reason "why"]
  note        Save a quick note to the linked project (or Inbox) without leaving the terminal
  dont        Record a standing constraint for the linked project
  search      Search ledger decisions, constraints, goals, tasks, and blockers [--retired] [--all]
  seed        Opt-in cold-start import of rules from CLAUDE.md, AGENTS.md, and .cursor/rules [--dry-run] [--yes]
  ack         Acknowledge the handoff this session read
  mcp         Run the stdio MCP bridge: resume, seal, acknowledge (for any MCP client)
  uninstall   Remove exactly what init added and revoke the key
              [--repo: remove only the cloud kit from this repository]

Only hashes, file names, repository and commit identity, and agent-written
handoff text leave this machine. Never code, diffs, or transcripts.`;

/**
 * @param {string[]} argv
 * @param {{ env?: NodeJS.ProcessEnv, cwd?: string, stdout?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream, stdin?: NodeJS.ReadableStream, isTTY?: boolean }} [options]
 * @returns {Promise<number>}
 */
export async function main(argv, options = {}) {
  const io = {
    env: options.env ?? process.env,
    cwd: options.cwd ?? process.cwd(),
    stdout: options.stdout ?? process.stdout,
    stderr: options.stderr ?? process.stderr,
    stdin: options.stdin ?? process.stdin,
    isTTY: options.isTTY ?? Boolean(process.stdout.isTTY && process.stdin.isTTY),
    out(line = "") { this.stdout.write(`${line}\n`); },
    err(line = "") { this.stderr.write(`${line}\n`); },
  };
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true, tokens: true });
  } catch (error) {
    io.err(`hypher: ${error instanceof Error ? error.message : String(error)}`);
    io.err("Run `hypher --help`.");
    return 2;
  }
  const [command, ...rest] = parsed.positionals;
  if (parsed.values.version && !command) {
    io.out(CLI_VERSION);
    return 0;
  }
  if (!command || parsed.values.help || command === "help") {
    io.out(HELP);
    return command || parsed.values.help ? 0 : 2;
  }
  const load = COMMANDS[command];
  if (!load) {
    io.err(`hypher: unknown command "${command}". Run \`hypher --help\`.`);
    return 2;
  }
  const module = await load();
  return await module.run({ args: rest, flags: parsed.values, tokens: parsed.tokens, io });
}
