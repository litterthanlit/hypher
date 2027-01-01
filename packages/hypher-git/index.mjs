/**
 * Hypher git helpers. Node built-ins only, synchronous, read-only against the
 * real repository. Git failures return null or empty values; nothing throws.
 *
 * Canonical source: packages/hypher-git/index.mjs.
 * Vendored copy: extensions/cursor/scripts/vendor/hypher-git.mjs
 * (refresh with `node script/sync-hypher-git.mjs`; do not edit the copy).
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, statSync, utimesSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const GIT_TIMEOUT_MS = 10_000;
/**
 * How much output one git call may return. Node's default is 1 MiB, and past it the call
 * throws, which read as "no output": a tree with a few thousand changed files looked clean.
 */
const GIT_MAX_BUFFER = 64 * 1024 * 1024;
export const TREE_TIMEOUT_MS = 60_000;

/**
 * Run git and return stdout (trimmed unless `trim` is false), or null when git fails or times out.
 * @param {string | undefined} cwd
 * @param {string[]} args
 * @param {{ env?: Record<string, string>, timeoutMs?: number, trim?: boolean, input?: string }} [options]
 * @returns {string | null}
 */
export function git(cwd, args, { env, timeoutMs = GIT_TIMEOUT_MS, trim = true, input } = {}) {
  try {
    const out = execFileSync("git", args, {
      encoding: "utf8",
      timeout: timeoutMs,
      maxBuffer: GIT_MAX_BUFFER,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
      ...(input === undefined ? {} : { input }),
      ...(cwd ? { cwd } : {}),
      ...(env ? { env: { ...process.env, ...env } } : {}),
    });
    return trim ? out.trim() : out;
  } catch {
    return null;
  }
}

/**
 * `owner/repo` from a GitHub remote URL or `owner/repo`, else null.
 * Mirrors hypher-web/shared/githubRepo.ts exactly (a parity test enforces it).
 * @param {string | undefined | null} input
 * @returns {string | null}
 */
export function normalizeGitHubRepo(input) {
  const raw = (input ?? "").trim();
  if (!raw) return null;

  let value = raw.replace(/\.git$/i, "");
  const sshMatch = value.match(/^git@github\.com:(.+)$/i);
  if (sshMatch?.[1]) {
    value = sshMatch[1];
  } else if (/github\.com/i.test(value)) {
    try {
      // Any scheme (ssh://, git+https://, git://) parses as https; only the path matters.
      const url = new URL(`https://${value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")}`);
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length >= 2) {
        value = `${parts[0]}/${parts[1]}`;
      }
    } catch {
      return null;
    }
  }

  value = value.replace(/^\/+/, "").replace(/\.git$/i, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(value)) return null;
  return value;
}

/** A host that is safe to hand to `ssh` as an argument: a plain name, never something that could be read as an option. */
const SSH_HOST = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Bounded per-process cache of `ssh -G` host lookups keyed by (host, PATH). */
const SSH_HOST_CACHE = new Map();
const MAX_SSH_HOST_CACHE = 64;

/**
 * The real host behind an SSH host alias, from the user's own SSH configuration. `ssh -G` prints the
 * configuration it would use and connects to nothing. Null when ssh is missing, fails, or names no host.
 * @param {string} host
 * @param {{ env?: Record<string, string>, timeoutMs?: number }} [options]
 * @returns {string | null}
 */
export function sshHostName(host, { env, timeoutMs = GIT_TIMEOUT_MS } = {}) {
  if (typeof host !== "string" || !SSH_HOST.test(host)) return null;
  const pathKey = env && "PATH" in env ? String(env.PATH ?? "") : String(process.env.PATH ?? "");
  const cacheKey = `${host}\0${pathKey}`;
  if (SSH_HOST_CACHE.has(cacheKey)) return SSH_HOST_CACHE.get(cacheKey);
  let resolved = null;
  try {
    const out = execFileSync("ssh", ["-G", host], {
      encoding: "utf8",
      timeout: timeoutMs,
      stdio: ["ignore", "pipe", "ignore"],
      ...(env ? { env } : {}),
    });
    const line = out.split("\n").find((entry) => /^hostname\s+\S/i.test(entry));
    resolved = line ? line.replace(/^hostname\s+/i, "").trim().toLowerCase() : null;
  } catch {
    resolved = null;
  }
  if (SSH_HOST_CACHE.size >= MAX_SSH_HOST_CACHE) SSH_HOST_CACHE.clear();
  SSH_HOST_CACHE.set(cacheKey, resolved);
  return resolved;
}

/** `user@host:path` or `host:path`, the scp-like form git accepts. A URL with a scheme (`https://`) is not one. */
const SCP_LIKE_REMOTE = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/;
/** `ssh://[user@]host[:port]/path`, the explicit SSH URL form git also accepts for host aliases. */
const SSH_SCHEME_REMOTE = /^ssh:\/\/(?:[^@/\s]+@)?([^:/\s]+)(?::\d+)?\/(.+)$/i;

/**
 * A remote through an SSH host alias (`git@github-work:acme/widgets.git` or `ssh://git@github-work/acme/widgets.git`,
 * how a builder with two GitHub accounts works), rewritten to GitHub's own form when the alias stands for GitHub.
 * Every other remote, and an alias ssh cannot explain, is returned unchanged.
 * @template T
 * @param {T} remote
 * @param {(host: string) => string | null} [resolve]
 * @returns {T | string}
 */
export function resolveSshAlias(remote, resolve = sshHostName) {
  if (typeof remote !== "string") return remote;
  const trimmed = remote.trim();
  const match = trimmed.match(SCP_LIKE_REMOTE) ?? trimmed.match(SSH_SCHEME_REMOTE);
  if (!match) return remote;
  const [, host, repoPath] = match;
  // Already GitHub: nothing to resolve, and no process to start.
  if (/^(?:[\w-]+\.)*github\.com$/i.test(host)) return remote;
  if (!SSH_HOST.test(host)) return remote;
  const real = resolve(host);
  return real === "github.com" || real === "ssh.github.com" ? `git@github.com:${repoPath}` : remote;
}

/**
 * A remote URL without the token or password some setups keep in it, as in `https://<token>@github.com/o/r`.
 * The plain SSH user `git` stays. Anything that is not a URL is returned as it came.
 * @param {string} remote
 */
export function withoutUrlCredentials(remote) {
  return remote.replace(/^\s*([a-z][a-z0-9+.-]*:\/\/)(?:(git@)(?![^/?#]*@)|[^/?#]*@)?([^?#]*).*$/is, (_, scheme, sshUser = "", rest) => `${scheme}${sshUser}${rest}`);
}

/**
 * URL of `origin`, else of the first remote, else null. An SSH host alias for GitHub reads as GitHub's own URL.
 * @param {string | undefined} cwd
 * @param {{ timeoutMs?: number }} [options]
 * @returns {string | null}
 */
export function remoteUrl(cwd, { timeoutMs } = {}) {
  const origin = git(cwd, ["remote", "get-url", "origin"], { timeoutMs });
  if (origin) return resolveSshAlias(origin);
  const names = (git(cwd, ["remote"], { timeoutMs }) ?? "")
    .split("\n").map((line) => line.trim()).filter(Boolean);
  if (names.length === 0) return null;
  const name = names.includes("origin") ? "origin" : names[0];
  const url = git(cwd, ["remote", "get-url", name], { timeoutMs }) || null;
  return url ? resolveSshAlias(url) : null;
}

/**
 * @typedef {object} RepoIdentity
 * @property {string | null} root Work tree top level.
 * @property {string | null} remote Origin URL, else first remote, without any credential kept in it.
 * @property {string | null} repository `owner/repo` for a GitHub remote.
 * @property {string | null} branch Current branch (also on an unborn branch); "HEAD" when detached.
 * @property {string | null} commit HEAD commit.
 * @property {boolean} dirty
 * @property {string[]} changedFiles `git status --porcelain` lines.
 */

/**
 * Identity of the repository containing cwd. Outside git every field is null.
 * @param {string} [cwd]
 * @param {{ timeoutMs?: number }} [options]
 * @returns {RepoIdentity}
 */
export function repoIdentity(cwd, { timeoutMs } = {}) {
  const opts = { timeoutMs };
  const root = git(cwd, ["rev-parse", "--show-toplevel"], opts) || null;
  const url = remoteUrl(cwd, opts);
  const remote = url && withoutUrlCredentials(url);
  const commit = git(cwd, ["rev-parse", "HEAD"], opts) || null;
  const ref = git(cwd, ["symbolic-ref", "-q", "HEAD"], opts);
  const branch = ref ? ref.replace(/^refs\/heads\//, "") : commit ? "HEAD" : null;
  const status = git(cwd, ["status", "--porcelain"], { ...opts, trim: false });
  const changedFiles = (status ?? "").split("\n").map((line) => line.trimEnd()).filter(Boolean);
  return {
    root,
    remote,
    repository: normalizeGitHubRepo(remote),
    branch,
    commit,
    dirty: changedFiles.length > 0,
    changedFiles,
  };
}

/**
 * Tree hash of the working tree (tracked edits plus untracked, non-ignored files),
 * built in a throwaway index so the real index is never touched. Null on failure.
 *
 * The throwaway index starts as a copy of the real one, and `read-tree -m HEAD`
 * resets it to HEAD while keeping the cached stat data of unchanged entries, so
 * `add -A` rehashes only files that changed. The result is the same tree as
 * `read-tree HEAD` in an empty index (HANDOFF_TREE_FINGERPRINT_COMMAND), which
 * `worktreeTreeHashCold` keeps for the parity test.
 * @param {string} [cwd]
 * @returns {string | null}
 */
export function worktreeTreeHash(cwd) {
  return treeHashInThrowawayIndex(cwd, { seed: true });
}

/** The original method: an empty throwaway index, every file rehashed. */
export function worktreeTreeHashCold(cwd) {
  return treeHashInThrowawayIndex(cwd, { seed: false });
}

function treeHashInThrowawayIndex(cwd, { seed }) {
  const root = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (!root) return null;
  let dir;
  try {
    dir = mkdtempSync(path.join(os.tmpdir(), "hypher-index-"));
    const index = path.join(dir, "index");
    const opts = { env: { GIT_INDEX_FILE: index }, timeoutMs: TREE_TIMEOUT_MS };
    let seeded = false;
    const hasHead = Boolean(commitSha(root, "HEAD"));
    if (seed && hasHead) {
      const real = git(root, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
      try {
        if (real) {
          copyFileSync(real, index);
          // Keep the real index's timestamp. Git trusts a cached entry only when the
          // entry is older than the index file itself; a fresh mtime on the copy
          // would make a same-size edit made in that same second look unchanged.
          const { atime, mtime } = statSync(real);
          utimesSync(index, atime, mtime);
          seeded = git(root, ["read-tree", "-m", "HEAD"], opts) !== null;
        }
      } catch {
        seeded = false;
      }
      if (!seeded) rmSync(index, { force: true });
    }
    if (hasHead && !seeded && git(root, ["read-tree", "HEAD"], opts) === null) return null;
    if (git(root, ["add", "-A"], opts) === null) return null;
    const tree = git(root, ["write-tree"], opts);
    return tree && /^[0-9a-f]{40,64}$/.test(tree) ? tree : null;
  } catch {
    return null;
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

const HANDOFF_GITHUB_REMOTE = /(?:github\.com[:/])([^/]+\/[^/]+?)(?:\.git)?\/?$/;

/**
 * @typedef {object} HandoffRepoSnapshot
 * @property {string} [repository]
 * @property {string} branch
 * @property {string} commit
 * @property {boolean} dirty
 * @property {string} [worktreePath]
 * @property {string} [dirtyFingerprint] `tree:<sha>` when dirty.
 */

/**
 * Repository snapshot for a structured handoff (`currentRepo` / `proposal.repo`).
 * Reads only `origin`. Null outside a checkout with a commit.
 * @param {string} [cwd]
 * @returns {HandoffRepoSnapshot | null}
 */
export function handoffRepoSnapshot(cwd) {
  const remote = resolveSshAlias(git(cwd, ["config", "--get", "remote.origin.url"]));
  const repository = remote?.match(HANDOFF_GITHUB_REMOTE)?.[1] ?? null;
  const worktreePath = git(cwd, ["rev-parse", "--show-toplevel"]);
  const branch = git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const commit = git(cwd, ["rev-parse", "HEAD"]);
  const status = git(cwd, ["status", "--porcelain"]);
  if (!branch || !commit) return null;
  const dirty = Boolean(status);
  const tree = dirty ? worktreeTreeHash(cwd) : null;
  return {
    ...(repository ? { repository } : {}),
    branch,
    commit,
    dirty,
    ...(worktreePath ? { worktreePath } : {}),
    ...(tree ? { dirtyFingerprint: `tree:${tree}` } : {}),
  };
}

function commitSha(cwd, rev) {
  if (typeof rev !== "string" || !rev.trim() || rev.startsWith("-")) return null;
  return git(cwd, ["rev-parse", "--verify", "-q", `${rev.trim()}^{commit}`]) || null;
}

/**
 * Whether commit a is an ancestor of (or equal to) b. Null when unknown.
 * @param {string | undefined} cwd
 * @param {string} a
 * @param {string} b
 * @returns {boolean | null}
 */
export function isAncestor(cwd, a, b) {
  const from = commitSha(cwd, a);
  const to = commitSha(cwd, b);
  if (!from || !to) return null;
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", from, to], {
      timeout: GIT_TIMEOUT_MS,
      stdio: "ignore",
      ...(cwd ? { cwd } : {}),
    });
    return true;
  } catch (error) {
    return error?.status === 1 ? false : null;
  }
}

/**
 * Number of commits reachable from `to` but not from `from` (`from..to`). Null when unknown.
 * @param {string | undefined} cwd
 * @param {string} from
 * @param {string} to
 * @returns {number | null}
 */
export function commitsBetween(cwd, from, to) {
  const a = commitSha(cwd, from);
  const b = commitSha(cwd, to);
  if (!a || !b) return null;
  const count = Number(git(cwd, ["rev-list", "--count", `${a}..${b}`]) ?? NaN);
  return Number.isInteger(count) ? count : null;
}

/**
 * @typedef {"same" | "ahead" | "behind" | "diverged" | "unknown"} CommitRelationKind
 * @typedef {{ relation: CommitRelationKind, ahead: number | null, behind: number | null }} CommitRelation
 */

/**
 * How `current` relates to `saved`: ahead = commits only in current, behind = commits only in saved.
 * @param {string | undefined} cwd
 * @param {string} saved
 * @param {string} current
 * @returns {CommitRelation}
 */
export function commitRelation(cwd, saved, current) {
  const unknown = { relation: /** @type {const} */ ("unknown"), ahead: null, behind: null };
  const a = commitSha(cwd, saved);
  const b = commitSha(cwd, current);
  if (!a || !b) return unknown;
  if (a === b) return { relation: "same", ahead: 0, behind: 0 };
  const counts = git(cwd, ["rev-list", "--left-right", "--count", `${a}...${b}`])?.split(/\s+/).map(Number);
  if (!counts || counts.length !== 2 || !counts.every(Number.isInteger)) return unknown;
  const [behind, ahead] = counts;
  const relation = ahead && behind ? "diverged" : ahead ? "ahead" : behind ? "behind" : "same";
  return { relation, ahead, behind };
}

/** The best common ancestor of two commits, or null when unknown or unrelated. */
export function mergeBase(cwd, a, b) {
  const from = commitSha(cwd, a);
  const to = commitSha(cwd, b);
  return from && to ? git(cwd, ["merge-base", from, to]) || null : null;
}

/** Tree of a commit, or null. */
export function commitTree(cwd, rev) {
  const sha = commitSha(cwd, rev);
  return sha ? git(cwd, ["rev-parse", `${sha}^{tree}`]) || null : null;
}

/** True when the object exists in this repository. */
export function hasObject(cwd, sha) {
  return typeof sha === "string" && /^[0-9a-f]{40,64}$/.test(sha) && git(cwd, ["cat-file", "-e", sha]) !== null;
}

/**
 * Paths that differ between two trees, or null when either tree is missing.
 * @returns {string[] | null}
 */
export function changedPathsBetweenTrees(cwd, fromTree, toTree) {
  if (!hasObject(cwd, fromTree) || !hasObject(cwd, toTree)) return null;
  if (fromTree === toTree) return [];
  const out = git(cwd, ["diff-tree", "-r", "--no-renames", "--name-only", fromTree, toTree]);
  return out === null ? null : out.split("\n").filter(Boolean);
}

/** A ref-safe name for a branch: readable, plus a short hash so two branches never collide. */
export function hypherRefBranch(branch) {
  const text = String(branch ?? "HEAD");
  const readable = text.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "branch";
  let hash = 0;
  for (const char of text) hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
  return `${readable}-${hash.toString(16).padStart(8, "0")}`;
}

const HYPHER_REF_IDENTITY = {
  GIT_AUTHOR_NAME: "Hypher",
  GIT_AUTHOR_EMAIL: "hypher@localhost",
  GIT_COMMITTER_NAME: "Hypher",
  GIT_COMMITTER_EMAIL: "hypher@localhost",
};

/**
 * Keep a handoff tree reachable under refs/hypher/<branch>/<tree>, so "edited
 * since" can name files later. The tree holds untracked files, which can include
 * secrets, so only the latest ref per branch is kept, the rest are pruned, and
 * refs/hypher is never pushed. Returns the ref, or null.
 * @param {string} cwd
 * @param {{ branch: string, tree: string, commit?: string }} handoff
 */
export function keepHandoffTree(cwd, { branch, tree, commit }) {
  if (!hasObject(cwd, tree)) return null;
  const prefix = `refs/hypher/${hypherRefBranch(branch)}/`;
  const ref = `${prefix}${tree.slice(0, 12)}`;
  const parent = commit ? commitSha(cwd, commit) : null;
  const wrapped = git(cwd, ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", "Hypher handoff tree (local only; never push refs/hypher)"],
    { env: HYPHER_REF_IDENTITY });
  if (!wrapped || git(cwd, ["update-ref", ref, wrapped]) === null) return null;
  pruneHypherRefs(cwd, { keep: ref, prefix });
  return ref;
}

/** Delete refs/hypher refs under `prefix` except `keep`. Returns the deleted refs. */
export function pruneHypherRefs(cwd, { keep, prefix = "refs/hypher/" }) {
  const refs = (git(cwd, ["for-each-ref", "--format=%(refname)", prefix]) ?? "").split("\n").filter(Boolean);
  const deleted = [];
  for (const ref of refs) {
    if (ref === keep) continue;
    if (git(cwd, ["update-ref", "-d", ref]) !== null) deleted.push(ref);
  }
  return deleted;
}

/**
 * Remotes whose configuration would push refs/hypher (a mirror, or a push
 * refspec that covers it). Reads config only; no network.
 * @returns {string[]}
 */
export function remotesExposingHypherRefs(cwd) {
  const names = (git(cwd, ["remote"]) ?? "").split("\n").map((name) => name.trim()).filter(Boolean);
  const exposed = [];
  for (const name of names) {
    const mirror = git(cwd, ["config", "--bool", `remote.${name}.mirror`]) === "true";
    const pushes = (git(cwd, ["config", "--get-all", `remote.${name}.push`]) ?? "").split("\n").filter(Boolean);
    const covers = pushes.some((spec) => /^\+?(refs\/\*|refs\/hypher\/|\*)/.test(spec.replace(/:.*$/, "")) || spec === ":");
    if (mirror || covers) exposed.push(name);
  }
  return exposed;
}

/**
 * Whether every edit the handoff made is still in the working tree, after an
 * amend, squash, rebase, squash-merge, or soft reset took its commit out of
 * this branch's history. The handoff's edits are the paths its tree changed
 * from the commit where its history and this one meet. A path changed on both
 * sides counts as kept when the handoff's own hunks are still in it (its patch
 * applies in reverse to the working tree; nothing is written). Null when it
 * cannot tell: a commit or tree is missing, or the histories share no commit.
 * @param {string} cwd Work tree top level.
 * @param {{ savedCommit: string, savedTree: string | null, currentCommit: string | null, currentTree: string | null }} input
 * @returns {boolean | null}
 */
export function handoffEditsKept(cwd, { savedCommit, savedTree, currentCommit, currentTree }) {
  if (!savedTree || !currentTree) return null;
  if (savedTree === currentTree) return true;
  if (!hasObject(cwd, savedTree) || !hasObject(cwd, currentTree)) return null;
  const base = currentCommit ? mergeBase(cwd, savedCommit, currentCommit) : null;
  const baseTree = base ? commitTree(cwd, base) : null;
  if (!baseTree) return null;
  const edits = changedPathsBetweenTrees(cwd, baseTree, savedTree);
  const since = changedPathsBetweenTrees(cwd, savedTree, currentTree);
  if (!edits || !since) return null;
  const changedSince = new Set(since);
  const overlap = edits.filter((file) => changedSince.has(file));
  if (overlap.length === 0) return true;
  const patch = git(cwd, ["diff-tree", "-p", "--binary", "--no-renames", baseTree, savedTree, "--", ...overlap.map((file) => `:(literal)${file}`)],
    { trim: false });
  if (!patch) return null;
  return git(cwd, ["apply", "--check", "--reverse", "-"], { input: patch }) !== null;
}

/**
 * @typedef {"identical" | "committed-since" | "ahead" | "edited-since" | "rewritten" | "behind" | "diverged" | "wrong-repository" | "no-baseline"} VerdictKind
 * @typedef {object} TruthVerdict
 * @property {VerdictKind} kind
 * @property {boolean} stop Only behind, diverged, and wrong-repository stop the agent.
 * @property {number} [ahead]
 * @property {number} [behind]
 * @property {string[]} [files] Paths changed since the handoff tree.
 * @property {boolean} [filesUnavailable] The handoff tree is not on this machine.
 * @property {boolean} [commitMissing] The handoff commit is not in this clone.
 * @property {boolean} [shallow] This clone is shallow, so the commit may be beyond its history.
 * @property {string} [branchNote] The current branch differs from the handoff's.
 * @property {{ repository: string | null, branch: string | null, commit: string | null, tree: string | null }} current
 */

function isUnobservedSavedRepo(saved) {
  if (!saved || typeof saved !== "object") return true;
  const commit = typeof saved.commit === "string" ? saved.commit.trim().toLowerCase() : "";
  return !commit || commit === "unobserved" || /^0{7,64}$/.test(commit);
}

// Git hides the parents of a shallow boundary from revision walks, but the
// commit object still names them. A single visible root with exactly one
// parent equal to the handoff proves that every visible commit is newer.
// Matching a tracking ref alone cannot distinguish stale or unpushed work.
function shallowAdvance(cwd, saved, { commit, tree, branch }) {
  if (!commit || !tree || saved.dirty !== false || saved.branch !== branch ||
      saved.commit.length !== commit.length || !/^[0-9a-f]+$/.test(saved.commit)) return null;
  const env = { GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1" };
  const lookup = git(cwd, ["cat-file", "--batch-check"], { env, input: `${saved.commit}\n` });
  if (lookup !== `${saved.commit} missing`) return null;
  // Bound the extra work on session start. Never infer ancestry from a truncated walk.
  const limit = 1024;
  const walk = git(cwd, ["rev-list", "--parents", `--max-count=${limit + 1}`, commit], { env });
  if (!walk) return null;
  const rows = walk.split("\n");
  if (rows.length > limit) return null;
  const roots = rows.filter((row) => !row.includes(" "));
  if (roots.length !== 1) return null;
  const raw = git(cwd, ["cat-file", "commit", roots[0]], { env });
  const parents = raw?.split("\n\n", 1)[0].split("\n").filter((line) => line.startsWith("parent "));
  if (parents?.length !== 1 || parents[0] !== `parent ${saved.commit}`) return null;
  if (tree !== commitTree(cwd, commit) || git(cwd, ["status", "--porcelain", "--ignore-submodules=none"]) !== "") return null;
  return rows.length;
}

/**
 * Compare the working tree with a handoff, locally, with git.
 * @param {string} cwd
 * @param {{ repository?: string, branch: string, commit: string, dirty?: boolean, dirtyFingerprint?: string }} saved
 * @returns {TruthVerdict}
 */
export function truthCheck(cwd, saved) {
  const repository = normalizeGitHubRepo(remoteUrl(cwd));
  const ref = git(cwd, ["symbolic-ref", "-q", "HEAD"]);
  const commit = git(cwd, ["rev-parse", "HEAD"]) || null;
  const branch = ref ? ref.replace(/^refs\/heads\//, "") : commit ? "HEAD" : null;
  const tree = worktreeTreeHash(cwd);
  const current = { repository, branch, commit, tree };
  const unobserved = isUnobservedSavedRepo(saved);
  const branchNote = !unobserved && saved.branch && branch && saved.branch !== branch
    ? `on branch ${branch}; the handoff was on ${saved.branch}`
    : undefined;
  const base = { current, ...(branchNote ? { branchNote } : {}) };

  const savedRepo = normalizeGitHubRepo(saved.repository ?? "");
  if (!repository || !savedRepo || savedRepo.toLowerCase() !== repository.toLowerCase()) {
    return { kind: "wrong-repository", stop: true, ...base };
  }
  if (unobserved) {
    return { kind: "no-baseline", stop: false, current };
  }
  const fingerprint = typeof saved.dirtyFingerprint === "string" && saved.dirtyFingerprint.startsWith("tree:")
    ? saved.dirtyFingerprint.slice(5) : null;
  // A dirty handoff without a fingerprint cannot say which edits it had.
  const savedTree = fingerprint ?? (saved.dirty ? null : commitTree(cwd, saved.commit));
  const relation = commitRelation(cwd, saved.commit, commit ?? "");
  if (relation.relation === "unknown") {
    if (savedTree && tree && savedTree === tree) {
      return { kind: "rewritten", stop: false, ahead: 0, behind: 0, files: [], ...base };
    }
    const shallow = git(cwd, ["rev-parse", "--is-shallow-repository"]) === "true";
    const ahead = shallow && ref ? shallowAdvance(cwd, saved, current) : null;
    if (ahead !== null) {
      return { kind: "ahead", stop: false, ahead, shallow, commitMissing: true, filesUnavailable: true, ...base };
    }
    return { kind: "behind", stop: true, behind: 0, commitMissing: true, ...(shallow ? { shallow } : {}), ...base };
  }
  const files = savedTree && tree ? changedPathsBetweenTrees(cwd, savedTree, tree) : null;
  const detail = files === null ? { filesUnavailable: true } : { files };
  if (relation.relation === "behind" || relation.relation === "diverged") {
    // History moved under the handoff. Stop only when one of its edits is gone.
    const root = git(cwd, ["rev-parse", "--show-toplevel"]) || cwd;
    if (handoffEditsKept(root, { savedCommit: saved.commit, savedTree, currentCommit: commit, currentTree: tree }) === true) {
      return { kind: "rewritten", stop: false, ahead: relation.ahead ?? 0, behind: relation.behind ?? 0, ...detail, ...base };
    }
  }
  if (relation.relation === "behind") return { kind: "behind", stop: true, behind: relation.behind ?? 0, ...base };
  if (relation.relation === "diverged") {
    return { kind: "diverged", stop: true, ahead: relation.ahead ?? 0, behind: relation.behind ?? 0, ...base };
  }
  if (relation.relation === "same") {
    if (savedTree && tree && savedTree === tree) return { kind: "identical", stop: false, ...base };
    return { kind: "edited-since", stop: false, ...detail, ...base };
  }
  if (savedTree && tree && savedTree === tree) {
    return { kind: "committed-since", stop: false, ahead: relation.ahead ?? 0, ...base };
  }
  return { kind: "ahead", stop: false, ahead: relation.ahead ?? 0, ...detail, ...base };
}
