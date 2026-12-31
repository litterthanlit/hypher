import type { Doc, Id } from "../_generated/dataModel";

/** The `source` of a capture sent with an API key, or with a token minted by one: a script or an agent may hold it. */
export const API_CAPTURE_SOURCE = "api-key";

/** Text an agent wrote or may have written. It is context, never a rule or decision of the owner, until they pin it. */
export function mayBeAgentWritten(capture: { source?: string; captureType?: string }): boolean {
  return capture.source === "agent" || capture.source === API_CAPTURE_SOURCE || capture.captureType === "agent_output";
}

/**
 * Whether a capture can stand behind a statement in this project: it is the user's own, not the project
 * row, filed (or confirmed) into this project, not archived, not stale, and not kept out of packets.
 *
 * The one place the rule lives. A v1 save (`validateProposalSources` in structuredHandoffs.ts) refuses a
 * capture source that fails it, and the ledger (`verifyPinnedCaptures` in ledgerEngine.ts, which decides
 * whether a `decision.approve` may apply) does not accept one that fails it. A test holds the two
 * answers together for every way a capture can fail.
 */
export function captureStandsInProject(
  capture: Doc<"objects"> | null | undefined,
  userId: string,
  projectId: Id<"objects"> | string
): capture is Doc<"objects"> {
  return Boolean(
    capture
      && capture.userId === userId
      && capture.kind !== "project"
      && (capture.projectId === String(projectId) || capture.confirmedProjectId === String(projectId))
      && capture.captureStatus !== "archived"
      && !capture.stale
      && !capture.excludeFromPackets
  );
}

/** The capture a person pinned as a decision in the web app (`objects.patchCaptureMetadata`), which stands in this project. */
export function capturePinnedAsDecision(
  capture: Doc<"objects"> | null | undefined,
  userId: string,
  projectId: Id<"objects"> | string
): boolean {
  return captureStandsInProject(capture, userId, projectId) && Boolean(capture.pinnedAsDecision);
}
