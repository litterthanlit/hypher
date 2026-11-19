/**
 * `hypher approve <id>`: approve a ledger decision (d-N) or promote an agent constraint (c-N)
 * to human standing.
 */
import { runHumanLedgerAction } from "./humanAction.mjs";

export async function run({ args, flags, io }) {
  const [itemId] = args;
  if (!itemId) {
    io.err("Usage: hypher approve <id>  (for example: hypher approve d-1)");
    return 2;
  }
  const result = await runHumanLedgerAction({
    env: io.env,
    cwd: io.cwd,
    action: "approve",
    itemId,
    io: flags.json ? { ...io, out: (line) => io.err(line) } : io,
    noBrowser: Boolean(flags["no-browser"]),
  });
  if (flags.json) io.out(JSON.stringify(result.data ?? { ok: result.ok, message: result.message }));
  else if (result.ok) io.out(result.message);
  else io.err(result.message);
  return result.ok ? 0 : 1;
}
