/**
 * The one yes. An agent suggests a decision, the answer it gets back holds a link, and the link opens
 * the exact words with one button for the signed-in person. The link carries no authority of its own:
 * opening it changes nothing, and an API key cannot press the button.
 */

/** Decisions one link can carry. */
export const APPROVAL_MAX = 10;

const DECISION_ID = /^d-\d{1,9}$/;

export function approvalPath(projectId: string, ids: readonly string[]): string {
  return `/approve/${encodeURIComponent(projectId)}/${ids.join(",")}`;
}

/** The decisions a link names, in order and once each. Null when any part of it is not a decision ID. */
export function parseApprovalIds(raw: string): string[] | null {
  const ids = [...new Set(raw.split(","))];
  return ids.length <= APPROVAL_MAX && ids.every((id) => DECISION_ID.test(id)) ? ids : null;
}

/** What an agent is told after it records decisions nobody has approved yet. */
export function approvalAsk(origin: string, projectId: string, ids: readonly string[]): string {
  const names = ids.join(", ");
  return `Approve ${names}? ${new URL(approvalPath(projectId, ids), origin)} shows the exact words with one button. `
    + "Most decisions need no yes: they are saved, and other agents see them. Give the user this link only when the choice is theirs to make, such as what to build, "
    + "what it costs, or a promise to someone, and then once, at the end of your reply. For a choice about how to build it, say nothing. "
    + `Never ask them to paste anything, and do not call ${names} approved until they press it.`;
}

type RecordedDecisions = { ok: boolean; matchedProjectId?: string | null; awaitingApproval?: string[]; ask?: string[] };

/** A save's answer with the approval link, one per ten decisions, added to what to ask the user. The route calls this: only it knows the site's address. */
export function withApprovalAsk<T extends RecordedDecisions>(answer: T, origin: string): T & Pick<RecordedDecisions, "ask"> {
  if (!answer.ok || !answer.matchedProjectId || !answer.awaitingApproval?.length) return answer;
  const { matchedProjectId, awaitingApproval } = answer;
  const links: string[] = [];
  for (let at = 0; at < awaitingApproval.length; at += APPROVAL_MAX) {
    links.push(approvalAsk(origin, matchedProjectId, awaitingApproval.slice(at, at + APPROVAL_MAX)));
  }
  return { ...answer, ask: [...(answer.ask ?? []), ...links] };
}
