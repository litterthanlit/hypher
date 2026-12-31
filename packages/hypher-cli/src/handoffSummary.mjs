/**
 * What the builder is shown at session start when a handoff was loaded. The agent gets the whole note;
 * the builder gets these few lines of it, so that "the next agent already knows" does not depend on the
 * agent choosing to say so. The lines are taken from the note itself: the builder and the agent are never
 * shown different facts.
 */

/** The note's own line prefixes (hypher-web/shared/handoffNote.ts and ledgerNote.ts), in the order shown. */
const LINES = ["Goal: ", "Old note: ", "Merged since this note: ", "Tree: ", "Last checkpoint: ", "Next: "];
const MAX_LINE = 200;
/** What the note appends to its Next line for the agent. It is an instruction to the model, not news for the person. */
const AGENT_HINT = / Then acknowledge this handoff: .*$/;

function cut(line) {
  return line.length <= MAX_LINE ? line : `${line.slice(0, MAX_LINE - 1)}…`;
}

/**
 * @param {{ note: string, revision?: number }} input
 * @returns {string} A heading line, then the note's goal, tree, last-checkpoint, and next lines that exist.
 */
export function handoffSummary({ note, revision }) {
  const heading = Number.isInteger(revision) ? `Hypher: handoff revision ${revision} loaded.` : "Hypher: handoff loaded.";
  const noteLines = typeof note === "string" ? note.split("\n") : [];
  const picked = [];
  for (const prefix of LINES) {
    const line = noteLines.find((entry) => entry.startsWith(prefix));
    if (!line) continue;
    picked.push(cut(prefix === "Next: " ? line.replace(AGENT_HINT, "") : line));
  }
  return [heading, ...picked].join("\n");
}
