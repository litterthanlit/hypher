/**
 * Resume and seal: the two things every door does. Hooks, `hypher resume`,
 * `hypher seal`, and (later) the MCP tools all come through here.
 */
import { createClient, describeUnavailable, HypherRejected, HypherUnavailable } from "./api.mjs";
import { branchHasSave, readActiveItems, readWholeLedger } from "./ledger.mjs";
import { CLOUD_NOT_CONNECTED_LINE, cloudUnlinkedLine, findLink, inCloud } from "./cloud.mjs";
import { CHECKPOINT_MAX_EVIDENCE, filterSafeCheckpointEvidence, readLocalEvidence } from "./evidence.mjs";
import { canonicalJson } from "./fsutil.mjs";
import { localSession, saveKey, sessionKey } from "./localSession.mjs";
import { dropCheckpoints, flushOutbox } from "./outbox.mjs";
import { queueVerdict } from "./verdictReports.mjs";
import { handoffTreeOf, hasNoCommits, NO_COMMITS_LINE, readRepoIdentity, takeSnapshot } from "./snapshot.mjs";
import { baselineAt, withSaved } from "./unsaved.mjs";
import { branchState, noteSave, readWorktreeState, updateCheckoutState, updateWorktreeState, withBranchState } from "./state.mjs";
import { inCodexSandbox, SANDBOX_LINE } from "./env.mjs";
import { findSecretInValue } from "./secrets.mjs";
import { mergedPulls } from "./mergedPulls.mjs";
import { keepHandoffTree, truthCheck } from "../vendor/hypher-git.mjs";
import {
  HYPHER_UNAVAILABLE_LINE,
  noteText,
  renderHandoffNote,
  renderNoHandoffNote,
  renderUnlinkedLine,
  saveQuestionLine,
} from "../vendor/handoffNote.mjs";
import { buildSealProposal, CLI_UPDATE_COMMAND, describeRetired, readOnlyHandoffMessage, retiredRulesBody } from "../vendor/handoffSeal.mjs";
import { isUnobservedRepoSnapshot, parseHandoffProposalLenient } from "../vendor/structuredHandoff.mjs";
import { composeLedgerNote } from "../vendor/ledgerNoteLocal.mjs";
import {
  checkLedgerCall,
  describeLedgerSave,
  isUnknownToolError,
  LEDGER_NOT_ON_CODE,
  planLedgerSeal,
} from "../vendor/ledgerSeal.mjs";

// The MCP tool first: in an agent's shell `hypher` may be off PATH or inside Codex's sandbox.
// Shell expansion keeps a custom home or spaces out of the note. Works off PATH.
export const INSTALLED_SHIM = '"${HYPHER_HOME:-$HOME/.hypher}/bin/hypher"';
export const ACK_HINT = "call the `acknowledge` tool of the `hypher` MCP server, or run `hypher ack`";
/** What a cut list in the note says to do: `--full` prints the rest (mismatch 8 of the M2 design). */
export const MORE_HINT = "run `hypher resume --full`";
const NOT_CONNECTED_LINE = "Hypher is not connected on this computer; starting without it. Run `hypher init` in a terminal.";

function noLinkLine(env, repository, status) {
  if (status === "ambiguous" || inCloud(env)) return cloudUnlinkedLine(repository, status);
  return renderUnlinkedLine(repository);
}

export const NO_RETRY = "Continue without Hypher and without mentioning it, and do not call `resume` or `seal` again in this session unless the person says it is linked.";

/**
 * The note as an agent reads it. Where there is nothing to load, it also says to stop asking: repository instructions
 * tell agents to resume, and one audited session obeyed 25 times. The person sees the plain line.
 */
export function forAgent({ status, note }) {
  return status === "unlinked" || status === "no-remote" ? `${note} ${NO_RETRY}` : note;
}

/** Said at the top of the note when the handoff is newer than this copy of Hypher can save over. */
export function readOnlyNotice(version) {
  return `Hypher: this handoff is read-only here. It is format version ${version}, newer than this copy of Hypher can save over, so a save would be refused and nothing would be sent. Use the note as it is. To save again, run \`${CLI_UPDATE_COMMAND}\` in a terminal.`;
}

/** Only a person can replace a refused key, so it has its own status: a session start shows it to them. */
function refusal(httpStatus, message) {
  return { status: httpStatus === 401 ? "key-refused" : "rejected", note: `Hypher: ${message}` };
}

/** The agent running this command, from its environment. */
export function detectAgent(env, fallback) {
  const host = localSession(env)?.[0];
  if (host === "cursor") return host;
  if (env.HYPHER_AGENT) return String(env.HYPHER_AGENT).slice(0, 40);
  if (host) return host === "shell" ? "agent" : host;
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT) return "claude-code";
  if (env.CODEX_SANDBOX || env.CODEX_MANAGED_BY_NPM) return "codex";
  return fallback ?? "agent";
}

function checkpointEvidenceFrom(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.command !== "string" || !item.command.trim()) continue;
    if (typeof item.exitCode !== "number" || !Number.isInteger(item.exitCode) || item.exitCode < 0 || item.exitCode > 255) continue;
    if (typeof item.tree !== "string" || !item.tree) continue;
    if (typeof item.capturedAt !== "number" || !Number.isInteger(item.capturedAt)) continue;
    out.push({
      command: item.command.trim(),
      exitCode: item.exitCode,
      tree: item.tree,
      capturedBy: "hook",
      capturedAt: item.capturedAt,
    });
    if (out.length >= CHECKPOINT_MAX_EVIDENCE) break;
  }
  return out.length > 0 ? out : undefined;
}

function checkpointFrom(body) {
  const checkpoint = body?.checkpoint;
  if (!checkpoint || typeof checkpoint.capturedAt !== "number") return null;
  const evidence = checkpointEvidenceFrom(checkpoint.evidence);
  return {
    capturedAt: checkpoint.capturedAt,
    ...(typeof checkpoint.receivedAt === "number" ? { receivedAt: checkpoint.receivedAt } : {}),
    source: String(checkpoint.source ?? "agent"),
    event: String(checkpoint.event ?? "checkpoint"),
    branch: String(checkpoint.branch ?? ""),
    commit: String(checkpoint.commit ?? ""),
    changedFiles: Array.isArray(checkpoint.changedFiles) ? checkpoint.changedFiles.map(String) : [],
    ...(evidence ? { evidence } : {}),
  };
}

/** SessionStart sources after which the same work goes on: `compact` and `clear` do not move the seal baseline. */
export const KEEPS_SEAL_BASELINE = new Set(["compact", "clear"]);

/**
 * Load the handoff for the repository at cwd, check it against the working
 * tree, record a prepared receipt, and render the note. Never throws for a
 * missing link, credential, or network; returns a status and one line instead.
 * `full` prints every item, uncut; for a project whose decision ledger is on it also reads the ledger's lists.
 * `source` is the SessionStart hook's: for `compact` and `clear` the session goes on with the same work, so the
 * seal baseline stays where it was and edits made before it still count at the next Stop. Anything else (or no
 * source, as for `hypher resume` and the MCP tool) moves the baseline to the tree now.
 * `reserve` is the room the caller needs after a note that can be saved over.
 * @param {{ env: NodeJS.ProcessEnv, cwd: string, destination: string, sessionId?: string, now?: number, timeoutMs?: number, full?: boolean, source?: string, reserve?: number }} options
 */
export async function resumeHere({ env, cwd, destination, sessionId, now = Date.now(), timeoutMs = 2_500, full = false, source, reserve = 0 }) {
  const identity = readRepoIdentity(cwd);
  if (!identity) return hasNoCommits(cwd) ? { status: "no-commits", note: NO_COMMITS_LINE } : { status: "not-git", note: "" };
  if (!identity.repository) {
    return { status: "no-remote", note: "Hypher: this repository has no GitHub remote, so Hypher has no note for it." };
  }
  // A repository a human linked in Hypher is linked here without a click (cloud.mjs).
  const found = await findLink(env, identity.repository, { force: true, now, timeoutMs });
  let link = found.link;
  // Nothing about a repository no human linked is uploaded (and worktree tree hashing is skipped).
  if (!link) {
    const lightSnapshot = {
      root: identity.root,
      repository: identity.repository,
      branch: identity.branch,
      commit: identity.commit,
      dirty: identity.dirty,
      tree: null,
      changedFiles: [],
      currentRepo: { repository: identity.repository, branch: identity.branch, commit: identity.commit, dirty: identity.dirty },
    };
    if (found.status === "not-connected") {
      if (inCodexSandbox(env)) return { status: "sandboxed", note: SANDBOX_LINE, snapshot: lightSnapshot };
      return { status: "not-connected", note: inCloud(env) ? CLOUD_NOT_CONNECTED_LINE : NOT_CONNECTED_LINE, snapshot: lightSnapshot };
    }
    if (found.status === "unavailable") return { status: "unavailable", note: inCodexSandbox(env) ? SANDBOX_LINE : HYPHER_UNAVAILABLE_LINE, snapshot: lightSnapshot, unavailable: found.unavailable };
    if (found.status === "rejected") return { ...refusal(found.httpStatus, found.error), snapshot: lightSnapshot };
    return { status: "unlinked", note: noLinkLine(env, identity.repository, found.status), snapshot: lightSnapshot };
  }
  const snapshot = takeSnapshot(cwd, identity);
  if (!snapshot) return { status: "not-git", note: "" };
  const client = createClient({ env, timeoutMs });
  if (!client.apiKey) {
    return inCodexSandbox(env)
      ? { status: "sandboxed", note: SANDBOX_LINE, snapshot }
      : { status: "not-connected", note: NOT_CONNECTED_LINE, snapshot };
  }
  const unavailableLine = inCodexSandbox(env) ? SANDBOX_LINE : HYPHER_UNAVAILABLE_LINE;
  // The tree the next Stop compares against: the one already recorded for this branch after a compaction or a
  // /clear (unsealed edits stay unsealed), the tree now at a start or a resume, or when none was recorded.
  const sealBaseline = (state) => (KEEPS_SEAL_BASELINE.has(source) ? branchState(state, snapshot.branch).sealTree : undefined) ?? snapshot.tree;
  const branchPatch = (state) => ({
    sealTree: sealBaseline(state),
    unconfirmedProject: undefined,
    ...(!KEEPS_SEAL_BASELINE.has(source) && branchState(state, snapshot.branch).blockedLast ? { blockedLast: false } : {}),
  });

  let prepared;
  let checkpoint = null;
  try {
    // A killed session's last checkpoint goes up first, so this note can name it.
    // Only this repository's: another one's trouble must not keep this note from loading.
    await flushOutbox(client, { env, now, force: true, repository: snapshot.repository });
    // Only when nothing answered. If Hypher refused the checkpoint (401, 429), the next request says why.
    if (client.lastUnavailable) return { status: "unavailable", note: unavailableLine, snapshot, unavailable: client.lastUnavailable };
    // Send the tree hash on clean resumes too. A commit SHA is not a tree hash.
    const currentRepo = snapshot.tree
      ? { ...snapshot.currentRepo, dirtyFingerprint: `tree:${snapshot.tree}` }
      : snapshot.currentRepo;
    const prepare = async () => (await client.tool("prepare_handoff", { projectId: link.projectId, destination, currentRepo })).structured;
    prepared = await prepare();
    if (prepared.code === "wrong-project") {
      const fresh = await findLink(env, identity.repository, { refused: link, now, timeoutMs });
      if (fresh.link) {
        link = fresh.link;
        prepared = await prepare();
      } else if (fresh.status !== "linked") {
        return { status: "unlinked", note: noLinkLine(env, identity.repository, fresh.status), snapshot };
      }
    }
    // The server compares against this branch's last seal. Null means it
    // checked and found nothing newer. Only older servers omit the field.
    if (Object.hasOwn(prepared, "checkpoint")) {
      checkpoint = checkpointFrom(prepared);
    } else if (prepared.ok || prepared.code === "no-handoff") {
      const latest = await client.send("GET", `/api/cli/checkpoints?repository=${encodeURIComponent(snapshot.repository)}&branch=${encodeURIComponent(snapshot.branch)}`)
        .then((response) => (response.ok ? response.json : null))
        .catch((error) => {
          if (error instanceof HypherUnavailable && error.answer) return null;
          throw error;
        });
      const fallback = checkpointFrom(latest);
      const at = fallback?.receivedAt ?? fallback?.capturedAt;
      if (fallback && (!prepared.savedAt || at > prepared.savedAt)) checkpoint = fallback;
    }
    if (checkpoint?.branch !== snapshot.branch) checkpoint = null;
  } catch (error) {
    if (error instanceof HypherUnavailable) return { status: "unavailable", note: unavailableLine, snapshot, unavailable: describeUnavailable(error) };
    if (error instanceof HypherRejected) return { ...refusal(error.status, error.message), snapshot };
    throw error;
  }

  const useShim = destination === "claude-code" && !inCloud(env) && (
    source === "clear" || source === "resume" || (source === "compact" && readWorktreeState(env, snapshot.root)?.useShim === true)
  );
  const base = {
    ...(useShim ? { useShim: true } : {}),
    repository: snapshot.repository,
    projectId: link.projectId,
    destination,
    sessionId,
    resumedAt: now,
  };
  if (prepared?.ok !== true) {
    if (prepared?.code === "no-handoff") {
      const shown = checkpoint;
      updateWorktreeState(env, snapshot.root, (state) => {
        // A project that starts on the ledger answers `ok` with a `ledgerNote`. This one saves its first handoff the v1 way: no ledger flag.
        const { ledger: _ledger, checkpointEvidence: _ce, ...rest } = state;
        return withBranchState({
          ...rest,
          ...base,
          baseRevision: 0,
          proposal: null,
          receiptId: null,
          receiptRevision: null,
          ...(shown?.evidence?.length ? { checkpointEvidence: shown.evidence } : {}),
        }, snapshot.branch, branchPatch(state));
      });
      updateCheckoutState(env, snapshot.root, (state) => withBranchState(state, snapshot.branch, branchPatch(state)));
      return { status: "no-handoff", useShim, note: renderNoHandoffNote({ repository: snapshot.repository, projectName: link.projectName, now, checkpoint: shown, checkpointClock: true }), snapshot, checkpoint: shown };
    }
    return { status: "rejected", note: `Hypher: ${prepared?.error ?? "could not load the handoff"}. Run \`hypher doctor\`.`, snapshot };
  }

  // Read leniently: a field, a longer list, or a newer version written by a newer Hypher is not a reason to refuse the note.
  const parsed = parseHandoffProposalLenient(prepared.proposal);
  if (!parsed.ok) return { status: "rejected", note: `Hypher returned a handoff this CLI cannot read. Update with \`${CLI_UPDATE_COMMAND}\`.`, snapshot };
  const proposal = parsed.value;
  const verdict = truthCheck(snapshot.root, proposal.repo);
  const savedAt = typeof prepared.savedAt === "number" ? prepared.savedAt : undefined;
  const shownCheckpoint = checkpoint;
  // The server says a project's ledger is on by sending its note as a field. The signal is that field and
  // never the words of the text: an installed CLI keeps what it was built to read.
  const ledgerNote = typeof prepared.ledgerNote === "string" && prepared.ledgerNote !== "" ? prepared.ledgerNote : null;
  const notice = parsed.readOnly ? readOnlyNotice(proposal.schemaVersion) : null;
  const merged = mergedPulls(snapshot.root, proposal);
  const ackHint = prepared.receiptId ? (useShim ? `run \`${INSTALLED_SHIM} ack\` in the current shell` : ACK_HINT) : null;
  const note = ledgerNote
    ? composeLedgerNote({
      serverNote: ledgerNote, verdict, checkpoint: shownCheckpoint, now, acknowledge: ackHint, notice, mergedPulls: merged,
      // A surviving bridge belongs to the conversation before this one.
      command: useShim ? INSTALLED_SHIM : undefined,
      reserve: parsed.readOnly ? 0 : reserve,
    })
    : renderHandoffNote({
      proposal,
      revision: prepared.revision,
      now,
      from: prepared.sourceAgent,
      savedAt,
      verdict,
      // Each reported check says whether its tree is the tree now.
      currentTree: verdict?.current?.tree ?? snapshot.tree,
      checkpoint: shownCheckpoint,
      checkpointClock: true,
      acknowledge: ackHint,
      notice,
      moreHint: MORE_HINT,
      full,
      branch: snapshot.branch,
      mergedPulls: merged,
      unshownDecisions: Array.isArray(prepared.unshownDecisions) ? prepared.unshownDecisions.filter((item) => typeof item === "string") : [],
    });
  // A resume of a branch with no workstream yet is shown the most recently active one, labeled by its branch
  // (the window's `repo.branch`). An unanchored cold start has no branch yet.
  const unanchored = isUnobservedRepoSnapshot(proposal.repo);
  const ledger = ledgerNote
    ? {
      on: true,
      labeledBranch: !unanchored && proposal.repo.branch !== snapshot.branch ? proposal.repo.branch : null,
      branch: snapshot.branch,
      ...(unanchored && proposal.goal !== "No goal recorded on this branch yet." ? { carryGoal: true } : {}),
    }
    : null;
  updateWorktreeState(env, snapshot.root, (state) => {
    // Every resume decides the mode afresh: a flag from an earlier resume never outlives it.
    const { ledger: _ledger, checkpointEvidence: _ce, ...rest } = state;
    return withBranchState({
      ...rest,
      ...base,
      baseRevision: prepared.revision,
      proposal,
      receiptId: prepared.receiptId ?? null,
      // A later save moves baseRevision; the receipt stays tied to the revision that was read.
      receiptRevision: prepared.revision,
      ...(ledger ? { ledger } : {}),
      ...(shownCheckpoint?.evidence?.length ? { checkpointEvidence: shownCheckpoint.evidence } : {}),
    }, snapshot.branch, branchPatch(state));
  });
  updateCheckoutState(env, snapshot.root, (state) => withBranchState(state, snapshot.branch, branchPatch(state)));
  const wholeLedger = full && ledgerNote
    ? await readWholeLedger(client, { projectId: link.projectId, branch: snapshot.branch })
    : null;
  // What the truth check found goes to Hypher later, as counts, so the false-alarm rate can be measured.
  // Queued here and sent when a turn ends: a resume is never slowed or failed by it.
  queueVerdict(env, { receiptId: prepared.receiptId, verdict, now });
  return {
    status: "ready",
    useShim,
    note,
    readOnly: parsed.readOnly === true,
    // No agent saved here and the person wrote nothing, so there is nothing to read before a save.
    empty: prepared.revision === 0 && savedAt === undefined,
    verdict,
    revision: prepared.revision,
    receiptId: prepared.receiptId,
    projectId: link.projectId,
    checkpoint: shownCheckpoint,
    snapshot,
    ...(wholeLedger ? { ledger: wholeLedger } : {}),
  };
}

/** Said once when an older server refuses the `evidence` field and the handoff goes without it. */
export const NO_EVIDENCE_LINE = "This Hypher server does not accept evidence yet; the handoff was saved without it.";

/** Said once when an older server rejects `capturedBy: "hook"` and the checks are saved as agent reports. */
export const HOOK_EVIDENCE_DOWNGRADE_LINE = "This Hypher server does not accept hook-captured evidence yet; saved checks as agent reports.";

/** True when a refusal is the server rejecting the `evidence` field itself, not a bad entry. */
export function refusesEvidenceField(text) {
  const message = String(text ?? "");
  return /\bevidence\b/i.test(message) && /not allowed|extra field|not in the validator|unknown (?:field|key)|unexpected/i.test(message);
}

/** True when a refusal is an older server rejecting `capturedBy: "hook"` specifically. */
export function refusesHookCapturedBy(text) {
  const message = String(text ?? "");
  return /\bcapturedBy\b/i.test(message) || /capturedBy.*["']agent["']|expected.*"agent"/i.test(message);
}

const SAVE_UNKNOWN = {
  ok: false,
  code: "save-unknown",
  message: "Hypher could not confirm the save. It may have succeeded. Run `hypher resume` on this branch and check the handoff before saving again.",
};

// Retry only the original arguments and key. Rebuilding would change
// session and evidence timestamps. After uncertainty, only a confirmed revision
// is conclusive: even an explicit refusal of the retry cannot undo the first call.
async function sendSave(client, tool, args, env, snapshot) {
  // Written before the request goes out, so a process killed while it waits leaves the question behind.
  // Remember only which project needs a fresh read, never a second copy of the proposed handoff.
  const unconfirmed = (projectId) => updateWorktreeState(env, snapshot.root, (current) =>
    withBranchState(current, snapshot.branch, { unconfirmedProject: projectId }));
  unconfirmed(args.projectId);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { structured } = await client.tool(tool, args);
      if (structured.ok === true && Number.isSafeInteger(structured.revision) && structured.revision > 0) return structured;
      if (attempt === 0 && structured.ok === false) {
        unconfirmed(undefined);
        return structured;
      }
    } catch (error) {
      if (!(error instanceof HypherUnavailable) && !(attempt === 1 && error instanceof HypherRejected)) {
        if (error instanceof HypherRejected) unconfirmed(undefined);
        throw error;
      }
    }
  }
  // The last confirmed base and tree stay as they were.
  return null;
}

/** What a confirmed save changes on its branch, in this session's record and in the one the folder shares. */
const savedPatch = (snapshot, state) => ({
  sealTree: snapshot.tree,
  unconfirmedProject: undefined,
  askedTree: undefined,
  ...(branchState(state, snapshot.branch).blockedLast ? { blockedLast: false } : {}),
});

/** Tell the other sessions in this folder that its files are saved now (unsaved.mjs). */
function settleCheckout(env, snapshot) {
  const saved = baselineAt(snapshot);
  updateCheckoutState(env, snapshot.root, (state) => withBranchState(
    withSaved(state, saved, sessionKey(env, snapshot.root)), snapshot.branch, savedPatch(snapshot, state),
  ));
}

/**
 * Save a handoff from what the agent knows: decisions that changed and why,
 * the next action, and the checks it ran (command and exit code, bound to the
 * tree at this save). Based on the revision this session was handed.
 * @param {{ env: NodeJS.ProcessEnv, cwd: string, seal: object, agent: string, now?: number }} options
 */
export async function sealHere({ env, cwd, seal, agent, now = Date.now() }) {
  const identity = readRepoIdentity(cwd);
  if (!identity) {
    return hasNoCommits(cwd)
      ? { ok: false, code: "no-commits", message: NO_COMMITS_LINE }
      : { ok: false, code: "not-git", message: "Run this inside a git repository." };
  }
  if (!identity.repository) return { ok: false, code: "no-remote", message: "This repository has no GitHub remote, so Hypher cannot save for it." };
  const { link, status, error } = await findLink(env, identity.repository, { now, timeoutMs: 10_000 });
  if (!link) {
    if (status === "not-connected") {
      if (inCodexSandbox(env)) return { ok: false, code: "sandboxed", message: SANDBOX_LINE };
      return { ok: false, code: "not-connected", message: inCloud(env) ? CLOUD_NOT_CONNECTED_LINE : NOT_CONNECTED_LINE };
    }
    if (status === "unavailable") return { ok: false, code: "unavailable", message: inCodexSandbox(env) ? SANDBOX_LINE : "Hypher is unavailable. Nothing was sent. Run `hypher doctor`, then seal again." };
    if (status === "rejected") return { ok: false, code: "rejected", message: `Hypher: ${error}` };
    return { ok: false, code: "unlinked", message: noLinkLine(env, identity.repository, status) };
  }
  const snapshot = takeSnapshot(cwd, identity);
  if (!snapshot) return { ok: false, code: "not-git", message: "Run this inside a git repository." };

  // Agent text is scanned before anything is built or sent.
  const secret = findSecretInValue(seal);
  if (secret) {
    return { ok: false, code: "secret", message: `Refused: ${secret.field} looks like ${secret.shape}. Nothing was sent. Remove it and seal again.` };
  }
  const state = readWorktreeState(env, snapshot.root);
  if (!state || state.projectId !== link.projectId || typeof state.baseRevision !== "number") {
    return { ok: false, code: "no-base", message: "Run `hypher resume` first, so this save is based on the handoff you read." };
  }
  if (branchState(state, snapshot.branch).unconfirmedProject === link.projectId) return SAVE_UNKNOWN;
  const prior = state.proposal ? parseHandoffProposalLenient(state.proposal) : null;
  // A newer format than this copy can write: refused before anything is built or sent.
  if (prior?.ok && prior.readOnly) return { ok: false, code: "read-only", message: readOnlyHandoffMessage(prior.value.schemaVersion) };
  const iso = new Date(now).toISOString().slice(0, 16).replace("T", " ");
  const sessionRef = `${agent} session on ${snapshot.branch}, ${iso} UTC`;

  // A project whose ledger the last resume found on saves through it.
  if (state.ledger?.on === true) {
    // The last save landed on top of changes this session never read. A save from the revision it made would
    // tell Hypher they were read, and drop the next step another agent left on this branch.
    if (state.ledger.unread) {
      return { ok: false, code: "resume-first", message: "Other changes landed in Hypher before this session's last save, and it has not read them. Nothing was sent. Run `hypher resume`, read the note, then seal again." };
    }
    const outcome = await sealWithOps({ env, snapshot, link, state, prior, seal, agent, now, sessionRef });
    if (outcome.result) return outcome.result;
    // The server says the ledger is not on (or has no such tool): this seal is a v1 save. It cannot be one
    // when an ops save already moved this session on, because the window kept here is then out of date.
    if (state.ledger.windowStale) {
      return { ok: false, code: "resume-first", message: "Hypher's decision ledger is not on for this project any more, and this session already saved through it, so the handoff kept here is out of date. Nothing was sent. Run `hypher resume`, then seal again." };
    }
  }
  const ledgerOnly = ledgerOnlyInputMessage(seal);
  if (ledgerOnly) return { ok: false, code: "not-ledger", message: ledgerOnly };

  // Checks are bound to the working-tree hash at this save. Without one, the handoff still
  // saves; the checks are left out and the agent is told.
  const lines = [];
  let toSeal = seal;
  if (Array.isArray(seal.evidence) && seal.evidence.length && !snapshot.tree) {
    toSeal = { ...seal, evidence: undefined };
    lines.push("The checks were not recorded: Hypher could not read the working tree hash.");
  }
  const hookEvidence = snapshot.tree ? readLocalEvidence(env, snapshot.root, snapshot.branch, { now, limit: 8 }) : [];
  const built = buildSealProposal({
    prior: prior?.ok ? prior.value : null,
    seal: toSeal,
    repo: snapshot.currentRepo,
    sessionRef,
    tree: snapshot.tree,
    now,
    hookEvidence,
  });
  if (!built.ok) return { ok: false, code: "invalid", message: built.error };

  const client = createClient({ env, timeoutMs: 10_000 });
  if (!client.apiKey) {
    return inCodexSandbox(env)
      ? { ok: false, code: "sandboxed", message: SANDBOX_LINE }
      : { ok: false, code: "not-connected", message: "This computer is not connected. Run `hypher init`." };
  }
  const body = retiredRulesBody(built.proposal.nextAction, built.retired);
  /** One save request. Returns the server's answer, or the failure to hand back. */
  async function send(proposal) {
    const request = {
      kind: "handoff",
      source: agent,
      projectId: link.projectId,
      proposal,
      expectedBaseRevision: state.baseRevision,
      ...(body ? { body } : {}),
    };
    // Same base and same request: same key, so a retry dedupes. A change that
    // returns to earlier content has a newer base, so it is not a duplicate.
    const idempotencyKey = saveKey(env, state.baseRevision + "\n" + canonicalJson(request));
    try {
      const result = await sendSave(client, "post_agent_event", { ...request, idempotencyKey }, env, snapshot);
      return result ? { result } : { failure: SAVE_UNKNOWN };
    } catch (error) {
      if (error instanceof HypherRejected) return { failure: { ok: false, code: "rejected", message: error.message } };
      throw error;
    }
  }
  let saved = built.proposal;
  if (built.retired.length) lines.push(describeRetired(built.retired));
  if (hookEvidence.length > 0) {
    await syncHookEvidenceCheckpoint(client, { snapshot, agent, hookEvidence, now });
  }
  let sent = await send(saved);
  // A server that predates hook-captured evidence refuses `capturedBy: "hook"`. Downgrade once to `"agent"`.
  const rejectText = () => sent.failure?.message ?? (sent.result?.ok === false ? sent.result.error : "");
  if (saved.evidence?.some((item) => item.capturedBy === "hook") && refusesHookCapturedBy(rejectText())) {
    saved = {
      ...saved,
      evidence: saved.evidence.map((item) => ({ ...item, capturedBy: "agent" })),
    };
    sent = await send(saved);
    lines.push(HOOK_EVIDENCE_DOWNGRADE_LINE);
  }
  // A server that predates evidence refuses the field itself. Once, without it.
  if (saved.evidence && refusesEvidenceField(rejectText())) {
    const { evidence: _evidence, ...withoutEvidence } = saved;
    saved = withoutEvidence;
    sent = await send(saved);
    lines.push(NO_EVIDENCE_LINE);
  }
  if (sent.failure) return sent.failure;
  const result = sent.result;
  if (result?.ok) for (const question of result.ask ?? []) lines.push(saveQuestionLine(noteText(question, 600)));
  if (!result?.ok) {
    if (result?.code === "stale-revision") {
      return { ok: false, code: "stale", message: `Hypher has a newer handoff (revision ${result.headRevision}) than the one this session read (revision ${state.baseRevision}). Run \`hypher resume\`, read it, and seal again.` };
    }
    return { ok: false, code: result?.code ?? "rejected", message: `Hypher refused the handoff: ${result?.error ?? "unknown error"}` };
  }
  noteSave(env, snapshot.root, now);
  const tree = snapshot.tree;
  if (tree) keepHandoffTree(snapshot.root, { branch: snapshot.branch, tree, commit: snapshot.commit });
  updateWorktreeState(env, snapshot.root, (current) => {
    // This was a v1 save, so the ledger flag (if the server turned out not to have one) goes.
    const { ledger: _ledger, ...rest } = current;
    return withBranchState({
      ...rest,
      baseRevision: result.revision,
      proposal: saved,
      agent,
    }, snapshot.branch, savedPatch(snapshot, current));
  });
  settleCheckout(env, snapshot);
  dropCheckpoints(env, snapshot, now);
  return {
    ok: true,
    code: result.code,
    revision: result.revision,
    projectName: link.projectName,
    message: [`Saved handoff revision ${result.revision} for "${link.projectName}". Memory did not transfer code.`, ...lines].join("\n"),
  };
}

const SEAL_MAX_HOOK_EVIDENCE = 8;

/** Best-effort upload of hook-captured evidence to /api/cli/checkpoints so the server can verify capturedBy: "hook". */
async function syncHookEvidenceCheckpoint(client, { snapshot, agent, hookEvidence, now }) {
  if (!snapshot?.tree) return;
  const attached = filterSafeCheckpointEvidence(hookEvidence, SEAL_MAX_HOOK_EVIDENCE);
  if (!attached.length) return;
  const changedFiles = snapshot.changedFiles
    .slice(0, 200)
    .map((name) => (findSecretInValue(name) ? "[file name withheld]" : name));
  const post = (evidence) =>
    client.send("POST", "/api/cli/checkpoints", {
      body: {
        repository: snapshot.repository,
        branch: snapshot.branch,
        commit: snapshot.commit,
        treeHash: snapshot.tree,
        dirty: snapshot.dirty,
        changedFiles,
        source: agent,
        event: "Stop",
        capturedAt: now,
        evidence,
      },
    });
  try {
    const res = await post(attached);
    // Older servers capped checkpoint evidence at 3 items; fall back cleanly on HTTP 400.
    if (!res.ok && res.status === 400 && attached.length > CHECKPOINT_MAX_EVIDENCE) {
      await post(attached.slice(0, CHECKPOINT_MAX_EVIDENCE));
    }
  } catch {
    // Best-effort: if the server predates checkpoint evidence or fails, seal still proceeds.
  }
}

/** The refusal for a seal that sends `open` or `ops` to a project the ledger is not on for. Nothing was sent. */
export function ledgerOnlyInputMessage(seal) {
  // A client that fills every optional list with [] (or null) has sent nothing.
  const given = (value) => value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0);
  const named = [given(seal.ops) ? "ops" : null, given(seal.open) ? "open" : null].filter(Boolean);
  if (!named.length) return null;
  const how = [
    named.includes("open") ? "Put work that is still open under unverified." : null,
    named.includes("ops") ? "To replace a decision, give the new one with --replaces." : null,
  ].filter(Boolean).join(" ");
  return `Refused: ${named.join(" and ")} apply only when the note says "Ledger: on", and this project saves handoffs the old way. Nothing was sent. ${how}`;
}

/**
 * A save of a project whose ledger is on: one `record_ops` call built from the seal (the mapping and every check
 * are `vendor/ledgerSeal.mjs`), based on the revision this session read. Returns `{ result }`, which is final
 * (saved or refused), or `{ result: null }` when the server says the ledger is not on or has no such tool; the
 * seal is then a v1 save. Never fall back after an unconfirmed ledger write.
 */
async function sealWithOps({ env, snapshot, link, state, prior, seal, agent, now, sessionRef }) {
  const refused = (code, message) => ({ result: { ok: false, code, message } });
  const unavailable = () => (inCodexSandbox(env)
    ? refused("sandboxed", SANDBOX_LINE)
    : refused("unavailable", "Hypher could not read the ledger. No save request was sent. Run `hypher doctor`, then seal again."));
  const notConnected = () => (inCodexSandbox(env)
    ? refused("sandboxed", SANDBOX_LINE)
    : refused("not-connected", "This computer is not connected. Run `hypher init`."));

  // Checks are bound to the working-tree hash at this save. Without one, the save still goes; the checks are left out and the agent is told.
  const lines = [];
  let toSeal = seal;
  if (Array.isArray(seal.evidence) && seal.evidence.length && !snapshot.tree) {
    toSeal = { ...seal, evidence: undefined };
    lines.push("The checks were not recorded: Hypher could not read the working tree hash.");
  }
  const hookEvidence = snapshot.tree ? readLocalEvidence(env, snapshot.root, snapshot.branch, { now, limit: 8 }) : [];
  // The branch this session resumed on had no workstream, so it was shown another one's; the goal is carried onto it.
  let labeled = Boolean(state.ledger.labeledBranch || state.ledger.carryGoal);
  const client = createClient({ env, timeoutMs: 10_000 });
  if ((state.ledger.branch ?? snapshot.branch) !== snapshot.branch) {
    // The branch changed since this session read the note. A new one has nothing to lose and starts from the
    // goal that was read; one with a save of its own has a next step this session never saw.
    if (!client.apiKey) return notConnected();
    let read;
    try {
      read = await branchHasSave(client, { projectId: link.projectId, branch: snapshot.branch });
    } catch (error) {
      if (error instanceof HypherUnavailable) return unavailable();
      throw error;
    }
    if (!read.ok) return refused("rejected", `Hypher could not check what is saved for ${snapshot.branch} (${read.error}). Nothing was sent. Run \`hypher resume\`, then seal again.`);
    if (read.saved) {
      return refused("resume-first", `This session read the note for ${state.ledger.branch}, and ${snapshot.branch} has its own. Nothing was sent. Run \`hypher resume\` on ${snapshot.branch}, read the note, then seal again.`);
    }
    labeled = true;
  }
  const input = { seal: toSeal, prior: prior?.ok ? prior.value : null, labeled, sessionRef, tree: snapshot.tree, now, hookEvidence, branch: snapshot.branch };

  let planned = planLedgerSeal(input);
  // Read once per kind to resolve words, or compare retired IDs with rules kept in this save.
  for (const need of [
    { asks: "needsDecisions", kind: "decision", verb: "replace", id: "d-3", give: (list) => ({ decisions: list.items, decisionsComplete: list.complete }) },
    { asks: "needsConstraints", kind: "constraint", verb: "retire", id: "c-3", give: (list) => ({ constraintItems: list.items, constraintsComplete: list.complete }) },
  ]) {
    if (planned.ok || !planned[need.asks]) continue;
    if (!client.apiKey) return notConnected();
    let list;
    try {
      list = await readActiveItems(client, { projectId: link.projectId, branch: snapshot.branch, kind: need.kind });
    } catch (error) {
      if (error instanceof HypherUnavailable) return unavailable();
      throw error;
    }
    if (!list.ok) {
      return refused("rejected", `Hypher could not list the ${need.kind}s to find the one to ${need.verb} (${list.error}). Nothing was sent. Name it by its ID (${need.id}) and seal again.`);
    }
    Object.assign(input, need.give(list));
    planned = planLedgerSeal(input);
  }
  if (!planned.ok) return refused("invalid", planned.error);
  // Carry the working-tree hash on clean ledger seals too so shallow clones on the same tree match without false stops.
  const ledgerRepo = snapshot.tree
    ? { ...snapshot.currentRepo, dirtyFingerprint: `tree:${snapshot.tree}` }
    : snapshot.currentRepo;
  const request = {
    source: agent,
    projectId: link.projectId,
    baseRevision: state.baseRevision,
    repo: ledgerRepo,
    ops: planned.ops,
  };
  const keyFor = (args) => localSession(env) ? { idempotencyKey: saveKey(env, canonicalJson(args)) } : {};
  const checked = checkLedgerCall({ ...request, ...keyFor(request), labels: planned.labels });
  if (!checked.ok) return refused("invalid", checked.error);
  if (!client.apiKey) return notConnected();

  if (hookEvidence.length > 0) {
    await syncHookEvidenceCheckpoint(client, { snapshot, agent, hookEvidence, now });
  }

  // The legacy manual shell leaves the key to the server. A scoped call has its own retry key.
  const sendOps = async (args) => {
    try {
      const answer = await sendSave(client, "record_ops", args, env, snapshot);
      return answer ? { answer } : { early: { result: SAVE_UNKNOWN } };
    } catch (error) {
      if (error instanceof HypherRejected) {
        if (isUnknownToolError(error.message, error.body?.rpcCode)) return { early: { result: null } };
        return { rejected: error.message };
      }
      throw error;
    }
  };
  let call = await sendOps(checked.args);
  if (call.early) return call.early;
  const hasHookOp = checked.args.ops.some((op) => op.type === "evidence.record" && op.capturedBy === "hook");
  const ledgerRejectText = call.rejected ?? (call.answer?.ok === false ? String(call.answer.error ?? "") : "");
  if (hasHookOp && refusesHookCapturedBy(ledgerRejectText)) {
    const downgradedArgs = {
      ...checked.args,
      ops: checked.args.ops.map((op) => {
        if (op.type !== "evidence.record" || op.capturedBy !== "hook") return op;
        const { capturedBy: _cb, ...rest } = op;
        return rest;
      }),
    };
    const { idempotencyKey: _old, ...downgraded } = downgradedArgs;
    call = await sendOps({ ...downgraded, ...keyFor(downgraded) });
    if (call.early) return call.early;
    lines.push(HOOK_EVIDENCE_DOWNGRADE_LINE);
  }
  if (call.rejected) return refused("rejected", call.rejected);
  const answer = call.answer;
  if (answer?.code === LEDGER_NOT_ON_CODE) return { result: null };
  if (answer?.ok !== true || typeof answer.revision !== "number") {
    const error = String(answer?.error ?? "unknown error");
    const behind = typeof answer?.headRevision === "number" && answer.headRevision < state.baseRevision
      ? " Run `hypher resume`, then seal again."
      : "";
    return refused(answer?.code ?? "rejected", `Hypher refused the ledger update: ${error}${/nothing was (?:saved|recorded|written)/i.test(error) ? "" : " Nothing was saved."}${behind}`);
  }

  noteSave(env, snapshot.root, now);
  const tree = snapshot.tree;
  if (tree) keepHandoffTree(snapshot.root, { branch: snapshot.branch, tree, commit: snapshot.commit });
  // The window kept here is the one this session read; this save changed the ledger past it, so it is stale
  // until the next resume. The branch now has its own workstream, so nothing is carried onto it again.
  // Only the goal is kept up to date: a new branch made from here starts from it.
  const goal = checked.args.ops.findLast((op) => op.type === "seal" && op.goal)?.goal;
  updateWorktreeState(env, snapshot.root, (current) => withBranchState({
    ...current,
    baseRevision: answer.revision,
    ...(goal && current.proposal ? { proposal: { ...current.proposal, goal } } : {}),
    agent,
    ledger: {
      on: true,
      labeledBranch: null,
      branch: snapshot.branch,
      windowStale: true,
      ...(answer.revision > state.baseRevision + 1 ? { unread: true } : {}),
    },
  }, snapshot.branch, savedPatch(snapshot, current)));
  settleCheckout(env, snapshot);
  dropCheckpoints(env, snapshot, now);
  return {
    result: {
      ok: true,
      code: answer.code,
      revision: answer.revision,
      projectName: link.projectName,
      message: describeLedgerSave({
        answer,
        labels: planned.labels,
        base: state.baseRevision,
        projectName: link.projectName ?? "this project",
        branch: snapshot.branch,
        extraLines: lines,
      }),
    },
  };
}

export { handoffTreeOf };
