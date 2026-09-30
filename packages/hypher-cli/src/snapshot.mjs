/**
 * What this machine may say about a working tree: repository identity,
 * branch, commit, dirty state, a tree hash, and file names. Never contents.
 */
import { repoIdentity, worktreeTreeHash } from "../vendor/hypher-git.mjs";

/**
 * @param {string} cwd
 * @returns {null | { root: string, repository: string | null, branch: string, commit: string, dirty: boolean,
 *   tree: string | null, changedFiles: string[], currentRepo: object }}
 */
export function takeSnapshot(cwd) {
  const identity = repoIdentity(cwd);
  if (!identity.root || !identity.commit || !identity.branch) return null;
  const tree = worktreeTreeHash(cwd);
  const changedFiles = identity.changedFiles
    .map((line) => line.slice(3).replace(/^"|"$/g, ""))
    .map((name) => (name.includes(" -> ") ? name.split(" -> ").pop() : name))
    .filter(Boolean);
  const currentRepo = {
    ...(identity.repository ? { repository: identity.repository } : {}),
    branch: identity.branch,
    commit: identity.commit,
    dirty: identity.dirty,
    ...(identity.dirty && tree ? { dirtyFingerprint: `tree:${tree}` } : {}),
  };
  return {
    root: identity.root,
    repository: identity.repository,
    branch: identity.branch,
    commit: identity.commit,
    dirty: identity.dirty,
    tree,
    changedFiles,
    currentRepo,
  };
}

/** The tree a handoff recorded: its fingerprint when dirty, else its commit's tree. */
export function handoffTreeOf(repo) {
  if (typeof repo?.dirtyFingerprint === "string" && repo.dirtyFingerprint.startsWith("tree:")) return repo.dirtyFingerprint.slice(5);
  return null;
}
