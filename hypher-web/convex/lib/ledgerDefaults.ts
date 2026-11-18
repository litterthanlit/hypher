import type { Id } from "../_generated/dataModel";
import { LEDGER_FOLD_VERSION } from "../../shared/ledgerFold";
import type { LedgerMode } from "../../shared/ledgerStore";

/**
 * Whether a project's first save starts it on the decision ledger. The owner turns this on for the
 * whole deployment with the Convex environment variable HYPHER_NEW_PROJECT_LEDGER_MODE=on, and off
 * again by clearing it. Unset, or any other value, every project starts as it always did: no row, mode off.
 */
export function newProjectsStartOnLedger(): boolean {
  return process.env.HYPHER_NEW_PROJECT_LEDGER_MODE === "on";
}

/** A project's ledger row before anything has been folded into it. */
export function emptyLedgerRow(input: { userId: string; projectId: Id<"objects">; mode: LedgerMode; now: number }) {
  return {
    userId: input.userId,
    projectId: input.projectId,
    mode: input.mode,
    revision: 0,
    opSeq: 0,
    counters: { d: 1, c: 1, t: 1, b: 1 },
    foldVersion: LEDGER_FOLD_VERSION,
    updatedAt: input.now,
  };
}
