/**
 * A checkpoint: what a hook can record at every turn end with no model call.
 * Repository and commit identity, a tree hash, and changed file names. Never
 * contents. Hypher keeps only the latest per repository and branch, in its own
 * table; a checkpoint never rewrites the note, it is shown next to it.
 */
import { isCheckCommand } from "./checkCommand";
import { normalizeGitHubRepo } from "./githubRepo";
import { findSecret } from "./secretScan";

export const CHECKPOINT_MAX_FILES = 200;
export const CHECKPOINT_MAX_EVIDENCE = 8;
const MAX_NAME = 300;
const MAX_COMMAND = 300;
const TREE_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const EVENTS = new Set(["Stop", "PreCompact", "SessionEnd", "SessionStart", "PostToolUse", "PostToolUseFailure", "manual"]);

export type CheckpointEvidence = {
  command: string;
  exitCode: number;
  tree: string;
  capturedBy: "agent" | "hook";
  capturedAt: number;
};

export type HandoffCheckpoint = {
  repository: string;
  branch: string;
  commit: string;
  treeHash: string;
  dirty: boolean;
  changedFiles: string[];
  source: string;
  event: string;
  capturedAt: number;
  /** Optional newest allowlisted checks (at most 8, matching seal evidence limit), carried so crashes and seals verify hook checks (M3b / D1). */
  evidence?: CheckpointEvidence[];
};

const ALLOWED = new Set(["repository", "branch", "commit", "treeHash", "dirty", "changedFiles", "source", "event", "capturedAt", "evidence"]);
const EVIDENCE_ALLOWED = new Set(["command", "exitCode", "tree", "capturedBy", "capturedAt"]);

function parseCheckpointEvidence(value: unknown):
  | { ok: true; value: CheckpointEvidence[] }
  | { ok: false; error: string } {
  if (!Array.isArray(value) || value.length > CHECKPOINT_MAX_EVIDENCE) {
    return { ok: false, error: `evidence must be a list of at most ${CHECKPOINT_MAX_EVIDENCE} items` };
  }
  const items: CheckpointEvidence[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: "evidence must hold objects" };
    }
    const item = raw as Record<string, unknown>;
    for (const key of Object.keys(item)) {
      if (!EVIDENCE_ALLOWED.has(key)) return { ok: false, error: `evidence.${key} is not allowed` };
    }
    const command = typeof item.command === "string" ? item.command.trim() : "";
    if (!command || command.length > MAX_COMMAND || /[\r\n\u2028\u2029\0]/.test(command)) {
      return { ok: false, error: "evidence.command must be one line" };
    }
    if (findSecret(command)) {
      return { ok: false, error: "an evidence command looks like a secret; it was not stored" };
    }
    if (!isCheckCommand(command)) {
      return { ok: false, error: "evidence.command must be a safe allowlisted check command" };
    }
    if (typeof item.exitCode !== "number" || !Number.isInteger(item.exitCode) || item.exitCode < 0 || item.exitCode > 255) {
      return { ok: false, error: "evidence.exitCode must be a whole number from 0 to 255" };
    }
    if (typeof item.tree !== "string" || !TREE_HASH.test(item.tree)) {
      return { ok: false, error: "evidence.tree must be a full hash" };
    }
    if (item.capturedBy !== "hook" && item.capturedBy !== "agent") {
      return { ok: false, error: "evidence.capturedBy must be agent or hook" };
    }
    if (typeof item.capturedAt !== "number" || !Number.isInteger(item.capturedAt) || item.capturedAt < 1) {
      return { ok: false, error: "evidence.capturedAt must be a positive whole number of milliseconds" };
    }
    items.push({ command, exitCode: item.exitCode, tree: item.tree, capturedBy: item.capturedBy, capturedAt: item.capturedAt });
  }
  return { ok: true, value: items };
}

export function parseCheckpoint(value: unknown, now: number):
  | { ok: true; value: HandoffCheckpoint }
  | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "checkpoint must be an object" };
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!ALLOWED.has(key)) return { ok: false, error: `${key} is not allowed` };
  const repository = normalizeGitHubRepo(typeof body.repository === "string" ? body.repository : "");
  if (!repository) return { ok: false, error: "repository must be owner/repo" };
  const branch = typeof body.branch === "string" ? body.branch.trim() : "";
  if (!branch || branch.length > 200 || /[\r\n]/.test(branch)) return { ok: false, error: "branch is invalid" };
  const commit = typeof body.commit === "string" ? body.commit.trim() : "";
  if (!/^[0-9a-f]{40,64}$/.test(commit)) return { ok: false, error: "commit must be a full hash" };
  const treeHash = typeof body.treeHash === "string" ? body.treeHash.trim() : "";
  if (!/^[0-9a-f]{40,64}$/.test(treeHash)) return { ok: false, error: "treeHash must be a full hash" };
  if (typeof body.dirty !== "boolean") return { ok: false, error: "dirty must be a boolean" };
  if (!Array.isArray(body.changedFiles) || body.changedFiles.length > CHECKPOINT_MAX_FILES) {
    return { ok: false, error: `changedFiles must be a list of at most ${CHECKPOINT_MAX_FILES} names` };
  }
  const changedFiles: string[] = [];
  for (const name of body.changedFiles) {
    if (typeof name !== "string" || !name || name.length > MAX_NAME || /[\r\n\0]/.test(name)) {
      return { ok: false, error: "changedFiles must hold file names only" };
    }
    if (findSecret(name)) return { ok: false, error: "a file name looks like a secret; it was not stored" };
    changedFiles.push(name);
  }
  const source = typeof body.source === "string" ? body.source.trim().slice(0, 40) : "";
  if (!source) return { ok: false, error: "source is required" };
  const event = typeof body.event === "string" && EVENTS.has(body.event) ? body.event : null;
  if (!event) return { ok: false, error: "event is invalid" };
  const capturedAt = typeof body.capturedAt === "number" && Number.isFinite(body.capturedAt) ? body.capturedAt : NaN;
  // A clock a little ahead is fine; far future or older than a month is not a checkpoint.
  if (!(capturedAt > now - 30 * 86_400_000 && capturedAt < now + 5 * 60_000)) return { ok: false, error: "capturedAt is out of range" };
  let evidence: CheckpointEvidence[] | undefined;
  if (body.evidence !== undefined) {
    const parsedEvidence = parseCheckpointEvidence(body.evidence);
    if (!parsedEvidence.ok) return parsedEvidence;
    if (parsedEvidence.value.length > 0) evidence = parsedEvidence.value;
  }
  return {
    ok: true,
    value: {
      repository, branch, commit, treeHash, dirty: body.dirty, changedFiles, source, event,
      // A clock that runs ahead must not outrank the checkpoints other machines send in the meantime.
      capturedAt: Math.min(capturedAt, now),
      ...(evidence ? { evidence } : {}),
    },
  };
}

const ranAgain = (item: CheckpointEvidence, evidence: CheckpointEvidence[]) =>
  evidence.some((other) => other.command === item.command && other.capturedAt > item.capturedAt);

/** What the next agent needs most comes first, because a reader gets eight checks and a note shows three: failures, passes (the ones in `firstPasses` before others), then results a later run replaced. */
function byNeed(evidence: CheckpointEvidence[], firstPasses: (item: CheckpointEvidence) => boolean = () => false): CheckpointEvidence[] {
  const rank = (item: CheckpointEvidence) => (ranAgain(item, evidence) ? 3 : item.exitCode !== 0 ? 0 : firstPasses(item) ? 1 : 2);
  return [...evidence].sort((one, other) => rank(one) - rank(other));
}

/**
 * What is kept of a branch after its next checkpoint. Files and a commit that stay as they were are still the work of
 * whoever left them, so a session that only looked does not take their place. Only an agent that goes on refreshes its
 * own. Checks of both are kept: all the newcomer sent, because its save can call a check seen only while it is stored
 * here, then the eight of the others that matter most.
 */
export function afterCheckpoint(before: HandoffCheckpoint, next: HandoffCheckpoint): HandoffCheckpoint {
  if (before.treeHash !== next.treeHash) return next;
  const had = before.evidence ?? [];
  const same = (one: CheckpointEvidence, other: CheckpointEvidence) =>
    one.command === other.command && one.exitCode === other.exitCode && one.tree === other.tree;
  const fresh = (next.evidence ?? []).map((item) => had.find((old) => same(old, item) && old.capturedAt > item.capturedAt) ?? item);
  // A pass that replaces an old result of the newcomer has to stay with it, or that result would count again.
  const replaces = (item: CheckpointEvidence) => fresh.some((old) => ranAgain(old, [item]));
  const others = byNeed([...fresh, ...had.filter((old) => !fresh.some((item) => same(old, item)))], replaces).filter((item) => !fresh.includes(item));
  const evidence = [...fresh, ...others.slice(0, CHECKPOINT_MAX_EVIDENCE)];
  const wentOn = before.source === next.source && before.event !== "SessionStart" && next.event !== "SessionStart";
  // A session that only just opened the folder did not make the commit it finds there.
  const kept = next.event === "SessionStart"
    ? { ...before, commit: next.commit, dirty: next.dirty, changedFiles: next.changedFiles }
    : before.commit !== next.commit || wentOn ? next : before;
  return { ...kept, ...(evidence.length ? { evidence } : {}) };
}

/**
 * The checks worth telling the next agent: the last result of each command, whichever session ran it. A pass counts only
 * for the files it ran on, a failure says what was being fixed. At most eight, though a branch can hold twice as many.
 */
export function checksOf({ treeHash, evidence = [] }: Pick<HandoffCheckpoint, "treeHash" | "evidence">): CheckpointEvidence[] {
  return byNeed(evidence).filter((item) => (item.exitCode !== 0 || item.tree === treeHash) && !ranAgain(item, evidence)).slice(0, CHECKPOINT_MAX_EVIDENCE);
}

/** Keep the newer of two checkpoints for the same repository and branch. */
export function isNewerCheckpoint(candidate: { capturedAt: number }, current: { capturedAt: number } | null): boolean {
  return !current || candidate.capturedAt >= current.capturedAt;
}
