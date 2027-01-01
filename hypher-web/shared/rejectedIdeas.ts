/**
 * The suggestions the user turned down. An agent that is not told about a no proposes the same idea again, so the
 * note and the full read list them with the reason. Pure TypeScript with no database, network, or Node.
 */
import type { LedgerItem, LedgerState } from "./ledgerFold";

/**
 * What Hypher records when a person retires something without a reason, with `#` for an ID, and whether that turns
 * a suggestion down. The others are about its words or the capture behind it. Any reason that is not here is one
 * the person wrote, or read and confirmed in the browser after `hypher retire --reason`.
 */
const STOCK_REASONS = {
  "The builder said no": true,
  "Rejected by builder in dispute on #": true,
  "Retired by builder": true,
  "Retired by builder to resolve dispute": true,
  "Replaced by #": false,
  "Removed from ledger by builder": false,
  "Updated by builder in Hypher": false,
  "Changed by builder in Hypher": false,
  "Marked stale by builder": false,
  "Excluded from handoffs by builder": false,
  "Archived by builder in Hypher": false,
  "Deleted by builder in Hypher": false,
  "Moved out of project by builder": false,
} as const;

export type StockReason = keyof typeof STOCK_REASONS;

export function stockReason(reason: StockReason, id = ""): string {
  return reason.replace("#", id);
}

/** Two decisions are the same idea when these match, as when the ledger merges an add. */
export const sameWords = (text: string) => text.toLowerCase();

const stock = new Map<string, boolean>(Object.entries(STOCK_REASONS));

export type RejectedIdea = {
  id: string;
  text: string;
  /** Null when the user gave none. */
  reason: string | null;
  /** The revision of the call that turned it down. */
  revision: number;
};

/** The reason the user turned the item down for, null when they gave none, undefined when they did not turn it down. */
function reasonForNo(item: LedgerItem): string | null | undefined {
  // Retiring a decision the user stood behind only ends it, as in "Superseded". A no to that idea would be a false alarm.
  if (item.kind !== "decision" || item.retirement?.origin !== "human" || item.standingSince !== null) return undefined;
  const reason = item.retiredReason ?? "";
  const turnsDown = stock.get(reason.replace(/\b[dc]-\d+$/, "#"));
  if (turnsDown === undefined) return reason || null;
  return turnsDown ? null : undefined;
}

/**
 * Each idea once: those with a reason first, then the newest. An idea is not listed when the user has stood behind
 * the same words since the no, also when they ended that decision or took their approval back. One that only an
 * agent brought back is.
 */
export function rejectedIdeas(state: LedgerState): RejectedIdea[] {
  const backed = new Map<string, number>();
  for (const { kind, text, status, backedAt } of state.items) {
    if (kind !== "decision" || backedAt === null) continue;
    backed.set(sameWords(text), Math.max(backed.get(sameWords(text)) ?? 0, status === "retired" ? backedAt : Infinity));
  }
  const ideas = new Map<string, RejectedIdea>();
  for (const item of state.items) {
    const reason = reasonForNo(item);
    const words = sameWords(item.text);
    if (reason === undefined || !item.retirement || item.retirement.revision < (backed.get(words) ?? 0)) continue;
    ideas.set(words, { id: item.id, text: item.text, reason: reason ?? ideas.get(words)?.reason ?? null, revision: item.retirement.revision });
  }
  return [...ideas.values()].sort((a, b) => Number(b.reason !== null) - Number(a.reason !== null) || b.revision - a.revision);
}
