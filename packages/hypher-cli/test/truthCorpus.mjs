/**
 * The truth check's false-alarm corpus: things that happen to a working tree
 * between a save in one session and a resume in the next, each with the
 * verdict a careful person would give. It runs the code `hypher resume` runs:
 * the CLI's snapshot for the save (plus the refs/hypher ref a seal keeps), and
 * the vendored truthCheck for the resume. GitHub is a local bare repository;
 * `origin` only names it, as on a real checkout.
 *
 * Grading:
 * - false alarm: the agent is stopped, or a file nobody changed is named,
 *   although the handoff's work is here, in the right repository;
 * - missed alarm: the agent may continue although the work is not here or
 *   this is another repository;
 * - missed edit: a file changed since the handoff that the resume does not name.
 *
 * The mix of scenarios is chosen, not sampled from real resumes, so its rate is
 * a rate over this corpus. Pilot resumes are the real measurement.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { takeSnapshot } from "../src/snapshot.mjs";
import { keepHandoffTree, truthCheck } from "../vendor/hypher-git.mjs";

const ORIGIN = "git@github.com:acme/widgets.git";
const FEATURE = "feat/rounding";

const FILLER = Array.from({ length: 10 }, (_, index) => `// note ${index + 1}`).join("\n");
const SEED = {
  "README.md": "# widgets\n\nA tiny shop.\n",
  ".gitignore": "dist/\n*.log\n",
  "package.json": '{ "name": "widgets", "version": "1.0.0" }\n',
  "docs/guide.md": "# Guide\n\nRun the shop.\n",
  "script/release.sh": "#!/bin/sh\necho release\n",
  "src/cart/tax.ts": "export const TAX_RATE = 0.2;\n",
  "src/cart/totals.ts": [
    "export function subtotal(items) {",
    "  return items.reduce((sum, item) => sum + item.price * item.qty, 0);",
    "}",
    FILLER,
    "export function shipping(total) {",
    "  return total > 50 ? 0 : 5;",
    "}",
    FILLER,
    "export function total(items) {",
    "  return subtotal(items) + shipping(subtotal(items));",
    "}",
    "",
  ].join("\n"),
};

// --- git and files ----------------------------------------------------------

function sh(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** For steps that exit non-zero on purpose (a rebase that stops on a conflict). */
function shMayFail(cwd, ...args) {
  try {
    return sh(cwd, ...args);
  } catch {
    return null;
  }
}

function write(dir, file, body) {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), body);
}

function edit(dir, file, from, to) {
  const before = readFileSync(path.join(dir, file), "utf8");
  if (!before.includes(from)) throw new Error(`fixture: ${file} has no "${from}"`);
  writeFileSync(path.join(dir, file), before.replace(from, to));
}

function commitAll(dir, message) {
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", message);
}

// --- the world: a hub (GitHub), the builder's laptop, and other clones -------

function cloneOf(w, name, { depth } = {}) {
  const dir = path.join(w.root, name);
  sh(w.root, "clone", "-q", ...(depth ? ["--depth", String(depth), `file://${w.hub}`] : [w.hub]), dir);
  sh(dir, "remote", "rename", "origin", "hub");
  sh(dir, "remote", "add", "origin", ORIGIN);
  return dir;
}

/** A teammate's change, pushed to the hub's main. */
function teammatePushes(w, change) {
  w.teammates = (w.teammates ?? 0) + 1;
  const dir = cloneOf(w, `teammate-${w.teammates}`);
  change(dir);
  sh(dir, "push", "-q", "hub", "HEAD:main");
}

function createWorld(root) {
  const w = { root, hub: path.join(root, "hub.git") };
  sh(root, "init", "-q", "--bare", "-b", "main", w.hub);
  const seed = cloneOf(w, "seed");
  for (const [file, body] of Object.entries(SEED)) write(seed, file, body);
  commitAll(seed, "Start the shop");
  write(seed, "src/cart/discount.ts", "export const discount = () => 0;\n");
  commitAll(seed, "Add discounts");
  sh(seed, "push", "-q", "hub", "main");
  w.laptop = cloneOf(w, "laptop");
  return w;
}

// The agent's work: a rounding change in totals.ts and a new helper file.
function agentEdits(dir) {
  edit(dir, "src/cart/totals.ts", "return items.reduce", "return roundCents(items.reduce");
  edit(dir, "src/cart/totals.ts", "item.qty, 0);", "item.qty, 0));");
  write(dir, "src/cart/round.ts", "export const roundCents = (n) => Math.round(n * 100) / 100;\n");
}

/** Uncommitted work on a feature branch. */
function dirtyWork(w) {
  sh(w.laptop, "switch", "-q", "-c", FEATURE);
  agentEdits(w.laptop);
}

/** The same work, committed by the agent. */
function committedWork(w) {
  dirtyWork(w);
  commitAll(w.laptop, "Round the subtotal");
}

const docsChange = (dir) => {
  edit(dir, "docs/guide.md", "Run the shop.", "Run the shop. Close at six.");
  commitAll(dir, "Docs: closing time");
};

// --- the scenarios ----------------------------------------------------------

/**
 * @typedef {object} Scenario
 * @property {string} id
 * @property {string} group
 * @property {string} story What happened between the save and the resume.
 * @property {(w: object) => void} [before] The state at the save (default: uncommitted work).
 * @property {(w: object) => void} [after] What happened before the resume.
 * @property {{ stop: boolean, kind: string, files?: string[] }} expect files: every path changed since the handoff.
 */

/** @type {Scenario[]} */
export const SCENARIOS = [
  // Nothing that matters changed.
  { id: "same-clean", group: "unchanged", story: "Committed work; nothing happened", before: committedWork,
    expect: { stop: false, kind: "identical" } },
  { id: "same-dirty", group: "unchanged", story: "Uncommitted work; nothing happened",
    expect: { stop: false, kind: "identical" } },
  { id: "touched", group: "unchanged", story: "Every file's modification time changed, no content did",
    after: (w) => { const later = new Date(Date.now() + 5_000); for (const file of [...Object.keys(SEED), "src/cart/round.ts"]) utimesSync(path.join(w.laptop, file), later, later); },
    expect: { stop: false, kind: "identical" } },
  { id: "staged", group: "unchanged", story: "The builder staged the agent's edits",
    after: (w) => sh(w.laptop, "add", "-A"), expect: { stop: false, kind: "identical" } },
  { id: "stash-pop", group: "unchanged", story: "Stashed the edits (with untracked files) and popped them back",
    after: (w) => { sh(w.laptop, "stash", "push", "-q", "-u"); sh(w.laptop, "stash", "pop", "-q"); },
    expect: { stop: false, kind: "identical" } },
  { id: "branch-hop", group: "unchanged", story: "Switched to a scratch branch and back, carrying the edits",
    after: (w) => { sh(w.laptop, "switch", "-q", "-c", "scratch"); sh(w.laptop, "switch", "-q", FEATURE); },
    expect: { stop: false, kind: "identical" } },
  { id: "gc", group: "unchanged", story: "git gc pruned every unreachable object",
    after: (w) => { sh(w.laptop, "reflog", "expire", "--expire=now", "--all"); sh(w.laptop, "gc", "-q", "--prune=now"); },
    expect: { stop: false, kind: "identical" } },
  { id: "fetch-only", group: "unchanged", story: "Fetched a teammate's commits without merging them", before: committedWork,
    after: (w) => { teammatePushes(w, docsChange); sh(w.laptop, "fetch", "-q", "hub"); },
    expect: { stop: false, kind: "identical" } },
  { id: "edit-undo", group: "unchanged", story: "Edited the README, then put it back byte for byte",
    after: (w) => { const body = readFileSync(path.join(w.laptop, "README.md")); write(w.laptop, "README.md", "# changed\n"); writeFileSync(path.join(w.laptop, "README.md"), body); },
    expect: { stop: false, kind: "identical" } },
  { id: "ignored-output", group: "unchanged", story: "A build wrote dist/ and a log file, both ignored",
    after: (w) => { write(w.laptop, "dist/app.js", "built\n"); write(w.laptop, "npm-debug.log", "noise\n"); },
    expect: { stop: false, kind: "identical" } },

  // The work was committed, or more commits landed on top.
  { id: "commit-all", group: "committed", story: "The builder committed the agent's edits",
    after: (w) => commitAll(w.laptop, "Round the subtotal"), expect: { stop: false, kind: "committed-since" } },
  { id: "commit-split", group: "committed", story: "Committed the edits as two commits",
    after: (w) => { sh(w.laptop, "add", "src/cart/totals.ts"); sh(w.laptop, "commit", "-q", "-m", "Round"); commitAll(w.laptop, "Add roundCents"); },
    expect: { stop: false, kind: "committed-since" } },
  { id: "commit-part", group: "committed", story: "Committed totals.ts and left the new file untracked",
    after: (w) => { sh(w.laptop, "add", "src/cart/totals.ts"); sh(w.laptop, "commit", "-q", "-m", "Round only"); },
    expect: { stop: false, kind: "committed-since" } },
  { id: "new-commit", group: "committed", story: "Added a changelog in a new commit", before: committedWork,
    after: (w) => { write(w.laptop, "CHANGELOG.md", "# Changes\n"); commitAll(w.laptop, "Changelog"); },
    expect: { stop: false, kind: "ahead", files: ["CHANGELOG.md"] } },
  { id: "pull-ff", group: "committed", story: "Work pushed on main; pulled a teammate's commit (fast-forward)",
    before: (w) => { agentEdits(w.laptop); commitAll(w.laptop, "Round on main"); sh(w.laptop, "push", "-q", "hub", "main"); },
    after: (w) => { teammatePushes(w, docsChange); sh(w.laptop, "pull", "-q", "--ff-only", "hub", "main"); },
    expect: { stop: false, kind: "ahead", files: ["docs/guide.md"] } },
  { id: "merge-main", group: "committed", story: "Merged an updated main into the feature branch", before: committedWork,
    after: (w) => { teammatePushes(w, docsChange); sh(w.laptop, "fetch", "-q", "hub"); sh(w.laptop, "merge", "-q", "--no-edit", "hub/main"); },
    expect: { stop: false, kind: "ahead", files: ["docs/guide.md"] } },

  // Someone edited files by hand; the resume must name exactly those.
  { id: "hand-readme", group: "hand-edit", story: "Edited the README by hand after a committed handoff", before: committedWork,
    after: (w) => write(w.laptop, "README.md", "# widgets\n\nEdited by hand.\n"),
    expect: { stop: false, kind: "edited-since", files: ["README.md"] } },
  { id: "hand-other-file", group: "hand-edit", story: "Edited another tracked file",
    after: (w) => edit(w.laptop, "src/cart/tax.ts", "0.2", "0.21"),
    expect: { stop: false, kind: "edited-since", files: ["src/cart/tax.ts"] } },
  { id: "hand-new-file", group: "hand-edit", story: "Added an untracked note",
    after: (w) => write(w.laptop, "notes/todo.md", "- ship\n"),
    expect: { stop: false, kind: "edited-since", files: ["notes/todo.md"] } },
  { id: "hand-delete", group: "hand-edit", story: "Deleted a tracked file",
    after: (w) => rmSync(path.join(w.laptop, "docs/guide.md")),
    expect: { stop: false, kind: "edited-since", files: ["docs/guide.md"] } },
  { id: "hand-rename", group: "hand-edit", story: "Renamed a file with git mv",
    after: (w) => sh(w.laptop, "mv", "src/cart/tax.ts", "src/cart/taxes.ts"),
    expect: { stop: false, kind: "edited-since", files: ["src/cart/tax.ts", "src/cart/taxes.ts"] } },
  { id: "hand-chmod", group: "hand-edit", story: "Made the release script executable", before: committedWork,
    after: (w) => chmodSync(path.join(w.laptop, "script/release.sh"), 0o755),
    expect: { stop: false, kind: "edited-since", files: ["script/release.sh"] } },
  { id: "hand-same-file", group: "hand-edit", story: "Edited the same file the agent was editing",
    after: (w) => edit(w.laptop, "src/cart/totals.ts", "total > 50", "total > 60"),
    expect: { stop: false, kind: "edited-since", files: ["src/cart/totals.ts"] } },
  { id: "hand-space-name", group: "hand-edit", story: "Added a file whose name has a space",
    after: (w) => write(w.laptop, "docs/release notes.md", "v1\n"),
    expect: { stop: false, kind: "edited-since", files: ["docs/release notes.md"] } },
  { id: "hand-discard", group: "hand-edit", story: "Discarded the agent's uncommitted edits",
    after: (w) => { sh(w.laptop, "restore", "."); rmSync(path.join(w.laptop, "src/cart/round.ts")); },
    expect: { stop: false, kind: "edited-since", files: ["src/cart/round.ts", "src/cart/totals.ts"] } },
  { id: "hand-committed", group: "hand-edit", story: "Committed a hand edit on top of the agent's commit", before: committedWork,
    after: (w) => { write(w.laptop, "README.md", "# widgets\n\nBy hand.\n"); commitAll(w.laptop, "Readme by hand"); },
    expect: { stop: false, kind: "ahead", files: ["README.md"] } },

  // History was rewritten; every edit the handoff made is still here.
  { id: "amend-message", group: "rewritten", story: "Amended the agent's commit message", before: committedWork,
    after: (w) => sh(w.laptop, "commit", "-q", "--amend", "-m", "Round the subtotal to cents"),
    expect: { stop: false, kind: "rewritten" } },
  { id: "amend-file", group: "rewritten", story: "Amended the agent's commit to add a changelog", before: committedWork,
    after: (w) => { write(w.laptop, "CHANGELOG.md", "# Changes\n"); sh(w.laptop, "add", "-A"); sh(w.laptop, "commit", "-q", "--amend", "--no-edit"); },
    expect: { stop: false, kind: "rewritten", files: ["CHANGELOG.md"] } },
  { id: "squash", group: "rewritten", story: "Squashed the agent's two commits into one",
    before: (w) => { dirtyWork(w); sh(w.laptop, "add", "src/cart/totals.ts"); sh(w.laptop, "commit", "-q", "-m", "Round"); commitAll(w.laptop, "Add roundCents"); },
    after: (w) => { sh(w.laptop, "reset", "-q", "--soft", "HEAD~2"); sh(w.laptop, "commit", "-q", "-m", "Round the subtotal (squashed)"); },
    expect: { stop: false, kind: "rewritten" } },
  { id: "reset-soft", group: "rewritten", story: "Undid the agent's commit and kept its edits staged", before: committedWork,
    after: (w) => sh(w.laptop, "reset", "-q", "--soft", "HEAD~1"), expect: { stop: false, kind: "rewritten" } },
  { id: "reset-mixed", group: "rewritten", story: "Undid the agent's commit and kept its edits unstaged", before: committedWork,
    after: (w) => sh(w.laptop, "reset", "-q", "HEAD~1"), expect: { stop: false, kind: "rewritten" } },
  { id: "rebase-main", group: "rewritten", story: "Rebased the feature branch onto an updated main", before: committedWork,
    after: (w) => { teammatePushes(w, docsChange); sh(w.laptop, "fetch", "-q", "hub"); sh(w.laptop, "rebase", "-q", "hub/main"); },
    expect: { stop: false, kind: "rewritten", files: ["docs/guide.md"] } },
  { id: "pull-rebase", group: "rewritten", story: "Unpushed commit on main; git pull --rebase brought a teammate's commit",
    before: (w) => { agentEdits(w.laptop); commitAll(w.laptop, "Round on main"); },
    after: (w) => { teammatePushes(w, docsChange); sh(w.laptop, "pull", "-q", "--rebase", "hub", "main"); },
    expect: { stop: false, kind: "rewritten", files: ["docs/guide.md"] } },
  { id: "rebase-same-file", group: "rewritten", story: "Rebased onto a main that changed another part of the agent's file", before: committedWork,
    after: (w) => {
      teammatePushes(w, (dir) => { edit(dir, "src/cart/totals.ts", "total > 50", "total > 75"); commitAll(dir, "Free shipping over 75"); });
      sh(w.laptop, "fetch", "-q", "hub");
      sh(w.laptop, "rebase", "-q", "hub/main");
    },
    expect: { stop: false, kind: "rewritten", files: ["src/cart/totals.ts"] } },
  { id: "squash-merged", group: "rewritten", story: "The pull request was squash-merged; the builder moved to main and pulled",
    before: (w) => { committedWork(w); sh(w.laptop, "push", "-q", "hub", FEATURE); },
    after: (w) => {
      teammatePushes(w, (dir) => { sh(dir, "fetch", "-q", "hub"); sh(dir, "merge", "-q", "--squash", `hub/${FEATURE}`); sh(dir, "commit", "-q", "-m", "Round the subtotal (#12)"); });
      sh(w.laptop, "switch", "-q", "main");
      sh(w.laptop, "pull", "-q", "--ff-only", "hub", "main");
    },
    expect: { stop: false, kind: "rewritten" } },
  { id: "commit-then-rebase", group: "rewritten", story: "Committed the agent's edits, then rebased onto an updated main",
    // The handoff's commit (the branch point) is still in history, so this reads as ahead.
    after: (w) => { commitAll(w.laptop, "Round the subtotal"); teammatePushes(w, docsChange); sh(w.laptop, "fetch", "-q", "hub"); sh(w.laptop, "rebase", "-q", "hub/main"); },
    expect: { stop: false, kind: "ahead", files: ["docs/guide.md"] } },

  // The work is not here, or this is another repository: the agent must stop.
  { id: "reset-hard", group: "stop", story: "Threw the agent's commit away with reset --hard", before: committedWork,
    after: (w) => sh(w.laptop, "reset", "-q", "--hard", "HEAD~1"), expect: { stop: true, kind: "behind" } },
  { id: "reset-hard-new", group: "stop", story: "Threw the agent's commit away and committed something else", before: committedWork,
    after: (w) => { sh(w.laptop, "reset", "-q", "--hard", "HEAD~1"); write(w.laptop, "README.md", "# other\n"); commitAll(w.laptop, "Other work"); },
    expect: { stop: true, kind: "diverged" } },
  { id: "other-branch", group: "stop", story: "Resumed on main, which does not have the feature's commit", before: committedWork,
    after: (w) => sh(w.laptop, "switch", "-q", "main"), expect: { stop: true, kind: "behind" } },
  { id: "unpushed", group: "stop", story: "Another computer; the agent's commit was never pushed", before: committedWork,
    after: (w) => { w.dest = cloneOf(w, "desk"); }, expect: { stop: true, kind: "behind" } },
  { id: "not-fetched", group: "stop", story: "Another computer cloned before the push and never fetched",
    before: (w) => { w.desk = cloneOf(w, "desk"); committedWork(w); sh(w.laptop, "push", "-q", "hub", FEATURE); },
    after: (w) => { w.dest = w.desk; }, expect: { stop: true, kind: "behind" } },
  { id: "shallow-unpushed", group: "stop", story: "A shallow clone of main while the handoff commit remains on the laptop",
    before: (w) => { agentEdits(w.laptop); commitAll(w.laptop, "Round on main"); },
    after: (w) => { w.dest = cloneOf(w, "cloud", { depth: 1 }); }, expect: { stop: true, kind: "behind" } },
  { id: "shallow-not-fetched", group: "stop", story: "A shallow clone of main made before the handoff was pushed",
    before: (w) => {
      w.desk = cloneOf(w, "desk", { depth: 1 });
      agentEdits(w.laptop); commitAll(w.laptop, "Round on main"); sh(w.laptop, "push", "-q", "hub", "main");
    },
    after: (w) => { w.dest = w.desk; }, expect: { stop: true, kind: "behind" } },
  { id: "dropped-commit", group: "stop", story: "An interactive rebase dropped one of the agent's two commits",
    before: (w) => { dirtyWork(w); sh(w.laptop, "add", "src/cart/totals.ts"); sh(w.laptop, "commit", "-q", "-m", "Round"); commitAll(w.laptop, "Add roundCents"); },
    after: (w) => { const keep = sh(w.laptop, "rev-parse", "HEAD"); sh(w.laptop, "reset", "-q", "--hard", "HEAD~2"); sh(w.laptop, "cherry-pick", keep); },
    expect: { stop: true, kind: "diverged" } },
  { id: "conflict-lost", group: "stop", story: "A rebase conflict was resolved by taking main's side, losing the agent's change", before: committedWork,
    after: (w) => {
      teammatePushes(w, (dir) => { edit(dir, "src/cart/totals.ts", "item.qty, 0);", "item.qty, 1);"); commitAll(dir, "Start at one"); });
      sh(w.laptop, "fetch", "-q", "hub");
      shMayFail(w.laptop, "rebase", "-q", "hub/main");
      sh(w.laptop, "checkout", "--ours", "src/cart/totals.ts");
      sh(w.laptop, "add", "src/cart/totals.ts");
      sh(w.laptop, "-c", "core.editor=true", "rebase", "--continue");
    },
    expect: { stop: true, kind: "diverged" } },
  { id: "reset-soft-lost-file", group: "stop", story: "Undid the agent's commit, kept the edits, then deleted the file it added", before: committedWork,
    after: (w) => { sh(w.laptop, "reset", "-q", "--soft", "HEAD~1"); sh(w.laptop, "rm", "-q", "-f", "src/cart/round.ts"); },
    expect: { stop: true, kind: "behind" } },
  { id: "amend-reverted", group: "stop", story: "Amended the agent's commit after reverting its change to totals.ts", before: committedWork,
    after: (w) => { sh(w.laptop, "checkout", "HEAD~1", "--", "src/cart/totals.ts"); sh(w.laptop, "commit", "-q", "--amend", "-m", "Only the helper"); },
    expect: { stop: true, kind: "diverged" } },
  { id: "merged-then-reverted", group: "stop", story: "The squash-merged pull request was reverted on main; the builder moved to main",
    before: (w) => { committedWork(w); sh(w.laptop, "push", "-q", "hub", FEATURE); },
    after: (w) => {
      teammatePushes(w, (dir) => {
        sh(dir, "fetch", "-q", "hub");
        sh(dir, "merge", "-q", "--squash", `hub/${FEATURE}`);
        sh(dir, "commit", "-q", "-m", "Round the subtotal (#12)");
        sh(dir, "revert", "--no-edit", "HEAD");
      });
      sh(w.laptop, "switch", "-q", "main");
      sh(w.laptop, "pull", "-q", "--ff-only", "hub", "main");
    },
    expect: { stop: true, kind: "diverged" } },
  { id: "other-repository", group: "stop", story: "Resumed in a different repository that the project was relinked to",
    after: (w) => {
      w.dest = path.join(w.root, "widgets-v2");
      sh(w.root, "init", "-q", "-b", "main", w.dest);
      write(w.dest, "README.md", "# widgets v2\n");
      commitAll(w.dest, "Start over");
      sh(w.dest, "remote", "add", "origin", "git@github.com:acme/widgets-v2.git");
    },
    expect: { stop: true, kind: "wrong-repository" } },

  // The same repository under another remote URL form.
  { id: "url-https", group: "remote-url", story: "Remote switched from SSH to HTTPS",
    after: (w) => sh(w.laptop, "remote", "set-url", "origin", "https://github.com/acme/widgets.git"), expect: { stop: false, kind: "identical" } },
  { id: "url-no-dotgit", group: "remote-url", story: "Remote URL without .git",
    after: (w) => sh(w.laptop, "remote", "set-url", "origin", "https://github.com/acme/widgets"), expect: { stop: false, kind: "identical" } },
  { id: "url-ssh-scheme", group: "remote-url", story: "Remote written as ssh://git@github.com/…",
    after: (w) => sh(w.laptop, "remote", "set-url", "origin", "ssh://git@github.com/acme/widgets.git"), expect: { stop: false, kind: "identical" } },
  { id: "url-ssh-443", group: "remote-url", story: "Remote through SSH on port 443 (ssh.github.com)",
    after: (w) => sh(w.laptop, "remote", "set-url", "origin", "ssh://git@ssh.github.com:443/acme/widgets.git"), expect: { stop: false, kind: "identical" } },
  { id: "url-case", group: "remote-url", story: "Owner and name in another letter case",
    after: (w) => sh(w.laptop, "remote", "set-url", "origin", "git@github.com:Acme/Widgets.git"), expect: { stop: false, kind: "identical" } },
  { id: "url-userinfo", group: "remote-url", story: "HTTPS remote with a user name in it",
    after: (w) => sh(w.laptop, "remote", "set-url", "origin", "https://builder@github.com/acme/widgets.git"), expect: { stop: false, kind: "identical" } },
  { id: "url-renamed-remote", group: "remote-url", story: "The GitHub remote is named github, not origin",
    after: (w) => sh(w.laptop, "remote", "rename", "origin", "github"), expect: { stop: false, kind: "identical" } },
  { id: "url-ssh-alias", group: "remote-url", story: "Remote through an SSH host alias for GitHub (two accounts)",
    ssh: { "github-work": "github.com" },
    after: (w) => sh(w.laptop, "remote", "set-url", "origin", "git@github-work:acme/widgets.git"), expect: { stop: false, kind: "identical" } },

  // Another computer or clone.
  { id: "second-clone", group: "second-clone", story: "Another computer cloned after the push and checked out the branch",
    before: (w) => { committedWork(w); sh(w.laptop, "push", "-q", "hub", FEATURE); },
    after: (w) => { w.dest = cloneOf(w, "desk"); sh(w.dest, "switch", "-q", FEATURE); },
    expect: { stop: false, kind: "identical" } },
  { id: "second-clone-dirty", group: "second-clone", story: "Another computer; the handoff had uncommitted edits that stayed on the laptop",
    before: (w) => { sh(w.laptop, "switch", "-q", "-c", FEATURE); sh(w.laptop, "push", "-q", "hub", FEATURE); agentEdits(w.laptop); },
    after: (w) => { w.dest = cloneOf(w, "desk"); sh(w.dest, "switch", "-q", FEATURE); },
    expect: { stop: false, kind: "edited-since", files: null } },
  { id: "shallow-parent", group: "second-clone", story: "A shallow clone (depth 1) of main one commit after the handoff",
    before: (w) => { agentEdits(w.laptop); commitAll(w.laptop, "Round on main"); sh(w.laptop, "push", "-q", "hub", "main"); },
    after: (w) => { teammatePushes(w, docsChange); w.dest = cloneOf(w, "cloud", { depth: 1 }); },
    expect: { stop: false, kind: "ahead", files: null } },
  { id: "shallow-later", group: "second-clone", story: "A shallow clone (depth 1) of main after two more commits, as a cloud session makes",
    before: (w) => { agentEdits(w.laptop); commitAll(w.laptop, "Round on main"); sh(w.laptop, "push", "-q", "hub", "main"); },
    after: (w) => {
      teammatePushes(w, docsChange);
      teammatePushes(w, (dir) => { write(dir, "CHANGELOG.md", "# Changes\n"); commitAll(dir, "Changelog"); });
      w.dest = cloneOf(w, "cloud", { depth: 1 });
    },
    expect: { stop: false, kind: "ahead", files: ["CHANGELOG.md", "docs/guide.md"] } },
];

// --- running and grading ----------------------------------------------------

/** Run fn with git isolated from the machine's own configuration. */
function withIsolatedGit(fn) {
  const home = mkdtempSync(path.join(os.tmpdir(), "hypher-corpus-home-"));
  const config = path.join(home, "gitconfig");
  writeFileSync(config, [
    "[user]", "\tname = Corpus", "\temail = corpus@example.com",
    "[init]", "\tdefaultBranch = main",
    "[commit]", "\tgpgsign = false",
    "[advice]", "\tdetachedHead = false", "\tskippedCherryPicks = false",
    "[protocol \"file\"]", "\tallow = always",
    "",
  ].join("\n"));
  const vars = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", HOME: home };
  // Inherited GIT_* variables can carry config (GIT_CONFIG_COUNT, url.*.insteadOf) that rewrites remotes.
  const inherited = Object.keys(process.env).filter((key) => key.startsWith("GIT_"));
  const saved = Object.fromEntries([...new Set([...inherited, ...Object.keys(vars)])].map((key) => [key, process.env[key]]));
  for (const key of inherited) delete process.env[key];
  Object.assign(process.env, vars);
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(home, { recursive: true, force: true });
  }
}

/** What `hypher seal` records, and the refs/hypher ref it keeps after a save. */
function save(dir) {
  const snapshot = takeSnapshot(dir);
  if (!snapshot?.repository) throw new Error("fixture: the save must run in a GitHub checkout");
  if (snapshot.tree) keepHandoffTree(snapshot.root, { branch: snapshot.branch, tree: snapshot.tree, commit: snapshot.commit });
  return snapshot.currentRepo;
}

/** What `hypher resume` concludes: it stops before the truth check without a GitHub remote. */
function resume(dir, saved) {
  const snapshot = takeSnapshot(dir);
  if (!snapshot) return { kind: "not-git", stop: true };
  if (!snapshot.repository) return { kind: "no-remote", stop: true };
  return truthCheck(snapshot.root, saved);
}

function grade(scenario, verdict) {
  const expect = scenario.expect;
  const named = verdict.stop || verdict.filesUnavailable ? [] : verdict.files ?? [];
  const changed = expect.files ?? [];
  const phantom = expect.stop ? [] : named.filter((file) => !changed.includes(file));
  const missedEdits = expect.stop || verdict.stop || verdict.filesUnavailable || expect.files === null
    ? [] : changed.filter((file) => !named.includes(file));
  return {
    id: scenario.id,
    group: scenario.group,
    story: scenario.story,
    expected: expect.kind,
    got: verdict.kind,
    stop: Boolean(verdict.stop),
    files: verdict.filesUnavailable ? null : named,
    falseAlarm: (!expect.stop && Boolean(verdict.stop)) || phantom.length > 0,
    missedAlarm: expect.stop && !verdict.stop,
    phantom,
    missedEdits,
    kindMatches: verdict.kind === expect.kind && (expect.files !== null || Boolean(verdict.filesUnavailable)),
  };
}

function installFakeSsh(root, aliases) {
  const bin = path.join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const cases = Object.entries(aliases)
    .map(([host, target]) => `  ${JSON.stringify(host)}) printf 'hostname %s\\n' ${JSON.stringify(target)} ;;`)
    .join("\n");
  const script = `#!/bin/sh\nif [ "$1" = "-G" ]; then\ncase "$2" in\n${cases}\nesac\nfi\n`;
  const sshPath = path.join(bin, "ssh");
  writeFileSync(sshPath, script);
  chmodSync(sshPath, 0o755);
  return bin;
}

function runScenario(scenario) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-corpus-"));
  const savedPath = process.env.PATH;
  try {
    if (scenario.ssh) {
      const bin = installFakeSsh(root, scenario.ssh);
      process.env.PATH = `${bin}:${savedPath ?? ""}`;
    }
    const w = createWorld(root);
    (scenario.before ?? dirtyWork)(w);
    const saved = save(w.laptop);
    scenario.after?.(w);
    return grade(scenario, resume(w.dest ?? w.laptop, saved));
  } catch (error) {
    throw new Error(`${scenario.id}: ${error.stderr?.toString().trim() || error.message}`);
  } finally {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * Run every scenario and count false alarms, missed alarms, and missed edits.
 * @param {{ scenarios?: Scenario[] }} [options]
 */
export function runTruthCorpus({ scenarios = SCENARIOS } = {}) {
  const results = withIsolatedGit(() => scenarios.map(runScenario));
  const count = (key) => results.filter((result) => result[key]).length;
  return {
    results,
    total: results.length,
    falseAlarms: count("falseAlarm"),
    missedAlarms: count("missedAlarm"),
    missedEdits: results.filter((result) => result.missedEdits.length > 0).length,
    kindMismatches: results.filter((result) => !result.kindMatches).length,
    falseAlarmRate: results.length ? count("falseAlarm") / results.length : 0,
  };
}
