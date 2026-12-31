/**
 * Whether this session did work nobody has saved. The Stop hook speaks only then.
 *
 * A folder's files also change when someone else's work arrives: a pull, a merge, a branch switch. On December 31, 2026
 * one agent pulled main in a folder where another had just saved, and Hypher told the second one its work was unsaved.
 * So the files alone are not the test. The baseline remembers the files, the commit, and the newest entry of Git's own
 * record of HEAD moves, and a change counts as arrived only when every step since then proves it. Anything not proven
 * counts as this session's work: an extra request is better than a lost reason.
 */
import { branchState } from "./state.mjs";
import { git } from "../vendor/hypher-git.mjs";

/** @typedef {{ tree: string, commit?: string, move?: string | null, reminded?: boolean }} Baseline */

const MAX_MOVES = 200;
const MAX_SESSIONS = 12;

const SWITCHED = /^checkout: moving from /;
const ARRIVED = /^(?:(?:pull|merge)\b.*: (?:Fast-forward|Merge made by )|(?:pull|rebase)\b.*\((?:start|finish)\)|reset: moving to )/;

/** HEAD's moves in this worktree, newest first. Each line names the commit, the time, and what moved it. */
function moves(root) {
  const out = git(root, ["reflog", "show", "-n", String(MAX_MOVES), "--date=raw", "--format=%H%x09%gd%x09%gs", "HEAD"]);
  return out ? out.split("\n") : [];
}

/** The uncommitted edits, as the content each edited path has now. */
function edits(root, commit, tree) {
  const out = git(root, ["diff-tree", "-r", "--no-renames", `${commit}^{tree}`, tree]);
  return out === null ? null : out.split("\n").map((line) => line.replace(/^:\d+ (\d+) [0-9a-f]+ /, "$1 ")).join("\n");
}

/** True when no commit between the two is missing from every remote. A merge commit's own content came from its parents. */
function isOnRemote(root, before, after) {
  return git(root, ["rev-list", "--max-count=1", "--no-merges", after, "--not", before, "--remotes"]) === "";
}

function onlyArrived(root, base, now) {
  if (!base.move || !base.commit) return false;
  const lines = moves(root);
  const since = lines.indexOf(base.move);
  if (since < 1) return false;
  let from = base.commit;
  for (let index = since - 1; index >= 0; index -= 1) {
    const [after, , what = ""] = lines[index].split("\t");
    const before = lines[index + 1].split("\t")[0];
    // The saved files themselves, now committed.
    if (git(root, ["rev-parse", `${after}^{tree}`]) === base.tree) from = after;
    else if (!SWITCHED.test(what) && !(ARRIVED.test(what) && isOnRemote(root, before, after))) return false;
  }
  const kept = edits(root, from, base.tree);
  return kept !== null && kept === edits(root, now.commit, now.tree);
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

/** Give one session its own baseline, so another agent starting in the same folder does not move it. */
export function withSessionBaseline(state, sessionId, base) {
  if (!sessionId) return { ...state, settled: base };
  const { [sessionId]: _old, ...others } = state.sessions ?? {};
  return { ...state, sessions: Object.fromEntries([...Object.entries(others), [sessionId, base]].slice(-MAX_SESSIONS)) };
}

/** A save covers the whole folder, so it settles every session in it. */
export function withSaved(state, base) {
  return { ...state, settled: base, sessions: Object.fromEntries(Object.keys(state.sessions ?? {}).map((id) => [id, base])) };
}

export function hasUnsavedWork(snapshot, base) {
  return snapshot.tree !== base.tree && !onlyArrived(snapshot.root, base, snapshot);
}
