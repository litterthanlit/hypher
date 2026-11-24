/**
 * `hypher note "<text>"`: zero-context-switch terminal capture into the linked
 * project's memory (or unsorted Inbox when run outside a linked repository).
 */
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { linkFor } from "../config.mjs";
import { inCodexSandbox, SANDBOX_LINE } from "../env.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";
import { findSecretInValue } from "../../vendor/secretScan.mjs";

export async function run({ args, flags, io }) {
  const text = args.join(" ").trim();
  if (!text) {
    io.err('Usage: hypher note "<thought or observation>"');
    return 2;
  }
  const secret = findSecretInValue({ note: text });
  if (secret) {
    io.err(`Refused: ${secret.field} looks like ${secret.shape}. Remove it; Hypher never stores secrets.`);
    return 1;
  }

  const client = createClient({ env: io.env });
  if (!client.apiKey) {
    io.err(inCodexSandbox(io.env) ? SANDBOX_LINE : "This computer is not connected. Run `hypher init`.");
    return 1;
  }

  const identity = repoIdentity(io.cwd);
  const link = identity.repository ? linkFor(identity.repository, io.env) : null;
  const body = {
    kind: "note",
    text,
    ...(link?.projectId ? { projectId: link.projectId } : {}),
    ...(identity.repository ? { repository: identity.repository } : {}),
  };

  try {
    const res = await client.send("POST", "/api/cli/capture", { body });
    if (!res.ok || !res.json?.ok) {
      const msg = res.json?.error ?? `Hypher answered ${res.status}`;
      if (flags.json) io.out(JSON.stringify({ ok: false, error: msg }));
      else io.err(msg);
      return 1;
    }
    const target = res.json.projectName ? `"${res.json.projectName}"` : "Inbox";
    if (flags.json) io.out(JSON.stringify(res.json));
    else io.out(`✓ Saved note to ${target}.`);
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
