import { linkFor } from "./config.mjs";
import { localSession } from "./localSession.mjs";
import { takeSnapshot } from "./snapshot.mjs";
import { branchState, readWorktreeState, updateWorktreeState, withBranchState } from "./state.mjs";
import { confirmedBaseline, continuousHistory, withSessionBaseline } from "./unsaved.mjs";

// A hosted MCP save bypasses the local bridge. Only a successful handoff in
// this conversation can settle its exact snapshot. Never retain the tool payload.
export function hostedSave(env, cwd, name, args, response) {
  if (!["seal", "post_agent_event", "record_ops"].includes(name) || !localSession(env)?.[1]) return;
  const result = response?.structuredContent ?? response?.structured_content;
  if (response?.isError || result?.ok !== true || result.replay || !Number.isSafeInteger(result.revision)) return;
  // post_agent_event can return a replay code without a separate replay flag.
  if (result.code === "already-saved" || result.code === "already-recorded") return;
  // Hosted seal plans its own ledger ops. A raw batch must match a seal the
  // caller sent at that index. A check or a refused seal never counts.
  const applied = Array.isArray(result.results) && result.results.some(op =>
    op?.type === "seal" && op.status === "applied" &&
    (name === "seal" || (Array.isArray(args?.ops) && args.ops[op.index]?.type === "seal")));
  if (name === "record_ops" && !applied) return;
  if (name === "seal" && result.code !== "saved" && !(result.code === "recorded" && applied)) return;
  const repo = name === "seal" ? args?.currentRepo ?? args?.repo
    : name === "record_ops" ? args?.repo : args?.proposal?.repo;
  if (!repo) return;
  const snapshot = takeSnapshot(cwd);
  if (!snapshot?.repository || !snapshot.tree || repo.branch !== snapshot.branch || repo.commit !== snapshot.commit ||
      (repo.repository && String(repo.repository).toLowerCase() !== snapshot.repository.toLowerCase())) return;
  if (repo.dirtyFingerprint ? repo.dirtyFingerprint !== `tree:${snapshot.tree}` : repo.dirty !== false || snapshot.dirty) return;
  const state = readWorktreeState(env, snapshot.root);
  if (!state?.projectId || result.matchedProjectId !== state.projectId ||
      (args.projectId && args.projectId !== state.projectId) || state.projectId !== linkFor(snapshot.repository, env)?.projectId ||
      (result.branch && result.branch !== snapshot.branch) || !continuousHistory(snapshot, state.settled)) return;
  const branch = branchState(state, snapshot.branch);
  if (!(result.revision > state.baseRevision) || result.revision <= (branch.hostedRevision ?? 0)) return;
  const settled = confirmedBaseline(env, snapshot, state);
  updateWorktreeState(env, snapshot.root, current => withBranchState(
    withSessionBaseline(current, settled), snapshot.branch, { hostedRevision: result.revision, sealTree: snapshot.tree, blockedLast: false, askedTree: undefined },
  ));
}
