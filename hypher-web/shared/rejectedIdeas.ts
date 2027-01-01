/**
 * The decisions the user turned down. An agent that is not told about a no proposes the same idea again, so the
 * note and the full read list them with the user's reason. Pure TypeScript with no database, network, or Node.
 */
import { activeItems, type LedgerItem, type LedgerState } from "./ledgerFold";

/**
 * What Hypher records when a person retires something without a reason of their own, with `#` for an ID, and what
 * it says about the idea: `no` turns it down, `ended` takes it out of force, and `moved` is about its words or
 * the capture behind it. Any other reason is the person's.
 */
const STOCK_REASONS = {
  "The builder said no": "no",
  "Rejected by builder in dispute on #": "no",
  "Retired by builder": "ended",
  "Retired by builder to resolve dispute": "ended",
  "Replaced by #": "moved",
  "Removed from ledger by builder": "moved",
  "Updated by builder in Hypher": "moved",
  "Changed by builder in Hypher": "moved",
  "Marked stale by builder": "moved",
  "Excluded from handoffs by builder": "moved",
  "Archived by builder in Hypher": "moved",
  "Deleted by builder in Hypher": "moved",
  "Moved out of project by builder": "moved",
} as const;

export type StockReason = keyof typeof STOCK_REASONS;

export function stockReason(reason: StockReason, id = ""): string {
  return reason.replace("#", id);
}

/** Two decisions are the same idea when these match, as when the ledger merges an add. */
export const sameWords = (text: string) => text.toLowerCase();

const meanings = new Map<string, "no" | "ended" | "moved">(Object.entries(STOCK_REASONS));
const wasInForce = (item: LedgerItem) => item.approvedVia !== null || item.origin === "human";

export type RejectedIdea = {
  id: string;
  text: string;
  /** Null when the user gave none. */
  reason: string | null;
  /** The revision of the call that turned it down. */
  revision: number;
};

/** The user's reason for turning the item down, null when they gave none, undefined when they did not turn it down. */
function reasonForNo(item: LedgerItem): string | null | undefined {
  if (item.kind !== "decision" || item.retirement?.origin !== "human") return undefined;
  const reason = item.retiredReason ?? "";
  const meaning = meanings.get(reason.replace(/\b[dc]-\d+$/, "#"));
  if (!meaning) return reason || null;
  // Retiring an agent's suggestion turns it down. Retiring a rule of their own without a word only ends it.
  return meaning === "no" || (meaning === "ended" && !wasInForce(item)) ? null : undefined;
}

/**
 * Each idea once: those with a reason first, then the newest. An idea the user has put in force again in the same
 * words is not listed. One that only an agent brought back is.
 */
export function rejectedIdeas(state: LedgerState): RejectedIdea[] {
  const inForce = new Set(activeItems(state, "decision").filter(wasInForce).map((item) => sameWords(item.text)));
  const ideas = new Map<string, RejectedIdea>();
  for (const item of state.items) {
    const reason = reasonForNo(item);
    const words = sameWords(item.text);
    if (reason === undefined || !item.retirement || inForce.has(words)) continue;
    ideas.set(words, { id: item.id, text: item.text, reason: reason ?? ideas.get(words)?.reason ?? null, revision: item.retirement.revision });
  }
  return [...ideas.values()].sort((a, b) => Number(b.reason !== null) - Number(a.reason !== null) || b.revision - a.revision);
}
