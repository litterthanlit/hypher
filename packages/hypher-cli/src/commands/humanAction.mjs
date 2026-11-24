/**
 * Shared implementation for explicit human ledger commands (`hypher approve <id>`, `hypher retire <id>`).
 * Uses macOS Touch ID (`hyh_` Keychain item with `kSecAccessControlBiometryCurrentSet`) when available
 * in an interactive human terminal, falling back seamlessly to the RFC 8628 browser confirmation flow
 * (`/api/cli/device` -> `/connect`, 1 s poll interval). An agent with shell access (`hyp_`) can never
 * self-approve or self-retire a decision.
 */
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { linkFor } from "../config.mjs";
import { runDeviceFlow } from "../device.mjs";
import { inCodexSandbox, SANDBOX_LINE } from "../env.mjs";
import { updateWorktreeState } from "../state.mjs";
import { canPromptTouchId, saveHumanToken, unlockHumanToken } from "../touchId.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";
import { findSecretInValue } from "../../vendor/secretScan.mjs";

const ITEM_ID_RE = /^[dc]-\d+$/;
const DEFAULT_BIOMETRIC = {
  canPrompt: canPromptTouchId,
  unlockHumanToken,
  saveHumanToken,
};

function formatHumanOutcome(action, id, ledgerResult) {
  const code = ledgerResult?.code;
  const verb = action === "approve"
    ? (code === "already-approved" ? "already approved" : code === "already-human" ? "already human-sourced" : "approved")
    : (code === "already-retired" ? "already retired" : "retired");
  const rev = typeof ledgerResult?.revision === "number" ? ` (revision ${ledgerResult.revision})` : "";
  const data = { ok: true, action, itemId: id, ...ledgerResult };
  return { ok: true, message: `${id} ${verb}${rev}.`, data };
}

function syncLocalRevision(env, root, revision) {
  if (!root || typeof revision !== "number") return;
  updateWorktreeState(env, root, (cur) => ({
    ...cur,
    baseRevision: Math.max(cur.baseRevision ?? 0, revision),
  }));
}

/**
 * @param {{ env: NodeJS.ProcessEnv, cwd: string, action: "approve" | "retire", itemId: string, reason?: string, io?: any, noBrowser?: boolean, biometric?: any }} input
 * @returns {Promise<{ ok: boolean, message: string, data?: any }>}
 */
export async function runHumanLedgerAction({
  env,
  cwd,
  action,
  itemId,
  reason,
  io,
  noBrowser = false,
  biometric = DEFAULT_BIOMETRIC,
}) {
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
    if (biometric?.canPrompt?.({ isTTY: flowIo.isTTY, env })) {
      const unlocked = await biometric.unlockHumanToken(`${action} ${id} in Hypher`, env, { isTTY: flowIo.isTTY });
      if (unlocked?.ok && unlocked.token) {
        const humanClient = createClient({ env, apiKey: unlocked.token });
        const fast = await humanClient.send("POST", "/api/cli/human", {
          body: {
            action,
            ...(link?.projectId ? { projectId: link.projectId } : {}),
            ...(identity.repository ? { repository: identity.repository } : {}),
            ...(identity.branch ? { branch: identity.branch } : {}),
            itemId: id,
            ...(cleanReason ? { reason: cleanReason } : {}),
          },
        });
        if (fast.ok && fast.json?.ok) {
          syncLocalRevision(env, identity.root, fast.json.revision);
          return formatHumanOutcome(action, id, fast.json);
        }
        if (fast.status !== 401) {
          return { ok: false, message: fast.json?.error ?? `Hypher answered ${fast.status}` };
        }
      }
    }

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
    if (confirmed.result?.humanToken && biometric?.canPrompt?.({ isTTY: flowIo.isTTY, env })) {
      try {
        biometric.saveHumanToken?.(confirmed.result.humanToken, env);
      } catch {
        // Best-effort enrollment; browser fallback already succeeded.
      }
    }
    const ledgerResult = confirmed.result?.ledgerResult ?? {};
    syncLocalRevision(env, identity.root, ledgerResult.revision);
    return formatHumanOutcome(action, id, ledgerResult);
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
