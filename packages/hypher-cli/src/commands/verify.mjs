/**
 * `hypher verify`: opt-in destination re-runner for checks recorded on the
 * latest handoff or checkpoint (M3b Slice 4).
 *
 * Guardrails:
 * - NEVER runs automatically at SessionStart or inside any hook.
 * - Lists exact commands and asks for confirmation (`[y/N]`) in interactive
 *   mode, or requires `--yes` in non-interactive shells (`--dry-run` prints
 *   candidates without executing anything).
 * - Refuses commands outside the check-verb allowlist or carrying secrets.
 * - Records only `{ command, exitCode, tree, capturedBy: "hook", capturedAt }`
 *   locally; command output is NEVER uploaded.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseCheckCommand, recordLocalEvidence } from "../evidence.mjs";
import { readRepoIdentity, takeSnapshot } from "../snapshot.mjs";
import { readWorktreeState } from "../state.mjs";

async function confirmInteractive(io, question) {
  io.stdout.write(question);
  const rl = createInterface({ input: io.stdin, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      const answer = String(line ?? "").trim().toLowerCase();
      return answer === "y" || answer === "yes";
    }
    return false;
  } finally {
    rl.close();
  }
}

/** Collect deduplicated candidate checks from the resumed handoff and latest checkpoint. */
export function collectVerifyCandidates(state) {
  const out = [];
  const seen = new Set();
  const sources = [
    ...(Array.isArray(state?.checkpointEvidence) ? state.checkpointEvidence : []),
    ...(Array.isArray(state?.proposal?.evidence) ? state.proposal.evidence : []),
  ];
  for (const item of sources) {
    if (!item || typeof item.command !== "string") continue;
    const command = item.command.trim();
    if (!command || seen.has(command)) continue;
    seen.add(command);
    const parsed = parseCheckCommand(command);
    out.push({
      command,
      exitCode: item.exitCode,
      tree: item.tree,
      capturedBy: item.capturedBy === "hook" ? "hook" : "agent",
      safe: Boolean(parsed),
      parsed,
    });
  }
  return out;
}

function resolveSafeStepCwd(baseCwd, relativeDir) {
  if (!relativeDir) return baseCwd;
  const resolvedBase = path.resolve(baseCwd);
  const target = path.resolve(resolvedBase, relativeDir);
  if (target !== resolvedBase && !target.startsWith(`${resolvedBase}${path.sep}`)) {
    return null;
  }
  return target;
}

/** Execute one parsed check command strictly via argv (never through a shell). */
function runParsedCheck(parsed, { cwd, env }) {
  for (const step of parsed.steps) {
    const stepCwd = resolveSafeStepCwd(cwd, step.cd);
    if (!stepCwd) return 1;
    const result = spawnSync(step.file, step.args, {
      cwd: stepCwd,
      env: { ...env, ...step.env },
      shell: false,
      stdio: "inherit",
    });
    const code = typeof result.status === "number" ? result.status : 1;
    if (code !== 0) return code;
  }
  return 0;
}

export async function run({ flags, io }) {
  const identity = readRepoIdentity(io.cwd);
  if (!identity) {
    io.err("hypher verify: run this inside a git repository.");
    return 1;
  }
  const state = readWorktreeState(io.env, identity.root);
  if (!state) {
    io.out("No resumed handoff found here. Run `hypher resume` first.");
    return 0;
  }
  if (state.ledger?.branch && state.ledger.branch !== identity.branch) {
    io.out(`The checks loaded here belong to ${state.ledger.branch}. Run \`hypher resume\` on ${identity.branch} first.`);
    return 0;
  }
  const candidates = collectVerifyCandidates(state);
  if (candidates.length === 0) {
    io.out("No checks recorded on the latest handoff or checkpoint for this repository.");
    return 0;
  }

  let selected = candidates;
  if (flags.run !== undefined) {
    const index = Number(flags.run);
    if (!Number.isInteger(index) || index < 1 || index > candidates.length) {
      io.err(`hypher verify: --run must be a number from 1 to ${candidates.length}.`);
      return 2;
    }
    selected = [candidates[index - 1]];
  }

  const safe = [];
  const skipped = [];
  for (let i = 0; i < selected.length; i += 1) {
    const item = selected[i];
    const num = flags.run !== undefined ? Number(flags.run) : i + 1;
    const who = item.capturedBy === "hook" ? "captured by a hook" : "agent report";
    if (!item.safe || !item.parsed) {
      skipped.push(item);
      io.out(`${num}) [refused: outside check allowlist or contains secret] ${item.command}`);
      continue;
    }
    safe.push(item);
    io.out(`${num}) \`${item.command}\` (recorded exit ${item.exitCode}, ${who})`);
  }

  if (flags["dry-run"]) {
    io.out(`Dry run: ${safe.length} runnable check(s), ${skipped.length} refused. Nothing was executed.`);
    return 0;
  }
  if (safe.length === 0) {
    io.err("hypher verify: no allowlisted checks to run.");
    return 1;
  }

  if (!flags.yes) {
    if (!io.isTTY) {
      io.err("hypher verify: refused to run checks without confirmation in a non-interactive shell. Pass --yes to run, or --dry-run to list.");
      return 2;
    }
    const ok = await confirmInteractive(io, `Run ${safe.length} check(s) in ${io.cwd}? [y/N] `);
    if (!ok) {
      io.out("Canceled; nothing was executed.");
      return 0;
    }
  }

  let allPassed = true;
  for (const item of safe) {
    const exitCode = runParsedCheck(item.parsed, { cwd: io.cwd, env: io.env });
    if (exitCode !== 0) allPassed = false;
    const snap = takeSnapshot(io.cwd, readRepoIdentity(io.cwd));
    if (snap?.tree) {
      recordLocalEvidence(io.env, snap.root, snap.branch, { command: item.command, exitCode, tree: snap.tree });
    }
    const shortTree = snap?.tree ? snap.tree.slice(0, 8) : "unknown";
    io.out(`\`${item.command}\` exit ${exitCode} — re-verified here (tree ${shortTree}; output not uploaded).`);
  }
  return allPassed ? 0 : 1;
}
