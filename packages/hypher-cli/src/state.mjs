/**
 * Local session state. Per worktree: the revision this session was handed
 * (every save is based on it), the receipt to acknowledge, and the proposal to
 * carry forward. Per worktree and branch: the tree at the last seal and when
 * Hypher last asked for one.
 */
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, sha256, withFileLock, writeJson } from "./fsutil.mjs";

function worktreeFile(env, root) {
  return path.join(paths(env).stateDir, "worktrees", `${sha256(String(root)).slice(0, 20)}.json`);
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
 * @property {Record<string, { sealTree?: string, askedAt?: number, askedTree?: string, blockedLast?: boolean }>} [branches]
 */

/** @returns {WorktreeState | null} */
export function readWorktreeState(env, root) {
  return root ? readJson(worktreeFile(env, root)) : null;
}

export function writeWorktreeState(env, root, state) {
  writeJson(worktreeFile(env, root), { ...state, root }, { mode: 0o600 });
}

export function updateWorktreeState(env, root, patch) {
  const file = worktreeFile(env, root);
  return withFileLock(file, () => {
    const current = readJson(file) ?? {};
    const next = typeof patch === "function" ? patch(current) : { ...current, ...patch };
    writeJson(file, { ...next, root }, { mode: 0o600 });
    return next;
  });
}

export function branchState(state, branch) {
  return state?.branches?.[branch] ?? {};
}

export function withBranchState(state, branch, patch) {
  return { ...state, branches: { ...(state.branches ?? {}), [branch]: { ...branchState(state, branch), ...patch } } };
}
