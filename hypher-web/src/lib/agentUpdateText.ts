/**
 * The words the project page shows for one agent update. A ledger save is stored as op types and
 * counts, and stays that way: agents' next notes are built from stored event text, so decision words
 * put there could read as settled. This turns them into plain words for the person, on screen only.
 */
const TITLE = /^Ledger update, revision \d+: /;
const LINE = /^([a-z]+\.?[a-z]*): (applied|merged|noop|disputed|refused|unsupported)(?: ([a-z]-\d+))?$/;
const MORE = /^… (\d+) more ops$/;

const OPS: Record<string, { noun: string; line: string }> = {
  "decision.add": { noun: "decision", line: "New decision" },
  "decision.supersede": { noun: "decision", line: "Changed decision" },
  "decision.retire": { noun: "decision", line: "Retired decision" },
  "decision.amend": { noun: "decision", line: "New reason for a decision" },
  "decision.approve": { noun: "decision", line: "Approved decision" },
  "decision.unapprove": { noun: "decision", line: "Approval taken back" },
  "constraint.add": { noun: "rule", line: "New rule" },
  "constraint.retire": { noun: "rule", line: "Retired rule" },
  "task.upsert": { noun: "task", line: "Task updated" },
  "task.drop": { noun: "task", line: "Task dropped" },
  "blocker.add": { noun: "blocker", line: "New blocker" },
  "blocker.resolve": { noun: "blocker", line: "Blocker cleared" },
  "evidence.record": { noun: "check", line: "Check recorded" },
  "dispute.dismiss": { noun: "answer", line: "Question settled" },
  seal: { noun: "next step", line: "Next step updated" },
};

const ENDING: Record<string, string> = {
  merged: " (already on record)",
  noop: " (no change)",
  disputed: " (waiting for your answer)",
  refused: " (not saved)",
  unsupported: " (not saved)",
};

export function agentUpdateText(
  event: { title: string; body: string },
  items: ReadonlyArray<{ id: string; text: string }> = []
): { title: string; body: string } {
  if (!TITLE.test(event.title)) return { title: event.title, body: event.body };
  const words = new Map(items.map((item) => [item.id, item.text]));
  const saved = new Map<string, number>();
  const lines: string[] = [];
  let waiting = 0;
  let more = 0;
  for (const raw of event.body.split("\n").slice(1)) {
    const extra = MORE.exec(raw);
    if (extra) {
      more = Number(extra[1]);
      lines.push(`${more} more ${more === 1 ? "change" : "changes"}`);
      continue;
    }
    const match = LINE.exec(raw);
    const op = match ? OPS[match[1]] : undefined;
    if (!match || !op) {
      lines.push(raw);
      continue;
    }
    const [, , status, id] = match;
    if (status === "applied") saved.set(op.noun, (saved.get(op.noun) ?? 0) + 1);
    if (status === "disputed") waiting += 1;
    const text = id ? words.get(id) : undefined;
    lines.push(`${op.line}${text ? `: ${text}` : ""}${ENDING[status] ?? ""}`);
  }
  const parts = [...saved].map(([noun, count]) =>
    noun === "next step" ? "the next step" : `${count} ${noun}${count === 1 ? "" : "s"}`
  );
  if (more) parts.push("more");
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  const ask = waiting ? `${waiting} ${waiting === 1 ? "change waits" : "changes wait"} for your answer` : "";
  const title = [list ? `Saved ${list}` : "", ask].filter(Boolean).join(". ") || "Nothing new to save";
  return { title, body: lines.join("\n") };
}
