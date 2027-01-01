/**
 * Shared implementation for explicit human ledger commands (`hypher approve <id>`, `hypher retire <id>`).
 * Uses the RFC 8628 browser confirmation flow (`/api/cli/device` -> `/connect`) so a signed-in
 * builder confirms in the browser before anything is recorded as `origin: "human"`. An agent
 * with shell access can never self-approve or self-retire a decision.
 */
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { linkFor } from "../config.mjs";
import { runDeviceFlow } from "../device.mjs";
import { inCodexSandbox, SANDBOX_LINE } from "../env.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";
import { findSecretInValue } from "../../vendor/secretScan.mjs";

const ITEM_ID_RE = /^[dc]-\d+$/;

/**
 * @param {{ env: NodeJS.ProcessEnv, cwd: string, action: "approve" | "retire", itemId: string, reason?: string, io?: any, noBrowser?: boolean }} input
 * @returns {Promise<{ ok: boolean, message: string, data?: any }>}
 */
export async function runHumanLedgerAction({ env, cwd, action, itemId, reason, io, noBrowser = false }) {
  const id = String(itemId ?? "").trim();
  if (!ITEM_ID_RE.test(id)) {
    return { ok: false, message: `Invalid item ID "${id}". Expected a decision (d-1) or constraint (c-1) ID.` };
  }
  const cleanReason = typeof reason === "string" ? reason.trim() : "";
  if (cleanReason) {
    const secret = findSecretInValue({ reason: cleanReason });
    if (secret) {
      return { ok: false, message: `Refused: ${secret.field} looks like ${secret.shape}. Remove it; Hypher never stores secrets.` };
    }
  }

  const identity = repoIdentity(cwd);
  const link = identity.repository ? linkFor(identity.repository, env) : null;
  if (!link?.projectId && !identity.repository) {
    return { ok: false, message: "Not in a git repository linked to Hypher. Run `hypher link` inside your repository." };
  }

  const client = createClient({ env });
  if (!client.apiKey) {
    return { ok: false, message: inCodexSandbox(env) ? SANDBOX_LINE : "This computer is not connected. Run `hypher init`." };
  }

  const flowIo = io ?? { env, isTTY: false, out: () => {}, err: () => {} };
  try {
    const confirmed = await runDeviceFlow(client, {
      purpose: action,
      repository: identity.repository ?? undefined,
      projectId: link?.projectId ?? undefined,
      itemId: id,
      branch: identity.branch ?? undefined,
      reason: cleanReason || undefined,
      io: flowIo,
      noBrowser,
    });
    if (!confirmed.ok) {
      return { ok: false, message: confirmed.error };
    }
    // Connecting a computer and linking a project also return status "approved".
    // Only the receipt for this action and item confirms a ledger change.
    const receipt = confirmed.result?.ledgerResult;
    const codes = action === "retire"
      ? ["retired", "already-retired"]
      : ["approved", id.startsWith("d-") ? "already-approved" : "already-human"];
    if (confirmed.result?.ok === false || receipt?.ok === false || receipt?.action !== action || receipt.itemId !== id ||
        (receipt.code !== undefined && !codes.includes(receipt.code)) ||
        (receipt.revision !== undefined && (!Number.isSafeInteger(receipt.revision) || receipt.revision < 0))) {
      const check = action === "retire" ? "whether it is still active" : "its approval status";
      return { ok: false, message: `Hypher could not confirm the change to ${id}. Check ${check} with \`hypher resume --full\` before trying again.` };
    }
    const { code, revision, projectName } = receipt;
    const verb = action === "approve"
      ? (code === "already-approved" ? "already approved" : code === "already-human" ? "already human-sourced" : "approved")
      : (code === "already-retired" ? "already retired" : "retired");
    const rev = revision !== undefined ? ` (revision ${revision})` : "";
    const data = { ok: true, action, itemId: id, code, revision, ...(typeof projectName === "string" ? { projectName } : {}) };
    return { ok: true, message: `${id} ${verb}${rev}.`, data };
  } catch (error) {
    if (error instanceof HypherUnavailable) {
      return { ok: false, message: inCodexSandbox(env) ? SANDBOX_LINE : "Hypher unavailable. Run `hypher doctor`." };
    }
    if (error instanceof HypherRejected) {
      return { ok: false, message: error.message };
    }
    throw error;
  }
}
