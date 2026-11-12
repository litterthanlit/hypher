/**
 * The install manifest: every change `init` made, so `uninstall` removes
 * exactly that. A file nothing else touched since goes back to its original
 * bytes. A file changed since keeps those changes and loses only Hypher's
 * entries. A backup is never restored over later edits.
 */
import { mkdirSync, rmdirSync, readdirSync } from "node:fs";
import { paths } from "./env.mjs";
import { exists, readBytes, readJson, removeFile, sha256, writeAtomic, writeJson } from "./fsutil.mjs";

/**
 * @typedef {object} FileEntry
 * @property {"file"} kind
 * @property {string} path
 * @property {string} role What the change is, for the printout and for the cleaner.
 * @property {string | null} originalBase64 Bytes before the first install, or null when the file did not exist.
 * @property {string} afterSha256 Hash right after the latest install.
 * @property {boolean} [editedSinceInstall] Set when a later install found the file changed since the one before. The original is then older than those edits, so uninstall cleans and never restores.
 * @property {string[]} createdDirs Directories init created for this file, deepest first.
 */

export function readManifest(env = process.env) {
  const manifest = readJson(paths(env).manifest);
  if (manifest && Array.isArray(manifest.entries)) return manifest;
  return { version: 1, entries: [] };
}

export function writeManifest(manifest, env = process.env) {
  writeJson(paths(env).manifest, manifest, { mode: 0o600 });
}

/** Directories that `mkdir -p` would create for `dir`, deepest first. */
export function missingDirs(dir) {
  const missing = [];
  let current = dir;
  while (current && !exists(current)) {
    missing.push(current);
    const parent = current.replace(/\/[^/]+\/?$/, "");
    if (parent === current || !parent) break;
    current = parent;
  }
  return missing;
}

/**
 * Write `next` to `file` and record it. The first install keeps the original
 * bytes; later installs move the after-hash, and mark the file when it was edited in between.
 * @param {{ entries: any[] }} manifest
 * @param {string} file
 * @param {string | Buffer} next
 * @param {string} role
 * @returns {"added" | "unchanged" | "updated"}
 */
export function writeTrackedFile(manifest, file, next, role) {
  const before = readBytes(file);
  const bytes = Buffer.isBuffer(next) ? next : Buffer.from(next, "utf8");
  const existing = manifest.entries.find((entry) => entry.kind === "file" && entry.path === file);
  // Changed since the last install: the kept original predates those edits,
  // so from here on uninstall may only clean this file, never restore it.
  if (existing && before && sha256(before) !== existing.afterSha256) existing.editedSinceInstall = true;
  if (before && before.equals(bytes)) {
    if (existing) existing.afterSha256 = sha256(bytes);
    return "unchanged";
  }
  const dir = file.replace(/\/[^/]+$/, "");
  const createdDirs = missingDirs(dir);
  mkdirSync(dir, { recursive: true });
  writeAtomic(file, bytes);
  if (existing) {
    existing.afterSha256 = sha256(bytes);
    return "updated";
  }
  manifest.entries.push({
    kind: "file",
    path: file,
    role,
    originalBase64: before ? before.toString("base64") : null,
    afterSha256: sha256(bytes),
    createdDirs,
  });
  return "added";
}

export function recordEntry(manifest, entry) {
  const same = manifest.entries.findIndex((item) => item.kind === entry.kind && item.id === entry.id);
  if (same >= 0) manifest.entries[same] = { ...manifest.entries[same], ...entry };
  else manifest.entries.push(entry);
}

function removeEmptyDirs(dirs) {
  for (const dir of dirs ?? []) {
    try {
      if (readdirSync(dir).length === 0) rmdirSync(dir);
    } catch {
      // Gone already, or not empty: leave it.
    }
  }
}

/**
 * Undo one tracked file.
 * @param {FileEntry} entry
 * @param {(text: string) => string | null} clean Removes Hypher's entries from edited content; null deletes nothing.
 * @returns {"restored" | "removed" | "cleaned" | "missing"}
 */
export function undoTrackedFile(entry, clean) {
  const current = readBytes(entry.path);
  if (!current) {
    removeEmptyDirs(entry.createdDirs);
    return "missing";
  }
  if (!entry.editedSinceInstall && sha256(current) === entry.afterSha256) {
    if (entry.originalBase64 === null) {
      removeFile(entry.path);
      removeEmptyDirs(entry.createdDirs);
      return "removed";
    }
    writeAtomic(entry.path, Buffer.from(entry.originalBase64, "base64"));
    return "restored";
  }
  const cleaned = clean(current.toString("utf8"));
  // A file init created, with nothing left once Hypher's entries are out, goes away.
  if (cleaned === "" && entry.originalBase64 === null) {
    removeFile(entry.path);
    removeEmptyDirs(entry.createdDirs);
    return "removed";
  }
  if (cleaned !== null && cleaned !== current.toString("utf8")) writeAtomic(entry.path, cleaned);
  return "cleaned";
}
