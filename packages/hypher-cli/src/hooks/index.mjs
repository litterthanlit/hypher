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
import { CHECKPOINT_MAX_EVIDENCE, extractBashEvidence, readLocalEvidence, recordLocalEvidence } from "../evidence.mjs";
import {
  CHECKPOINT_MAX_OPEN_TASKS,
  extractTaskIntent,
  extractUserPrompt,
  readOpenTasks,
  recordLocalPrompt,
  recordTaskUpdate,
  TASK_TOOLS,
} from "../intent.mjs";
import { handoffSummary } from "../handoffSummary.mjs";
import { enqueue, flushOutbox, shouldFlush } from "../outbox.mjs";
import { flushVerdicts } from "../verdictReports.mjs";
import { resumeHere } from "../session.mjs";
import { claimCheckpoint, toolKind } from "../throttle.mjs";
import { recordStartOutcome } from "../startOutcome.mjs";
import { readRepoIdentity, takeSnapshot } from "../snapshot.mjs";
import { branchState, readWorktreeState, updateWorktreeState, withBranchState } from "../state.mjs";
import { findSecret } from "../secrets.mjs";
import { git } from "../../vendor/hypher-git.mjs";

export const ASK_AGAIN_AFTER_MS = 15 * 60_000;
const HOOK_TIMEOUT_MS = 2_500;
/** A cloud session start waits this long for each request (a laptop: HOOK_TIMEOUT_MS). */
export const CLOUD_START_TIMEOUT_MS = 10_000;
const MAX_FILES = 200;

/**
 * The linked snapshot at cwd, or null: not git, no remote, or not linked. In a cloud session with no link file yet,
 * a repository a human linked in Hypher is linked here first (see cloud.mjs).
 */
async function linkedSnapshot(env, cwd) {
  const identity = readRepoIdentity(cwd);
  if (!identity?.repository) return null;
  const { link } = await findLink(env, identity.repository);
  if (!link) return null;
  const snapshot = takeSnapshot(cwd, identity);
  return snapshot?.tree ? { snapshot, link } : null;
}

/** Record a deterministic checkpoint in the outbox: identity, tree hash, file names, optional hook checks, and optional open tasks. */
export function recordCheckpoint(
  env,
  snapshot,
  event,
  now = Date.now(),
  agent = "claude-code",
  evidence = undefined,
  openTasks = undefined,
) {
  const changedFiles = snapshot.changedFiles
    .slice(0, MAX_FILES)
    .map((name) => (findSecret(name) ? "[file name withheld]" : name));
  const attached = Array.isArray(evidence) && evidence.length > 0 ? evidence.slice(0, CHECKPOINT_MAX_EVIDENCE) : null;
  const tasks = Array.isArray(openTasks) && openTasks.length > 0 ? openTasks.slice(0, CHECKPOINT_MAX_OPEN_TASKS) : null;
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
      ...(attached ? { evidence: attached } : {}),
      ...(tasks ? { openTasks: tasks } : {}),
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

/** The pause before the one retry of a cloud session start: long enough for a cold connection to settle. */
export const CLOUD_RETRY_PAUSE_MS = 1_000;
/** A cloud start whose first try already took this long is not tried again: the whole hook has 120 seconds. */
export const CLOUD_RETRY_ONLY_BEFORE_MS = 20_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The session start. On a laptop it is what it always was: 2.5 seconds a request, no retry. In a cloud session
 * (cloud.mjs) the first start in a fresh container meets a cold connection through the egress proxy and a cold
 * server, so it waits up to 10 seconds a request, and when Hypher is unavailable it asks the whole start once more
 * after a second. The retry adds no side effect the first try did not already have: the SessionStart checkpoint is
 * recorded once, after the final answer; a handoff the server prepared for a try whose answer was lost is prepared
 * again, and only the receipt of the try that answered is kept and acknowledged (the other one is never
 * acknowledged, which is harmless); a queued checkpoint that went up before its answer was lost is sent again, and
 * the server keeps the newest. The outcome is recorded for `hypher status` either way.
 */
async function sessionStart(agent, env, input) {
  const cloud = cloudMode(env);
  const began = Date.now();
  const attempt = () => resumeHere({
    env,
    cwd: input.cwd || process.cwd(),
    destination: agent,
    sessionId: typeof input.session_id === "string" ? input.session_id : undefined,
    // Claude Code and Codex send the same names. After `compact` or `clear` the work goes on, so the seal baseline stays.
    source: typeof input.source === "string" ? input.source : undefined,
    timeoutMs: cloud ? CLOUD_START_TIMEOUT_MS : HOOK_TIMEOUT_MS,
  });
  let result = await attempt();
  let retried = false;
  let firstCause;
  if (cloud && result.status === "unavailable" && Date.now() - began < CLOUD_RETRY_ONLY_BEFORE_MS) {
    firstCause = result.unavailable;
    retried = true;
    await sleep(CLOUD_RETRY_PAUSE_MS);
    result = await attempt();
  }
  if (result.status === "not-git" || !result.note) return null;
  recordStartOutcome(env, { at: began, status: result.status, elapsedMs: Date.now() - began, retried, cause: result.unavailable, firstCause });
  // After the note is read and rendered, so the note never names its own checkpoint. Queued, not uploaded:
  // the next session on this computer sends it.
  if (agent === "claude-code") await recordStartCheckpoint(env, result.snapshot, agent);
  const output = { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: result.note } };
  // The person sees these three too: the model alone may never mention that Hypher is not there.
  if (PERSON_SEES.has(result.status)) return { systemMessage: result.note, ...output };
  // A handoff was loaded: the person is shown a few lines of it, by Hypher, whatever the agent then says.
  if (result.status === "ready") return { systemMessage: handoffSummary({ note: result.note, revision: result.revision }), ...output };
  return output;
}

async function stop(agent, env, input, now = Date.now()) {
  const found = await linkedSnapshot(env, input.cwd || process.cwd());
  if (!found) return null;
  const { snapshot } = found;
  const recentEvidence = readLocalEvidence(env, snapshot.root, snapshot.branch, { now, limit: CHECKPOINT_MAX_EVIDENCE });
  const openTasks = readOpenTasks(env, snapshot.root, snapshot.branch, { now, limit: CHECKPOINT_MAX_OPEN_TASKS });
  recordCheckpoint(env, snapshot, "Stop", now, agent, recentEvidence, openTasks);
  const cloud = cloudMode(env);
  if (cloud) {
    await uploadNow(env, snapshot, { always: true, now });
  } else if (shouldFlush(env, now)) {
    await flushOutbox(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now }).catch(() => null);
  }
  await flushVerdicts(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now });

  const state = readWorktreeState(env, snapshot.root) ?? {};
  const branch = branchState(state, snapshot.branch);
  const pass = (patch = {}) => {
    updateWorktreeState(env, snapshot.root, (current) => withBranchState(current, snapshot.branch, { blockedLast: false, ...patch }));
    return null;
  };
  // Never block twice in a row: the version's flag when it sends one, else local state.
  if (input.stop_hook_active === true || branch.blockedLast) return pass();
  let sealTree = branch.sealTree;
  if (!sealTree) {
    // Mid-session branch switch (`git checkout -b ...`) followed by edits: compare against HEAD's tree instead of swallowing the dirty edits as baseline.
    const switchedMidSession = Boolean(state.branches && Object.keys(state.branches).length > 0 && snapshot.dirty);
    const headTree = switchedMidSession ? git(snapshot.root, ["rev-parse", "HEAD^{tree}"]) : null;
    if (!headTree || headTree === snapshot.tree) return pass({ sealTree: snapshot.tree });
    sealTree = headTree;
  }
  const changed = snapshot.tree !== sealTree;
  const askedRecently = typeof branch.askedAt === "number" && now - branch.askedAt < ASK_AGAIN_AFTER_MS;
  if (!changed || askedRecently) return pass();
  updateWorktreeState(env, snapshot.root, (current) => withBranchState(current, snapshot.branch, {
    ...(branch.sealTree ? {} : { sealTree }),
    askedAt: now, askedTree: snapshot.tree, blockedLast: true,
  }));
  return { decision: "block", reason: sealRequest(!state.proposal, state.ledger?.on === true, cloud) };
}

function sameTitles(a, b) {
  return a.length === b.length && a.every((title, index) => title === b[index]);
}

/**
 * Local-only prompt capture (`UserPromptSubmit`).
 * Reads only `cwd` and `prompt`, stores a single-line secret-scanned snippet (<= 280 chars) in
 * `~/.hypher/state/intent/` (`0600`), and NEVER enqueues an outbox item or makes any network call.
 */
function userPromptSubmit(agent, env, input, now = Date.now()) {
  if (agent !== "claude-code") return null;
  const extracted = extractUserPrompt(input);
  if (!extracted) return null;
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd();
  const identity = readRepoIdentity(cwd);
  if (!identity?.repository || !identity.root || !identity.branch) return null;
  // Strictly local link check: never touches the network.
  if (!linkFor(identity.repository, env)) return null;
  recordLocalPrompt(env, identity.root, identity.branch, extracted, now);
  return null;
}

/**
 * A tool just ran (or a Bash tool failed). Only Claude Code has these hooks.
 * For file edit tools, nothing but `cwd` and `tool_name` is read (file contents are never touched).
 * For `Bash`, `extractBashEvidence` reads only `tool_input.command` (strictly allowlisted check commands,
 * secret-scanned) and the interrupt flag / numeric exit code — never `stdout`, `stderr`, or raw `error` text.
 * For task tools (`TodoWrite`, `TaskCreate`, `TaskUpdate`), `extractTaskIntent` reads only structured task
 * titles and statuses (never descriptions or notes), secret-scans them, and attaches bounded open titles.
 */
async function postToolUse(agent, env, input, now = Date.now(), event = "PostToolUse") {
  if (agent !== "claude-code") return null;
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd();

  if (event === "PostToolUse" && TASK_TOOLS.has(input.tool_name)) {
    const update = extractTaskIntent(input.tool_name, input.tool_input, input.tool_response);
    if (!update) return null;
    const identity = readRepoIdentity(cwd);
    if (!identity?.repository || !identity.root || !identity.branch) return null;
    const { link } = await findLink(env, identity.repository);
    if (!link) return null;
    // The local store always takes the update. A snapshot (and its tree hash) is taken only when the open task
    // titles changed, so a burst of status flips costs no git work, and the last real change before a crash is
    // never held back by a timer.
    const before = readOpenTasks(env, identity.root, identity.branch, { now, limit: CHECKPOINT_MAX_OPEN_TASKS });
    recordTaskUpdate(env, identity.root, identity.branch, update, now);
    const openTasks = readOpenTasks(env, identity.root, identity.branch, { now, limit: CHECKPOINT_MAX_OPEN_TASKS });
    if (sameTitles(before, openTasks)) return null;
    const snapshot = takeSnapshot(cwd, identity);
    if (!snapshot?.tree) return null;
    const recent = readLocalEvidence(env, snapshot.root, snapshot.branch, { now, limit: CHECKPOINT_MAX_EVIDENCE });
    recordCheckpoint(env, snapshot, "PostToolUse", now, agent, recent, openTasks);
    if (cloudMode(env)) await uploadNow(env, snapshot, { now });
    return null;
  }

  if (input.tool_name === "Bash") {
    const extracted = extractBashEvidence(event, input);
    if (extracted) {
      const found = await linkedSnapshot(env, cwd);
      if (!found) return null;
      recordLocalEvidence(env, found.snapshot.root, found.snapshot.branch, { ...extracted, tree: found.snapshot.tree }, now);
      const recent = readLocalEvidence(env, found.snapshot.root, found.snapshot.branch, { now, limit: CHECKPOINT_MAX_EVIDENCE });
      const openTasks = readOpenTasks(env, found.snapshot.root, found.snapshot.branch, { now, limit: CHECKPOINT_MAX_OPEN_TASKS });
      recordCheckpoint(env, found.snapshot, event, now, agent, recent, openTasks);
      if (cloudMode(env)) await uploadNow(env, found.snapshot, { now });
      return null;
    }
    // Failed non-check commands (e.g. a typoed ls or curl) do not record a checkpoint.
    if (event === "PostToolUseFailure") return null;
  } else if (event === "PostToolUseFailure") {
    return null;
  }

  const kind = toolKind(input.tool_name);
  if (!kind) return null;
  if (!claimCheckpoint(env, cwd, kind, now)) return null;
  const found = await linkedSnapshot(env, cwd);
  if (!found) return null;
  const recent = readLocalEvidence(env, found.snapshot.root, found.snapshot.branch, { now, limit: CHECKPOINT_MAX_EVIDENCE });
  const openTasks = readOpenTasks(env, found.snapshot.root, found.snapshot.branch, { now, limit: CHECKPOINT_MAX_OPEN_TASKS });
  recordCheckpoint(env, found.snapshot, "PostToolUse", now, agent, recent, openTasks);
  // In a cloud session the checkpoint leaves at once, at most once a minute; on a laptop the next session sends it.
  if (cloudMode(env)) await uploadNow(env, found.snapshot, { now });
  return null;
}

async function checkpointAndUpload(agent, env, input, event, now = Date.now()) {
  const found = await linkedSnapshot(env, input.cwd || process.cwd());
  if (!found) return null;
  const recent = readLocalEvidence(env, found.snapshot.root, found.snapshot.branch, { now, limit: CHECKPOINT_MAX_EVIDENCE });
  const openTasks = readOpenTasks(env, found.snapshot.root, found.snapshot.branch, { now, limit: CHECKPOINT_MAX_OPEN_TASKS });
  recordCheckpoint(env, found.snapshot, event, now, agent, recent, openTasks);
  // Subagents can finish many at a time: they keep the once-a-minute upload limit and send no verdicts.
  const subagent = event === "SubagentStop";
  if (cloudMode(env)) await uploadNow(env, found.snapshot, { always: !subagent, now });
  else if (!subagent || shouldFlush(env, now)) {
    await flushOutbox(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now }).catch(() => null);
  }
  if (!subagent) await flushVerdicts(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now });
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
    case "UserPromptSubmit":
      return userPromptSubmit(agent, env, input);
    case "PostToolUse":
      return await postToolUse(agent, env, input, Date.now(), "PostToolUse");
    case "PostToolUseFailure":
      return await postToolUse(agent, env, input, Date.now(), "PostToolUseFailure");
    case "SubagentStop":
      if (agent !== "claude-code") return null;
      // Passive checkpoint only: NEVER returns decision: "block" so Hypher never directs subagents.
      return await checkpointAndUpload(agent, env, input, "SubagentStop");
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
