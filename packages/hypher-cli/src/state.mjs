/**
 * Local session state. Per worktree: the revision this session was handed
 * (every save is based on it), the receipt to acknowledge, and the proposal to
 * carry forward. Per worktree and branch: the tree at the last seal and when
 * Hypher last asked for one. Per session: the baseline its unsaved work is measured from (unsaved.mjs).
 */
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, sha256, writeJson } from "./fsutil.mjs";

const worktreeName = (root) => `${sha256(String(root)).slice(0, 20)}.json`;

function worktreeFile(env, root) {
  return path.join(paths(env).stateDir, "worktrees", worktreeName(root));
}

/** Record when Hypher last accepted a seal from this worktree. The Cursor plugin's end hook reads it (hypher-session.mjs). */
export function noteSave(env, root, sealedAt) {
  try {
    writeJson(path.join(paths(env).savesDir, worktreeName(root)), { sealedAt }, { mode: 0o600 });
  } catch {
    // Hypher has the save. Without this record a Cursor chat only gets a second one.
  }
}

/**
 * @typedef {object} WorktreeState
 * @property {string} root
 * @property {string} repository
 * @property {string} projectId
 * @property {number} baseRevision 0 when no handoff existed.
 * @property {any} [proposal] The proposal at baseRevision.
 * @property {string} [receiptId]
 * @property {number} [receiptRevision] The revision the receipt was prepared for.
 * @property {string} [destination]
 * @property {string} [agent]
 * @property {string} [sessionId]
 * @property {number} [resumedAt]
 * @property {import("./unsaved.mjs").Baseline} [settled] The folder at the last save or session start.
 * @property {Record<string, import("./unsaved.mjs").Baseline>} [sessions] The same for each session, newest last.
 * @property {Record<string, { sealTree?: string, askedAt?: number, askedTree?: string, blockedLast?: boolean, unconfirmedProject?: string }>} [branches]
 */

/** @returns {WorktreeState | null} */
export function readWorktreeState(env, root) {
  return root ? readJson(worktreeFile(env, root)) : null;
}

export function writeWorktreeState(env, root, state) {
  writeJson(worktreeFile(env, root), { ...state, root }, { mode: 0o600 });
}

export function updateWorktreeState(env, root, patch) {
  const current = readWorktreeState(env, root) ?? {};
  const next = typeof patch === "function" ? patch(current) : { ...current, ...patch };
  writeWorktreeState(env, root, next);
  return next;
}

export function branchState(state, branch) {
  return state?.branches?.[branch] ?? {};
}

export function withBranchState(state, branch, patch) {
  return { ...state, branches: { ...(state.branches ?? {}), [branch]: { ...branchState(state, branch), ...patch } } };
}
