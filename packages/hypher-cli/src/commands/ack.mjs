/**
 * `hypher ack`: acknowledge the handoff this session read. It records that
 * the agent reports reading it, not that it used it correctly.
 */
import { createClient, HypherUnavailable } from "../api.mjs";
import { readWorktreeState } from "../state.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";

export async function run({ io }) {
  const root = repoIdentity(io.cwd).root;
  const state = readWorktreeState(io.env, root);
  if (!state?.receiptId || !state.baseRevision) {
    io.out("Nothing to acknowledge: no handoff was loaded in this repository. Run `hypher resume`.");
    return 1;
  }
  try {
    const client = createClient({ env: io.env });
    const { structured } = await client.tool("acknowledge_handoff", {
      projectId: state.projectId,
      receiptId: state.receiptId,
      revision: state.baseRevision,
      destination: state.destination ?? "agent",
    });
    if (!structured.ok) {
      io.out(`Hypher did not accept the acknowledgment: ${structured.error ?? "unknown error"}`);
      return 1;
    }
    io.out(`Acknowledged handoff revision ${structured.revision}.`);
    return 0;
  } catch (error) {
    if (!(error instanceof HypherUnavailable)) throw error;
    io.out("Hypher unavailable. Run `hypher doctor`.");
    return 1;
  }
}
