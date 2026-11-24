/**
 * `hypher dont "<constraint>"`: record a standing constraint from the terminal.
 * On macOS with Touch ID enrolled, unlocks `hyh_` for `origin: "human"`; otherwise
 * records immediately via `/api/cli/capture` (`origin: "agent"`).
 */
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { linkFor } from "../config.mjs";
import { inCodexSandbox, SANDBOX_LINE } from "../env.mjs";
import { updateWorktreeState } from "../state.mjs";
import { canPromptTouchId, unlockHumanToken } from "../touchId.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";
import { findSecretInValue } from "../../vendor/secretScan.mjs";

export async function run({ args, flags, io }) {
  const text = args.join(" ").trim();
  if (!text) {
    io.err('Usage: hypher dont "<standing constraint>"');
    return 2;
  }
  const secret = findSecretInValue({ constraint: text });
  if (secret) {
    io.err(`Refused: ${secret.field} looks like ${secret.shape}. Remove it; Hypher never stores secrets.`);
    return 1;
  }

  const identity = repoIdentity(io.cwd);
  const link = identity.repository ? linkFor(identity.repository, io.env) : null;
  if (!link?.projectId && !identity.repository) {
    io.err("Not in a git repository linked to Hypher. Run `hypher link` inside your repository.");
    return 1;
  }

  const client = createClient({ env: io.env });
  if (!client.apiKey) {
    io.err(inCodexSandbox(io.env) ? SANDBOX_LINE : "This computer is not connected. Run `hypher init`.");
    return 1;
  }

  const scope = {
    ...(link?.projectId ? { projectId: link.projectId } : {}),
    ...(identity.repository ? { repository: identity.repository } : {}),
    ...(identity.branch ? { branch: identity.branch } : {}),
  };

  try {
    let res = null;
    if (canPromptTouchId({ isTTY: io.isTTY, env: io.env })) {
      const unlocked = unlockHumanToken("record constraint in Hypher", io.env, { isTTY: io.isTTY });
      if (unlocked.ok) {
        const humanClient = createClient({ env: io.env, apiKey: unlocked.token });
        const humanRes = await humanClient.send("POST", "/api/cli/human", {
          body: { action: "dont", ...scope, text },
        });
        if (humanRes.status !== 401) res = humanRes;
      }
    }

    if (!res) {
      res = await client.send("POST", "/api/cli/capture", {
        body: { kind: "constraint", ...scope, text },
      });
    }

    if (!res.ok || !res.json?.ok) {
      const msg = res.json?.error ?? `Hypher answered ${res.status}`;
      if (flags.json) io.out(JSON.stringify({ ok: false, error: msg }));
      else io.err(msg);
      return 1;
    }

    if (identity.root && typeof res.json.revision === "number") {
      updateWorktreeState(io.env, identity.root, (cur) => ({
        ...cur,
        baseRevision: Math.max(cur.baseRevision ?? 0, res.json.revision),
      }));
    }

    const idPart = res.json.itemId ? `${res.json.itemId} ` : "";
    const standing = res.json.origin === "human" ? " (human standing)" : "";
    const target = res.json.projectName ? ` for "${res.json.projectName}"` : "";
    if (flags.json) io.out(JSON.stringify(res.json));
    else io.out(`✓ Constraint ${idPart}recorded${target}${standing}.`);
    return 0;
  } catch (error) {
    if (error instanceof HypherUnavailable) {
      io.err(inCodexSandbox(io.env) ? SANDBOX_LINE : "Hypher unavailable. Run `hypher doctor`.");
      return 1;
    }
    if (error instanceof HypherRejected) {
      io.err(error.message);
      return 1;
    }
    throw error;
  }
}
