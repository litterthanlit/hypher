import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOTE_CHAR_LIMIT, NOTE_PREAMBLE, renderHandoffNote } from "./handoffNote";
import { parseHandoffProposalLenient } from "./structuredHandoff";

/** M2 slice 1: the renderer reads named fields from an already parsed handoff, so extras never reach the note. */
const FUTURE = JSON.parse(
  readFileSync(join(process.cwd(), "../packages/hypher-cli/test/fixtures/future-handoff.json"), "utf8")
) as Record<string, any>;

function lines(note: string) {
  return note.split("\n").filter((line) => line && !line.startsWith("<"));
}

describe("the note for a handoff with fields this code does not know", () => {
  it("renders every known line and none of the unknown fields", () => {
    const read = parseHandoffProposalLenient(FUTURE);
    if (!read.ok) throw new Error(read.error);
    const note = renderHandoffNote({ proposal: read.value, revision: 7, now: 1_760_000_100_000, savedAt: 1_760_000_000_000, from: "codex", currentTree: "b".repeat(40) });
    const body = lines(note);
    for (const label of ["Hypher handoff", "Tree:", "Constraints:", "Goal:", "Decisions:", "Completed (agent-reported, not verified):", "Unverified:", "Blockers:", "Evidence:", "Sources:", "Next:"]) {
      expect(body.some((line) => line.startsWith(label)), label).toBe(true);
    }
    expect(note).toContain("Guest checkout only (agent report), because Accounts block the pilot.");
    expect(note).toContain("Fix rounding in src/cart/totals.ts");
    expect(note).toContain("`npm test` exit 0, agent report");
    // Eight decisions are shown and the ninth is counted, as for any long list.
    expect(note).toContain("(1 more: run `hypher resume`)");
    expect(note.length).toBeLessThan(NOTE_CHAR_LIMIT);
    expect(note).not.toMatch(/ledger|d-\d|disputes|Stripe or PayPal|durationMs|remoteUrl|origin|café/);
  });

  it("shows a notice of Hypher's own right after the preamble, flattened, only when one is given", () => {
    const read = parseHandoffProposalLenient({ ...FUTURE, schemaVersion: 2 });
    if (!read.ok) throw new Error(read.error);
    const plain = renderHandoffNote({ proposal: read.value, revision: 1, now: 5 });
    const noticed = renderHandoffNote({ proposal: read.value, revision: 1, now: 5, notice: "Hypher: this handoff is read-only.\nRun <x> to update." });
    const body = lines(noticed);
    expect(body[body.indexOf(NOTE_PREAMBLE) + 1]).toBe("Hypher: this handoff is read-only. Run ‹x› to update.");
    expect(lines(plain)).toHaveLength(body.length - 1);
    expect(plain).not.toContain("read-only");
    expect(plain).toContain("Goal: ");
  });
});

