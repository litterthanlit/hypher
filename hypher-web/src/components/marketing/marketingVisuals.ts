// Content for the landing page's "How it works" tiles. They are illustrations, not recordings: every string comes
// from the same sample project as the hero demo (acme/checkout, the token-gate branch, "Hash
// tokens at rest" replacing "Keep the session cookie", "Don't widen OAuth.", the stale-revision
// test), so the page tells one story. Nothing here is a number, a metric or a result.

import { compileDemoNote, DEMO_TREE, PUBLIC_CAPTURE_LABEL, PUBLIC_DROP_HINT } from "./marketingHeroDemo";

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
