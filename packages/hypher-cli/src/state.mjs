/**
 * One state file per local checkout and session. A save is based on the
 * revision that reader saw, even when another session read or saved later.
 * One more per checkout holds what its sessions share: how far the files are saved (unsaved.mjs).
 */
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, sha256, writeJson } from "./fsutil.mjs";
import { localKey, localSession } from "./localSession.mjs";

const worktreeName = (env, root) => `${localKey(env, root)}.json`;

function worktreeFile(env, root) {
  return path.join(paths(env).stateDir, "worktrees", worktreeName(env, root));
}

/** Record when Hypher last accepted a seal from this worktree. The Cursor plugin's end hook reads it (hypher-session.mjs). */
export function noteSave(env, root, sealedAt, cursorResult) {
  try {
    // When the bridge lacks a chat ID, the plugin can match the exact accepted
    // tool result in this chat. The file contains just the time, never the text.
    const file = cursorResult
      ? sha256(JSON.stringify([root, "cursor-result", cursorResult])).slice(0, 20) + ".json"
      : worktreeName(env, root);
    writeJson(path.join(paths(env).savesDir, file), { sealedAt }, { mode: 0o600 });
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
 * @property {Record<string, BranchState & { unconfirmedProject?: string, hostedRevision?: number }>} [branches] The requests made to this session.
 */

/** @typedef {{ sealTree?: string, askedAt?: number, askedTree?: string, blockedLast?: boolean }} BranchState */

/**
 * @typedef {object} CheckoutState
 * @property {import("./unsaved.mjs").Baseline} [settled] The folder at the last save or session start.
 * @property {Record<string, import("./unsaved.mjs").Baseline>} [sessions] The same for each session, newest last.
 * @property {Record<string, import("./unsaved.mjs").Baseline>} [edited] The same for each session that edited files itself and has not saved since.
 * @property {Record<string, BranchState>} [branches] The requests made by the rule that every session in the folder shares.
 */

/** @returns {WorktreeState | null} */
export function readWorktreeState(env, root) {
  const state = root ? readJson(worktreeFile(env, root)) : null;
  // Older releases kept several sessions in the manual shell's file. Its last reader is ambiguous.
  if (!localSession(env) && (state?.sessionId || Object.keys(state?.sessions ?? {}).length)) return null;
  return state;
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

const checkoutFile = (env, root) => path.join(paths(env).stateDir, "checkouts", `${sha256(String(root)).slice(0, 20)}.json`);

/** @returns {CheckoutState | null} */
export function readCheckoutState(env, root) {
  return readJson(checkoutFile(env, root));
}

export function updateCheckoutState(env, root, patch) {
  writeJson(checkoutFile(env, root), patch(readCheckoutState(env, root) ?? {}), { mode: 0o600 });
}

export function branchState(state, branch) {
  return state?.branches?.[branch] ?? {};
}

export function withBranchState(state, branch, patch) {
  return { ...state, branches: { ...(state.branches ?? {}), [branch]: { ...branchState(state, branch), ...patch } } };
}
