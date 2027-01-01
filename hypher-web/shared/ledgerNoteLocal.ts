/**
 * The ledger note as the CLI shows it (M2 slice 6). For a project whose ledger is on, the server renders the
 * whole budgeted note (`renderLedgerNote`) and hands it to the CLI as a field of `prepare_handoff`. The server
 * cannot see the working tree and does not know which tools this reader has, so the CLI changes five things in
 * it and nothing else:
 *
 *  1. the server's "Tree: not checked here" line becomes the CLI's own truth-check verdict;
 *  2. the server's tools line (it names `record_ops`) becomes the CLI's, which says how to acknowledge and save;
 *  3. how to read what the server cut is said once, on that line, in place of an HTTP route on every cut list;
 *  4. the checkpoint line goes right before `Next:`, where the v1 note has it;
 *  5. the pull requests that merged since the note was saved are named right before `Constraints:`.
 *
 * No other server text is dropped or reworded. The CLI finds these places by the server's own words
 * (`LEDGER_NOTE_ANCHORS`), and `ledgerNoteLocal.test.ts` renders the server's real note to hold those words to what
 * the server writes, so a rewording on the server fails a test in this repository. If a line is not where it should
 * be, what the CLI has to add goes next to the frame's edge instead: the note is longer, never shorter.
 *
 * The result stays under Claude Code's 10,000-character cap by shrinking only what the CLI adds, in tiers:
 * file names in the verdict and checkpoint lines go from 20 to 8 to 3 to 1, and the checkpoint line goes
 * last of all.
 *
 * Pure TypeScript with no database, network, Node, Convex, or Next.js; vendored into the CLI.
 */
import {
  describeCheckpoint,
  describeMergedPulls,
  describeVerdict,
  NOTE_CHAR_LIMIT,
  NOTE_FRAME_CLOSE,
  NOTE_FRAME_OPEN,
  NOTE_PREAMBLE,
  noteText,
  type NoteCheckpoint,
  type NoteVerdict,
} from "./handoffNote";

/** How the CLI finds what it changes: the start of each server line, and the server's words for reading what was cut. Held to `renderLedgerNote` by a test. */
export const LEDGER_NOTE_ANCHORS = {
  tree: "Tree: ",
  tools: "Ledger: on for this project.",
  constraints: "Constraints: ",
  next: "Next: ",
  more: "read them all with the read_ledger tool (HTTP: GET /api/cli/ledger)",
  moreRetired: "; set includeRetired",
  hiddenRules: " not shown.)",
} as const;

/**
 * The CLI's tools line, the one place the note says how to use Hypher. It starts with the same words as the server's,
 * which is how the reader knows the ledger is on. `cut`: the note does not hold everything.
 */
export function ledgerToolsLine({ acknowledge, command, cut }: Pick<LedgerNoteLocalInput, "acknowledge" | "command"> & { cut?: boolean }): string {
  const save = command ? `\`${command} seal\`` : "the `seal` tool or `hypher seal`";
  const read = command ? `\`${command} resume --full\`` : "the `read_ledger` tool or `hypher resume --full`";
  return [
    LEDGER_NOTE_ANCHORS.tools,
    ...(acknowledge ? [`Once you have read this, ${acknowledge}.`] : []),
    `Save with ${save}, not \`record_ops\`. What you list is added, never replaced: replace a decision by naming its ID (replaces: d-3), and close work by listing it under completed.`,
    ...(cut ? [`Read the rest with ${read}.`] : []),
  ].join(" ");
}

export type LedgerNoteLocalInput = {
  /** The note the server rendered, frame and all. */
  serverNote: string;
  /** The local truth check. Without one the server's own tree line stays. */
  verdict?: NoteVerdict | null;
  /** The newest checkpoint, when it is newer than the handoff. */
  checkpoint?: NoteCheckpoint | null;
  now: number;
  /** How to acknowledge, for example "call the `acknowledge` tool". */
  acknowledge?: string | null;
  /** The one command this reader can use, where the tools still belong to another conversation. */
  command?: string;
  /** One line of the CLI's own, right after the preamble. */
  notice?: string | null;
  /** Pull requests this note names that merged since it was saved, from the local git history. */
  mergedPulls?: number[];
  /** Characters to leave free under the cap, for what the caller adds after the note. */
  reserve?: number;
};

/** How many file names the verdict and checkpoint lines list, fewer each time the note does not fit. */
const FILE_TIERS = [20, 8, 3, 1] as const;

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

function place(input: LedgerNoteLocalInput, body: string[], files: number, withCheckpoint: boolean): string[] {
  const { more, moreRetired, constraints, hiddenRules } = LEDGER_NOTE_ANCHORS;
  // `hypher resume --full` lists what the user turned down, and the tool does only when asked to.
  const retired = input.command ? "" : "; with `read_ledger`, set includeRetired";
  const out = body.map((line) => line.replaceAll(`: ${more}${moreRetired}`, retired).replaceAll(`: ${more}`, ""));
  // A text the server shortened says so only with its last character.
  const cut = body.some((line) => line.includes(more) || line.includes("…") || (line.startsWith(constraints) && line.endsWith(hiddenRules)));
  // The header line stays first; what the CLI adds with no anchor goes right after it.
  const edge = Math.min(1, out.length);
  // The lines the CLI replaces are above the Constraints line, so a decision whose words start with them cannot be taken for them.
  const above = () => {
    const at = out.findIndex((line) => line.startsWith(constraints));
    return at >= 0 ? at : out.length;
  };
  const find = (prefix: string) => out.slice(0, above()).findIndex((line) => line.startsWith(prefix));

  const merged = describeMergedPulls(input.mergedPulls);

  let treeAt = find(LEDGER_NOTE_ANCHORS.tree);
  if (input.verdict) {
    const verdict = describeVerdict(input.verdict, files, input.command);
    if (treeAt >= 0) {
      out[treeAt] = verdict;
    } else {
      out.splice(edge, 0, verdict);
      treeAt = edge;
    }
  }
  // A server that already says it on its Next line is not repeated.
  const saidOnNext = body.some((line) => line.startsWith(LEDGER_NOTE_ANCHORS.next) && line.includes("acknowledge this handoff"));
  const tools = ledgerToolsLine({ command: input.command, acknowledge: saidOnNext ? null : input.acknowledge, cut });
  const toolsAt = find(LEDGER_NOTE_ANCHORS.tools);
  if (toolsAt >= 0) out[toolsAt] = tools;
  else out.splice(treeAt >= 0 ? treeAt + 1 : edge, 0, tools);

  if (merged) {
    const constraintsAt = above();
    out.splice(constraintsAt < out.length ? constraintsAt : edge, 0, merged);
  }

  if (input.notice) {
    const preamble = out.indexOf(NOTE_PREAMBLE);
    out.splice(preamble >= 0 ? preamble + 1 : edge, 0, noteText(input.notice, 500));
  }

  if (withCheckpoint && input.checkpoint) {
    const nextAt = out.findLastIndex((line) => line.startsWith(LEDGER_NOTE_ANCHORS.next));
    out.splice(nextAt >= 0 ? nextAt : out.length, 0, describeCheckpoint(input.checkpoint, input.now, files, { clock: true }));
  }
  return out;
}

/** The server's ledger note with the CLI's changes, under `NOTE_CHAR_LIMIT` less the caller's `reserve`. */
export function composeLedgerNote(input: LedgerNoteLocalInput): string {
  const body = bodyOf(input.serverNote);
  const limit = NOTE_CHAR_LIMIT - (input.reserve ?? 0);
  for (const files of FILE_TIERS) {
    const note = frame(place(input, body, files, true));
    if (note.length <= limit) return note;
  }
  // Still too long: the checkpoint line goes, then, as the v1 note does, the end is cut and the frame closed.
  const without = frame(place(input, body, FILE_TIERS[FILE_TIERS.length - 1], false));
  if (without.length <= limit) return without;
  return `${without.slice(0, limit - NOTE_FRAME_CLOSE.length - 1)}\n${NOTE_FRAME_CLOSE}`;
}
