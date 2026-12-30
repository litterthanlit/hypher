/**
 * The one yes. An agent suggests a decision, the answer it gets back holds a link, and the link opens
 * the exact words with one button for the signed-in person. The link carries no authority of its own:
 * opening it changes nothing, and an API key cannot press the button.
 */

/** Decisions one link can carry. */
export const APPROVAL_MAX = 10;

const DECISION_ID = /^d-\d{1,9}$/;

export function approvalPath(projectId: string, ids: readonly string[]): string {
  return `/approve/${encodeURIComponent(projectId)}/${ids.slice(0, APPROVAL_MAX).join(",")}`;
}

/** The decisions a link names, in order and once each. Null when any part of it is not a decision ID. */
export function parseApprovalIds(raw: string): string[] | null {
  const ids = [...new Set(raw.split(","))];
  return ids.length <= APPROVAL_MAX && ids.every((id) => DECISION_ID.test(id)) ? ids : null;
}

/** What an agent is told after it records decisions nobody has approved yet. */
export function approvalAsk(origin: string, projectId: string, ids: readonly string[]): string {
  const shown = ids.slice(0, APPROVAL_MAX);
  const names = shown.join(", ");
  return `Approve ${names}? ${new URL(approvalPath(projectId, shown), origin)} shows the exact words with one button. `
    + "Give the user this link once, at the end of your reply, and only for a choice that is theirs to make. "
    + `Never ask them to paste anything, and do not call ${names} approved until they press it.`;
}

type RecordedDecisions = { ok: boolean; matchedProjectId?: string | null; awaitingApproval?: string[]; ask?: string[] };

/** A `record_ops` answer with the approval link added to what to ask the user. The route calls this: only it knows the site's address. */
export function withApprovalAsk<T extends RecordedDecisions>(answer: T, origin: string): T {
  if (!answer.ok || !answer.matchedProjectId || !answer.awaitingApproval?.length) return answer;
  return { ...answer, ask: [...(answer.ask ?? []), approvalAsk(origin, answer.matchedProjectId, answer.awaitingApproval)] };
}
