/**
 * Resume and seal: the two things every door does. Hooks, `hypher resume`,
 * `hypher seal`, and (later) the MCP tools all come through here.
 */
import { createClient, HypherRejected, HypherUnavailable } from "./api.mjs";
import { linkFor } from "./config.mjs";
import { canonicalJson, sha256 } from "./fsutil.mjs";
import { flushOutbox } from "./outbox.mjs";
import { handoffTreeOf, takeSnapshot } from "./snapshot.mjs";
import { readWorktreeState, updateWorktreeState, withBranchState } from "./state.mjs";
import { inCodexSandbox, SANDBOX_LINE } from "./env.mjs";
import { findSecretInValue } from "./secrets.mjs";
import { keepHandoffTree, truthCheck } from "../vendor/hypher-git.mjs";
import {
  HYPHER_UNAVAILABLE_LINE,
  renderHandoffNote,
  renderNoHandoffNote,
  renderUnlinkedLine,
} from "../vendor/handoffNote.mjs";
import { buildSealProposal, CLI_UPDATE_COMMAND, readOnlyHandoffMessage } from "../vendor/handoffSeal.mjs";
import { parseHandoffProposalLenient } from "../vendor/structuredHandoff.mjs";

// The MCP tool first: in an agent's shell `hypher` may be off PATH or inside Codex's sandbox.
export const ACK_HINT = "call the `acknowledge` tool of the `hypher` MCP server, or run `hypher ack`";
const NOT_CONNECTED_LINE = "Hypher is not connected on this computer; starting without it. Run `hypher init` in a terminal.";

/** Said at the top of the note when the handoff is newer than this copy of Hypher can save over. */
export function readOnlyNotice(version) {
  return `Hypher: this handoff is read-only here. It is format version ${version}, newer than this copy of Hypher can save over, so a save would be refused and nothing would be sent. Use the note as it is. To save again, run \`${CLI_UPDATE_COMMAND}\` in a terminal.`;
}

/** The agent running this command, from its environment. */
export function detectAgent(env, fallback) {
  if (env.HYPHER_AGENT) return String(env.HYPHER_AGENT).slice(0, 40);
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT) return "claude-code";
  if (env.CODEX_SANDBOX || env.CODEX_MANAGED_BY_NPM || env.CODEX_THREAD_ID) return "codex";
  return fallback ?? "agent";
}

function checkpointFrom(body) {
  const checkpoint = body?.checkpoint;
  if (!checkpoint || typeof checkpoint.capturedAt !== "number") return null;
  return {
    capturedAt: checkpoint.capturedAt,
    source: String(checkpoint.source ?? "agent"),
    event: String(checkpoint.event ?? "checkpoint"),
    branch: String(checkpoint.branch ?? ""),
    commit: String(checkpoint.commit ?? ""),
    changedFiles: Array.isArray(checkpoint.changedFiles) ? checkpoint.changedFiles.map(String) : [],
  };
}

/**
 * Load the handoff for the repository at cwd, check it against the working
 * tree, record a prepared receipt, and render the note. Never throws for a
 * missing link, credential, or network; returns a status and one line instead.
 * @param {{ env: NodeJS.ProcessEnv, cwd: string, destination: string, sessionId?: string, now?: number, timeoutMs?: number }} options
 */
export async function resumeHere({ env, cwd, destination, sessionId, now = Date.now(), timeoutMs = 2_500 }) {
  const snapshot = takeSnapshot(cwd);
  if (!snapshot) return { status: "not-git", note: "" };
  if (!snapshot.repository) {
    return { status: "no-remote", note: "Hypher: this repository has no GitHub remote, so Hypher has no note for it." };
  }
  const link = linkFor(snapshot.repository, env);
  // A repository no human linked uploads nothing at all.
  if (!link) return { status: "unlinked", note: renderUnlinkedLine(snapshot.repository), snapshot };
  const client = createClient({ env, timeoutMs });
  if (!client.apiKey) {
    return inCodexSandbox(env)
      ? { status: "sandboxed", note: SANDBOX_LINE, snapshot }
      : { status: "not-connected", note: NOT_CONNECTED_LINE, snapshot };
  }
  const unavailableLine = inCodexSandbox(env) ? SANDBOX_LINE : HYPHER_UNAVAILABLE_LINE;

  let prepared;
  let checkpoint = null;
  try {
    // A killed session's last checkpoint goes up first, so this note can name it.
    const flushed = await flushOutbox(client, { env, now, force: true });
    if (flushed.unavailable) return { status: "unavailable", note: unavailableLine, snapshot };
    const [resume, latest] = await Promise.all([
      client.tool("prepare_handoff", { projectId: link.projectId, destination, currentRepo: snapshot.currentRepo }),
      client.send("GET", `/api/cli/checkpoints?repository=${encodeURIComponent(snapshot.repository)}&branch=${encodeURIComponent(snapshot.branch)}`)
        .then((response) => (response.ok ? response.json : null)),
    ]);
    prepared = resume.structured;
    checkpoint = checkpointFrom(latest);
  } catch (error) {
    if (error instanceof HypherUnavailable) return { status: "unavailable", note: unavailableLine, snapshot };
    if (error instanceof HypherRejected) return { status: "rejected", note: `Hypher: ${error.message}`, snapshot };
    throw error;
  }

  const base = {
    repository: snapshot.repository,
    projectId: link.projectId,
    destination,
    sessionId,
    resumedAt: now,
  };
  if (prepared?.ok !== true) {
    if (prepared?.code === "no-handoff") {
      const shown = checkpoint && checkpoint.branch === snapshot.branch ? checkpoint : null;
      updateWorktreeState(env, snapshot.root, (state) => withBranchState({ ...state, ...base, baseRevision: 0, proposal: null, receiptId: null, receiptRevision: null },
        snapshot.branch, { sealTree: snapshot.tree }));
      return { status: "no-handoff", note: renderNoHandoffNote({ repository: snapshot.repository, projectName: link.projectName, now, checkpoint: shown }), snapshot, checkpoint: shown };
    }
    return { status: "rejected", note: `Hypher: ${prepared?.error ?? "could not load the handoff"}. Run \`hypher doctor\`.`, snapshot };
  }

  // Read leniently: a field, a longer list, or a newer version written by a newer Hypher is not a reason to refuse the note.
  const parsed = parseHandoffProposalLenient(prepared.proposal);
  if (!parsed.ok) return { status: "rejected", note: `Hypher returned a handoff this CLI cannot read. Update with \`${CLI_UPDATE_COMMAND}\`.`, snapshot };
  const proposal = parsed.value;
  const verdict = truthCheck(snapshot.root, proposal.repo);
  const savedAt = typeof prepared.savedAt === "number" ? prepared.savedAt : undefined;
  const shownCheckpoint = checkpoint && (!savedAt || checkpoint.capturedAt > savedAt) ? checkpoint : null;
  const note = renderHandoffNote({
    proposal,
    revision: prepared.revision,
    now,
    from: prepared.sourceAgent,
    savedAt,
    verdict,
    // Each reported check says whether its tree is the tree now.
    currentTree: verdict?.current?.tree ?? snapshot.tree,
    checkpoint: shownCheckpoint,
    acknowledge: ACK_HINT,
    notice: parsed.readOnly ? readOnlyNotice(proposal.schemaVersion) : null,
  });
  updateWorktreeState(env, snapshot.root, (state) => withBranchState({
    ...state,
    ...base,
    baseRevision: prepared.revision,
    proposal,
    receiptId: prepared.receiptId ?? null,
    // A later save moves baseRevision; the receipt stays tied to the revision that was read.
    receiptRevision: prepared.revision,
  }, snapshot.branch, { sealTree: snapshot.tree }));
  return {
    status: "ready",
    note,
    verdict,
    revision: prepared.revision,
    receiptId: prepared.receiptId,
    projectId: link.projectId,
    checkpoint: shownCheckpoint,
    snapshot,
  };
}

/** Said once when an older server refuses the `evidence` field and the handoff goes without it. */
export const NO_EVIDENCE_LINE = "This Hypher server does not accept evidence yet; the handoff was saved without it.";

/** True when a refusal is the server rejecting the `evidence` field itself, not a bad entry. */
export function refusesEvidenceField(text) {
  const message = String(text ?? "");
  return /\bevidence\b/i.test(message) && /not allowed|extra field|not in the validator|unknown (?:field|key)|unexpected/i.test(message);
}

/**
 * Save a handoff from what the agent knows: decisions that changed and why,
 * the next action, and the checks it ran (command and exit code, bound to the
 * tree at this save). Based on the revision this session was handed.
 * @param {{ env: NodeJS.ProcessEnv, cwd: string, seal: object, agent: string, now?: number }} options
 */
export async function sealHere({ env, cwd, seal, agent, now = Date.now() }) {
  const snapshot = takeSnapshot(cwd);
  if (!snapshot) return { ok: false, code: "not-git", message: "Run this inside a git repository." };
  if (!snapshot.repository) return { ok: false, code: "no-remote", message: "This repository has no GitHub remote, so Hypher cannot save for it." };
  const link = linkFor(snapshot.repository, env);
  if (!link) return { ok: false, code: "unlinked", message: renderUnlinkedLine(snapshot.repository) };

  // Agent text is scanned before anything is built or sent.
  const secret = findSecretInValue(seal);
  if (secret) {
    return { ok: false, code: "secret", message: `Refused: ${secret.field} looks like ${secret.shape}. Nothing was sent. Remove it and seal again.` };
  }
  const state = readWorktreeState(env, snapshot.root);
  if (!state || state.projectId !== link.projectId || typeof state.baseRevision !== "number") {
    return { ok: false, code: "no-base", message: "Run `hypher resume` first, so this save is based on the handoff you read." };
  }
  const prior = state.proposal ? parseHandoffProposalLenient(state.proposal) : null;
  // A newer format than this copy can write: refused before anything is built or sent.
  if (prior?.ok && prior.readOnly) return { ok: false, code: "read-only", message: readOnlyHandoffMessage(prior.value.schemaVersion) };
  const iso = new Date(now).toISOString().slice(0, 16).replace("T", " ");
  // Checks are bound to the working-tree hash at this save. Without one, the handoff still
  // saves; the checks are left out and the agent is told.
  const lines = [];
  let toSeal = seal;
  if (Array.isArray(seal.evidence) && seal.evidence.length && !snapshot.tree) {
    toSeal = { ...seal, evidence: undefined };
    lines.push("The checks were not recorded: Hypher could not read the working tree hash.");
  }
  const built = buildSealProposal({
    prior: prior?.ok ? prior.value : null,
    seal: toSeal,
    repo: snapshot.currentRepo,
    sessionRef: `${agent} session on ${snapshot.branch}, ${iso} UTC`,
    tree: snapshot.tree,
    now,
  });
  if (!built.ok) return { ok: false, code: "invalid", message: built.error };

  const client = createClient({ env, timeoutMs: 10_000 });
  if (!client.apiKey) {
    return inCodexSandbox(env)
      ? { ok: false, code: "sandboxed", message: SANDBOX_LINE }
      : { ok: false, code: "not-connected", message: "This computer is not connected. Run `hypher init`." };
  }
  /** One save request. Returns the server's answer, or the failure to hand back. */
  async function send(proposal) {
    const request = {
      kind: "handoff",
      source: agent,
      projectId: link.projectId,
      proposal,
      expectedBaseRevision: state.baseRevision,
    };
    // Same base and same request: same key, so a retry dedupes. A change that
    // returns to earlier content has a newer base, so it is not a duplicate.
    const idempotencyKey = `seal-${sha256(`${state.baseRevision}\n${canonicalJson(request)}`).slice(0, 40)}`;
    try {
      return { result: (await client.tool("post_agent_event", { ...request, idempotencyKey })).structured };
    } catch (error) {
      if (error instanceof HypherUnavailable) {
        return { failure: inCodexSandbox(env)
          ? { ok: false, code: "sandboxed", message: SANDBOX_LINE }
          : { ok: false, code: "unavailable", message: "Hypher unavailable; nothing was saved. Run `hypher doctor`, then seal again." } };
      }
      if (error instanceof HypherRejected) return { failure: { ok: false, code: "rejected", message: error.message } };
      throw error;
    }
  }
  let saved = built.proposal;
  let sent = await send(saved);
  // A server that predates evidence refuses the field itself. Once, without it.
  if (saved.evidence && (refusesEvidenceField(sent.failure?.message) || (sent.result?.ok === false && refusesEvidenceField(sent.result.error)))) {
    const { evidence: _evidence, ...withoutEvidence } = saved;
    saved = withoutEvidence;
    sent = await send(saved);
    lines.push(NO_EVIDENCE_LINE);
  }
  if (sent.failure) return sent.failure;
  const result = sent.result;
  if (!result?.ok) {
    if (result?.code === "stale-revision") {
      return { ok: false, code: "stale", message: `Hypher has a newer handoff (revision ${result.headRevision}) than the one this session read (revision ${state.baseRevision}). Run \`hypher resume\`, read it, and seal again.` };
    }
    return { ok: false, code: result?.code ?? "rejected", message: `Hypher refused the handoff: ${result?.error ?? "unknown error"}` };
  }
  const tree = snapshot.tree;
  if (tree) keepHandoffTree(snapshot.root, { branch: snapshot.branch, tree, commit: snapshot.commit });
  updateWorktreeState(env, snapshot.root, (current) => withBranchState({
    ...current,
    baseRevision: result.revision,
    proposal: saved,
    agent,
  }, snapshot.branch, { sealTree: tree }));
  return {
    ok: true,
    code: result.code,
    revision: result.revision,
    projectName: link.projectName,
    message: [`Saved handoff revision ${result.revision} for "${link.projectName}". Memory did not transfer code.`, ...lines].join("\n"),
  };
}

export { handoffTreeOf };
