import { type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { handoffProposalValidator } from "./structuredHandoffValidators";
import { normalizeGitHubRepo } from "../../shared/githubRepo";
import { renderHandoffPacket, type HandoffProposalV1 } from "../../shared/structuredHandoff";

/** What storage and the wire validators hold. */
export type StoredProposal = Infer<typeof handoffProposalValidator>;

function isStorable(proposal: HandoffProposalV1): proposal is StoredProposal {
  return !proposal.evidence?.some((item) => item.capturedBy !== "agent" && item.capturedBy !== "hook");
}

/** Narrows a parsed proposal to the stored type, and fails loudly if an unknown capturedBy ever got past the parser. */
export function storable(proposal: HandoffProposalV1): StoredProposal {
  if (!isStorable(proposal)) throw new Error("evidence.capturedBy must be agent or hook");
  return proposal;
}

/** Whether a repository a caller names is the one a human linked to the project. Case-insensitive; a missing side never matches. */
export function sameLinkedRepo(linked: string | undefined, supplied: string | undefined): boolean {
  const expected = linked && normalizeGitHubRepo(linked);
  const actual = supplied && normalizeGitHubRepo(supplied);
  return Boolean(expected && actual && expected.toLowerCase() === actual.toLowerCase());
}

export function targetToolForSource(source: string) {
  const value = source.toLowerCase();
  if (value.includes("claude")) return "Claude" as const;
  if (value.includes("cursor")) return "Cursor" as const;
  return "MCP tool" as const;
}

/**
 * The `handoffs` row a mode `on` project stores for an accepted call (slice 4b): the v1 window of the
 * writer's branch as `proposal`, which is what every v1 reader reads. A v1 save also keeps the
 * snapshot as the writer sent it as `submitted`: the view a writer that does not re-read after saving
 * still holds, which its next save is diffed against (see `chooseShownView` in ledgerEngine.ts).
 */
export function windowRowDoc(input: {
  userId: string;
  projectId: Id<"objects">;
  now: number;
  window: HandoffProposalV1;
  source: string;
  revision: number;
  idempotencyKey: string;
  requestFingerprint: string;
  sealFingerprint?: string;
  submitted?: HandoffProposalV1;
}): Omit<Doc<"handoffs">, "_id" | "_creationTime"> {
  const { window } = input;
  return {
    userId: input.userId,
    projectId: input.projectId,
    generatedAt: input.now,
    targetTool: targetToolForSource(input.source),
    packetContent: renderHandoffPacket(window),
    sourceCaptures: window.sources.map((item) => (item.label ? `${item.label}: ${item.ref}` : item.ref)),
    requestedTask: window.nextAction,
    status: "pending",
    schemaVersion: 1,
    revision: input.revision,
    idempotencyKey: input.idempotencyKey,
    requestFingerprint: input.requestFingerprint,
    ...(input.sealFingerprint ? { sealFingerprint: input.sealFingerprint } : {}),
    sourceAgent: input.source,
    proposal: storable(window),
    ...(input.submitted ? { submitted: storable(input.submitted) } : {}),
  };
}
