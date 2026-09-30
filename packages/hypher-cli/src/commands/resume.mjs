/**
 * `hypher resume`: print the handoff note for this repository, checked
 * against the working tree, and record a prepared receipt. Any agent with a
 * terminal can run it; `--json` adds the verdict for scripts.
 */
import { detectAgent, resumeHere } from "../session.mjs";

export async function run({ flags, io }) {
  const destination = detectAgent(io.env, flags.agent ?? "agent");
  const result = await resumeHere({ env: io.env, cwd: io.cwd, destination, timeoutMs: 8_000 });
  if (flags.json) {
    io.out(JSON.stringify({
      ok: result.status === "ready" || result.status === "no-handoff",
      status: result.status,
      verdict: result.verdict ?? null,
      revision: result.revision ?? null,
      receiptId: result.receiptId ?? null,
      checkpoint: result.checkpoint ?? null,
      note: result.note,
    }, null, 2));
  } else {
    io.out(result.note || "Not a git repository.");
  }
  return ["ready", "no-handoff", "unlinked"].includes(result.status) ? 0 : 1;
}
