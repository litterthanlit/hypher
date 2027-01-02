/**
 * Agent hooks, for Claude Code and Codex alike (both send the same payload shape). The person should not notice them:
 * SessionStart gives the agent the note and says how to save quietly, and Stop, PreCompact, and SessionEnd record a
 * checkpoint in silence. Stop speaks only when this session changed something and nobody saved why (unsaved.mjs), at
 * most once for the same files, in one short sentence, because every platform shows that sentence in the conversation.
 * Hooks never acknowledge, never block twice in a row, and never block on Hypher being down. In a repository no human
 * linked they record and upload nothing.
 *
 * Claude Code alone (Codex parity is M4) also records a checkpoint after the note is read at SessionStart, and
 * after a tool ran (PostToolUse: a file edit at most every 10 seconds, a command at most every 60), so a session
 * killed in the middle of a turn still leaves one. Both clients also note, on this computer only, that a session used
 * an edit tool or saved through a hosted tool. Neither reads file contents, patches or command output.
 *
 * In a Claude Code cloud session (cloud.mjs: `CLAUDE_CODE_REMOTE=true`, key from `HYPHER_API_KEY`) the container's
 * disk dies with it, so every checkpoint also uploads at once (at most one a minute per repository and branch; `Stop`,
 * `PreCompact`, and `SessionEnd` always try), a repository a human linked in Hypher is linked without a click, and the
 * agent is told the shell command. On a laptop none of that applies.
 */
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { createClient } from "../api.mjs";
import { hostedSave } from "../hostedSave.mjs";
import { linkFor } from "../config.mjs";
import { cloudMode, findLink, uploadNow } from "../cloud.mjs";
import { loadCredential } from "../credentials.mjs";
import { CHECKPOINT_MAX_EVIDENCE, extractBashEvidence, readLocalEvidence, recordLocalEvidence } from "../evidence.mjs";
import { savedElsewhere } from "../ledger.mjs";
import { hookEnv, noteClear, noteSessionSwitch, sessionKey, takeClear } from "../localSession.mjs";
import { hypherWorked, noticeFor, unsavedNotice } from "../notices.mjs";
import { enqueue, flushOutbox, shouldFlush } from "../outbox.mjs";
import { flushVerdicts } from "../verdictReports.mjs";
import { forAgent, INSTALLED_SHIM, KEEPS_SEAL_BASELINE, resumeHere } from "../session.mjs";
import { claimCheckpoint, toolKind } from "../throttle.mjs";
import { recordStartOutcome } from "../startOutcome.mjs";
import { readRepoIdentity, takeSnapshot } from "../snapshot.mjs";
import { branchState, readCheckoutState, readWorktreeState, updateCheckoutState, updateWorktreeState, withBranchState } from "../state.mjs";
import { findSecret } from "../secrets.mjs";
import { baselineAt, baselineFor, hasUnsavedWork, savedHereCovers, withEdited, withSavedElsewhere, withSessionBaseline } from "../unsaved.mjs";
import { NOTE_CHAR_LIMIT } from "../../vendor/handoffNote.mjs";
import { git, repoIdentity } from "../../vendor/hypher-git.mjs";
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
    "If the user told you not to save, do not save, not even when Hypher asks for it.",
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

/** A start or a resume begins at the files as they are now. After `compact` or `clear` the same work goes on. */
function beginSession(agent, env, snapshot, { source }, canSave, began) {
  if (!snapshot?.repository || !snapshot.tree || !linkFor(snapshot.repository, env)) return;
  const session = sessionKey(env, snapshot.root);
  const base = baselineAt(snapshot);
  const goesOn = KEEPS_SEAL_BASELINE.has(source);
  // Claude may give a cleared conversation a new ID. The edits it has not saved go with it.
  const cleared = agent === "claude-code" && source === "clear" && session ? takeClear(env, snapshot, began) : null;
  updateCheckoutState(env, snapshot.root, (state) => {
    const from = (goesOn && baselineFor(state, session, snapshot.branch)) || base;
    const begun = withSessionBaseline({ ...state, settled: (goesOn && state.settled) || base }, session, { ...from, untaught: !canSave });
    return session ? withEdited(begun, session, goesOn ? state.edited?.[session] ?? cleared?.edited : undefined) : begun;
  });
  if (cleared) updateWorktreeState(env, snapshot.root, (own) => withBranchState(own, snapshot.branch, cleared.asked));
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

  const { root, branch, tree } = snapshot;
  const session = sessionKey(env, root);
  const own = readWorktreeState(env, root) ?? {};
  const folder = readCheckoutState(env, root) ?? {};
  const base = baselineFor(folder, session, branch);
  const edited = folder.edited?.[session];

  // Never block twice in a row: the version's flag when it sends one, else local state.
  const justAsked = input.stop_hook_active === true || Boolean(edited && branchState(own, branch).blockedLast);
  /** Where the work since a baseline stands, given the requests one record already holds. */
  const standing = (since, { askedAt, askedTree, blockedLast }) => {
    if (justAsked || blockedLast) return "asked";
    if (!since || !hasUnsavedWork(snapshot, since)) return "settled";
    const askedRecently = typeof askedAt === "number" && now >= askedAt && now - askedAt < ASK_AGAIN_AFTER_MS;
    return askedRecently || askedTree === tree ? "asked" : "unsaved";
  };
  // The rule every session in this folder shares, then the same rule for what this session edited itself. Each has its
  // own record of requests, so asking an editor about its own edits changes nothing for the others.
  let here = standing(base, branchState(folder, branch));
  let mine = standing(edited, branchState(own, branch));

  const finish = (canAsk) => {
    const { commit, move } = baselineAt(snapshot);
    const askHere = canAsk && here === "unsaved";
    const ask = askHere || (canAsk && mine === "unsaved");
    const requested = (asked) => (asked ? { askedAt: now, askedTree: tree, blockedLast: true } : { blockedLast: false });
    updateCheckoutState(env, root, (state) => {
      let next = here === "saved" ? withSavedElsewhere(state, snapshot) : state;
      if (here === "settled") next = withSessionBaseline(next, session, { tree, commit, move });
      if (askHere) next = withSessionBaseline(next, session, { ...base, asked: { commit, move } });
      if (edited && (mine === "settled" || mine === "saved")) next = withEdited(next, session);
      else if (edited && ask) next = withEdited(next, session, { ...edited, asked: { commit, move } });
      return withBranchState(next, branch, requested(askHere));
    });
    updateWorktreeState(env, root, (state) => withBranchState(state, branch, requested(ask)));
    return ask ? { decision: "block", reason: SAVE_REQUEST } : null;
  };

  if (here !== "unsaved" && mine !== "unsaved") return finish(false);
  // A request the agent cannot act on is only noise. The checkpoint above still tells the next agent what changed.
  if (!canSaveHere(env, own)) return finish(false);
  const elsewhere = await savedElsewhere(client, { projectId: found.link.projectId, snapshot });
  if (elsewhere === "unreachable" || elsewhere === "refused") {
    finish(false);
    const notice = unsavedNotice(env, elsewhere, loadCredential(env).source, now);
    return notice && { systemMessage: notice };
  }
  hypherWorked(env);
  if (elsewhere === "saved") {
    // No session was seen saving these files here, so it may have been this one.
    const unseen = mine === "unsaved" && hasUnsavedWork(snapshot, base) && savedHereCovers(snapshot, base);
    if (unseen && savedHereCovers(snapshot, edited)) mine = "saved";
    if (here === "unsaved" && savedHereCovers(snapshot, base)) here = "saved";
  }
  return finish(true);
}

/** Told once after the first change since the last save, while the agent is still working, so Stop has nothing to say. */
function remindOnce(env, snapshot, event) {
  const session = sessionKey(env, snapshot.root);
  const base = baselineFor(readCheckoutState(env, snapshot.root), session, snapshot.branch);
  if (!base || base.reminded || base.untaught || !hasUnsavedWork(snapshot, base)) return null;
  if (!canSaveHere(env, readWorktreeState(env, snapshot.root))) return null;
  updateCheckoutState(env, snapshot.root, (current) => withSessionBaseline(current, session, { ...base, reminded: true }));
  return { hookSpecificOutput: { hookEventName: event, additionalContext: SAVE_REMINDER } };
}

const realPath = (place) => {
  try {
    return realpathSync(place);
  } catch {
    return place;
  }
};

/** The checkout that holds a path, found without Git so that a throttled call stays quick. */
function checkoutOf(place) {
  for (let dir = place; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, ".git"))) return dir;
    if (dir === path.dirname(dir)) return null;
  }
}

/**
 * This session used an edit tool, so it answers for its own work until it saves (unsaved.mjs). A command never counts:
 * nothing says what it changed. Of the tool's input only the file's path is read, when there is one, to leave out a
 * file that is no part of this work: a plan, a memory file, or one that Git ignores. Once an edit has counted, later
 * ones cost no Git call.
 */
function noteEdit(env, cwd, input) {
  const named = input?.file_path ?? input?.notebook_path;
  const file = typeof named === "string" && named ? realPath(path.resolve(cwd, named)) : null;
  const root = checkoutOf(file ?? realPath(cwd));
  const session = root && sessionKey(env, root);
  if (!session) return;
  const { sessions, settled, edited } = readCheckoutState(env, root) ?? {};
  const base = sessions?.[session] ?? settled;
  if (!base || edited?.[session] || (file && git(root, ["check-ignore", "-q", "--", file]) !== null)) return;
  updateCheckoutState(env, root, (current) => withEdited(current, session, base.hosted ?? base));
}

const HOSTED_SAVES = new Map(["seal", "post_agent_event", "record_ops"].map((name) => [`mcp__hypher__${name}`, name]));

/**
 * A tool just ran (or a Bash tool failed). Codex only notes its own edits and hosted saves. Claude Code also records
 * checkpoints, and for those nothing but `cwd`, `tool_name`, and `session_id` is read (file contents are never touched).
 * For `Bash`, `extractBashEvidence` reads only `tool_input.command` (strictly allowlisted check commands,
 * secret-scanned) and the interrupt flag / numeric exit code — never `stdout`, `stderr`, or raw `error` text.
 * Allowlisted check commands bypass the 60 s Bash throttle so pass/fail checks are recorded at their tree.
 */
async function postToolUse(agent, env, input, now = Date.now(), event = "PostToolUse") {
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd();
  const kind = toolKind(input.tool_name);
  if (event === "PostToolUse") {
    if (HOSTED_SAVES.has(input.tool_name)) {
      hostedSave(env, cwd, HOSTED_SAVES.get(input.tool_name), input.tool_input, input.tool_response);
      return null;
    }
    if (kind === "edit" || input.tool_name === "apply_patch") noteEdit(env, cwd, input.tool_input);
  }
  if (agent !== "claude-code") return null;

  if (input.tool_name === "Bash") {
    const extracted = extractBashEvidence(event, input);
    if (extracted) {
      const found = await linkedSnapshot(env, cwd);
      if (!found) return null;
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

  if (!kind) return null;
  if (!claimCheckpoint(env, cwd, kind, now)) return null;
  const found = await linkedSnapshot(env, cwd);
  if (!found) return null;
  const recent = readLocalEvidence(env, found.snapshot.root, found.snapshot.branch, { now, limit: CHECKPOINT_MAX_EVIDENCE });
  recordCheckpoint(env, found.snapshot, "PostToolUse", now, agent, recent);
  // In a cloud session the checkpoint leaves at once, at most once a minute; on a laptop the next session sends it.
  if (cloudMode(env)) await uploadNow(env, found.snapshot, { now });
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
    const edited = readCheckoutState(env, snapshot.root)?.edited?.[sessionKey(env, snapshot.root)];
    const asked = branchState(readWorktreeState(env, snapshot.root), snapshot.branch);
    noteClear(env, snapshot, edited && hasUnsavedWork(snapshot, edited) ? edited : null, asked, now);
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
