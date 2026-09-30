import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StructuredNoteView } from "@/lib/projectPulse";
import { StructuredNote } from "./ProjectPulse";

const note: StructuredNoteView = {
  revision: 3,
  savedBy: "claude-code",
  savedAt: Date.now() - 5 * 60_000,
  goal: "Ship guest checkout",
  constraints: ["Do not widen OAuth"],
  decisions: [
    { decision: "Guest checkout only", reason: "Accounts slow v1", approved: true, supersedes: "Accounts in v1" },
    { decision: "Round totals at the end", reason: "Matches Stripe", approved: false },
  ],
  completed: ["Cart form"],
  unverified: ["npm test -- cart passes"],
  blockers: [],
  nextAction: "Fix rounding in totals.ts",
  sources: [{ label: "session notes", kind: "agent_report" }],
  repo: { repository: "acme/shop", branch: "guest-checkout", commit: "0123456", dirty: true, fingerprinted: true },
  previousRevision: 2,
  changes: ["Superseded decision: Accounts in v1 → Guest checkout only"],
  newerContext: [],
};

describe("StructuredNote", () => {
  it("renders the handoff shape, constraints first and next action last", () => {
    const html = renderToStaticMarkup(<StructuredNote note={note} />);
    const order = ["Goal", "Constraints", "Decisions", "Done · reported", "Unverified", "Changed since revision 2", "Next action"]
      .map((label) => html.indexOf(`<dt>${label}</dt>`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toContain("<dt>Blockers</dt>");
    expect(html).toContain("Revision 3");
    expect(html).toContain("saved by claude-code");
  });

  it("labels decision status in words, not color alone", () => {
    const html = renderToStaticMarkup(<StructuredNote note={note} />);
    expect(html).toContain(">Approved</span>");
    expect(html).toContain(">Agent report</span>");
    expect(html).toContain("Replaces: Accounts in v1");
  });

  it("shows tree identity and never claims code moved", () => {
    const html = renderToStaticMarkup(<StructuredNote note={note} />);
    expect(html).toContain("acme/shop");
    expect(html).toContain("guest-checkout");
    expect(html).toContain("uncommitted edits, fingerprinted");
    expect(html).toContain("Memory does not carry code or uncommitted files.");
    expect(html).not.toContain("May be stale");
    const stale = renderToStaticMarkup(<StructuredNote note={{
      ...note,
      newerContext: [
        { kind: "decision", text: "Totals must round once" },
        { kind: "writeback", text: "Stopped mid fix" },
      ],
    }} />);
    expect(stale).toContain("May be stale.");
    expect(stale).toContain("Pinned decision</span> Totals must round once");
    expect(stale).toContain("Writeback</span> Stopped mid fix");
  });
});
