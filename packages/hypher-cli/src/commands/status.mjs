/**
 * `hypher status`: what is installed, and with --last, exactly what was last
 * sent to Hypher (the local copy of the request body, never the key).
 */
import { readFileSync } from "node:fs";
import { CLI_VERSION, paths } from "../env.mjs";
import { readConfig, linkFor } from "../config.mjs";
import { loadCredential } from "../credentials.mjs";
import { listOutbox, newestCheckpoint } from "../outbox.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";

export function lastSent(env) {
  try {
    const lines = readFileSync(paths(env).sentLog, "utf8").trim().split("\n");
    return JSON.parse(lines[lines.length - 1]);
  } catch {
    return null;
  }
}

const pad2 = (n) => String(n).padStart(2, "0");

/** The computer's clock time, like 14:32:05, and the same instant in UTC as an ISO string. */
export function clockTimes(ms) {
  const at = new Date(ms);
  return { local: `${pad2(at.getHours())}:${pad2(at.getMinutes())}:${pad2(at.getSeconds())}`, utc: at.toISOString() };
}

/** How long ago, in words a person reads at a glance. */
export function ageWords(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds} s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

/** The lines for the newest checkpoint of this worktree: its event, clock time, age, and whether it has left this computer. */
export function checkpointLines(found, now) {
  if (!found) return ["  Newest checkpoint: none yet for this worktree (one is written when a session starts and as files change)"];
  const { body } = found;
  const times = clockTimes(body.capturedAt);
  const files = Array.isArray(body.changedFiles) ? body.changedFiles : [];
  const where = found.state === "queued"
    ? "Queued on this computer, not uploaded yet: it uploads at the next session start in this repository."
    : `Uploaded to Hypher at ${clockTimes(found.uploadedAt).local} local.`;
  return [
    `  Newest checkpoint: ${body.event} · ${times.local} local (${times.utc} UTC) · ${ageWords(now - body.capturedAt)}`,
    `                     ${where}`,
    `                     ${files.length ? `files: ${files.slice(0, 12).join(", ")}${files.length > 12 ? ` (+${files.length - 12} more)` : ""}` : "no changed files"}`,
  ];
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
  if (identity.repository && identity.branch) {
    for (const line of checkpointLines(newestCheckpoint(env, identity.repository, identity.branch), Date.now())) io.out(line);
  }
  return 0;
}
