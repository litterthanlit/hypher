/**
 * Server-side trust check for `capturedBy: "hook"` evidence.
 *
 * Clients calling hosted MCP (`OAuth`, `Session`) can never assert `capturedBy: "hook"` — their
 * evidence is always coerced to `"agent"`. Even CLI API-key callers (`allowHookEvidence: true`)
 * keep `capturedBy: "hook"` ONLY when an identical `(command, exitCode, tree)` was already
 * recorded by the CLI hook path on `handoffCheckpoints` for this `(userId, projectId, branch)`.
 */
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import type { HandoffEvidence } from "../../shared/structuredHandoff";
import type { LedgerRawOp } from "../../shared/ledgerOps";

function evidenceKey(item: { command: string; exitCode: number; tree: string }): string {
  return `${item.command.trim()}\0${item.exitCode}\0${item.tree.trim()}`;
}

async function loadCheckpointHookEvidence(
  ctx: Pick<MutationCtx, "db">,
  userId: string,
  projectId: Id<"objects">,
  branch: string
): Promise<Set<string>> {
  const keys = new Set<string>();
  try {
    const checkpoint = await ctx.db
      .query("handoffCheckpoints")
      .withIndex("by_user_project_branch", (q) =>
        q.eq("userId", userId).eq("projectId", projectId).eq("branch", branch)
      )
      .first();
    for (const item of checkpoint?.evidence ?? []) {
      if (item.capturedBy === "hook") {
        keys.add(evidenceKey(item));
      }
    }
  } catch {
    // Minimal test fakes without a handoffCheckpoints table fail closed (empty verified set).
  }
  return keys;
}

export async function verifyProposalHookEvidence(
  ctx: Pick<MutationCtx, "db">,
  input: {
    userId: string;
    projectId: Id<"objects">;
    branch: string;
    evidence?: HandoffEvidence[];
    allowHookEvidence?: boolean;
  }
): Promise<HandoffEvidence[] | undefined> {
  if (!input.evidence?.length) return input.evidence;
  if (!input.evidence.some((item) => item.capturedBy === "hook")) return input.evidence;
  if (!input.allowHookEvidence) {
    return input.evidence.map((item) =>
      item.capturedBy === "hook" ? { ...item, capturedBy: "agent" as const } : item
    );
  }
  const verified = await loadCheckpointHookEvidence(ctx, input.userId, input.projectId, input.branch);
  return input.evidence.map((item) =>
    item.capturedBy === "hook" && !verified.has(evidenceKey(item))
      ? { ...item, capturedBy: "agent" as const }
      : item
  );
}

export async function verifyLedgerOpsHookEvidence<T extends LedgerRawOp>(
  ctx: Pick<MutationCtx, "db">,
  input: {
    userId: string;
    projectId: Id<"objects">;
    branch: string;
    ops: T[];
    allowHookEvidence?: boolean;
  }
): Promise<T[]> {
  const hasHook = input.ops.some(
    (op) => op.type === "evidence.record" && op.capturedBy === "hook"
  );
  if (!hasHook) return input.ops;
  const verified = input.allowHookEvidence
    ? await loadCheckpointHookEvidence(ctx, input.userId, input.projectId, input.branch)
    : new Set<string>();
  return input.ops.map((op) => {
    if (op.type !== "evidence.record" || op.capturedBy !== "hook") return op;
    const command = typeof op.command === "string" ? op.command : "";
    const exitCode = typeof op.exitCode === "number" ? op.exitCode : -1;
    const tree = typeof op.tree === "string" ? op.tree : "";
    if (!verified.has(evidenceKey({ command, exitCode, tree }))) {
      return { ...op, capturedBy: "agent" };
    }
    return op;
  });
}
