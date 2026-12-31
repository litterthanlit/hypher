/**
 * The hook credential: a named, revocable Hypher API key.
 *
 * Stores: the macOS Keychain (through `security -i`, so the key goes in over
 * stdin and never into an argument list), libsecret (`secret-tool store`
 * reads stdin), else a 0600 file. HYPHER_CREDENTIAL_STORE picks one for
 * tests (`file`, `keychain`, `libsecret`, `none`). With no store at all, as
 * in a container, HYPHER_API_KEY is read. No command prints the key.
 *
 * Self-contained on purpose: the Cursor plugin vendors this file
 * (extensions/cursor/scripts/vendor/hypher-credentials.mjs, refreshed with
 * `node script/sync-hypher-git.mjs`), so its hooks use the same key.
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const SERVICE = "hypher-cli";
const ACCOUNT = "api-key";
const KEY_SHAPE = /^hyp_[A-Za-z0-9]{16,128}$/;

/** ~/.hypher/credentials, honoring HYPHER_HOME and HOME. */
export function credentialsFile(env = process.env) {
  const home = env.HOME || os.homedir();
  return path.join(env.HYPHER_HOME || path.join(home, ".hypher"), "credentials");
}

const PATH_CACHE = new Map();

function onPath(bin, env) {
  const key = `${bin}\0${env?.PATH ?? ""}`;
  if (PATH_CACHE.has(key)) return PATH_CACHE.get(key);
  const result = spawnSync("sh", ["-c", `command -v ${bin}`], { env, encoding: "utf8" });
  const found = result.status === 0 && Boolean(result.stdout.trim());
  PATH_CACHE.set(key, found);
  return found;
}

/** @param {NodeJS.ProcessEnv} env @returns {"keychain" | "libsecret" | "file" | "none"} */
export function credentialStore(env = process.env) {
  const chosen = String(env.HYPHER_CREDENTIAL_STORE || "").trim();
  if (["keychain", "libsecret", "file", "none"].includes(chosen)) return /** @type {any} */ (chosen);
  if (process.platform === "darwin" && onPath("security", env)) return "keychain";
  if (process.platform === "linux" && env.DBUS_SESSION_BUS_ADDRESS && onPath("secret-tool", env)) return "libsecret";
  return "file";
}

/** The human step a store needs, as one line, or null. */
export function credentialPromptLine(store) {
  if (store === "keychain") return "macOS may ask once to let Hypher use the keychain. Click Always Allow.";
  if (store === "libsecret") return "Your keyring may ask once to unlock. Unlock it to store the Hypher key.";
  return null;
}

export function isApiKeyShape(value) {
  return KEY_SHAPE.test(String(value ?? ""));
}

function readFileKey(env) {
  try {
    return JSON.parse(readFileSync(credentialsFile(env), "utf8"))?.apiKey ?? null;
  } catch {
    return null;
  }
}

function writeFileKey(apiKey, env) {
  const file = credentialsFile(env);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, `${JSON.stringify({ apiKey }, null, 2)}\n`);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

/**
 * @param {string} apiKey
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ ok: boolean, store: string, error?: string }}
 */
export function saveCredential(apiKey, env = process.env) {
  if (!isApiKeyShape(apiKey)) return { ok: false, store: "none", error: "The server returned a key in an unexpected shape." };
  const store = credentialStore(env);
  if (store === "none") return { ok: false, store, error: "No credential store. Set HYPHER_API_KEY in the hook environment." };
  if (store === "keychain") {
    const result = spawnSync("security", ["-i"], {
      input: `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -l "Hypher CLI" -w ${apiKey}\n`,
      env,
      encoding: "utf8",
      timeout: 60_000,
    });
    return result.status === 0 ? { ok: true, store } : { ok: false, store, error: "The keychain refused the key." };
  }
  if (store === "libsecret") {
    const result = spawnSync("secret-tool", ["store", "--label=Hypher CLI", "service", SERVICE, "account", ACCOUNT], {
      input: apiKey,
      env,
      encoding: "utf8",
      timeout: 60_000,
    });
    return result.status === 0 ? { ok: true, store } : { ok: false, store, error: "The keyring refused the key." };
  }
  try {
    writeFileKey(apiKey, env);
  } catch {
    return { ok: false, store, error: "Hypher could not save the key to its credential file." };
  }
  return { ok: true, store };
}

/** @returns {{ apiKey: string | null, source: string }} */
export function loadCredential(env = process.env) {
  const store = credentialStore(env);
  let apiKey = null;
  if (store === "keychain") {
    const result = spawnSync("security", ["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"], {
      env, encoding: "utf8", timeout: 5_000,
    });
    if (result.status === 0) apiKey = result.stdout.trim();
  } else if (store === "libsecret") {
    const result = spawnSync("secret-tool", ["lookup", "service", SERVICE, "account", ACCOUNT], {
      env, encoding: "utf8", timeout: 5_000,
    });
    if (result.status === 0) apiKey = result.stdout.trim();
  } else if (store === "file") {
    apiKey = readFileKey(env);
  }
  if (isApiKeyShape(apiKey)) return { apiKey, source: store };
  const fromEnv = String(env.HYPHER_API_KEY ?? "").trim();
  if (isApiKeyShape(fromEnv)) return { apiKey: fromEnv, source: "HYPHER_API_KEY" };
  return { apiKey: null, source: store };
}

export function deleteCredential(env = process.env) {
  const store = credentialStore(env);
  if (store === "keychain") {
    spawnSync("security", ["delete-generic-password", "-s", SERVICE, "-a", ACCOUNT], { env, stdio: "ignore", timeout: 10_000 });
  } else if (store === "libsecret") {
    spawnSync("secret-tool", ["clear", "service", SERVICE, "account", ACCOUNT], { env, stdio: "ignore", timeout: 10_000 });
  }
  rmSync(credentialsFile(env), { force: true });
  return store;
}
