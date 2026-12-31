/**
 * Cloud mode (M3 slice 5): a Claude Code cloud session, started by the repository's committed kit
 * (`hypher init --repo`). It is on when `CLAUDE_CODE_REMOTE=true` and the key is the one from
 * `HYPHER_API_KEY` (a container has no Keychain). Three things differ from a laptop, and nothing else does:
 *
 * - No link file exists in a fresh container. A repository a human linked in Hypher is linked here without a click
 *   (`findLink`, as on a laptop), and the answer is
 *   kept in the container's `~/.hypher`. A repository nobody linked uploads nothing and says so in one line. Hypher
 *   never creates a project.
 * - The container's disk dies with the session, so a checkpoint uploads at once instead of at the next session: at
 *   most one upload a minute per repository and branch (a newer queued checkpoint replaces an older one, so the
 *   newest wins), and `Stop`, `PreCompact`, and `SessionEnd` always try.
 * - The seal request names `hypher seal` in the shell first (see hooks/index.mjs): no signed-in MCP entry exists.
 */
import path from "node:path";
import { createClient, describeUnavailable, HypherRejected, HypherUnavailable } from "./api.mjs";
import { linkFor, removeLink, saveLink } from "./config.mjs";
import { loadCredential } from "./credentials.mjs";
import { paths } from "./env.mjs";
import { readJson, sha256, writeJson } from "./fsutil.mjs";
import { flushOutbox } from "./outbox.mjs";
import { normalizeGitHubRepo } from "../vendor/hypher-git.mjs";

/** One upload a minute per repository and branch, outside the three events that always try. */
export const UPLOAD_WINDOW_MS = 60_000;
/** After an unmatched or unreachable answer, how long a hook that is not a session start waits before asking again. */
const UNAVAILABLE_RETRY_MS = 60_000;

/** True in any Claude Code cloud session, with or without a key. */
export function inCloud(env = process.env) {
  return env?.CLAUDE_CODE_REMOTE === "true";
}

/** Cloud mode: a cloud session whose key is `HYPHER_API_KEY`. The cheap test goes first: a laptop never reads a credential here. */
export function cloudMode(env = process.env) {
  return inCloud(env) && loadCredential(env).source === "HYPHER_API_KEY";
}

export const CLOUD_NOT_CONNECTED_LINE =
  "Hypher is not connected in this cloud session; starting without it. Add HYPHER_API_KEY (a Hypher API key) to the cloud environment.";

export function cloudUnlinkedLine(repository, status) {
  if (status === "ambiguous") return ambiguousLinkLine(repository);
  return `Hypher: ${String(repository).slice(0, 200)} is not linked to a Hypher project, so nothing is uploaded from this session. A person links it in Settings → Integrations at hypher.app; Hypher never creates a project on its own.`;
}

export function ambiguousLinkLine(repository) {
  return `Hypher: ${String(repository).slice(0, 200)} is linked to more than one Hypher project, so none was picked and nothing was shared. Keep one link in Settings → Integrations at hypher.app.`;
}

function cloudFile(env, name) {
  return path.join(paths(env).stateDir, "cloud", name);
}

function readMap(file) {
  const value = readJson(file, null);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/** Only an actual project list can establish that a previous link has been removed. */
export async function accountProjects(client) {
  const { structured } = await client.tool("list_projects", {});
  const projects = structured.projects;
  if (!Array.isArray(projects) || projects.some((project) => typeof project?.id !== "string" || !project.id ||
    (project.githubRepo != null && typeof project.githubRepo !== "string"))) {
    throw new HypherUnavailable(client.base, "Hypher did not return a project list.");
  }
  return projects;
}

function remember(env, repository, status, now) {
  if (!inCloud(env)) return;
  const file = cloudFile(env, "resolve.json");
  try {
    writeJson(file, { ...readMap(file), [repository.toLowerCase()]: { status, at: now } }, { mode: 0o600 });
  } catch {
    // Only saves a request; never fail a hook over it.
  }
}

/** Match on this computer. A prior automatic match is not a human choice between competing projects. */
export function reconcileLink(env, repository, projects, now = Date.now()) {
  const known = linkFor(repository, env);
  const wanted = repository.toLowerCase();
  const links = projects
    .filter((project) => normalizeGitHubRepo(project.githubRepo)?.toLowerCase() === wanted)
    .map((project) => ({ projectId: project.id, projectName: project.name }));
  const selected = links.find((link) => link.projectId === known?.projectId);
  if (selected && known.source !== "account") return { link: selected, status: "linked", multiple: links.length > 1 };
  if (links.length === 1) {
    if (!selected || known.projectName !== selected.projectName) saveLink(repository, { ...links[0], source: "account" }, env);
    return { link: linkFor(repository, env), status: "linked" };
  }
  if (known) removeLink(repository, env);
  const status = links.length ? "ambiguous" : "unmatched";
  remember(env, repository, status, now);
  return { link: null, status };
}

/**
 * The project this repository is linked to: the link file first, then the link a person made in Hypher, which is kept
 * in the link file. One yes per repository covers every computer connected to the account.
 *
 * On a laptop only a session start or a resume (`force`) asks; other hooks read the link file and stay off the network.
 * In cloud mode any hook asks, unless the last answer was "no project" or "more than one", or a failure in the last
 * minute, so a repository with no usable link costs one request per session start, not one per edit.
 *
 * A server refusal is different from a normal lookup. Bypass both caches and
 * return a replacement only when the account actually names a different project.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} repository owner/repo
 * @param {{ force?: boolean, now?: number, timeoutMs?: number, refused?: { projectId: string } }} [options]
 * @returns {Promise<{ link: object | null, status: "linked" | "unlinked" | "unmatched" | "ambiguous" | "not-connected" | "unavailable" | "rejected", error?: string, unavailable?: object }>}
 */
export async function findLink(env, repository, { force = false, now = Date.now(), timeoutMs = 2_500, refused } = {}) {
  if (refused) {
    const projects = await accountProjects(createClient({ env, timeoutMs }));
    const fresh = reconcileLink(env, repository, projects, now);
    return fresh.link?.projectId === refused.projectId ? { link: null, status: "linked" } : fresh;
  }
  const known = linkFor(repository, env);
  if (known) return { link: known, status: "linked" };
  const cloud = inCloud(env);
  if (!cloud && !force) return { link: null, status: "unlinked" };
  const client = createClient({ env, timeoutMs });
  if (!client.apiKey) return { link: null, status: "not-connected" };

  const file = cloudFile(env, "resolve.json");
  const key = String(repository).toLowerCase();
  const before = readMap(file)[key];
  if (!force && before) {
    if (["unmatched", "ambiguous"].includes(before.status)) return { link: null, status: before.status };
    if (now >= before.at && now - before.at < UNAVAILABLE_RETRY_MS) return { link: null, status: before.status };
  }
  try {
    return reconcileLink(env, repository, await accountProjects(client), now);
  } catch (error) {
    if (error instanceof HypherUnavailable) {
      remember(env, repository, "unavailable", now);
      return { link: null, status: "unavailable", unavailable: describeUnavailable(error) };
    }
    if (error instanceof HypherRejected) {
      remember(env, repository, "rejected", now);
      return { link: null, status: "rejected", error: error.message, httpStatus: error.status };
    }
    throw error;
  }
}

function uploadWindowFile(env) {
  return cloudFile(env, "upload.json");
}

/**
 * True, and counted, when a checkpoint of this repository and branch may upload now; false inside the minute after the
 * last one. Counted before the request, so two hooks started together do not both upload. A time in the future (a
 * clock that moved back) does not block.
 */
export function claimUpload(env, key, now) {
  const file = uploadWindowFile(env);
  const all = readMap(file);
  const hash = sha256(String(key)).slice(0, 20);
  const last = all[hash];
  if (typeof last === "number" && now >= last && now - last < UPLOAD_WINDOW_MS) return false;
  writeJson(file, { ...all, [hash]: now }, { mode: 0o600 });
  return true;
}

/**
 * Upload what is queued. `always` is for `Stop`, `PreCompact`, and `SessionEnd`: no window, no wait for a retry
 * time. Anything else uploads at most once a minute per repository and branch; a checkpoint that waits stays
 * queued, and a newer one replaces it there.
 * @param {NodeJS.ProcessEnv} env
 * @param {{ repository: string, branch: string }} snapshot
 * @param {{ always?: boolean, now?: number, timeoutMs?: number }} [options]
 */
export async function uploadNow(env, snapshot, { always = false, now = Date.now(), timeoutMs = 2_500 } = {}) {
  const key = `${snapshot.repository.toLowerCase()}#${snapshot.branch}`;
  if (!always && !claimUpload(env, key, now)) return null;
  if (always) {
    try {
      claimUpload(env, key, now);
    } catch {
      // The window is a convenience here.
    }
  }
  return await flushOutbox(createClient({ env, timeoutMs }), { env, now, force: always }).catch(() => null);
}
