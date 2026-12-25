// The sample note in "Hypher keeps the why": three lines of the hero demo's sample project (acme/checkout, the token-gate branch), so the
// page tells one story. It is an illustration, not a recording, and nothing in it is a number, a metric or a result.

import { compileDemoNote, DEMO_TREE } from "./marketingHeroDemo";

/** The line a visitor captures. */
export const PASTED_LINE = "Don’t widen OAuth.";

export const ILLUSTRATION_NOTE = "Sample data. Not a recording.";

export type NoteLine = { text: string; replaces?: string; why?: string };

export function buildSampleNote(captured: string = PASTED_LINE) {
  const note = compileDemoNote(captured);
  return {
    repository: DEMO_TREE.repository,
    lines: {
      constraint: { text: note.constraints[0] },
      decision: { text: note.decision.now, replaces: note.decision.replaces, why: "If the table leaks, the tokens are useless." },
      next: { text: note.next },
    } satisfies Record<string, NoteLine> as Record<"constraint" | "decision" | "next", NoteLine>,
  };
}

export const SAMPLE_NOTE = buildSampleNote();
