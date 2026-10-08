/**
 * `hypher ack`: acknowledge the handoff this session read. It records that
 * the agent reports reading it, not that it used it correctly.
 */
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { readWorktreeState } from "../state.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";
import { inCodexSandbox, SANDBOX_LINE } from "../env.mjs";

/** @returns {Promise<{ ok: boolean, message: string }>} */
export async function acknowledgeHere({ env, cwd }) {
  const root = repoIdentity(cwd).root;
  const state = readWorktreeState(env, root);
  const revision = state?.receiptRevision ?? state?.baseRevision;
  if (!state?.receiptId || !revision) {
    return { ok: false, message: "Nothing to acknowledge: no handoff was loaded in this repository. Run `hypher resume`." };
  }
  const client = createClient({ env });
  if (!client.apiKey) {
    return { ok: false, message: inCodexSandbox(env) ? SANDBOX_LINE : "This computer is not connected. Run `hypher init`." };
  }
  try {
    const { structured } = await client.tool("acknowledge_handoff", {
      projectId: state.projectId,
      receiptId: state.receiptId,
      revision,
      destination: state.destination ?? "agent",
    });
    if (!structured.ok) return { ok: false, message: `Hypher did not accept the acknowledgment: ${structured.error ?? "unknown error"}` };
    return { ok: true, message: `Acknowledged handoff revision ${structured.revision}.` };
  } catch (error) {
    if (error instanceof HypherUnavailable) return { ok: false, message: inCodexSandbox(env) ? SANDBOX_LINE : "Hypher unavailable. Run `hypher doctor`." };
    if (error instanceof HypherRejected) return { ok: false, message: error.message };
    throw error;
  }
}

export async function run({ io }) {
  const result = await acknowledgeHere({ env: io.env, cwd: io.cwd });
  io.out(result.message);
  return result.ok ? 0 : 1;
}
