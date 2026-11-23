/**
 * The ledger note as the CLI shows it (M2 slice 6). For a project whose ledger is on, the server renders the
 * whole budgeted note (`renderLedgerNote`) and hands it to the CLI as a field of `prepare_handoff`. The server
 * cannot see the working tree and does not know which tools this reader has, so the CLI changes four things in
 * it and nothing else:
 *
 *  1. the server's "Tree: not checked here" line becomes the CLI's own truth-check verdict;
 *  2. the server's tools line (it names `record_ops`) becomes the CLI's (it names `seal`);
 *  3. the checkpoint line goes right before `Next:`, where the v1 note has it;
 *  4. the acknowledge hint goes on the `Next:` line, where the v1 note has it.
 *
 * No server text is dropped or reworded. A line is found by the start of its text (`LEDGER_NOTE_ANCHORS`),
 * and `ledgerNoteLocal.test.ts` renders the server's real note to hold those starts to what the server
 * writes, so a rewording on the server fails a test in this repository. If a line is not where it should
 * be, what the CLI has to add goes next to the frame's edge instead: the note is longer, never shorter.
 *
 * The result stays under Claude Code's 10,000-character cap by shrinking only what the CLI adds, in tiers:
 * file names in the verdict and checkpoint lines go from 20 to 8 to 3 to 1, the tools line goes short, and
 * the checkpoint line goes last of all.
 *
 * Pure TypeScript with no database, network, Node, Convex, or Next.js; vendored into the CLI.
 */
import {
  describeCheckpoint,
  describeLocalPrompt,
  describeVerdict,
  NOTE_CHAR_LIMIT,
  NOTE_FIRST_REPLY,
  NOTE_FIRST_REPLY_QUIET,
  NOTE_FRAME_CLOSE,
  NOTE_FRAME_OPEN,
  NOTE_PREAMBLE,
  noteText,
  type LocalPrompt,
  type NoteCheckpoint,
  type NoteVerdict,
} from "./handoffNote";

/** How the CLI finds the server's lines: the start of each. Held to `renderLedgerNote` by a test. */
export const LEDGER_NOTE_ANCHORS = {
  tree: "Tree: ",
  tools: "Ledger: on for this project.",
  constraints: "Constraints: ",
  next: "Next: ",
} as const;

/** The CLI's tools line. It starts with the same words as the server's, which is how the reader knows the ledger is on. */
export const CLI_LEDGER_TOOLS_LINE =
  "Ledger: on for this project. Decisions and constraints have IDs (d-3, c-2). Save with the `seal` tool or `hypher seal`; they fill in the repository and revision, so do not call `record_ops` by hand. What you list is added to the ledger, never replaced: replace a decision by naming its ID (replaces: d-3) and close work by listing it under completed. Read the rest with `hypher resume --full` or the `read_ledger` tool.";

/** The same, short, for a note that is close to the cap. */
export const CLI_LEDGER_TOOLS_SHORT =
  "Ledger: on for this project. IDs look like d-3. Save with the `seal` tool or `hypher seal` (they fill in repository and revision; do not call `record_ops` by hand). Read the rest with `hypher resume --full`.";

export type LedgerNoteLocalInput = {
  /** The note the server rendered, frame and all. */
  serverNote: string;
  /** The local truth check. Without one the server's own tree line stays. */
  verdict?: NoteVerdict | null;
  /** The newest checkpoint, when it is newer than the handoff. */
  checkpoint?: NoteCheckpoint | null;
  /** Same-machine local-only prompt snippet shown only beside a newer unsealed checkpoint (never uploaded). */
  localPrompt?: LocalPrompt | null;
  now: number;
  /** How to acknowledge, for example "call the `acknowledge` tool". */
  acknowledge?: string | null;
  /** One line of the CLI's own, right after the preamble. */
  notice?: string | null;
  /**
   * Use the quieter one-line first-reply prompt when resuming on the same tool with an identical tree,
   * no newer unsealed checkpoint, no notice, and no open disputes in the ledger note.
   */
  quietSameTool?: boolean;
};

const TIERS = [
  { files: 20, tools: CLI_LEDGER_TOOLS_LINE },
  { files: 8, tools: CLI_LEDGER_TOOLS_LINE },
  { files: 3, tools: CLI_LEDGER_TOOLS_SHORT },
  { files: 1, tools: CLI_LEDGER_TOOLS_SHORT },
] as const;

function frame(lines: string[]): string {
  return [NOTE_FRAME_OPEN, ...lines, NOTE_FRAME_CLOSE].join("\n");
}

/** The lines between the frame's edges. A note that is not framed is taken whole. */
function bodyOf(note: string): string[] {
  const lines = note.split("\n");
  const start = lines[0] === NOTE_FRAME_OPEN ? 1 : 0;
  const end = lines[lines.length - 1] === NOTE_FRAME_CLOSE ? lines.length - 1 : lines.length;
  return lines.slice(start, end);
}

function place(
  input: LedgerNoteLocalInput,
  body: string[],
  tier: (typeof TIERS)[number],
  withCheckpoint: boolean,
  withLocalPrompt: boolean,
): string[] {
  const out = [...body];
  // The header line stays first; what the CLI adds with no anchor goes right after it.
  const edge = Math.min(1, out.length);
  // The lines the CLI replaces are above the Constraints line, so a decision whose words start with them cannot be taken for them.
  const above = () => {
    const at = out.findIndex((line) => line.startsWith(LEDGER_NOTE_ANCHORS.constraints));
    return at >= 0 ? at : out.length;
  };
  const find = (prefix: string) => out.slice(0, above()).findIndex((line) => line.startsWith(prefix));

  const hasDisputes = out.some((line) => line.startsWith("Disputes ("));
  if (input.quietSameTool && !hasDisputes && !input.notice && !input.checkpoint) {
    const firstReplyAt = out.slice(0, above()).indexOf(NOTE_FIRST_REPLY);
    if (firstReplyAt >= 0) out[firstReplyAt] = NOTE_FIRST_REPLY_QUIET;
  }

  let treeAt = find(LEDGER_NOTE_ANCHORS.tree);
  if (input.verdict) {
    const verdict = describeVerdict(input.verdict, tier.files);
    if (treeAt >= 0) {
      out[treeAt] = verdict;
    } else {
      out.splice(edge, 0, verdict);
      treeAt = edge;
    }
  }
  const toolsAt = find(LEDGER_NOTE_ANCHORS.tools);
  if (toolsAt >= 0) out[toolsAt] = tier.tools;
  else out.splice(treeAt >= 0 ? treeAt + 1 : edge, 0, tier.tools);

  if (input.notice) {
    const preamble = out.indexOf(NOTE_PREAMBLE);
    out.splice(preamble >= 0 ? preamble + 1 : edge, 0, noteText(input.notice, 500));
  }

  const checkpoint = withCheckpoint && input.checkpoint ? describeCheckpoint(input.checkpoint, input.now, tier.files, { clock: true }) : null;
  const localPrompt = withLocalPrompt && checkpoint && input.localPrompt ? describeLocalPrompt(input.localPrompt, input.now) : null;
  const acknowledge = input.acknowledge ? ` Then acknowledge this handoff: ${input.acknowledge}.` : "";
  let nextAt = -1;
  for (let index = out.length - 1; index >= 0; index -= 1) {
    if (out[index].startsWith(LEDGER_NOTE_ANCHORS.next)) {
      nextAt = index;
      break;
    }
  }
  if (nextAt >= 0) {
    if (checkpoint) {
      out.splice(nextAt, 0, checkpoint);
      nextAt += 1;
    }
    if (localPrompt) {
      out.splice(nextAt, 0, localPrompt);
      nextAt += 1;
    }
    // A server that already put the hint on its Next line is not told twice.
    if (!out[nextAt].includes("acknowledge this handoff")) out[nextAt] = `${out[nextAt]}${acknowledge}`;
  } else {
    if (checkpoint) out.push(checkpoint);
    if (localPrompt) out.push(localPrompt);
    if (acknowledge) out.push(`Hypher:${acknowledge.replace(" Then", " then")}`);
  }
  return out;
}

/** The server's ledger note with the CLI's four changes, under `NOTE_CHAR_LIMIT`. */
export function composeLedgerNote(input: LedgerNoteLocalInput): string {
  const body = bodyOf(input.serverNote);
  for (const tier of TIERS) {
    const note = frame(place(input, body, tier, true, true));
    if (note.length <= NOTE_CHAR_LIMIT) return note;
  }
  const last = TIERS[TIERS.length - 1];
  // Still too long: drop local prompt before dropping the checkpoint line.
  const withoutPrompt = frame(place(input, body, last, true, false));
  if (withoutPrompt.length <= NOTE_CHAR_LIMIT) return withoutPrompt;
  const without = frame(place(input, body, last, false, false));
  if (without.length <= NOTE_CHAR_LIMIT) return without;
  return `${without.slice(0, NOTE_CHAR_LIMIT - NOTE_FRAME_CLOSE.length - 1)}\n${NOTE_FRAME_CLOSE}`;
}
