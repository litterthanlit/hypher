/**
 * The suggestions the user turned down. An agent that is not told about a no proposes the same idea again, so the
 * note and the full read list them with the reason. Pure TypeScript with no database, network, or Node.
 */
import type { LedgerItem, LedgerState } from "./ledgerFold";
import { wordsKey } from "./structuredHandoff";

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

const stock = new Map<string, boolean>(Object.entries(STOCK_REASONS));

export type RejectedIdea = {
  id: string;
  text: string;
  /** Null when the user gave none. */
  reason: string | null;
  /** The revision of the call that turned it down. */
  revision: number;
};

/** The user's no to an item, or null when they did not turn it down. */
function noTo({ id, kind, text, retirement, standingSince, retiredReason }: LedgerItem): RejectedIdea | null {
  if (kind !== "decision" || retirement?.kind !== "retire" || retirement.origin !== "human") return null;
  // Retiring a decision the user stood behind only ends it, as in "Superseded". A no to that idea would be a false alarm.
  if (standingSince !== null) return null;
  const turnsDown = stock.get((retiredReason ?? "").replace(/\b[dc]-\d+$/, "#"));
  if (turnsDown === false) return null;
  return { id, text, reason: turnsDown ? null : retiredReason || null, revision: retirement.revision };
}

/** The last revision at which the user stood behind an item: null if they never did, infinity while they do. */
function backedUntil({ status, retirement, standingSince, backedAt }: LedgerItem): number | null {
  if (standingSince === null) return backedAt;
  return status === "retired" ? Math.max(standingSince, retirement?.revision ?? 0) : Infinity;
}

/**
 * Each idea once, by the user's last answer: those with a reason first, then the newest. A no counts when it came after
 * the last time they stood behind the same words, as a decision or a rule. So an old no is gone for good once they do,
 * also when they end that or take their approval back. An idea that only an agent brought back is listed.
 */
export function rejectedIdeas(state: LedgerState): RejectedIdea[] {
  const backed = new Map<string, number>();
  for (const item of state.items) {
    const until = backedUntil(item);
    if (until === null) continue;
    const key = wordsKey(item.text);
    backed.set(key, Math.max(backed.get(key) ?? 0, until));
  }
  const ideas = new Map<string, RejectedIdea>();
  const noes = state.items.map(noTo).filter((no) => no !== null);
  for (const no of noes.sort((a, b) => a.revision - b.revision)) {
    const key = wordsKey(no.text);
    if (no.revision < (backed.get(key) ?? 0)) continue;
    ideas.set(key, { ...no, reason: no.reason ?? ideas.get(key)?.reason ?? null });
  }
  return [...ideas.values()].sort((a, b) => Number(b.reason !== null) - Number(a.reason !== null) || b.revision - a.revision);
}
