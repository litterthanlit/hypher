/**
 * `hypher retire <id> [--reason "..."]`: retire an active ledger decision (d-N) or constraint (c-N)
 * with human standing.
 */
import { runHumanLedgerAction } from "./humanAction.mjs";

export async function run({ args, flags, io }) {
  const [itemId] = args;
  if (!itemId) {
    io.err('Usage: hypher retire <id> [--reason "why"]  (for example: hypher retire d-1 --reason "Superseded")');
    return 2;
  }
  const result = await runHumanLedgerAction({
    env: io.env,
    cwd: io.cwd,
    action: "retire",
    itemId,
    reason: typeof flags.reason === "string" ? flags.reason : undefined,
    io: flags.json ? { ...io, out: (line) => io.err(line) } : io,
    noBrowser: Boolean(flags["no-browser"]),
  });
  if (flags.json) io.out(JSON.stringify(result.data ?? { ok: result.ok, message: result.message }));
  else if (result.ok) io.out(result.message);
  else io.err(result.message);
  return result.ok ? 0 : 1;
}
