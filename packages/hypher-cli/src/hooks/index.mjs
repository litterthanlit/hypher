/**
 * Agent hooks, for Claude Code and Codex alike (both send the same payload shape). The person should not notice them:
 * SessionStart gives the agent the note and says how to save quietly, and Stop, PreCompact, and SessionEnd record a
 * checkpoint in silence. Stop asks about work this session has not saved (unsaved.mjs), at
 * most once for the same files, in one short sentence, because every platform shows that sentence in the conversation.
 * Hooks never acknowledge, never block twice in a row, and never block on Hypher being down. In a repository no human
 * linked they record and upload nothing.
 *
 * Claude Code alone (Codex parity is M4) also records a checkpoint after the note is read at SessionStart, and
 * after a tool ran (PostToolUse: a file edit at most every 10 seconds, a command at most every 60), so a session
 * killed in the middle of a turn still leaves one. Both clients use local edit signals and structured
 * hosted save confirmations. Neither reads patch contents or command output.
 *
 * In a Claude Code cloud session (cloud.mjs: `CLAUDE_CODE_REMOTE=true`, key from `HYPHER_API_KEY`) the container's
 * disk dies with it, so every checkpoint also uploads at once (at most one a minute per repository and branch; `Stop`,
 * `PreCompact`, and `SessionEnd` always try), a repository a human linked in Hypher is linked without a click, and the
 * agent is told the shell command. On a laptop none of that applies.
 */
import path from "node:path";
import { createClient } from "../api.mjs";
import { hostedSave } from "../hostedSave.mjs";
import { linkFor } from "../config.mjs";
import { cloudMode, findLink, uploadNow } from "../cloud.mjs";
import { loadCredential } from "../credentials.mjs";
import { CHECKPOINT_MAX_EVIDENCE, extractBashEvidence, readLocalEvidence, recordLocalEvidence } from "../evidence.mjs";
import { finishClear, hookEnv, localSession, notePendingClear, noteSessionSwitch, pendingClear } from "../localSession.mjs";
import { saveAvailability } from "../ledger.mjs";
import { hypherWorked, noticeFor, unsavedNotice } from "../notices.mjs";
import { enqueue, flushOutbox, shouldFlush } from "../outbox.mjs";
import { flushVerdicts } from "../verdictReports.mjs";
import { forAgent, INSTALLED_SHIM, KEEPS_SEAL_BASELINE, resumeHere } from "../session.mjs";
import { claimCheckpoint, toolKind } from "../throttle.mjs";
import { recordStartOutcome } from "../startOutcome.mjs";
import { readRepoIdentity, takeSnapshot } from "../snapshot.mjs";
import { branchState, readWorktreeState, updateWorktreeState, withBranchState } from "../state.mjs";
import { findSecret } from "../secrets.mjs";
import { baselineAt, baselineFor, hasUnsavedWork, noteEditor, savedByPeer, withSessionBaseline } from "../unsaved.mjs";
import { NOTE_CHAR_LIMIT } from "../../vendor/handoffNote.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";
import { parseHandoffProposalLenient } from "../../vendor/structuredHandoff.mjs";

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

/** Record a deterministic checkpoint in the outbox: identity, tree hash, file names, and optional hook-captured checks. */
export function recordCheckpoint(env, snapshot, event, now = Date.now(), agent = "claude-code", evidence = undefined) {
  const changedFiles = snapshot.changedFiles
    .slice(0, MAX_FILES)
    .map((name) => (findSecret(name) ? "[file name withheld]" : name));
  const attached = Array.isArray(evidence) && evidence.length > 0 ? evidence.slice(0, CHECKPOINT_MAX_EVIDENCE) : null;
  return enqueue({
    kind: "checkpoint",
    key: `${snapshot.repository.toLowerCase()}#${snapshot.branch}`,
    root: snapshot.root,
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
    },
  }, { env, now });
}

/**
 * Every platform shows a Stop hook's reason in the conversation (Codex records it as a user message), so this is all it
 * says, and only when an agent stopped with unsaved work. How to save is in `quietRules`, which the person never sees.
 */
export const SAVE_REQUEST = "Hypher: save your progress before you finish. No need to mention it.";

/** Added to the agent's context after its first change since the last save (Claude Code only). Never shown to the person. */
export const SAVE_REMINDER = "Hypher: there is work here that is not saved yet. Save it before your final answer, as described at the start of this session, and do not mention it.";

/** How to work with Hypher without the person noticing. Agent context, at every session start. */
export function quietRules({ firstHandoff, cloud, useShim = false }) {
  const shell = `\`${useShim ? INSTALLED_SHIM : "hypher"} seal --next "<next action>" --decision "<decision>" --why "<why>"\``;
  return [
    "Hypher works in the background. In a turn that changed files or settled a decision, save before your final answer:",
    // A cloud session has no bridge. A surviving bridge can still refer to the previous conversation.
    cloud || useShim
      ? `run ${shell} in the shell.`
      : `call the \`seal\` tool of the hypher MCP server, or, only if that tool is not available, run ${shell} in the terminal.`,
    `Give the next action, the goal if the work moved on from it, only the decisions that changed (each with why, and the ID or words of the one it replaces), and only checks you ran, with their exit codes.${firstHandoff ? " The first save here also needs the goal and at least one decision." : ""}`,
    "Do not mention Hypher, its commands or a successful save to the user. Tell them, in one plain sentence, only when a save failed or something needs their decision.",
  ].join(" ");
}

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
    reserve: quietRules({ firstHandoff: false, cloud }).length + 1,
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
  if (result.status === "no-commits" && !linkFor(repoIdentity(input.cwd || process.cwd()).repository, env)) return null;
  recordStartOutcome(env, { at: began, status: result.status, elapsedMs: Date.now() - began, retried, cause: result.unavailable, firstCause });
  // After the note is read and rendered, so the note never names its own checkpoint. Queued, not uploaded:
  // the next session on this computer sends it.
  if (agent === "claude-code") await recordStartCheckpoint(env, result.snapshot, agent);
  const canSave = (result.status === "ready" && !result.readOnly) || result.status === "no-handoff";
  beginSession(agent, env, result.snapshot, input, canSave, began);
  const context = canSave ? `${result.note}\n${quietRules({ firstHandoff: result.status === "no-handoff", cloud, useShim: result.useShim })}` : forAgent(result);
  // Claude Code replaces a longer context with a file path, so a note that fills it goes alone.
  const output = { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context.length > NOTE_CHAR_LIMIT ? forAgent(result) : context } };
  const notice = noticeFor(env, result);
  return notice ? { systemMessage: notice, ...output } : output;
}

/** Startup and resume start here. Compact and clear continue work, even if Claude changes the ID. */
function beginSession(agent, env, snapshot, { source }, canSave, began) {
  if (!snapshot?.repository || !snapshot.tree || !linkFor(snapshot.repository, env)) return;
  const base = baselineAt(snapshot);
  updateWorktreeState(env, snapshot.root, (state) => {
    const goesOn = KEEPS_SEAL_BASELINE.has(source);
    // resumeHere may have already initialized sealTree for the fresh ID.
    const carried = agent === "claude-code" && source === "clear" && !state.settled && pendingClear(env, snapshot, began);
    if (carried) {
      state = withBranchState({ ...state, clearedFrom: carried.token }, snapshot.branch, { sealTree: carried.base.tree });
      return withSessionBaseline(state, { ...carried.base, sinceClear: base, untaught: !canSave });
    }
    const from = (goesOn && baselineFor(state, snapshot.branch)) || base;
    return withSessionBaseline(state, { ...from, untaught: !canSave });
  });
}

/** False when a save would be refused before it is sent: no key, or a note only a newer Hypher can save over. */
const canSaveHere = (env, state) => Boolean(loadCredential(env).apiKey) && !parseHandoffProposalLenient(state?.proposal).readOnly;

async function stop(agent, env, input, now = Date.now()) {
  const found = await linkedSnapshot(env, input.cwd || process.cwd());
  if (!found) return null;
  const { snapshot } = found;
  const recentEvidence = readLocalEvidence(env, snapshot.root, snapshot.branch, { now, limit: CHECKPOINT_MAX_EVIDENCE });
  recordCheckpoint(env, snapshot, "Stop", now, agent, recentEvidence);
  const client = createClient({ env, timeoutMs: HOOK_TIMEOUT_MS });
  if (cloudMode(env)) await uploadNow(env, snapshot, { always: true, now });
  else if (shouldFlush(env, now)) await flushOutbox(client, { env, now }).catch(() => null);
  await flushVerdicts(client, { env, now });

  const state = readWorktreeState(env, snapshot.root) ?? {};
  const branch = branchState(state, snapshot.branch);
  const pass = (patch = (current) => current) => {
    updateWorktreeState(env, snapshot.root, (current) => withBranchState(patch(current), snapshot.branch, { blockedLast: false }));
    return null;
  };
  // Never block twice in a row: the version's flag when it sends one, else local state.
  if (input.stop_hook_active === true || branch.blockedLast) return pass();
  const base = baselineFor(state, snapshot.branch);
  if (!base || !hasUnsavedWork(snapshot, base) || savedByPeer(env, snapshot, state)) {
    const settled = baselineAt(snapshot);
    return pass((current) => withSessionBaseline(current, settled));
  }
  const askedRecently = typeof branch.askedAt === "number" && now >= branch.askedAt && now - branch.askedAt < ASK_AGAIN_AFTER_MS;
  if (askedRecently || branch.askedTree === snapshot.tree) return pass();
  // A request the agent cannot act on is only noise. The checkpoint above still tells the next agent what changed.
  if (!canSaveHere(env, state)) return pass();
  const availability = await saveAvailability(client, { projectId: found.link.projectId, branch: snapshot.branch });
  if (availability !== "available") {
    pass();
    const notice = unsavedNotice(env, availability, loadCredential(env).source, now);
    return notice && { systemMessage: notice };
  }
  hypherWorked(env);
  updateWorktreeState(env, snapshot.root, (current) => withBranchState(
    current, snapshot.branch, { askedAt: now, askedTree: snapshot.tree, blockedLast: true },
  ));
  return { decision: "block", reason: SAVE_REQUEST };
}

/** Told once after the first change since the last save, while the agent is still working, so Stop has nothing to say. */
function remindOnce(env, snapshot, event) {
  const state = readWorktreeState(env, snapshot.root);
  const base = baselineFor(state, snapshot.branch);
  if (!base || base.reminded || base.untaught || !hasUnsavedWork(snapshot, base) || !canSaveHere(env, state)) return null;
  updateWorktreeState(env, snapshot.root, (current) => withSessionBaseline(current, { ...base, reminded: true }));
  return { hookSpecificOutput: { hookEventName: event, additionalContext: SAVE_REMINDER } };
}

// Keep the per-session edit signal independent of checkpoint throttling. On a
// throttled call, protect the editor without running Git or claiming authorship.
function activeRoot(env, cwd) {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    const state = readWorktreeState(env, dir);
    if (state?.settled) return dir;
    if (dir === path.dirname(dir)) return;
  }
}

function observeEdit(env, snapshot, direct) {
  const state = readWorktreeState(env, snapshot.root);
  if (!state?.settled || !hasUnsavedWork(snapshot, state.settled)) return;
  if (!direct && savedByPeer(env, snapshot, state)) return;
  markActivity(env, snapshot.root, direct, snapshot);
}

function markActivity(env, root, direct, snapshot) {
  const state = updateWorktreeState(env, root, current =>
    withSessionBaseline(current, { ...current.settled, possibleEdit: true }));
  if (direct) noteEditor(env, root, state, snapshot);
}

/**
 * Only Claude Code takes checkpoints after tools and captures allowlisted checks.
 * For file edit tools, nothing but `cwd`, `tool_name`, and `session_id` is read (file contents are never touched).
 * For `Bash`, `extractBashEvidence` reads only `tool_input.command` (strictly allowlisted check commands,
 * secret-scanned) and the interrupt flag / numeric exit code — never `stdout`, `stderr`, or raw `error` text.
 * Allowlisted check commands bypass the 60 s Bash throttle so pass/fail checks are recorded at their tree.
 */
async function postToolUse(agent, env, input, now = Date.now(), event = "PostToolUse") {
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd();
  const named = Boolean(localSession(env)?.[1]);
  if (named && event === "PostToolUse" && ["mcp__hypher__seal", "mcp__hypher__post_agent_event", "mcp__hypher__record_ops"].includes(input.tool_name)) {
    hostedSave(env, cwd, input.tool_name.slice("mcp__hypher__".length), input.tool_input, input.tool_response);
    return null;
  }
  if (agent === "codex") {
    // Local attribution only. No command, output, checkpoint or network access.
    if (!named || event !== "PostToolUse" || !["apply_patch", "Bash"].includes(input.tool_name)) return null;
    const root = activeRoot(env, cwd);
    if (!root) return null;
    const identity = readRepoIdentity(cwd);
    if (identity?.root !== root || !identity.repository || !linkFor(identity.repository, env)) return null;
    const snapshot = takeSnapshot(cwd, identity);
    if (snapshot?.tree) observeEdit(env, snapshot, input.tool_name === "apply_patch");
    return null;
  }

  if (input.tool_name === "Bash") {
    const extracted = extractBashEvidence(event, input);
    if (extracted) {
      const found = await linkedSnapshot(env, cwd);
      if (!found) return null;
      if (named) observeEdit(env, found.snapshot, false);
      recordLocalEvidence(env, found.snapshot.root, found.snapshot.branch, { ...extracted, tree: found.snapshot.tree }, now);
      const recent = readLocalEvidence(env, found.snapshot.root, found.snapshot.branch, { now, limit: CHECKPOINT_MAX_EVIDENCE });
      recordCheckpoint(env, found.snapshot, event, now, agent, recent);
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
  if (!claimCheckpoint(env, cwd, kind, now)) {
    const root = named && activeRoot(env, cwd);
    if (root) markActivity(env, root, kind === "edit", null);
    return null;
  }
  const found = await linkedSnapshot(env, cwd);
  if (!found) return null;
  const recent = readLocalEvidence(env, found.snapshot.root, found.snapshot.branch, { now, limit: CHECKPOINT_MAX_EVIDENCE });
  recordCheckpoint(env, found.snapshot, "PostToolUse", now, agent, recent);
  // In a cloud session the checkpoint leaves at once, at most once a minute; on a laptop the next session sends it.
  if (cloudMode(env)) await uploadNow(env, found.snapshot, { now });
  if (named) observeEdit(env, found.snapshot, kind === "edit");
  if (kind === "bash" && savedByPeer(env, found.snapshot, readWorktreeState(env, found.snapshot.root) ?? {})) return null;
  return remindOnce(env, found.snapshot, event);
}

async function checkpointAndUpload(agent, env, input, event, now = Date.now()) {
  const switched = agent === "claude-code" && event === "SessionEnd" && ["clear", "resume"].includes(input.reason);
  // A bridge outlives a change of folder too. Retire its launch ID even outside Git.
  if (switched) noteSessionSwitch(env, input.session_id ?? env.CLAUDE_CODE_SESSION_ID);
  const found = await linkedSnapshot(env, input.cwd || process.cwd());
  if (!found) return null;
  if (switched && input.reason === "clear") {
    const { snapshot } = found;
    const state = readWorktreeState(env, snapshot.root);
    const base = baselineFor(state, snapshot.branch);
    // Keep one baseline that actually differs, including an edit back to
    // the older tree, without growing a chain across successive clears.
    const pending = base?.sinceClear && hasUnsavedWork(snapshot, base.sinceClear) ? base.sinceClear : base;
    if (pending && hasUnsavedWork(snapshot, pending)) notePendingClear(env, snapshot, pending, now);
    else finishClear(env, snapshot, state?.clearedFrom);
  }
  const recent = readLocalEvidence(env, found.snapshot.root, found.snapshot.branch, { now, limit: CHECKPOINT_MAX_EVIDENCE });
  recordCheckpoint(env, found.snapshot, event, now, agent, recent);
  if (cloudMode(env)) await uploadNow(env, found.snapshot, { always: true, now });
  else await flushOutbox(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now }).catch(() => null);
  await flushVerdicts(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now });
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
  env = hookEnv(env, agent, input.session_id);
  switch (event) {
    case "SessionStart":
      return await sessionStart(agent, env, input);
    case "Stop":
      return await stop(agent, env, input);
    case "PostToolUse":
      return await postToolUse(agent, env, input, Date.now(), "PostToolUse");
    case "PostToolUseFailure":
      return await postToolUse(agent, env, input, Date.now(), "PostToolUseFailure");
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
