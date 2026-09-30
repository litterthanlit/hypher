/**
 * `hypher status`: what is installed, and with --last, exactly what was last
 * sent to Hypher (the local copy of the request body, never the key).
 */
import { readFileSync } from "node:fs";
import { CLI_VERSION, paths } from "../env.mjs";
import { readConfig, linkFor } from "../config.mjs";
import { loadCredential } from "../credentials.mjs";
import { listOutbox } from "../outbox.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";

export function lastSent(env) {
  try {
    const lines = readFileSync(paths(env).sentLog, "utf8").trim().split("\n");
    return JSON.parse(lines[lines.length - 1]);
  } catch {
    return null;
  }
}

export async function run({ flags, io }) {
  const env = io.env;
  if (flags.last) {
    const entry = lastSent(env);
    io.out(entry ? JSON.stringify(entry, null, 2) : "Nothing has been sent from this computer yet.");
    return 0;
  }
  const config = readConfig(env);
  const credential = loadCredential(env);
  const identity = repoIdentity(io.cwd);
  const link = linkFor(identity.repository, env);
  io.out(`hypher ${CLI_VERSION} · Pilot · not yet recorded`);
  io.out(`  Installed:  ${config?.installedVersion ? `${config.installedVersion} at ${paths(env).shim}` : "no (run hypher init)"}`);
  io.out(`  Connected:  ${credential.apiKey ? `yes · key "${config?.keyName ?? "Hypher CLI"}" (${credential.source})` : "no"}`);
  io.out(`  Repository: ${identity.repository ?? "none"}${identity.repository ? (link ? ` → "${link.projectName}"` : " (not linked; run hypher link)") : ""}`);
  io.out(`  Outbox:     ${listOutbox(env).length} checkpoint(s) waiting`);
  return 0;
}
