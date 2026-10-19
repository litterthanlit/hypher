// Content for the landing page's mock-up tiles ("How it works", "Your code never leaves",
// "What the next agent reads"). They are illustrations, not recordings: every string comes
// from the same sample project as the hero demo (acme/checkout, the token-gate branch, "Hash
// tokens at rest" replacing "Keep the session cookie", "Don't widen OAuth.", the stale-revision
// test), so the page tells one story. Nothing here is a number, a metric or a result.

import { LANDING_HANDOFF, LANDING_TRUST } from "./landingCopy";
import { compileDemoNote, DEMO_CARRIED, DEMO_TREE, PUBLIC_CAPTURE_LABEL, PUBLIC_DROP_HINT } from "./marketingHeroDemo";

/** The line the visitor "pastes" in the Capture tile. */
export const PASTED_LINE = "Don't widen OAuth.";

/** "Keep the session cookie." -> "“Keep the session cookie”": a sentence quoted inside another reads better without its full stop. */
export function quoted(text: string): string {
  return `“${text.replace(/[.\s]+$/, "")}”`;
}

export const ILLUSTRATION_NOTE = "Illustrations with sample data. Not a recording.";

export const CAPTURE_MOCK = {
  label: PUBLIC_CAPTURE_LABEL,
  pasted: PASTED_LINE,
  dropLabel: PUBLIC_DROP_HINT,
  attachments: [
    { kind: "screenshot", name: "empty-state.png" },
    { kind: "chat", name: "chat-export.md" },
  ],
} as const;

export type NoteRow =
  | { key: "goal" | "constraint" | "next"; label: string; text: string }
  | { key: "decision"; label: string; text: string; replaces: string; pinned: true };

export function buildNoteMock(captured: string = PASTED_LINE) {
  const note = compileDemoNote(captured);
  const rows: NoteRow[] = [
    { key: "goal", label: "Goal", text: note.goal },
    { key: "constraint", label: "Constraint", text: note.constraints[0] },
    { key: "decision", label: "Decision", text: note.decision.now, replaces: note.decision.replaces, pinned: true },
    { key: "next", label: "Next", text: note.next },
  ];
  return { title: "The note", branch: DEMO_TREE.branch, rows };
}

export const NOTE_MOCK = buildNoteMock();

const decisionRow = NOTE_MOCK.rows.find((row) => row.key === "decision");
const nextRow = NOTE_MOCK.rows.find((row) => row.key === "next");

export const WRITEBACK_MOCK = {
  agent: "Claude Code",
  title: "Claude Code wrote back",
  tree: `${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`,
  changedLabel: "Changed",
  changed: decisionRow && decisionRow.key === "decision" ? `${decisionRow.text} Replaces ${quoted(decisionRow.replaces)}` : "",
  nextLabel: "Next",
  next: nextRow?.text ?? "",
  noteTitle: NOTE_MOCK.title,
} as const;

// "Your machine" against the note: what stays put (locked) and what travels out.
export const TRUST_MOCK = {
  machine: "Your machine",
  hypher: "Hypher",
  leavesTitle: LANDING_TRUST.leaves.title,
  staysTitle: LANDING_TRUST.stays.title,
  /** Kept in place: the first three "Never leaves" items, shortened to the nouns. */
  locked: [
    { name: "Source code", detail: "handoff.ts" },
    { name: "Diffs", detail: "uncommitted" },
    { name: "Secrets", detail: ".env" },
  ],
  /** Travels out: a decision, branch and commit IDs, a file name. Names and IDs, never contents. */
  travelling: [
    { kind: "Decision", text: DEMO_CARRIED[0].text },
    { kind: "Branch", text: `${DEMO_TREE.branch} @ ${DEMO_TREE.commit}` },
    { kind: "File", text: "handoff.ts" },
  ],
} as const;

// A mock brief that assembles beside the "What the next agent reads" list, one section per list item.
// Where the list says an agent report is labeled as a report, the mock labels it too. A pinned line is the one that was changed
// and approved: it is the only tag that is not a plain label, so it is the only one the page sets in the accent.
export type BriefLine = { tag?: string; pinned?: true; text: string };

export const BRIEF_MOCK = (() => {
  const note = compileDemoNote(PASTED_LINE);
  const lines: Record<string, BriefLine[]> = {
    "Current goal": [{ text: note.goal }],
    Constraints: [{ text: note.constraints[0] }],
    "Decisions and why": [{ tag: "Pinned", pinned: true, text: `${note.decision.now} Replaces ${quoted(note.decision.replaces)}` }],
    "Done versus claimed": [
      { tag: "Agent report", text: note.done },
      { tag: "Unverified", text: note.unverified },
    ],
    Blockers: [{ text: "Stopped before the stale-revision test." }],
    "Next action": [{ text: note.next }],
    Sources: [{ text: "Capture · chat-export.md" }],
    "Tree identity": [{ text: `${DEMO_TREE.repository} · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}` }],
  };
  return {
    title: "Handoff brief",
    sections: LANDING_HANDOFF.items.map((item) => ({ title: item.title, lines: lines[item.title] ?? [] })),
  };
})();
