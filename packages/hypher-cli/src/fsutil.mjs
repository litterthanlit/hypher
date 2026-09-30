import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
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

/** Write through a temp file and rename, so a crash never leaves half a file. */
export function writeAtomic(file, data, { mode } = {}) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, data, mode ? { mode } : undefined);
  if (mode) chmodSync(tmp, mode);
  renameSync(tmp, file);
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

/** Stable JSON: object keys sorted, so equal content hashes equally. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
