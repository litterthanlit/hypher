/**
 * What this machine may say about a working tree: repository identity,
 * branch, commit, dirty state, a tree hash, and file names. Never contents.
 */
import { git, repoIdentity, worktreeTreeHash } from "../vendor/hypher-git.mjs";

/** Changed file names, one per file (untracked directories expanded), from `git status -z`. */
export function changedFileNames(root) {
  const out = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { trim: false });
  if (!out) return [];
  const parts = out.split("\0");
  const names = [];
  for (let index = 0; index < parts.length; index += 1) {
    const entry = parts[index];
    if (entry.length < 4) continue;
    names.push(entry.slice(3));
    // A rename or copy is followed by its original path; the new name is enough.
    if (entry[0] === "R" || entry[0] === "C") index += 1;
  }
  return names;
}

/**
 * Lightweight repository identity (no tree hashing or changed-file enumeration).
 * @param {string} cwd
 */
export function readRepoIdentity(cwd) {
  const identity = repoIdentity(cwd);
  if (!identity.root || !identity.commit || !identity.branch) return null;
  return identity;
}

export const NO_COMMITS_LINE = "Hypher: this repository has no commits yet. Make the first commit, then Hypher can load and save here.";

/** Tells a repository before its first commit from a folder that is no repository; `readRepoIdentity` is null for both. */
export function hasNoCommits(cwd) {
  const { root, commit } = repoIdentity(cwd);
  return Boolean(root) && !commit;
}

/**
 * @param {string} cwd
 * @param {ReturnType<typeof readRepoIdentity>} [existing]
 * @returns {null | { root: string, repository: string | null, branch: string, commit: string, dirty: boolean,
 *   tree: string | null, changedFiles: string[], currentRepo: object }}
 */
export function takeSnapshot(cwd, existing = undefined) {
  const identity = existing === undefined ? readRepoIdentity(cwd) : existing;
  if (!identity || !identity.root || !identity.commit || !identity.branch) return null;
  const tree = worktreeTreeHash(cwd);
  const changedFiles = identity.dirty ? changedFileNames(identity.root) : [];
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
