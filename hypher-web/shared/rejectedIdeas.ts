/**
 * The suggestions the user turned down. An agent that is not told about a no proposes the same idea again, so the
 * note and the full read list them with the reason. Pure TypeScript with no database, network, or Node.
 */
import type { LedgerItem, LedgerState } from "./ledgerFold";
import { wordsKey } from "./structuredHandoff";

/**
 * What Hypher records when a person retires something without a reason, with `#` for an ID, and why it went: they
 * said "no" to it, something "newer" took its place, or the "note" behind it changed or left. Any reason that is not
 * here is one the person wrote, or read and confirmed in the browser after `hypher retire --reason`.
 */
const STOCK_REASONS = {
  "The builder said no": "no",
  "Rejected by builder in dispute on #": "no",
  "Retired by builder": "no",
  "Retired by builder to resolve dispute": "no",
  "Replaced by #": "newer",
  "Removed from ledger by builder": "note",
  "Updated by builder in Hypher": "note",
  "Changed by builder in Hypher": "note",
  "Marked stale by builder": "note",
  "Excluded from handoffs by builder": "note",
  "Archived by builder in Hypher": "note",
  "Deleted by builder in Hypher": "note",
  "Moved out of project by builder": "note",
} as const;

export type StockReason = keyof typeof STOCK_REASONS;

export function stockReason(reason: StockReason, id = ""): string {
  return reason.replace("#", id);
}

const stock = new Map<string, "no" | "newer" | "note">(Object.entries(STOCK_REASONS));

/** Retired only because its note changed or left. Nobody said no to the words, so another note can still say them. */
export function wentWithItsNote(item: { status: string; retiredReason?: string | null; supersededBy: string[] }): boolean {
  return item.status === "retired" && !item.supersededBy.length && stock.get(item.retiredReason ?? "") === "note";
}

export type RejectedIdea = {
  id: string;
  text: string;
  /** Null when the user gave none. */
  reason: string | null;
  /** The revision of the call that turned it down. */
  revision: number;
};

/** The user's no to a suggestion. Null when they gave none, and for a decision of their own: retiring that only ends it. */
function noTo({ id, kind, text, retirement, standingSince, retiredReason }: LedgerItem): RejectedIdea | null {
  if (kind !== "decision" || retirement?.origin !== "human" || standingSince !== null) return null;
  const means = stock.get((retiredReason ?? "").replace(/\b[dc]-\d+$/, "#"));
  if (means && means !== "no") return null;
  return { id, text, reason: means ? null : retiredReason || null, revision: retirement.revision };
}

/**
 * Each idea once, by the user's last answer: those with a reason first, then the newest. A no counts only when it came
 * after the last time they stood behind the same words, as a decision or a rule. So an old no is gone for good once
 * they change their mind, also when they end that decision later. An idea that only an agent brought back is listed.
 */
export function rejectedIdeas(state: LedgerState): RejectedIdea[] {
  const stood = new Map<string, number>();
  for (const { text, standingSince, stoodUntil } of state.items) {
    const until = stoodUntil ?? (standingSince === null ? null : Infinity);
    if (until === null) continue;
    const key = wordsKey(text);
    stood.set(key, Math.max(stood.get(key) ?? 0, until));
  }
  const ideas = new Map<string, RejectedIdea>();
  const noes = state.items.map(noTo).filter((no) => no !== null);
  for (const no of noes.sort((a, b) => a.revision - b.revision)) {
    const key = wordsKey(no.text);
    if (no.revision <= (stood.get(key) ?? 0)) continue;
    ideas.set(key, { ...no, reason: no.reason ?? ideas.get(key)?.reason ?? null });
  }
  return [...ideas.values()].sort((a, b) => Number(b.reason !== null) - Number(a.reason !== null) || b.revision - a.revision);
}
