import { v } from "convex/values";
import { sha256Hex } from "../../shared/structuredHandoff";

export const consent = "council-stop-v1";
export const progress = {
  phase: v.union(v.literal("racing"), v.literal("restart"), v.literal("waiting"),
    v.literal("blocked"), v.literal("missed"), v.literal("inconclusive")),
  checkAt: v.number(),
};

// A distinct namespace from regular Council UUIDs. No user text or provider data.
export function script(projectId: string, userId: string, expires: number) {
  const requestId = "practice-" + sha256Hex(projectId);
  const approval = sha256Hex(JSON.stringify([consent, requestId, userId, expires]));
  const seats = ["Astra", "Opus", "Neon"].map(name => sha256Hex(approval + name));
  const receipts = ["Project only", "Whole workspace"].map((choice, i) => sha256Hex(seats[i] + choice));
  return { requestId, approval, seats, receipts };
}
