/**
 * Non-blocking cached CLI version check notice (WS-2.7).
 *
 * Records the `x-hypher-latest-cli` response header whenever Hypher answers a
 * request (zero extra outbound requests, zero external hosts). `hypher status`
 * and `hypher doctor` read the local cache and show a one-line notice if a
 * newer version is available. Hooks never read or print this.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CLI_VERSION, paths } from "./env.mjs";

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
export const VERSION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** Compare two `major.minor.patch` strings. Returns -1, 0, or 1, or null if either is invalid. */
export function compareSemver(a, b) {
  const ma = SEMVER_RE.exec(String(a ?? "").trim());
  const mb = SEMVER_RE.exec(String(b ?? "").trim());
  if (!ma || !mb) return null;
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(ma[i]) - Number(mb[i]);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/** Save a valid `x-hypher-latest-cli` header value into `~/.hypher/state/version-check.json`. Never throws. */
export function recordLatestVersionHeader(headerValue, env = process.env, now = Date.now()) {
  if (env.HYPHER_NO_UPDATE_CHECK === "1") return false;
  const latest = String(headerValue ?? "").trim();
  if (!SEMVER_RE.test(latest)) return false;
  try {
    const file = paths(env).versionCheck;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ latest, checkedAt: now })}\n`, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

/** Read the cached latest version if present, valid, and not expired. */
export function readCachedLatestVersion(env = process.env, now = Date.now()) {
  if (env.HYPHER_NO_UPDATE_CHECK === "1") return null;
  try {
    const raw = JSON.parse(readFileSync(paths(env).versionCheck, "utf8"));
    if (!raw || typeof raw !== "object") return null;
    if (typeof raw.latest !== "string" || !SEMVER_RE.test(raw.latest)) return null;
    if (typeof raw.checkedAt !== "number" || !Number.isFinite(raw.checkedAt)) return null;
    if (now - raw.checkedAt > VERSION_CACHE_TTL_MS) return null;
    return raw.latest;
  } catch {
    return null;
  }
}

/**
 * Returns a short update notice when the cached latest version is newer than
 * `currentVersion`, or `null` otherwise.
 */
export function staleCliNotice(env = process.env, currentVersion = CLI_VERSION, now = Date.now()) {
  const latest = readCachedLatestVersion(env, now);
  if (!latest) return null;
  const cmp = compareSemver(latest, currentVersion);
  if (cmp !== 1) return null;
  return {
    latest,
    current: currentVersion,
    text: `@litterthanlit/hypher-cli ${latest} is available (you have ${currentVersion})`,
    fix: "run `npx @litterthanlit/hypher-cli@latest init` to update.",
  };
}
