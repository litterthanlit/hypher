/**
 * Whether this session did work nobody has saved. The Stop hook speaks only then.
 *
 * A folder's files also change when someone else's work arrives: a pull, a merge, a branch switch. On December 31, 2026
 * one agent pulled main in a folder where another had just saved, and Hypher told the second one its work was unsaved.
 * So the files alone are not the test. The baseline remembers the files, the commit, and the newest entry of Git's own
 * record of HEAD moves, and a change counts as arrived only when every step since then proves it. Anything not proven
 * counts as this session's work: an extra request is better than a lost reason.
 *
 * Every session in a folder follows that rule, and a save there settles them all, because nothing in the files says who
 * changed them. One thing does: a session that used an edit tool itself has reasons of its own. `edited` keeps the
 * baseline it had then, and a save that is known to be another session's leaves that alone.
 */
import { branchState } from "./state.mjs";
import { git } from "../vendor/hypher-git.mjs";

/** @typedef {{ tree: string, commit?: string, move?: string | null, reminded?: boolean, untaught?: boolean, asked?: { commit: string, move: string | null }, hosted?: Baseline }} Baseline `untaught`: this session's start could not say how to save. `asked`: where HEAD was when Stop last asked. `hosted`: where a hosted save seen here since then left the files. */

const MAX_MOVES = 100;
const MAX_SESSIONS = 12;
/** How many recorded values of the remote branches are looked at. */
const MAX_FETCHES = 500;

const SWITCHED = /^checkout: moving from /;
const TOOK_IN = /^(?:(?:pull|merge)\b.*: (?:Fast-forward|Merge made by )|reset: moving to )/;
const MERGED_CLEANLY = /: Merge made by /;
const RESET = /^reset: moving to /;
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

/**
 * True when this session left a commit of its own on another branch, which a save of the files here says nothing about,
 * and Stop has not asked since. A commit whose copy is on this branch, as after a rebase, is not left behind.
 */
function leftWorkBehind(root, base, now) {
  const from = base.asked ?? base;
  const steps = from.move && from.commit ? stepsSince(root, from) : null;
  if (!steps) return true;
  const left = steps.filter(({ before, what }) => SWITCHED.test(what)
    || (RESET.test(what) && git(root, ["for-each-ref", "--count=1", "--contains", before, "refs/heads"]) !== ""));
  const fetched = left.length > 0 ? fetchedValues(root) : [];
  return left.some(({ before, at }) => {
    const known = fetched.filter((value) => value.at <= at).map((value) => value.commit);
    return git(root, ["rev-list", "--max-count=1", "--right-only", "--cherry-pick", `${now.commit}...${before}`, "--not", from.commit, ...new Set(known)]) !== "";
  });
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

/** @param {{ root: string, tree: string | null, commit: string }} snapshot */
export function baselineAt(snapshot) {
  return { tree: snapshot.tree, commit: snapshot.commit, move: moves(snapshot.root)[0] ?? null };
}

/** This session's baseline, else the folder's, else the branch tree an older Hypher recorded. */
export function baselineFor(state, sessionId, branch) {
  const tree = branchState(state, branch).sealTree;
  return (sessionId && state?.sessions?.[sessionId]) || state?.settled || (tree ? { tree } : null);
}

/** A new baseline does not teach a session how to save; only a new start does, and it says so either way. */
const keepUntaught = (old, base) => (old?.untaught && base.untaught === undefined ? { ...base, untaught: true } : base);

/** Give one session its own baseline, so another agent starting in the same folder does not move it. */
export function withSessionBaseline(state, sessionId, base) {
  if (!sessionId) return { ...state, settled: base };
  const { [sessionId]: old, ...others } = state.sessions ?? {};
  return { ...state, sessions: Object.fromEntries([...Object.entries(others), [sessionId, keepUntaught(old, base)]].slice(-MAX_SESSIONS)) };
}

/** Keep the baseline a session had at its first own edit since its last save. With no baseline, forget that it edited. */
export function withEdited(state, sessionId, base) {
  const { [sessionId]: _old, ...others } = state.edited ?? {};
  return { ...state, edited: Object.fromEntries([...Object.entries(others), ...(base ? [[sessionId, base]] : [])].slice(-MAX_SESSIONS)) };
}

/**
 * A save covers the whole folder, so it settles every session in it, except others that edited files themselves. When
 * Hypher cannot tell which session saved, it may have been any of them, so it settles those too.
 */
export function withSaved(state, base, saver) {
  const saved = { ...state, settled: base, sessions: Object.fromEntries(Object.entries(state.sessions ?? {}).map(([id, old]) => [id, keepUntaught(old, base)])) };
  return saver ? withEdited(saved, saver) : { ...saved, edited: {} };
}

/** A save seen on the server covers the files here. A session keeps its baseline while it has a commit elsewhere. */
export function withSavedElsewhere(state, snapshot) {
  const settled = baselineAt(snapshot);
  const left = (old) => leftWorkBehind(snapshot.root, old, snapshot);
  const settle = (old) => (old && left(old) ? old : keepUntaught(old, settled));
  return {
    ...state,
    settled: settle(state.settled),
    sessions: Object.fromEntries(Object.entries(state.sessions ?? {}).map(([id, old]) => [id, settle(old)])),
    edited: Object.fromEntries(Object.entries(state.edited ?? {}).filter(([, old]) => left(old))),
  };
}

/** A hosted save seen in this session counts like Hypher's own answer that these files are saved, for as long as they stay. */
export function withHostedSave(state, snapshot, saver) {
  const hosted = baselineAt(snapshot);
  const left = (old) => leftWorkBehind(snapshot.root, old, snapshot);
  const cover = (old) => (old && !left(old) ? { ...old, hosted } : old);
  const covered = { ...state, settled: cover(state.settled), sessions: Object.fromEntries(Object.entries(state.sessions ?? {}).map(([id, old]) => [id, cover(old)])) };
  const edited = state.edited?.[saver];
  return edited && left(edited) ? covered : withEdited(covered, saver);
}

/** Whether a save of the files here, made through another door, covers everything this session did. */
export const savedHereCovers = (snapshot, base) => snapshot.tree !== base.tree && !leftWorkBehind(snapshot.root, base, snapshot);

export function hasUnsavedWork(snapshot, base) {
  if (base.hosted && !hasUnsavedWork(snapshot, base.hosted)) return false;
  if (snapshot.tree !== base.tree) return !onlyArrived(snapshot.root, base, snapshot);
  // The same files as before can still hide a commit made on another branch in between.
  return Boolean(base.move) && moves(snapshot.root)[0] !== base.move && !onlyArrived(snapshot.root, base, snapshot);
}
