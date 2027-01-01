/**
 * Whether this session did work it has not saved. The Stop hook speaks only then.
 *
 * A folder's files also change when someone else's work arrives: a pull, a merge, a branch switch. On December 31, 2026
 * one agent pulled main in a folder where another had just saved, and Hypher told the second one its work was unsaved.
 * So the files alone are not the test. The baseline remembers the files, the commit, and the newest entry of Git's own
 * record of HEAD moves, and a change counts as arrived only when every step since then proves it. Anything not proven
 * counts as this session's work: an extra request is better than a lost reason.
 */
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, sha256, writeJson } from "./fsutil.mjs";
import { localKey, localSession } from "./localSession.mjs";
import { branchState } from "./state.mjs";
import { git } from "../vendor/hypher-git.mjs";

/** @typedef {{ tree: string, commit?: string, move?: string | null, reminded?: boolean, untaught?: boolean, sinceClear?: Baseline, at?: number, branch?: string, possibleEdit?: boolean }} Baseline `untaught`: this session's start could not say how to save. */

const MAX_MOVES = 100;
/** How many recorded values of the remote branches are looked at. */
const MAX_FETCHES = 500;

const SWITCHED = /^checkout: moving from /;
const TOOK_IN = /^(?:(?:pull|merge)\b.*: (?:Fast-forward|Merge made by )|reset: moving to )/;
const MERGED_CLEANLY = /: Merge made by /;
const REBASE = /^(?:pull|rebase)\b.*\((start|finish)\)/;

/** HEAD's moves in this worktree, newest first. Each line names the commit, the time, and what moved it. */
function moves(root) {
  const out = git(root, ["reflog", "show", "-n", String(MAX_MOVES), "--date=raw", "--format=%H%x09%gd%x09%gs", "HEAD"]);
  return out ? out.split("\n") : [];
}

const secondsOf = (selector) => Number(/@\{(\d+)/.exec(selector)?.[1] ?? 0);

/** What moved HEAD since `base`, oldest first. A rebase is one step. Null when the record does not reach that far back. */
function stepsSince(root, base) {
  const lines = moves(root);
  const since = lines.indexOf(base.move);
  if (since < 0) return null;
  const steps = [];
  let before = base.commit;
  let rebasedFrom = null;
  for (const line of lines.slice(0, since).reverse()) {
    const [after, selector, what = ""] = line.split("\t");
    const rebase = REBASE.exec(what)?.[1];
    if (rebase === "start") rebasedFrom = before;
    if (rebasedFrom === null || rebase === "finish") {
      steps.push({ before: rebasedFrom ?? before, after, what, at: secondsOf(selector), rebased: rebasedFrom !== null });
      rebasedFrom = null;
    }
    before = after;
  }
  return rebasedFrom === null ? steps : null;
}

/** Every commit a remote branch pointed to because it was fetched, and when. A push from this computer does not count. */
function fetchedValues(root) {
  const log = git(root, ["log", "-g", "--remotes", "-n", String(MAX_FETCHES), "--date=raw", "--format=%H%x09%gD%x09%gs"]) ?? "";
  const refs = git(root, ["for-each-ref", "--format=%(objectname)%09%(refname)", "refs/remotes"]) ?? "";
  const recorded = log.split("\n").filter(Boolean).map((line) => line.split("\t"));
  const withRecord = new Set(recorded.map(([, selector]) => selector.split("@{")[0]));
  return [
    ...recorded.filter(([, , what]) => what !== "update by push").map(([commit, selector]) => ({ commit, at: secondsOf(selector) })),
    // A branch that came with the clone has no record of its own until it moves.
    ...refs.split("\n").filter(Boolean).map((line) => line.split("\t")).filter(([, ref]) => !withRecord.has(ref)).map(([commit]) => ({ commit, at: 0 })),
  ];
}

/**
 * True when every commit that differs between the two sides had already been fetched when the step happened. An agent's
 * own commits reach the remote by its own push, so being on the remote now proves nothing. A rebase copies commits, so
 * there the copies of a patch cancel out. A merge commit can hold a conflict someone resolved here, so one that came in
 * must have been fetched too, unless this step made it: Git makes one itself only when there was no conflict.
 */
function wasFetched(root, { before, after, at, rebased, what }, fetched) {
  const known = [...new Set(fetched.filter((value) => value.at <= at).map((value) => value.commit))];
  const unknown = (...options) => git(root, ["rev-list", "--max-count=2", ...options, ...(rebased ? ["--cherry-pick"] : []), `${before}...${after}`, "--not", ...known]);
  const cameIn = unknown("--right-only");
  return unknown("--left-only", "--no-merges") === "" && (cameIn === "" || (cameIn === after && MERGED_CLEANLY.test(what)));
}

/** The paths whose content differs between two trees or commits. */
function changed(root, from, to) {
  const out = git(root, ["diff-tree", "-r", "-z", "--no-renames", "--name-only", from, to]);
  return out === null ? null : new Set(out.split("\0").filter(Boolean));
}

/**
 * True when every step since the baseline either took in fetched commits or only committed what the baseline already
 * holds, and nothing else is left in the files.
 */
function onlyArrived(root, base, now) {
  if (!base.move || !base.commit) return false;
  const steps = stepsSince(root, base);
  const unlikeBase = changed(root, base.tree, now.tree);
  if (!steps || !unlikeBase) return false;
  const fetched = steps.length > 0 ? fetchedValues(root) : [];
  const arrived = new Set();
  const committed = new Set();
  for (const step of steps) {
    if (SWITCHED.test(step.what) || step.before === step.after) continue;
    const paths = changed(root, step.before, step.after);
    if (!paths) return false;
    if ((step.rebased || TOOK_IN.test(step.what)) && wasFetched(root, step, fetched)) {
      for (const name of paths) arrived.add(name);
      continue;
    }
    if (step.rebased) return false;
    const unlikeThen = changed(root, base.tree, step.after);
    const kept = git(root, ["merge-base", "--is-ancestor", step.after, now.commit]) !== null;
    if (!unlikeThen) return false;
    for (const name of paths) {
      if (arrived.has(name)) return false;
      if (!unlikeThen.has(name)) committed.add(name);
      else if (!kept || unlikeBase.has(name)) return false;
    }
  }
  const uncommitted = changed(root, now.commit, now.tree);
  const wasUncommitted = changed(root, base.commit, base.tree);
  if (!uncommitted || !wasUncommitted) return false;
  return [...uncommitted].every((name) => !unlikeBase.has(name) && !arrived.has(name))
    && [...wasUncommitted].every((name) => !unlikeBase.has(name) || committed.has(name) || arrived.has(name));
}

/** @param {{ root: string, tree: string | null, commit: string, branch: string }} snapshot */
export function baselineAt(snapshot) {
  return { tree: snapshot.tree, commit: snapshot.commit, branch: snapshot.branch, at: Date.now(), move: moves(snapshot.root)[0] ?? null };
}

/** The baseline in this session's file, with the older branch-only format as a fallback. */
export function baselineFor(state, branch) {
  const tree = branchState(state, branch).sealTree;
  return state?.settled || (tree ? { tree } : null);
}

/** Only a start teaches the agent how to save. */
export function withSessionBaseline(state, base) {
  const settled = state.settled?.untaught && base.untaught === undefined ? { ...base, untaught: true } : base;
  return { ...state, settled };
}

export function hasUnsavedWork(snapshot, base) {
  // A carried reminder can add work but never hide a change since this ID started.
  if (base.sinceClear && hasUnsavedWork(snapshot, base.sinceClear)) return true;
  if (snapshot.tree !== base.tree) return !onlyArrived(snapshot.root, base, snapshot);
  // The same files as before can still hide a commit made on another branch in between.
  return Boolean(base.move) && moves(snapshot.root)[0] !== base.move && !onlyArrived(snapshot.root, base, snapshot);
}

// Bound the history per checkout, project and branch. A missing link leaves the reminder in place.
const MAX_SAVES = 64;
const MAX_DRAFTS = 16;
const transitionFile = (env, snapshot, projectId) => path.join(paths(env).sessionsDir,
  sha256(JSON.stringify([snapshot.root, projectId, snapshot.branch])) + ".json");
const position = ({ tree, commit, move }) => sha256(JSON.stringify([tree, commit, move]));
const isCommit = (what) => /^commit(?: \(initial\))?: /.test(what);
const recent = (items, limit) => Array.isArray(items) ? items.slice(-limit) : [];

// A save on this branch cannot speak for work left behind by a switch or reset.
export function continuousHistory(snapshot, base) {
  if (!base?.move || base.sinceClear || base.branch !== snapshot.branch) return false;
  const steps = stepsSince(snapshot.root, base);
  return steps?.every(({ what }) => isCommit(what)) ?? false;
}

// A second edit inside the throttle window has no fresh snapshot. Pair it
// with its own next save only if no other editor has intervened.
export function noteEditor(env, root, state, snapshot) {
  const base = state.settled;
  if (!base?.branch || !state.projectId) return;
  const file = transitionFile(env, { root, branch: base.branch }, state.projectId);
  const previous = readJson(file);
  const editing = localKey(env, root);
  const sameWriter = previous?.editing === editing && previous.at >= base.at;
  const drafts = sameWriter && Array.isArray(previous.drafts) ? previous.drafts : [];
  // A reader may start on a draft before this writer edits again. A throttled
  // edit has no snapshot, so keep the earlier observations without adding one.
  const at = Date.now();
  if (snapshot) drafts.push({ position: position(baselineAt(snapshot)), at });
  writeJson(file, {
    editing, tree: snapshot?.tree ?? null, at,
    drafts: recent(drafts, MAX_DRAFTS), saves: recent(previous?.saves, MAX_SAVES),
  }, { mode: 0o600 });
}

export function confirmedBaseline(env, snapshot, state) {
  const end = baselineAt(snapshot);
  const base = state.settled;
  if (!localSession(env)?.[1] || !base?.possibleEdit || !continuousHistory(snapshot, base)) return end;
  const file = transitionFile(env, snapshot, state.projectId);
  const edit = readJson(file);
  const writer = localKey(env, snapshot.root);
  if (edit?.editing === writer && edit.at >= base.at && (edit.tree === null || edit.tree === end.tree)) {
    try {
      const saves = recent(edit.saves, MAX_SAVES - 1);
      saves.push({ writer, from: position(base), fromTree: base.tree, to: position(end), at: end.at, drafts: edit.drafts });
      writeJson(file, { saves }, { mode: 0o600 });
    } catch {
      // The save succeeded. A missing marker can only leave an extra reminder.
    }
  }
  return end;
}

// A commit can follow the last save or sit between two saves. Recover both
// positions from the same tree and Git's HEAD history. Each intervening
// commit must contain only saved content, even if a later commit undoes it.
function sameOrCommitted(root, log, saved, needed, tree) {
  if (!saved || !needed || !tree) return false;
  if (saved === needed) return true;
  const positions = log.map(move => position({ tree, commit: move.split("\t")[0], move }));
  const older = positions.indexOf(saved);
  const newer = positions.indexOf(needed);
  if (newer < 0 || older <= newer) return false;
  // The reflog is newest first. A switch, reset or missing entry breaks the chain.
  for (let i = newer; i < older; i++) {
    const [after, , what] = log[i].split("\t");
    if (!isCommit(what)) return false;
    const before = log[i + 1].split("\t")[0];
    const touched = changed(root, before, after);
    const different = changed(root, after, tree);
    if (!touched || !different || [...touched].some(name => different.has(name))) return false;
  }
  return true;
}

export function savedByPeer(env, snapshot, state) {
  const base = state.settled;
  const branch = branchState(state, snapshot.branch);
  if (!localSession(env)?.[1] || !base?.at || base.possibleEdit || base.reminded || base.sinceClear ||
      branch.askedTree || branch.unconfirmedProject || base.branch !== snapshot.branch) return false;
  const history = readJson(transitionFile(env, snapshot, state.projectId));
  const saves = recent(history?.saves, MAX_SAVES);
  if (history?.editing || !saves.length) return false;
  const log = moves(snapshot.root);
  if (!log[0]?.startsWith(`${snapshot.commit}\t`)) return false;
  const reader = localKey(env, snapshot.root);
  const start = position(base);
  // Walk backwards without skipping gaps or borrowing another session's
  // receipt. A reader can also start on an observed draft of the first save.
  let needed = position({ ...snapshot, move: log[0] });
  let tree = snapshot.tree;
  for (const save of saves.reverse()) {
    if (!Number.isFinite(save?.at) || save.at < base.at || typeof save.writer !== "string" || save.writer === reader) return false;
    if (!sameOrCommitted(snapshot.root, log, save.to, needed, tree)) return false;
    if (save.from === start) return true;
    if (recent(save.drafts, MAX_DRAFTS).some(draft => draft?.at <= base.at && draft.position === start)) return true;
    needed = save.from;
    tree = save.fromTree;
  }
  return false;
}
