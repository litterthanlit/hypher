/**
 * `hypher status`: what is installed, and with --last, exactly what was last
 * sent to Hypher (the local copy of the request body, never the key).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CLI_VERSION, paths } from "../env.mjs";
import { cloudMode } from "../cloud.mjs";
import { readConfig, linkFor } from "../config.mjs";
import { loadCredential } from "../credentials.mjs";
import { listOutbox, newestCheckpoint, outboxDroppedCount } from "../outbox.mjs";
import { inspectRepoKit } from "../repoKit.mjs";
import { readStartOutcome, startOutcomeLine } from "../startOutcome.mjs";
import { staleCliNotice } from "../versionCheck.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";

/** The newest line of the sent log that parses. A damaged line (a crash mid-write, an older CLI's cut line) is skipped. */
export function lastSent(env) {
  let lines;
  try {
    lines = readFileSync(paths(env).sentLog, "utf8").split("\n");
  } catch {
    return null;
  }
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].trim()) continue;
    try {
      return JSON.parse(lines[i]);
    } catch {
      // Not this one: try the line before it.
    }
  }
  return null;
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

/** How this copy of the CLI got here, from the file it runs from: an npm global install, a one-off `npx`, or a checkout. */
export function installRoute(file) {
  const where = String(file).replaceAll("\\", "/");
  if (!where.includes("/node_modules/@litterthanlit/hypher-cli/")) return "this checkout";
  return where.includes("/_npx/") ? "npx" : "npm global";
}

/** The "Installed:" text. In a cloud session with the repo kit the kit installed the CLI, not `hypher init`. */
function installedText(env, config, repoRoot) {
  if (cloudMode(env) && repoRoot && inspectRepoKit(repoRoot).state === "present") {
    return `repo kit (${installRoute(fileURLToPath(import.meta.url))}) · ${CLI_VERSION}`;
  }
  return config?.installedVersion ? `${config.installedVersion} at ${paths(env).shim}` : "no (run hypher init)";
}

/** The "Last session start:" text: the outcome the last session start recorded, or that none has. */
function lastStartText(env, now) {
  const outcome = readStartOutcome(env);
  return outcome ? startOutcomeLine(outcome, now) : "none recorded yet";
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
  const dropped = outboxDroppedCount(env);
  const update = staleCliNotice(env, CLI_VERSION);
  io.out(`hypher ${CLI_VERSION} · Pilot · M0 switch & M2 ledger recorded; Pull the plug not yet recorded`);
  if (update) io.out(`  Update:     ${update.text}; ${update.fix}`);
  io.out(`  Installed:  ${installedText(env, config, identity.root)}`);
  io.out(`  Connected:  ${credential.apiKey ? `yes · key "${config?.keyName ?? "Hypher CLI"}" (${credential.source})` : "no"}`);
  io.out(`  Repository: ${identity.repository ?? "none"}${identity.repository ? (link ? ` → "${link.projectName}"` : " (not linked; run hypher link)") : ""}`);
  io.out(`  Outbox:     ${listOutbox(env).length} checkpoint(s) waiting${dropped > 0 ? ` (${dropped} dropped)` : ""}`);
  io.out(`  Last session start: ${lastStartText(env, Date.now())}`);
  if (identity.repository && identity.branch) {
    for (const line of checkpointLines(newestCheckpoint(env, identity.repository, identity.branch), Date.now())) io.out(line);
  }
  return 0;
}
