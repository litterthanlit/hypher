import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describeCheckpoint, describeVerdict, formatClockUtc, NOTE_CHAR_LIMIT, NOTE_PREAMBLE, renderHandoffNote, renderNoHandoffNote } from "./handoffNote";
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

/** M2 slice 6: what a cut list says to do, an uncut note for `hypher resume --full`, and shorter file lists for the ledger note. */
describe("the 'N more' hint, the uncut note, and the file lists", () => {
  const read = parseHandoffProposalLenient(FUTURE);
  if (!read.ok) throw new Error(read.error);
  const input = { proposal: read.value, revision: 7, now: 1_760_000_100_000, savedAt: 1_760_000_000_000, from: "codex", currentTree: "b".repeat(40) };

  it("says `hypher resume` by default, which is what the server's text has always said, and whatever the caller gives", () => {
    expect(renderHandoffNote(input)).toContain("(1 more: run `hypher resume`)");
    expect(renderHandoffNote({ ...input, moreHint: "run `hypher resume --full`" })).toContain("(1 more: run `hypher resume --full`)");
    expect(renderHandoffNote({ ...input, moreHint: "run `hypher resume --full`" })).not.toContain("(1 more: run `hypher resume`)");
    // The same note otherwise: only that suffix differs.
    expect(renderHandoffNote({ ...input, moreHint: "run `hypher resume --full`" }).split("run `hypher resume --full`").join("run `hypher resume`")).toBe(renderHandoffNote(input));
    // It is one line of text, not markup.
    expect(renderHandoffNote({ ...input, moreHint: "run <b>x</b>\nnow" })).toContain("(1 more: run ‹b›x‹/b› now)");
  });

  it("prints every item with `full`, with no 'more' suffix and no budget", () => {
    const many = (word: string, count: number) => Array.from({ length: count }, (_, index) => `${word} ${index + 1}`);
    const proposal = { ...read.value, constraints: many("Constraint", 12), completed: many("Done", 30) };
    const cut = renderHandoffNote({ ...input, proposal });
    expect(cut).toContain("(4 more: run `hypher resume`)");
    expect(cut).not.toContain("Constraint 12");
    const full = renderHandoffNote({ ...input, proposal, full: true });
    expect(full).toContain("Constraint 12.");
    expect(full).toContain("Done 30.");
    expect(full).not.toContain("more: run");
    expect(lines(full).find((line) => line.startsWith("Decisions:"))).toContain("No coupon stacking in v1");
    expect(lines(full).find((line) => line.startsWith("Decisions:"))).not.toContain("more");
  });

  it("lists at most the number of changed files it is asked to before 'and N more', and 20 when it is not asked", () => {
    const files = Array.from({ length: 30 }, (_, index) => `src/file-${index}.ts`);
    const verdict = { kind: "edited-since", stop: false, files } as const;
    expect(describeVerdict(verdict)).toContain("src/file-19.ts, and 10 more");
    expect(describeVerdict(verdict)).not.toContain("src/file-20.ts");
    expect(describeVerdict(verdict, 3)).toBe("Tree: matches the handoff except files edited since: src/file-0.ts, src/file-1.ts, src/file-2.ts, and 27 more.");
    expect(describeVerdict({ kind: "ahead", stop: false, ahead: 1, files }, 2)).toBe("Tree: ahead of the handoff by 1 commit; files changed since: src/file-0.ts, src/file-1.ts, and 28 more.");
    const checkpoint = { capturedAt: 0, source: "claude-code", event: "Stop", branch: "main", commit: "abc", changedFiles: files };
    expect(describeCheckpoint(checkpoint, 60_000)).toContain("src/file-19.ts, and 10 more");
    expect(describeCheckpoint(checkpoint, 60_000, 1)).toContain("changed: src/file-0.ts, and 29 more.");
  });
});


describe("the checkpoint line's clock time (M3 slice 4)", () => {
  // 2026-11-02 14:22:00 UTC, and "now" two minutes later.
  const CAPTURED = Date.UTC(2026, 10, 2, 14, 22, 0);
  const NOW = CAPTURED + 2 * 60_000;
  const checkpoint = { capturedAt: CAPTURED, source: "claude-code", event: "Stop", branch: "main", commit: "abc", changedFiles: ["src/a.ts"] };
  const WITHOUT = "Last checkpoint: 2 min ago from claude-code (Stop), not sealed · branch main · changed: src/a.ts.";
  const WITH = "Last checkpoint: 2 min ago (14:22 UTC, 2026-11-02) from claude-code (Stop), not sealed · branch main · changed: src/a.ts.";

  it("is off by default, so every line the server writes stays as it was, and adds the UTC time when asked", () => {
    expect(describeCheckpoint(checkpoint, NOW)).toBe(WITHOUT);
    expect(describeCheckpoint(checkpoint, NOW, undefined, {})).toBe(WITHOUT);
    expect(describeCheckpoint(checkpoint, NOW, undefined, { clock: false })).toBe(WITHOUT);
    expect(describeCheckpoint(checkpoint, NOW, undefined, { clock: true })).toBe(WITH);
  });

  it("reads the same in every time zone, zero-padded", () => {
    expect(formatClockUtc(Date.UTC(2026, 0, 5, 3, 4, 59))).toBe("03:04 UTC, 2026-01-05");
    expect(formatClockUtc(Date.UTC(2026, 11, 31, 23, 59, 59))).toBe("23:59 UTC, 2026-12-31");
    expect(formatClockUtc(Number.NaN)).toBe("");
    expect(describeCheckpoint({ ...checkpoint, capturedAt: Number.NaN }, NOW, undefined, { clock: true })).not.toContain("()");
  });

  it("is asked for by the v1 note and the no-handoff note, and absent from both without it", () => {
    const read = parseHandoffProposalLenient(FUTURE);
    if (!read.ok) throw new Error(read.error);
    const input = { proposal: read.value, revision: 7, now: NOW, checkpoint };
    expect(lines(renderHandoffNote(input)).filter((line) => line.startsWith("Last checkpoint:"))).toEqual([WITHOUT]);
    expect(lines(renderHandoffNote({ ...input, checkpointClock: true })).filter((line) => line.startsWith("Last checkpoint:"))).toEqual([WITH]);
    const none = { repository: "acme/x", now: NOW, checkpoint };
    expect(lines(renderNoHandoffNote(none)).filter((line) => line.startsWith("Last checkpoint:"))).toEqual([WITHOUT]);
    expect(lines(renderNoHandoffNote({ ...none, checkpointClock: true })).filter((line) => line.startsWith("Last checkpoint:"))).toEqual([WITH]);
  });
});
