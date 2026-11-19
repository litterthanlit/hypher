/**
 * `hypher resume`: print the handoff note for this repository, checked against the working tree, and
 * record a prepared receipt. Any agent with a terminal can run it; `--json` adds the verdict for scripts.
 *
 * `--full` prints every item the note cut ("N more"). For a project whose decision ledger is on, it also
 * lists every decision, constraint, dispute, and workstream the ledger holds, one line each; with `--json`
 * those are the `ledger` field. Without `--full` this is the same request and the same note as ever.
 */
import { detectAgent, resumeHere } from "../session.mjs";
import { describeWholeLedger } from "../ledger.mjs";

export async function run({ flags, io }) {
  const destination = typeof flags.agent === "string" && flags.agent.trim()
    ? flags.agent.trim().slice(0, 40)
    : detectAgent(io.env, "agent");
  const full = Boolean(flags.full);
  const result = await resumeHere({ env: io.env, cwd: io.cwd, destination, timeoutMs: 8_000, full });
  const ledger = result.ledger;
  if (flags.json) {
    io.out(JSON.stringify({
      ok: result.status === "ready" || result.status === "no-handoff",
      status: result.status,
      verdict: result.verdict ?? null,
      revision: result.revision ?? null,
      receiptId: result.receiptId ?? null,
      checkpoint: result.checkpoint ?? null,
      note: result.note,
      ...(ledger ? { ledger } : {}),
    }, null, 2));
  } else {
    io.out(result.note || "Not a git repository.");
    if (ledger?.ok) {
      io.out();
      io.out(describeWholeLedger(ledger));
    } else if (ledger) {
      io.out();
      io.out(`Hypher: the rest of the ledger could not be read just now (${ledger.error}). Run \`hypher resume --full\` again.`);
    }
  }
  const noted = ["ready", "no-handoff", "unlinked"].includes(result.status);
  return noted && !(ledger && !ledger.ok) ? 0 : 1;
}
