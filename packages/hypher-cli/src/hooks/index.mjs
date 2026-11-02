/**
 * Agent hooks, for Claude Code and Codex alike (both send the same payload
 * shape). SessionStart injects the note (after startup, resume, clear, and
 * compact; startup and resume move the seal baseline to the tree now, compact and clear keep it, so edits made
 * before a compaction still make the next Stop ask for a seal); Stop, PreCompact, and SessionEnd record a checkpoint; Stop asks
 * once for a seal when the tree changed. Hooks never acknowledge, never block
 * twice in a row, and never block on Hypher being down. In a repository no
 * human linked they record and upload nothing.
 *
 * Claude Code alone (Codex parity is M4) also records a checkpoint after the note is read at SessionStart, and
 * after a tool ran (PostToolUse: a file edit at most every 10 seconds, a command at most every 60), so a session
 * killed in the middle of a turn still leaves one. PostToolUse reads only `cwd` and `tool_name` from its payload:
 * the rest is the tool's input, which can be file contents, and is never looked at.
 *
 * In a Claude Code cloud session (cloud.mjs: `CLAUDE_CODE_REMOTE=true`, key from `HYPHER_API_KEY`) the container's
 * disk dies with it, so every checkpoint also uploads at once (at most one a minute per repository and branch; `Stop`,
 * `PreCompact`, and `SessionEnd` always try), a repository a human linked in Hypher is linked without a click, and the
 * seal request names the shell command first. On a laptop none of that applies.
 */
import { createClient } from "../api.mjs";
import { linkFor } from "../config.mjs";
import { cloudMode, findLink, uploadNow } from "../cloud.mjs";
import { enqueue, flushOutbox, shouldFlush } from "../outbox.mjs";
import { resumeHere } from "../session.mjs";
import { claimCheckpoint, toolKind } from "../throttle.mjs";
import { takeSnapshot } from "../snapshot.mjs";
import { branchState, readWorktreeState, updateWorktreeState, withBranchState } from "../state.mjs";
import { findSecret } from "../secrets.mjs";

export const ASK_AGAIN_AFTER_MS = 15 * 60_000;
const HOOK_TIMEOUT_MS = 2_500;
const MAX_FILES = 200;

/**
 * The linked snapshot at cwd, or null: not git, no remote, or not linked. In a cloud session with no link file yet,
 * a repository a human linked in Hypher is linked here first (see cloud.mjs).
 */
async function linkedSnapshot(env, cwd) {
  const snapshot = takeSnapshot(cwd);
  if (!snapshot?.repository || !snapshot.tree) return null;
  const { link } = await findLink(env, snapshot.repository);
  return link ? { snapshot, link } : null;
}

/** Record a deterministic checkpoint in the outbox: identity, tree hash, file names. */
export function recordCheckpoint(env, snapshot, event, now = Date.now(), agent = "claude-code") {
  const changedFiles = snapshot.changedFiles
    .slice(0, MAX_FILES)
    .map((name) => (findSecret(name) ? "[file name withheld]" : name));
  return enqueue({
    kind: "checkpoint",
    key: `${snapshot.repository.toLowerCase()}#${snapshot.branch}`,
    body: {
      repository: snapshot.repository,
      branch: snapshot.branch,
      commit: snapshot.commit,
      treeHash: snapshot.tree,
      dirty: snapshot.dirty,
      changedFiles: [...new Set(changedFiles)],
      source: agent,
      event,
      capturedAt: now,
    },
  }, { env, now });
}

/**
 * What the Stop hook asks for. The words are the same for every project, except that when the last resume found
 * the decision ledger on, IDs are named: a decision is replaced by its ID, and the lists are said to be added to.
 */
function sealRequest(firstHandoff, ledgerOn = false, cloud = false) {
  const goal = firstHandoff ? ' --goal "<the goal>"' : "";
  const pairs = ledgerOn
    ? "Add one --decision/--why pair per changed decision (--replaces d-3 names the earlier decision it replaces, by the ID in the note), or none if no decision changed; --next is always needed. What you list is added to the ledger, never replaced: close finished work by listing it under completed (--completed \"…\"). Report only checks you ran (evidence, or --evidence \"<command>=<exit code>\")."
    : "Add one --decision/--why pair per changed decision (--replaces D1 names one it replaces), or none if no decision changed; --next is always needed. Report only checks you ran (evidence, or --evidence \"<command>=<exit code>\").";
  return [
    "Hypher: the working tree changed since the last handoff, and no one saved why.",
    "Before you stop, record the decisions that changed, the next action for the next agent, and the checks you ran with their exit codes:",
    cloud
      // A cloud session has no signed-in hypher MCP server, so the shell command comes first.
      ? `run \`hypher seal${goal} --decision "<a decision that changed>" --why "<why>" --next "<the next action>"\` in the shell (a cloud session has no signed-in Hypher MCP server), or, only if that command is not available, call the \`seal\` tool of the hypher MCP server.`
      : `call the \`seal\` tool of the hypher MCP server, or, only if that tool is not available, run \`hypher seal${goal} --decision "<a decision that changed>" --why "<why>" --next "<the next action>"\` in the terminal.`,
    firstHandoff ? "This is the first handoff here, so give the goal too." : "If the work moved on from the note's goal, give the new goal too (goal, or --goal \"…\").",
    pairs,
    "It sends only your text, file names, and commit identity. Hypher asks once; if you cannot save now, say so and stop.",
  ].join(" ");
}

/** The resume statuses whose one line is also shown to the person (`systemMessage`), not only given to the model. */
const PERSON_SEES = new Set(["unavailable", "not-connected", "unlinked"]);

/** The SessionStart checkpoint, from the snapshot the read already took. It never fails a session start. */
async function recordStartCheckpoint(env, snapshot, agent) {
  try {
    if (!snapshot?.repository || !snapshot.tree || !linkFor(snapshot.repository, env)) return;
    recordCheckpoint(env, snapshot, "SessionStart", Date.now(), agent);
    // A container's disk dies with it, so the checkpoint leaves at once (at most once a minute).
    if (cloudMode(env)) await uploadNow(env, snapshot);
  } catch {
    // The note is already read; a checkpoint that could not be written is not worth a failed start.
  }
}

async function sessionStart(agent, env, input) {
  const result = await resumeHere({
    env,
    cwd: input.cwd || process.cwd(),
    destination: agent,
    sessionId: typeof input.session_id === "string" ? input.session_id : undefined,
    // Claude Code and Codex send the same names. After `compact` or `clear` the work goes on, so the seal baseline stays.
    source: typeof input.source === "string" ? input.source : undefined,
    timeoutMs: HOOK_TIMEOUT_MS,
  });
  if (result.status === "not-git" || !result.note) return null;
  // After the note is read and rendered, so the note never names its own checkpoint. Queued, not uploaded:
  // the next session on this computer sends it.
  if (agent === "claude-code") await recordStartCheckpoint(env, result.snapshot, agent);
  const output = { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: result.note } };
  // The person sees these three too: the model alone may never mention that Hypher is not there.
  return PERSON_SEES.has(result.status) ? { systemMessage: result.note, ...output } : output;
}

async function stop(agent, env, input, now = Date.now()) {
  const found = await linkedSnapshot(env, input.cwd || process.cwd());
  if (!found) return null;
  const { snapshot } = found;
  recordCheckpoint(env, snapshot, "Stop", now, agent);
  const cloud = cloudMode(env);
  if (cloud) {
    await uploadNow(env, snapshot, { always: true, now });
  } else if (shouldFlush(env, now)) {
    await flushOutbox(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now }).catch(() => null);
  }

  const state = readWorktreeState(env, snapshot.root) ?? {};
  const branch = branchState(state, snapshot.branch);
  const pass = (patch = {}) => {
    updateWorktreeState(env, snapshot.root, (current) => withBranchState(current, snapshot.branch, { blockedLast: false, ...patch }));
    return null;
  };
  // Never block twice in a row: the version's flag when it sends one, else local state.
  if (input.stop_hook_active === true || branch.blockedLast) return pass();
  if (!branch.sealTree) return pass({ sealTree: snapshot.tree });
  const changed = snapshot.tree !== branch.sealTree;
  const askedRecently = typeof branch.askedAt === "number" && now - branch.askedAt < ASK_AGAIN_AFTER_MS;
  if (!changed || askedRecently) return pass();
  updateWorktreeState(env, snapshot.root, (current) => withBranchState(current, snapshot.branch, {
    askedAt: now, askedTree: snapshot.tree, blockedLast: true,
  }));
  return { decision: "block", reason: sealRequest(!state.proposal, state.ledger?.on === true, cloud) };
}

/**
 * A tool just ran. Only Claude Code has this hook. The payload carries the tool's input, which can be file
 * contents, so nothing but `cwd` and `tool_name` is read from it. A call inside its window answers from one
 * small file, with no git call. Queued, not uploaded: a laptop's next session sends it.
 */
async function postToolUse(agent, env, input, now = Date.now()) {
  if (agent !== "claude-code") return null;
  const kind = toolKind(input.tool_name);
  if (!kind) return null;
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd();
  if (!claimCheckpoint(env, cwd, kind, now)) return null;
  const found = await linkedSnapshot(env, cwd);
  if (!found) return null;
  recordCheckpoint(env, found.snapshot, "PostToolUse", now, agent);
  // In a cloud session the checkpoint leaves at once, at most once a minute; on a laptop the next session sends it.
  if (cloudMode(env)) await uploadNow(env, found.snapshot, { now });
  return null;
}

async function checkpointAndUpload(agent, env, input, event, now = Date.now()) {
  const found = await linkedSnapshot(env, input.cwd || process.cwd());
  if (!found) return null;
  recordCheckpoint(env, found.snapshot, event, now, agent);
  if (cloudMode(env)) await uploadNow(env, found.snapshot, { always: true, now });
  else await flushOutbox(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now }).catch(() => null);
  return null;
}

/** The agents that get hooks. Every other tool uses the standard door. */
export const HOOK_AGENTS = ["claude-code", "codex"];

/**
 * @param {"claude-code" | "codex"} agent
 * @param {string} event
 * @param {Record<string, any>} input the hook payload
 * @param {NodeJS.ProcessEnv} env
 */
export async function handleAgentHook(agent, event, input, env) {
  switch (event) {
    case "SessionStart":
      return await sessionStart(agent, env, input);
    case "Stop":
      return await stop(agent, env, input);
    case "PostToolUse":
      return await postToolUse(agent, env, input);
    case "PreCompact":
    case "SessionEnd":
      return await checkpointAndUpload(agent, env, input, event);
    default:
      return null;
  }
}

export function handleClaudeHook(event, input, env) {
  return handleAgentHook("claude-code", event, input, env);
}
