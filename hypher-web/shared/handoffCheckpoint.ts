/**
 * A checkpoint: what a hook can record at every turn end with no model call.
 * Repository and commit identity, a tree hash, and changed file names. Never
 * contents. Hypher keeps only the latest per repository and branch, in its own
 * table; a checkpoint never rewrites the note, it is shown next to it.
 */
import { normalizeGitHubRepo } from "./githubRepo";
import { findSecret } from "./secretScan";

export const CHECKPOINT_MAX_FILES = 200;
const MAX_NAME = 300;
const EVENTS = new Set(["Stop", "PreCompact", "SessionEnd", "SessionStart", "PostToolUse", "manual"]);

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
};

const ALLOWED = new Set(["repository", "branch", "commit", "treeHash", "dirty", "changedFiles", "source", "event", "capturedAt"]);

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
  return { ok: true, value: { repository, branch, commit, treeHash, dirty: body.dirty, changedFiles, source, event, capturedAt } };
}

/** Keep the newer of two checkpoints for the same repository and branch. */
export function isNewerCheckpoint(candidate: { capturedAt: number }, current: { capturedAt: number } | null): boolean {
  return !current || candidate.capturedAt >= current.capturedAt;
}
