import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  commitRelation,
  commitsBetween,
  handoffRepoSnapshot,
  isAncestor,
  normalizeGitHubRepo,
  repoIdentity,
  resolveSshAlias,
  sshHostName,
  withoutUrlCredentials,
  worktreeTreeHash,
} from "./index.mjs";

function tempDir() {
  return mkdtempSync(path.join(os.tmpdir(), "hypher-git-test-"));
}

function tempRepo({ remote = "git@github.com:acme/widgets.git", commit = true } = {}) {
  const dir = tempDir();
  const run = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  run("init", "-q", "-b", "main");
  run("config", "user.email", "test@example.com");
  run("config", "user.name", "Test");
  run("config", "commit.gpgsign", "false");
  if (remote) run("remote", "add", "origin", remote);
  writeFileSync(path.join(dir, "a.txt"), "one\n");
  writeFileSync(path.join(dir, ".gitignore"), "ignored.log\n");
  if (commit) {
    run("add", "-A");
    run("commit", "-q", "-m", "init");
  }
  const commitFile = (name, body) => {
    writeFileSync(path.join(dir, name), body);
    run("add", name);
    run("commit", "-q", "-m", name);
    return run("rev-parse", "HEAD");
  };
  return { dir, run, commitFile, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function hypherTempDirs() {
  return readdirSync(os.tmpdir()).filter((name) => name.startsWith("hypher-index-")).sort();
}

test("normalizeGitHubRepo reads ssh, https, .git, trailing slash, and owner/repo", () => {
  assert.equal(normalizeGitHubRepo("git@github.com:acme/widgets.git"), "acme/widgets");
  assert.equal(normalizeGitHubRepo("https://github.com/acme/widgets.git"), "acme/widgets");
  assert.equal(normalizeGitHubRepo("https://github.com/acme/widgets/"), "acme/widgets");
  assert.equal(normalizeGitHubRepo("acme/widgets"), "acme/widgets");
  assert.equal(normalizeGitHubRepo("ssh://git@github.com/acme/widgets.git"), "acme/widgets");
  assert.equal(normalizeGitHubRepo("ssh://git@ssh.github.com:443/acme/widgets.git"), "acme/widgets");
  assert.equal(normalizeGitHubRepo("git+https://github.com/acme/widgets.git"), "acme/widgets");
  assert.equal(normalizeGitHubRepo("git://github.com/acme/widgets.git"), "acme/widgets");
  assert.equal(normalizeGitHubRepo("https://gitlab.com/acme/widgets.git"), null);
  assert.equal(normalizeGitHubRepo(""), null);
  assert.equal(normalizeGitHubRepo(null), null);
});

test("repoIdentity reads root, origin, branch, commit, and changed files", () => {
  const repo = tempRepo();
  try {
    const clean = repoIdentity(repo.dir);
    assert.equal(clean.root, repo.run("rev-parse", "--show-toplevel"));
    assert.equal(clean.remote, repo.run("remote", "get-url", "origin"));
    assert.equal(clean.repository, "acme/widgets");
    assert.equal(clean.branch, "main");
    assert.equal(clean.commit, repo.run("rev-parse", "HEAD"));
    assert.equal(clean.dirty, false);
    assert.deepEqual(clean.changedFiles, []);

    writeFileSync(path.join(repo.dir, "a.txt"), "two\n");
    writeFileSync(path.join(repo.dir, "new.txt"), "new\n");
    const dirty = repoIdentity(repo.dir);
    assert.equal(dirty.dirty, true);
    assert.deepEqual(dirty.changedFiles, [" M a.txt", "?? new.txt"]);
  } finally {
    repo.cleanup();
  }
});

test("a status longer than 1 MB is read in full, not as a clean tree", () => {
  const repo = tempRepo();
  try {
    // 7,000 untracked files with long names: about 1.3 MB of `git status --porcelain`.
    const count = 7000;
    for (let i = 0; i < count; i += 1) {
      writeFileSync(path.join(repo.dir, `untracked-${String(i).padStart(5, "0")}-${"x".repeat(165)}.txt`), "");
    }
    const identity = repoIdentity(repo.dir);
    assert.equal(identity.dirty, true);
    assert.equal(identity.changedFiles.length, count);
  } finally {
    repo.cleanup();
  }
});

test("repoIdentity prefers origin, else the first remote, else null", () => {
  const repo = tempRepo({ remote: null });
  try {
    assert.equal(repoIdentity(repo.dir).remote, null);
    assert.equal(repoIdentity(repo.dir).repository, null);
    repo.run("remote", "add", "upstream", "https://github.com/up/stream.git");
    assert.equal(repoIdentity(repo.dir).repository, "up/stream");
    repo.run("remote", "add", "origin", "https://github.com/acme/widgets");
    assert.equal(repoIdentity(repo.dir).repository, "acme/widgets");
  } finally {
    repo.cleanup();
  }
});

test("a credential kept in a remote URL is dropped; the address and the SSH user stay", () => {
  assert.equal(withoutUrlCredentials("https://x-access-token:not-a-real-token@github.com/acme/widgets.git"), "https://github.com/acme/widgets.git");
  assert.equal(withoutUrlCredentials("https://not-a-real-token@github.com/acme/widgets.git"), "https://github.com/acme/widgets.git");
  assert.equal(withoutUrlCredentials("https://me:p@ss@git.example.com:8443/acme/widgets"), "https://git.example.com:8443/acme/widgets");
  assert.equal(withoutUrlCredentials("https://git@example.com:not-a-real-token@github.com/acme/widgets"), "https://github.com/acme/widgets");
  assert.equal(withoutUrlCredentials("https://github.com/acme/widgets?access_token=not-a-real-token#x"), "https://github.com/acme/widgets");
  for (const plain of ["ssh://git@github.com/acme/widgets.git", "git@github.com:acme/widgets.git", "https://github.com/acme/widgets", "acme/widgets", "/srv/git/a@b.git"]) {
    assert.equal(withoutUrlCredentials(plain), plain);
  }

  const repo = tempRepo({ remote: "https://x-access-token:not-a-real-token@github.com/acme/widgets.git" });
  try {
    const identity = repoIdentity(repo.dir);
    assert.equal(identity.remote, "https://github.com/acme/widgets.git");
    assert.equal(identity.repository, "acme/widgets");
  } finally {
    repo.cleanup();
  }
});

test("repoIdentity reports detached HEAD as HEAD and an unborn branch by name", () => {
  const repo = tempRepo();
  const unborn = tempRepo({ commit: false });
  try {
    repo.run("checkout", "-q", "--detach");
    assert.equal(repoIdentity(repo.dir).branch, "HEAD");
    const fresh = repoIdentity(unborn.dir);
    assert.equal(fresh.branch, "main");
    assert.equal(fresh.commit, null);
    assert.equal(handoffRepoSnapshot(unborn.dir), null);
  } finally {
    repo.cleanup();
    unborn.cleanup();
  }
});

test("outside git nothing throws and every field is empty", () => {
  const dir = tempDir();
  try {
    assert.deepEqual(repoIdentity(dir), {
      root: null, remote: null, repository: null, branch: null, commit: null, dirty: false, changedFiles: [],
    });
    assert.deepEqual(repoIdentity(path.join(dir, "missing")).changedFiles, []);
    assert.equal(worktreeTreeHash(dir), null);
    assert.equal(handoffRepoSnapshot(dir), null);
    assert.equal(isAncestor(dir, "HEAD", "HEAD"), null);
    assert.equal(commitsBetween(dir, "HEAD", "HEAD"), null);
    assert.deepEqual(commitRelation(dir, "HEAD", "HEAD"), { relation: "unknown", ahead: null, behind: null });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("worktreeTreeHash is deterministic, counts untracked, skips ignored, and leaves the index alone", () => {
  const repo = tempRepo();
  const before = hypherTempDirs();
  try {
    const cleanTree = worktreeTreeHash(repo.dir);
    assert.equal(cleanTree, repo.run("rev-parse", "HEAD^{tree}"));

    writeFileSync(path.join(repo.dir, "a.txt"), "two\n");
    const edited = worktreeTreeHash(repo.dir);
    assert.match(edited, /^[0-9a-f]{40,64}$/);
    assert.notEqual(edited, cleanTree);
    assert.equal(worktreeTreeHash(repo.dir), edited);

    writeFileSync(path.join(repo.dir, "ignored.log"), "noise\n");
    assert.equal(worktreeTreeHash(repo.dir), edited);

    writeFileSync(path.join(repo.dir, "new.txt"), "untracked\n");
    assert.notEqual(worktreeTreeHash(repo.dir), edited);

    assert.doesNotThrow(() => repo.run("diff", "--cached", "--quiet"));
    assert.match(repo.run("status", "--porcelain"), /\?\? new\.txt/);
    assert.deepEqual(hypherTempDirs(), before);
  } finally {
    repo.cleanup();
  }
});

/** Block until just after the next whole second. */
function nextSecond() {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 - (Date.now() % 1000) + 50);
}

test("a same-size edit in the second the index was written is still seen (racy git)", () => {
  // Git trusts a cached entry unless its mtime is at or after the index file's own mtime.
  // The throwaway index must keep the real index's timestamp, or this edit is missed.
  nextSecond();
  const repo = tempRepo();
  try {
    writeFileSync(path.join(repo.dir, "a.txt"), "two\n");
    const index = path.join(repo.dir, ".git", "index");
    const sameSecond = Math.floor(statSync(index).mtimeMs / 1000) === Math.floor(statSync(path.join(repo.dir, "a.txt")).mtimeMs / 1000);
    nextSecond();
    const expected = worktreeTreeHashCold(repo.dir);
    assert.notEqual(expected, repo.run("rev-parse", "HEAD^{tree}"));
    assert.equal(worktreeTreeHash(repo.dir), expected, sameSecond ? "stale blob from the stat cache" : "differs");
  } finally {
    repo.cleanup();
  }
});

test("handoffRepoSnapshot keeps the handoff shape", () => {
  const repo = tempRepo();
  try {
    const clean = handoffRepoSnapshot(repo.dir);
    assert.deepEqual(clean, {
      repository: "acme/widgets",
      branch: "main",
      commit: repo.run("rev-parse", "HEAD"),
      dirty: false,
      worktreePath: repo.run("rev-parse", "--show-toplevel"),
    });
    writeFileSync(path.join(repo.dir, "a.txt"), "two\n");
    const dirty = handoffRepoSnapshot(repo.dir);
    assert.equal(dirty.dirty, true);
    assert.equal(dirty.dirtyFingerprint, `tree:${worktreeTreeHash(repo.dir)}`);
    repo.run("checkout", "-q", "--detach");
    assert.equal(handoffRepoSnapshot(repo.dir).branch, "HEAD");
  } finally {
    repo.cleanup();
  }
});

test("commitRelation reports same, ahead, behind, and diverged with counts", () => {
  const repo = tempRepo();
  try {
    const base = repo.run("rev-parse", "HEAD");
    assert.deepEqual(commitRelation(repo.dir, base, base), { relation: "same", ahead: 0, behind: 0 });

    repo.commitFile("b.txt", "b\n");
    const tip = repo.commitFile("c.txt", "c\n");
    assert.deepEqual(commitRelation(repo.dir, base, tip), { relation: "ahead", ahead: 2, behind: 0 });
    assert.deepEqual(commitRelation(repo.dir, tip, base), { relation: "behind", ahead: 0, behind: 2 });
    assert.equal(isAncestor(repo.dir, base, tip), true);
    assert.equal(isAncestor(repo.dir, tip, base), false);
    assert.equal(commitsBetween(repo.dir, base, tip), 2);
    assert.equal(commitsBetween(repo.dir, tip, base), 0);

    repo.run("checkout", "-q", "-b", "side", base);
    const side = repo.commitFile("d.txt", "d\n");
    assert.deepEqual(commitRelation(repo.dir, tip, side), { relation: "diverged", ahead: 1, behind: 2 });
    assert.equal(isAncestor(repo.dir, tip, side), false);

    assert.deepEqual(commitRelation(repo.dir, "0".repeat(40), side), { relation: "unknown", ahead: null, behind: null });
    assert.deepEqual(commitRelation(repo.dir, "--all", side), { relation: "unknown", ahead: null, behind: null });
    assert.equal(isAncestor(repo.dir, "nope", side), null);
  } finally {
    repo.cleanup();
  }
});

import {
  changedPathsBetweenTrees,
  handoffEditsKept,
  keepHandoffTree,
  remotesExposingHypherRefs,
  truthCheck,
  worktreeTreeHashCold,
} from "./index.mjs";

const FINGERPRINT_COMMAND =
  't=$(mktemp -d); GIT_INDEX_FILE="$t/i" git read-tree HEAD && GIT_INDEX_FILE="$t/i" git add -A && GIT_INDEX_FILE="$t/i" git write-tree; rm -rf "$t"';

test("the stat-cache tree hash matches the cold hash and the agents' git command in every state", () => {
  const repo = tempRepo();
  try {
    const states = [
      ["clean", () => {}],
      ["modified", () => writeFileSync(path.join(repo.dir, "a.txt"), "two\n")],
      ["untracked", () => writeFileSync(path.join(repo.dir, "new.txt"), "new\n")],
      ["ignored", () => writeFileSync(path.join(repo.dir, "ignored.log"), "noise\n")],
      ["staged then edited", () => { repo.run("add", "a.txt"); writeFileSync(path.join(repo.dir, "a.txt"), "three\n"); }],
      ["force-added ignored file", () => { writeFileSync(path.join(repo.dir, "ignored.log"), "forced\n"); repo.run("add", "-f", "ignored.log"); }],
      ["deleted", () => rmSync(path.join(repo.dir, "a.txt"))],
    ];
    for (const [label, apply] of states) {
      apply();
      const status = repo.run("status", "--porcelain");
      const seeded = worktreeTreeHash(repo.dir);
      const cold = worktreeTreeHashCold(repo.dir);
      const command = execFileSync("sh", ["-c", FINGERPRINT_COMMAND], { cwd: repo.dir, encoding: "utf8" }).trim();
      assert.match(seeded, /^[0-9a-f]{40}$/, label);
      assert.equal(seeded, cold, `${label}: seeded vs cold`);
      assert.equal(seeded, command, `${label}: seeded vs HANDOFF_TREE_FINGERPRINT_COMMAND`);
      assert.equal(repo.run("status", "--porcelain"), status, `${label}: the real index was touched`);
    }
  } finally {
    repo.cleanup();
  }
});

function snapshot(repo) {
  const tree = worktreeTreeHash(repo.dir);
  const commit = repo.run("rev-parse", "HEAD");
  const dirty = Boolean(repo.run("status", "--porcelain"));
  return { repository: "acme/widgets", branch: "main", commit, dirty, ...(dirty ? { dirtyFingerprint: `tree:${tree}` } : {}), tree };
}

test("truthCheck gives all eight verdicts, and only three stop", () => {
  const cases = {
    rewritten: (repo) => {
      repo.commitFile("b.txt", "b\n");
      const saved = snapshot(repo);
      repo.run("commit", "-q", "--amend", "-m", "b, amended");
      return saved;
    },
    identical: (repo) => { const saved = snapshot(repo); return saved; },
    "committed-since": (repo) => {
      writeFileSync(path.join(repo.dir, "a.txt"), "work\n");
      const saved = snapshot(repo);
      repo.run("commit", "-qam", "work");
      return saved;
    },
    ahead: (repo) => { const saved = snapshot(repo); repo.commitFile("b.txt", "b\n"); repo.commitFile("c.txt", "c\n"); return saved; },
    "edited-since": (repo) => {
      writeFileSync(path.join(repo.dir, "a.txt"), "work\n");
      const saved = snapshot(repo);
      writeFileSync(path.join(repo.dir, "notes.md"), "by hand\n");
      return saved;
    },
    behind: (repo) => { repo.commitFile("b.txt", "b\n"); const saved = snapshot(repo); repo.run("reset", "-q", "--hard", "HEAD~1"); return saved; },
    diverged: (repo) => {
      repo.commitFile("b.txt", "b\n");
      const saved = snapshot(repo);
      repo.run("reset", "-q", "--hard", "HEAD~1");
      repo.commitFile("c.txt", "c\n");
      return saved;
    },
    "wrong-repository": (repo) => ({ ...snapshot(repo), repository: "acme/other" }),
  };
  for (const [kind, arrange] of Object.entries(cases)) {
    const repo = tempRepo();
    try {
      const saved = arrange(repo);
      const verdict = truthCheck(repo.dir, saved);
      assert.equal(verdict.kind, kind);
      assert.equal(verdict.stop, ["behind", "diverged", "wrong-repository"].includes(kind), `${kind} stop`);
      if (kind === "ahead") assert.equal(verdict.ahead, 2);
      if (kind === "edited-since") assert.deepEqual(verdict.files, ["notes.md"]);
      if (kind === "committed-since") assert.equal(verdict.ahead, 1);
      if (kind === "diverged") assert.deepEqual([verdict.ahead, verdict.behind], [1, 1]);
      if (kind === "rewritten") assert.deepEqual([verdict.ahead, verdict.behind, verdict.files], [1, 1, []]);
    } finally {
      repo.cleanup();
    }
  }
});

test("a rewritten history continues only while every edit the handoff made is still here", () => {
  const lines = (edit) => Array.from({ length: 20 }, (_, index) => (edit[index] ?? `line ${index}`)).join("\n") + "\n";
  const cases = [
    ["soft reset keeps the files", (repo) => repo.run("reset", "-q", "--soft", "HEAD~1"), { kind: "rewritten", files: [] }],
    ["soft reset, then the added file is deleted", (repo) => { repo.run("reset", "-q", "--soft", "HEAD~1"); rmSync(path.join(repo.dir, "b.txt")); }, { kind: "behind" }],
    ["amend that reverts the edit", (repo) => { repo.run("checkout", "HEAD~1", "--", "a.txt"); repo.run("commit", "-q", "--amend", "-m", "only b"); }, { kind: "diverged" }],
    ["rebase onto a commit that edited another part of the same file", (repo) => {
      repo.run("branch", "-q", "work");
      repo.run("reset", "-q", "--hard", "HEAD~1");
      writeFileSync(path.join(repo.dir, "a.txt"), lines({ 18: "upstream" }));
      repo.run("commit", "-qam", "upstream");
      repo.run("switch", "-q", "work");
      repo.run("rebase", "-q", "main");
    }, { kind: "rewritten", files: ["a.txt"] }],
  ];
  for (const [label, rewrite, expected] of cases) {
    const repo = tempRepo();
    try {
      writeFileSync(path.join(repo.dir, "a.txt"), lines({}));
      repo.run("commit", "-qam", "twenty lines");
      writeFileSync(path.join(repo.dir, "a.txt"), lines({ 1: "handoff" }));
      writeFileSync(path.join(repo.dir, "b.txt"), "b\n");
      repo.run("add", "-A");
      repo.run("commit", "-q", "-m", "handoff work");
      const saved = snapshot(repo);
      rewrite(repo);
      const verdict = truthCheck(repo.dir, saved);
      assert.equal(verdict.kind, expected.kind, label);
      assert.equal(verdict.stop, expected.kind !== "rewritten", label);
      if (expected.files) assert.deepEqual(verdict.files, expected.files, label);
    } finally {
      repo.cleanup();
    }
  }
});

test("handoffEditsKept cannot tell for unrelated histories or a missing tree", () => {
  const repo = tempRepo();
  try {
    const saved = snapshot(repo);
    repo.run("checkout", "-q", "--orphan", "other");
    repo.run("commit", "-q", "-m", "unrelated");
    writeFileSync(path.join(repo.dir, "a.txt"), "changed\n");
    const current = worktreeTreeHash(repo.dir);
    assert.equal(handoffEditsKept(repo.dir, { savedCommit: saved.commit, savedTree: saved.tree, currentCommit: repo.run("rev-parse", "HEAD"), currentTree: current }), null);
    assert.equal(handoffEditsKept(repo.dir, { savedCommit: saved.commit, savedTree: "e".repeat(40), currentCommit: saved.commit, currentTree: current }), null);
    assert.equal(handoffEditsKept(repo.dir, { savedCommit: saved.commit, savedTree: current, currentCommit: saved.commit, currentTree: current }), true);
  } finally {
    repo.cleanup();
  }
});

test("a shallow checkout stops when its history cannot establish the handoff's ancestry", () => {
  const repo = tempRepo();
  const dir = tempDir();
  try {
    repo.commitFile("b.txt", "b\n");
    const saved = snapshot(repo);
    repo.commitFile("c.txt", "c\n");
    repo.commitFile("d.txt", "d\n");
    const clone = path.join(dir, "clone");
    execFileSync("git", ["clone", "-q", "--depth", "1", `file://${repo.dir}`, clone]);
    execFileSync("git", ["remote", "set-url", "origin", "git@github.com:acme/widgets.git"], { cwd: clone });
    const verdict = truthCheck(clone, saved);
    assert.deepEqual([verdict.kind, verdict.stop, verdict.commitMissing, verdict.shallow], ["behind", true, true, true]);
    assert.equal(truthCheck(repo.dir, { ...saved, commit: "f".repeat(40) }).shallow, undefined);
  } finally {
    repo.cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a shallow boundary with the saved commit as its only parent proves a clean advance", () => {
  const repo = tempRepo();
  const dir = tempDir();
  try {
    const saved = snapshot(repo);
    repo.commitFile("b.txt", "b\n");
    const decoy = "f".repeat(saved.commit.length);
    repo.run("commit", "-q", "--amend", "-m", `advance\n\nparent ${decoy}`);
    repo.commitFile("c.txt", "c\n");
    const clone = path.join(dir, "clone");
    execFileSync("git", ["clone", "-q", "--depth", "2", `file://${repo.dir}`, clone]);
    const run = (...args) => execFileSync("git", args, { cwd: clone, encoding: "utf8" }).trim();
    run("remote", "set-url", "origin", "git@github.com:acme/widgets.git");
    for (const change of [{ dirty: true }, { dirty: undefined }, { branch: "other" },
      { repository: "acme/other" }, { commit: saved.commit.slice(0, 7) }, { commit: decoy }]) {
      assert.equal(truthCheck(clone, { ...saved, ...change }).stop, true);
    }
    writeFileSync(path.join(clone, "a.txt"), "local edit");
    assert.equal(truthCheck(clone, saved).stop, true);
    run("add", "a.txt");
    run("restore", "--source=HEAD", "--worktree", "a.txt");
    assert.equal(truthCheck(clone, saved).stop, true, "staged edit with a clean worktree");
    run("restore", "--staged", "a.txt");
    const verdict = truthCheck(clone, saved);
    assert.deepEqual([verdict.kind, verdict.stop, verdict.ahead, verdict.shallow, verdict.commitMissing, verdict.filesUnavailable],
      ["ahead", false, 2, true, true, true]);
    assert.equal(verdict.files, undefined);
    assert.equal(truthCheck(clone, { ...saved, dirtyFingerprint: `tree:${saved.tree}` }).ahead, 2);
    assert.equal(run("rev-parse", "--is-shallow-repository"), "true");
    assert.equal(run("status", "--porcelain"), "");
    run("switch", "--detach", "-q");
    assert.equal(truthCheck(clone, { ...saved, branch: "HEAD" }).stop, true);
  } finally {
    repo.cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a shallow merge boundary cannot establish the count through its unseen second parent", () => {
  const repo = tempRepo();
  const dir = tempDir();
  try {
    repo.run("switch", "-q", "-c", "side");
    repo.commitFile("side.txt", "side\n");
    repo.run("switch", "-q", "main");
    repo.commitFile("b.txt", "b\n");
    const saved = snapshot(repo);
    repo.run("merge", "-q", "--no-ff", "side", "-m", "merge");
    const clone = path.join(dir, "clone");
    execFileSync("git", ["clone", "-q", "--depth", "1", `file://${repo.dir}`, clone]);
    execFileSync("git", ["remote", "set-url", "origin", "git@github.com:acme/widgets.git"], { cwd: clone });
    const verdict = truthCheck(clone, saved);
    assert.deepEqual([verdict.kind, verdict.stop, verdict.shallow], ["behind", true, true]);
  } finally {
    repo.cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a handoff commit missing from this clone reads as behind; a missing tree cannot name files", () => {
  const repo = tempRepo();
  try {
    const saved = snapshot(repo);
    const missing = truthCheck(repo.dir, { ...saved, commit: "f".repeat(40) });
    assert.equal(missing.kind, "behind");
    assert.equal(missing.commitMissing, true);
    const unknownTree = truthCheck(repo.dir, { ...saved, dirty: true, dirtyFingerprint: `tree:${"e".repeat(40)}` });
    assert.equal(unknownTree.kind, "edited-since");
    assert.equal(unknownTree.filesUnavailable, true);
  } finally {
    repo.cleanup();
  }
});

test("keepHandoffTree keeps only the latest ref per branch and never touches others", () => {
  const repo = tempRepo();
  try {
    writeFileSync(path.join(repo.dir, "a.txt"), "first\n");
    const first = keepHandoffTree(repo.dir, { branch: "main", tree: worktreeTreeHash(repo.dir), commit: "HEAD" });
    const other = keepHandoffTree(repo.dir, { branch: "feat/x", tree: worktreeTreeHash(repo.dir), commit: "HEAD" });
    writeFileSync(path.join(repo.dir, "a.txt"), "second\n");
    const tree = worktreeTreeHash(repo.dir);
    const second = keepHandoffTree(repo.dir, { branch: "main", tree, commit: "HEAD" });
    const refs = repo.run("for-each-ref", "--format=%(refname)", "refs/hypher").split("\n").sort();
    assert.notEqual(first, second);
    assert.deepEqual(refs, [other, second].sort());
    assert.equal(repo.run("rev-parse", `${second}^{tree}`), tree);
    assert.equal(repo.run("status", "--porcelain"), "M a.txt");
    assert.deepEqual(changedPathsBetweenTrees(repo.dir, repo.run("rev-parse", "HEAD^{tree}"), tree), ["a.txt"]);
  } finally {
    repo.cleanup();
  }
});

test("remotesExposingHypherRefs flags mirrors and wide push refspecs only", () => {
  const repo = tempRepo();
  try {
    assert.deepEqual(remotesExposingHypherRefs(repo.dir), []);
    repo.run("remote", "add", "backup", "git@github.com:acme/backup.git");
    repo.run("config", "remote.backup.mirror", "true");
    repo.run("config", "remote.origin.push", "refs/heads/*:refs/heads/*");
    assert.deepEqual(remotesExposingHypherRefs(repo.dir), ["backup"]);
    repo.run("config", "--add", "remote.origin.push", "refs/*:refs/*");
    assert.deepEqual(remotesExposingHypherRefs(repo.dir).sort(), ["backup", "origin"]);
  } finally {
    repo.cleanup();
  }
});

test("an SSH host alias that stands for GitHub is read as the GitHub remote", () => {
  const github = () => "github.com";
  assert.equal(resolveSshAlias("git@github-work:acme/widgets.git", github), "git@github.com:acme/widgets.git");
  assert.equal(resolveSshAlias("github-work:acme/widgets", github), "git@github.com:acme/widgets");
  assert.equal(resolveSshAlias("git@gh:acme/widgets.git", () => "ssh.github.com"), "git@github.com:acme/widgets.git");
  assert.equal(normalizeGitHubRepo(resolveSshAlias("git@github-work:acme/widgets.git", github)), "acme/widgets");
});

test("a remote that is not an alias for GitHub is left exactly as it was", () => {
  const never = () => { throw new Error("the lookup must not run"); };
  // Already GitHub, or a URL with a scheme: no lookup at all.
  for (const remote of ["git@github.com:acme/widgets.git", "https://github.com/acme/widgets.git", "ssh://git@github.com/acme/widgets.git",
    "git@ssh.github.com:acme/widgets.git", "file:///srv/git/widgets.git", "/srv/git/widgets.git", "", null, undefined]) {
    assert.equal(resolveSshAlias(remote, never), remote);
  }
  // Looked up, and it is another host, or the lookup cannot tell.
  assert.equal(resolveSshAlias("git@gitlab-work:acme/widgets.git", () => "gitlab.com"), "git@gitlab-work:acme/widgets.git");
  assert.equal(resolveSshAlias("git@github-work:acme/widgets.git", () => null), "git@github-work:acme/widgets.git");
  assert.equal(resolveSshAlias("git@github-work:acme/widgets.git", () => "github.com.evil.example"), "git@github-work:acme/widgets.git");
});

test("a host that could be read as an option is never handed to ssh", () => {
  const seen = [];
  const record = (host) => { seen.push(host); return "github.com"; };
  assert.equal(resolveSshAlias("git@-oProxyCommand=x:acme/widgets.git", record), "git@-oProxyCommand=x:acme/widgets.git");
  assert.deepEqual(seen, []);
  assert.equal(sshHostName("-G"), null);
  assert.equal(sshHostName("bad host"), null);
});

test("sshHostName reads the hostname line of ssh -G, and says null when ssh is missing or silent", () => {
  const dir = tempDir();
  try {
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    // A stand-in for ssh: answers `-G github-work` the way OpenSSH prints a resolved config.
    writeFileSync(path.join(bin, "ssh"), [
      "#!/bin/sh",
      '[ "$1" = "-G" ] || exit 2',
      'case "$2" in',
      '  github-work) printf "user git\\nhostname github.com\\nport 22\\n" ;;',
      '  silent) printf "user git\\n" ;;',
      "  *) exit 255 ;;",
      "esac",
      "",
    ].join("\n"));
    chmodSync(path.join(bin, "ssh"), 0o755);
    const env = { PATH: bin };
    assert.equal(sshHostName("github-work", { env }), "github.com");
    assert.equal(sshHostName("silent", { env }), null);
    assert.equal(sshHostName("unknown", { env }), null);
    assert.equal(sshHostName("github-work", { env: { PATH: path.join(dir, "empty") } }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("repoIdentity and the handoff snapshot name the repository behind an alias", () => {
  const repo = tempRepo({ remote: "git@github-work:acme/widgets.git" });
  const dir = tempDir();
  const saved = process.env.PATH;
  try {
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "ssh"), '#!/bin/sh\n[ "$1" = "-G" ] && [ "$2" = "github-work" ] && printf "hostname github.com\\n"\n');
    chmodSync(path.join(bin, "ssh"), 0o755);
    process.env.PATH = `${bin}:${saved}`;
    assert.equal(repoIdentity(repo.dir).repository, "acme/widgets");
    assert.equal(handoffRepoSnapshot(repo.dir).repository, "acme/widgets");
  } finally {
    process.env.PATH = saved;
    repo.cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveSshAlias also resolves ssh:// scheme URLs behind a host alias", () => {
  const seen = [];
  const github = (host) => { seen.push(host); return "github.com"; };
  assert.equal(resolveSshAlias("ssh://git@github-work/acme/widgets.git", github), "git@github.com:acme/widgets.git");
  assert.equal(resolveSshAlias("ssh://git@github-work:22/acme/widgets.git", github), "git@github.com:acme/widgets.git");
  assert.equal(resolveSshAlias("ssh://github-work/acme/widgets", github), "git@github.com:acme/widgets");
  assert.deepEqual(seen, ["github-work", "github-work", "github-work"]);
  assert.equal(resolveSshAlias("ssh://git@gitlab-work/acme/widgets.git", () => "gitlab.com"), "ssh://git@gitlab-work/acme/widgets.git");
});

test("worktreeTreeHash computes a tree hash in an unborn repository before its first commit", () => {
  const dir = tempDir();
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    writeFileSync(path.join(dir, "README.md"), "# unborn\n");
    const tree = worktreeTreeHash(dir);
    assert.match(tree ?? "", /^[0-9a-f]{40,64}$/);
    assert.equal(tree, worktreeTreeHashCold(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("truthCheck returns rewritten instead of stopping when saved.commit is missing but savedTree matches current tree", () => {
  const repo = tempRepo({ remote: "git@github.com:acme/widgets.git" });
  try {
    const tree = worktreeTreeHash(repo.dir);
    const verdict = truthCheck(repo.dir, {
      repository: "acme/widgets",
      branch: "main",
      commit: "1111111111111111111111111111111111111111",
      dirty: true,
      dirtyFingerprint: `tree:${tree}`,
    });
    assert.equal(verdict.kind, "rewritten");
    assert.equal(verdict.stop, false);
    assert.deepEqual(verdict.files, []);
  } finally {
    repo.cleanup();
  }
});

test("truthCheck returns no-baseline without stopping when a web cold-start snapshot has no observed Git commit", () => {
  const repo = tempRepo({ remote: "git@github.com:acme/widgets.git" });
  try {
    repo.run("checkout", "-q", "-b", "feat/oauth");
    for (const saved of [
      { repository: "acme/widgets", branch: "unobserved", commit: "unobserved", dirty: false },
      { repository: "acme/widgets", branch: "main", commit: "0000000", dirty: false },
    ]) {
      const verdict = truthCheck(repo.dir, saved);
      assert.equal(verdict.kind, "no-baseline");
      assert.equal(verdict.stop, false);
      assert.equal(verdict.commitMissing, undefined);
      assert.equal(verdict.branchNote, undefined);
    }
    const wrong = truthCheck(repo.dir, { repository: "acme/other", branch: "unobserved", commit: "unobserved", dirty: false });
    assert.equal(wrong.kind, "wrong-repository");
    assert.equal(wrong.stop, true);
  } finally {
    repo.cleanup();
  }
});


test("a real branch named unobserved still stops a checkout missing its edits", () => {
  const repo = tempRepo();
  try {
    repo.run("checkout", "-qb", "unobserved");
    const commit = repo.commitFile("missing.txt", "required");
    repo.run("checkout", "-q", "main");
    const verdict = truthCheck(repo.dir, { repository: "acme/widgets", branch: "unobserved", commit, dirty: false });
    assert.equal(verdict.kind, "behind");
    assert.equal(verdict.stop, true);
  } finally { repo.cleanup(); }
});
