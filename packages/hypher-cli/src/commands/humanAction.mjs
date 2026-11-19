/**
 * Shared implementation for explicit human ledger commands (`hypher approve <id>`, `hypher retire <id>`).
 */
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { linkFor } from "../config.mjs";
import { inCodexSandbox, SANDBOX_LINE } from "../env.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";
import { findSecretInValue } from "../../vendor/secretScan.mjs";

const ITEM_ID_RE = /^[dc]-\d+$/;

/**
 * @param {{ env: NodeJS.ProcessEnv, cwd: string, action: "approve" | "retire", itemId: string, reason?: string }} input
 * @returns {Promise<{ ok: boolean, message: string, data?: any }>}
 */
export async function runHumanLedgerAction({ env, cwd, action, itemId, reason }) {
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

  const body = {
    action,
    itemId: id,
    ...(link?.projectId ? { projectId: link.projectId } : {}),
    ...(identity.repository ? { repository: identity.repository } : {}),
    ...(identity.branch ? { branch: identity.branch } : {}),
    ...(cleanReason ? { reason: cleanReason } : {}),
  };

  try {
    const { status, json: data } = await client.send("POST", "/api/cli/ledger/human", { body });
    if (status === 401) {
      return { ok: false, message: "Hypher did not accept this computer's key. Run `hypher init` again.", data };
    }
    if (!data?.ok) {
      return { ok: false, message: data?.error ?? `Hypher refused ${action} for ${id}.`, data };
    }
    const verb = action === "approve"
      ? (data.code === "already-approved" ? "already approved" : data.code === "already-human" ? "already human-sourced" : "approved")
      : (data.code === "already-retired" ? "already retired" : "retired");
    const rev = typeof data.revision === "number" ? ` (revision ${data.revision})` : "";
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
