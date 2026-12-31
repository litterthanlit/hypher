import type { QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { describeResults, type OpResult, type RecordOpsCounts } from "../../shared/ledgerApi";
import type { OutcomeRow } from "../../shared/ledgerStore";

export type RecordedAnswer = { results: OpResult[]; counts: RecordOpsCounts; ask: string[]; awaitingApproval?: string[] };

type Owner = { userId: string; projectId: Id<"objects"> };

/**
 * What the writer of a recorded call is told: each op with what became of it, the open questions it
 * touched, and the decisions still waiting for a person. The same words for the call and for its retry,
 * because a writer whose first answer was lost has only the retry to learn that a change was held.
 */
export async function answerFor(
  ctx: Pick<QueryCtx, "db">,
  owner: Owner,
  ops: ReadonlyArray<{ type?: unknown }>,
  outcomes: ReadonlyArray<OutcomeRow>
): Promise<RecordedAnswer> {
  const disputes = new Map<string, { cause: string; claims: Array<{ kind: string; origin: string; reason: string; itemId?: string; text?: string; by?: string }> }>();
  for (const outcome of outcomes) {
    if (outcome.status !== "disputed" || !outcome.subject || disputes.has(outcome.subject)) continue;
    const row = await ctx.db
      .query("ledgerDisputes")
      .withIndex("by_user_project_dispute", (q) => q.eq("userId", owner.userId).eq("projectId", owner.projectId).eq("disputeId", `x:${outcome.subject}`))
      .first();
    if (row) disputes.set(outcome.subject, { cause: row.cause, claims: row.claims });
  }
  const described = describeResults(ops, outcomes, disputes);
  const awaitingApproval: string[] = [];
  for (const { type, id } of described.results) {
    if ((type !== "decision.add" && type !== "decision.supersede") || !id || awaitingApproval.includes(id)) continue;
    const item = await ctx.db
      .query("ledgerItems")
      .withIndex("by_user_project_display", (q) => q.eq("userId", owner.userId).eq("projectId", owner.projectId).eq("displayId", id))
      .first();
    if (item && item.status !== "approved" && item.status !== "retired") awaitingApproval.push(id);
  }
  return { ...described, ...(awaitingApproval.length ? { awaitingApproval } : {}) };
}

/** The answer to a call the log holds under this key, or null when it holds none. */
export async function answerForKey(ctx: Pick<QueryCtx, "db">, owner: Owner, idempotencyKey: string): Promise<RecordedAnswer | null> {
  const rows = await ctx.db
    .query("handoffOps")
    .withIndex("by_user_project_idempotency", (q) => q.eq("userId", owner.userId).eq("projectId", owner.projectId).eq("idempotencyKey", idempotencyKey))
    .collect();
  if (!rows.length) return null;
  rows.sort((a, b) => a.index - b.index);
  return await answerFor(ctx, owner, rows, rows.map((row): OutcomeRow => row.outcome ?? { status: "refused", reason: "no result was recorded for this op" }));
}
