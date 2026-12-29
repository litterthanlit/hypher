// Fixed offline route. There is deliberately no field for credentials, a live
// provider, project history, extra recipients or an account to charge.
import { v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { findSecret } from "../../shared/secretScan";
import { sha256Hex } from "../../shared/structuredHandoff";
import { propose, challenge, sharing, namesParticipant } from "../../shared/councilPolicy.mjs";

export const consentVersion = "council-discussion-v1";
export const briefShape = v.object({ question: v.string(), context: v.string(), options: v.array(v.string()) });
const participant = { agent: v.string(), provider: v.literal("scripted"), model: v.literal("fixture-v1") };
export const endpointShape = v.object({ agent: v.string(), provider: v.string(), model: v.string(), session: v.string() });
export type Endpoint = Infer<typeof endpointShape>;

export const previewShape = v.object({
  projectId: v.id("objects"), requestId: v.string(), version: v.string(), expires: v.number(),
  brief: briefShape, participants: v.array(v.object(participant)), tasks: v.array(v.string()),
  mode: v.literal("offline simulation"), scope: v.string(), sharing: v.string(),
  turns: v.literal(6), reports: v.literal(1), minutes: v.literal(15),
  payer: v.literal("none"), costLimitMicros: v.literal(0), paidOverage: v.literal(false),
  retention: v.string(), stop: v.string(),
});

const recipients = ["Astra", "Opus", "Neon"].map(agent => ({
  agent, provider: "scripted" as const, model: "fixture-v1" as const,
}));

// These labels identify fresh, isolated fixtures only. They are never credentials.
export function endpoints(requestId: string): Endpoint[] {
  return recipients.map((p, i) => ({ ...p, session: `sim-${requestId}-${i}` }));
}

const fingerprint = (...values: unknown[]) => sha256Hex(JSON.stringify(values));

export function makePreview(userId: string, projectId: Id<"objects">, requestId: string,
  expires: number, input: Infer<typeof briefShape>): Infer<typeof previewShape> | null {
  const participants = endpoints(requestId);
  const line = (s: string, limit: number) => s.length > 0 && s.length <= limit && s.trim() === s &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(s) && !findSecret(s) && !namesParticipant(s, participants);
  const { question, context, options } = input;
  if (!line(question, 240) || !line(context, 500) || options.length !== 3 ||
      !options.every(s => line(s, 48)) || new Set(options.map(s => s.toLowerCase())).size !== 3) return null;

  // Reconstruct in a fixed order. Preserve the wording and order of choices.
  const card = {
    projectId, requestId, expires, brief: { question, context, options }, participants: recipients,
    mode: "offline simulation" as const, tasks: [propose, challenge], sharing,
    scope: "Two rounds in three fresh simulations. Discussion only. No project history, tools, edits or saved decisions.",
    turns: 6 as const, reports: 1 as const, minutes: 15 as const,
    payer: "none" as const, costLimitMicros: 0 as const, paidOverage: false as const,
    retention: "Text stays in the rehearsal. A pending fingerprint lasts until replaced, discarded, approved or the project is deleted. Control records stay until project deletion. No provider is contacted.",
    stop: "Stop blocks new turns. A request past its last check may still go out. No simulated request costs money.",
  };
  return { ...card, version: fingerprint(consentVersion, userId, card, participants) };
}

export function seatFor(version: string, endpoint: Endpoint) {
  const { agent, session, provider, model } = endpoint;
  return fingerprint("seat", version, agent, session, provider, model);
}

type GrantCard = Pick<Infer<typeof previewShape>, "requestId" | "projectId" | "expires" | "version">;

export function approvalFor(userId: string, card: GrantCard, seats: string[]) {
  return fingerprint("approval", userId, card.projectId, card.requestId, card.version, seats, card.expires);
}

export function grantFor(userId: string, card: GrantCard) {
  const { requestId, projectId, expires, version } = card;
  const seats = endpoints(requestId).map(p => seatFor(version, p));
  return { projectId, requestId, seats, expires, approval: approvalFor(userId, card, seats) };
}
