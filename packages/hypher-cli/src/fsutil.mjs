import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import path from "node:path";

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function fileSha256(file) {
  const bytes = readBytes(file);
  return bytes ? sha256(bytes) : null;
}

/** @returns {Buffer | null} */
export function readBytes(file) {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}

export function readJson(file, fallback = null) {
  const bytes = readBytes(file);
  if (!bytes) return fallback;
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return fallback;
  }
}

/**
 * A JSON object from a file `init` is about to merge into. A missing or blank
 * file reads as {}. A file that is there but is not a JSON object is not
 * readable: the caller must leave it alone, never write over it.
 * @returns {{ ok: true, value: Record<string, unknown> } | { ok: false }}
 */
export function readJsonObject(file) {
  const bytes = readBytes(file);
  const text = bytes ? bytes.toString("utf8") : "";
  if (text.trim() === "") return { ok: true, value: {} };
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return { ok: true, value };
  } catch {
    // Falls through: not JSON.
  }
  return { ok: false };
}

/** Where a write to `file` lands: the target when `file` is a symlink, so a dotfile manager's link stays a link. */
function writeTarget(file) {
  try {
    return lstatSync(file).isSymbolicLink() ? realpathSync(file) : file;
  } catch {
    // Missing, or a link that points nowhere: write the path itself.
    return file;
  }
}

/** The permissions a rewrite keeps: the file's own, when it exists. */
function existingMode(file) {
  try {
    return statSync(file).mode & 0o777;
  } catch {
    return undefined;
  }
}

/**
 * Write through a temp file and rename, so a crash never leaves half a file.
 * A symlink is followed, and a file keeps its permissions unless `mode` says otherwise.
 */
export function writeAtomic(file, data, { mode } = {}) {
  const target = writeTarget(file);
  mkdirSync(path.dirname(target), { recursive: true });
  const keep = mode ?? existingMode(target);
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, data, keep ? { mode: keep } : undefined);
  if (keep) chmodSync(tmp, keep);
  renameSync(tmp, target);
}

export function writeJson(file, value, options) {
  writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`, options);
}

export function removeFile(file) {
  rmSync(file, { force: true });
}

export function exists(file) {
  return existsSync(file);
}

function isProcessDead(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return err?.code === "ESRCH";
  }
}

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback spin if SharedArrayBuffer is disabled.
    }
  }
}

/**
 * Serialize read-modify-write critical sections across concurrent hook/MCP processes
 * using an exclusive `O_CREAT | O_EXCL` lockfile (`<file>.lock`), recovering cleanly
 * from dead PIDs or stale locks.
 */
export function withFileLock(file, fn, { staleMs = 15_000, timeoutMs = 2_000 } = {}) {
  const lockFile = `${file}.lock`;
  mkdirSync(path.dirname(lockFile), { recursive: true });
  const token = randomBytes(6).toString("hex");
  const deadline = Date.now() + timeoutMs;
  let acquired = false;

  while (true) {
    try {
      const fd = openSync(lockFile, "wx", 0o600);
      try {
        writeSync(fd, `${JSON.stringify({ pid: process.pid, token, at: Date.now() })}\n`);
      } finally {
        closeSync(fd);
      }
      acquired = true;
      break;
    } catch (err) {
      if (err?.code !== "EEXIST") break;
      let shouldRemove = false;
      try {
        const st = statSync(lockFile);
        if (Date.now() - st.mtimeMs > staleMs) shouldRemove = true;
      } catch {
        continue;
      }
      if (!shouldRemove) {
        const holder = readJson(lockFile, null);
        if (holder && isProcessDead(holder.pid)) shouldRemove = true;
      }
      if (shouldRemove || Date.now() >= deadline) {
        rmSync(lockFile, { force: true });
        if (Date.now() >= deadline) break;
        continue;
      }
      sleepSync(10);
    }
  }

  try {
    return fn();
  } finally {
    if (acquired) {
      try {
        const current = readJson(lockFile, null);
        if (!current || current.token === token) rmSync(lockFile, { force: true });
      } catch {
        rmSync(lockFile, { force: true });
      }
    }
  }
}

/** Stable JSON: object keys sorted, so equal content hashes equally. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
