/**
 * Local macOS Touch ID human presence (`hyh_<64 hex>`) for terminal `hypher approve`,
 * `hypher retire`, `hypher dont`, and `hypher seed`.
 *
 * Security invariants:
 * 1. `hyh_` tokens are NEVER written to `~/.hypher/credentials` or any plain file.
 * 2. Stored exclusively in macOS Keychain with `kSecAccessControlBiometryCurrentSet`
 *    so macOS LocalAuthentication / Secure Enclave gates every read on a live physical
 *    Touch ID press (and invalidates the item if fingerprints change).
 * 3. Non-TTY shells and agent subshells (`CLAUDECODE`, `CODEX_SANDBOX`, `CURSOR_AGENT`, `CI`)
 *    never prompt Touch ID and never read `hyh_`.
 */
import { spawnSync } from "node:child_process";

const HUMAN_SERVICE = "com.hypher.cli.human-presence";
const HUMAN_ACCOUNT = "human-token";
const HUMAN_TOKEN_RE = /^hyh_[0-9a-f]{64}$/;

export function isHumanTokenShape(value) {
  return HUMAN_TOKEN_RE.test(String(value ?? "").trim());
}

/**
 * True only in an interactive human macOS terminal outside agent harnesses and CI.
 * @param {{ isTTY?: boolean, env?: NodeJS.ProcessEnv, platform?: string }} [options]
 */
export function canPromptTouchId({ isTTY, env = process.env, platform = process.platform } = {}) {
  if (platform !== "darwin") return false;
  if (!isTTY) return false;
  if (
    env?.CLAUDECODE ||
    env?.CLAUDE_CODE_REMOTE ||
    env?.CODEX_SANDBOX ||
    env?.CURSOR_AGENT ||
    env?.CI ||
    env?.HYPHER_NO_TOUCH_ID
  ) {
    return false;
  }
  return true;
}

const SWIFT_SAVE = `
import Foundation
import Security

let data = FileHandle.standardInput.readDataToEndOfFile()
guard let raw = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
      !raw.isEmpty,
      let secret = raw.data(using: .utf8) else {
  exit(2)
}
let service = "${HUMAN_SERVICE}"
let account = "${HUMAN_ACCOUNT}"
let deleteQuery: [String: Any] = [
  kSecClass as String: kSecClassGenericPassword,
  kSecAttrService as String: service,
  kSecAttrAccount as String: account,
]
SecItemDelete(deleteQuery as CFDictionary)

var err: Unmanaged<CFError>?
guard let access = SecAccessControlCreateWithFlags(
  nil,
  kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
  .biometryCurrentSet,
  &err
) else {
  exit(3)
}
let addQuery: [String: Any] = [
  kSecClass as String: kSecClassGenericPassword,
  kSecAttrService as String: service,
  kSecAttrAccount as String: account,
  kSecAttrAccessControl as String: access,
  kSecValueData as String: secret,
]
let status = SecItemAdd(addQuery as CFDictionary, nil)
exit(status == errSecSuccess ? 0 : 4)
`;

const SWIFT_UNLOCK = `
import Foundation
import Security
import LocalAuthentication

let reason = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "confirm this Hypher action"
let context = LAContext()
context.localizedReason = reason

let query: [String: Any] = [
  kSecClass as String: kSecClassGenericPassword,
  kSecAttrService as String: "${HUMAN_SERVICE}",
  kSecAttrAccount as String: "${HUMAN_ACCOUNT}",
  kSecReturnData as String: true,
  kSecMatchLimit as String: kSecMatchLimitOne,
  kSecUseAuthenticationContext as String: context,
]
var item: CFTypeRef?
let status = SecItemCopyMatching(query as CFDictionary, &item)
guard status == errSecSuccess,
      let data = item as? Data,
      let token = String(data: data, encoding: .utf8) else {
  exit(status == errSecItemNotFound ? 2 : 3)
}
FileHandle.standardOutput.write(Data(token.utf8))
exit(0)
`;

const SWIFT_DELETE = `
import Foundation
import Security

let query: [String: Any] = [
  kSecClass as String: kSecClassGenericPassword,
  kSecAttrService as String: "${HUMAN_SERVICE}",
  kSecAttrAccount as String: "${HUMAN_ACCOUNT}",
]
SecItemDelete(query as CFDictionary)
exit(0)
`;

/**
 * Enroll a `hyh_` human presence token into biometric-gated macOS Keychain.
 * Never falls back to plain files.
 */
export function saveHumanToken(token, env = process.env, { platform = process.platform } = {}) {
  const clean = String(token ?? "").trim();
  if (!isHumanTokenShape(clean)) return false;
  if (platform !== "darwin" || env?.HYPHER_NO_TOUCH_ID) return false;
  const res = spawnSync("swift", ["-e", SWIFT_SAVE], {
    input: clean,
    env,
    encoding: "utf8",
    stdio: ["pipe", "ignore", "ignore"],
    timeout: 15_000,
  });
  return res.status === 0;
}

/**
 * Prompt Touch ID to unlock the stored `hyh_` token for one human action.
 * @returns {{ ok: true, token: string } | { ok: false, reason: string }}
 */
export function unlockHumanToken(
  reason = "confirm this Hypher action",
  env = process.env,
  { isTTY = true, platform = process.platform } = {}
) {
  if (!canPromptTouchId({ isTTY, env, platform })) {
    return { ok: false, reason: "unavailable" };
  }
  const cleanReason = String(reason ?? "confirm this Hypher action").slice(0, 120);
  const res = spawnSync("swift", ["-e", SWIFT_UNLOCK, cleanReason], {
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 30_000,
  });
  if (res.status !== 0) {
    return { ok: false, reason: res.status === 2 ? "not-enrolled" : "cancelled" };
  }
  const token = String(res.stdout ?? "").trim();
  if (!isHumanTokenShape(token)) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, token };
}

/** Delete any enrolled Touch ID token from macOS Keychain (`hypher uninstall`). */
export function deleteHumanToken(env = process.env, { platform = process.platform } = {}) {
  if (platform !== "darwin") return false;
  const res = spawnSync("swift", ["-e", SWIFT_DELETE], {
    env,
    stdio: "ignore",
    timeout: 10_000,
  });
  return res.status === 0;
}
