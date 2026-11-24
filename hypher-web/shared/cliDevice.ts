/**
 * One-click connect for the Hypher CLI, device-style (RFC 8628). Hooks cannot
 * see the OAuth token Claude Code or Codex keeps after the M0a sign-in, so the
 * CLI gets its own named, revocable API key, once, after a signed-in builder
 * compares a short code and approves. Pure logic shared by the Convex module,
 * the Next.js routes, and the rehearsal stub.
 */

export const DEVICE_CODE_TTL_MS = 10 * 60_000;
export const DEVICE_POLL_INTERVAL_S = 5;
export const DEVICE_ACTION_POLL_INTERVAL_S = 1;
/** Starts allowed per client address per window (RFC 8628 §5.2 brute force). */
export const DEVICE_START_LIMIT = { requests: 10, windowMs: 10 * 60_000 };
/** Wrong-code approvals allowed per user per window. */
export const DEVICE_APPROVE_LIMIT = { requests: 10, windowMs: 10 * 60_000 };

/** No 0/O, 1/I/L, so a code read aloud or retyped survives. */
export const USER_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const USER_CODE_LENGTH = 6;

export type DevicePurpose = "connect" | "link" | "approve" | "retire";
export type DeviceGrantStatus = "pending" | "approved" | "denied" | "consumed";

export type DeviceGrant = {
  userCode: string;
  deviceCodeHash: string;
  purpose: DevicePurpose;
  machineName: string;
  repository?: string;
  /** For `link`/`approve`/`retire`: the account whose key asked. Only that account may approve. */
  requestedByUserId?: string;
  requestedAt: number;
  expiresAt: number;
  requestIp?: string;
  requestUserAgent?: string;
  status: DeviceGrantStatus;
  userId?: string;
  approvedAt?: number;
  projectId?: string;
  projectName?: string;
  itemId?: string;
  itemText?: string;
  branch?: string;
  reason?: string;
  resultRevision?: number;
  resultCode?: string;
  lastPolledAt?: number;
};

/** `random(n)` returns n cryptographically random bytes. */
export function generateUserCode(random: (size: number) => Uint8Array): string {
  const bytes = random(USER_CODE_LENGTH * 2);
  let code = "";
  for (let index = 0; code.length < USER_CODE_LENGTH && index < bytes.length; index += 1) {
    // Rejection sampling keeps every letter equally likely.
    const limit = 256 - (256 % USER_CODE_ALPHABET.length);
    if (bytes[index] < limit) code += USER_CODE_ALPHABET[bytes[index] % USER_CODE_ALPHABET.length];
  }
  while (code.length < USER_CODE_LENGTH) code += USER_CODE_ALPHABET[random(1)[0] % USER_CODE_ALPHABET.length];
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

/** A high-entropy code the CLI polls with and never shows. */
export function generateDeviceCode(random: (size: number) => Uint8Array): string {
  return `hdc_${Array.from(random(32), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** "kq7 m2p", "KQ7M2P", "kq7-m2p" → "KQ7-M2P"; anything else → null. */
export function normalizeUserCode(input: unknown): string | null {
  const raw = String(input ?? "").toUpperCase().replace(/[\s-]+/g, "");
  if (raw.length !== USER_CODE_LENGTH) return null;
  for (const char of raw) if (!USER_CODE_ALPHABET.includes(char)) return null;
  return `${raw.slice(0, 3)}-${raw.slice(3)}`;
}

export function keyNameFor(machineName: string): string {
  return `Hypher CLI · ${machineName}`;
}

const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;
const LEDGER_ITEM_ID = /^[dc]-\d+$/;

export function parseDeviceStart(value: unknown):
  | {
      ok: true;
      value: {
        purpose: DevicePurpose;
        machineName: string;
        repository?: string;
        projectId?: string;
        itemId?: string;
        branch?: string;
        reason?: string;
      };
    }
  | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "Expected a JSON object." };
  const body = value as Record<string, unknown>;
  const rawPurpose = body.purpose === undefined ? "connect" : body.purpose;
  const purpose: DevicePurpose | null =
    rawPurpose === "connect" || rawPurpose === "link" || rawPurpose === "approve" || rawPurpose === "retire"
      ? rawPurpose
      : null;
  if (!purpose) return { ok: false, error: "purpose must be connect, link, approve, or retire" };
  const machineName = String(body.machineName ?? "").replace(/[^\w .-]+/g, "").trim().slice(0, 60) || "this computer";
  let repository: string | undefined;
  if (body.repository !== undefined && body.repository !== null) {
    const repo = String(body.repository).trim();
    if (!REPOSITORY.test(repo) || repo.length > 200) return { ok: false, error: "repository must be owner/repo" };
    repository = repo;
  }
  if (purpose === "link" && !repository) return { ok: false, error: "link needs a repository" };

  let projectId: string | undefined;
  let itemId: string | undefined;
  let branch: string | undefined;
  let reason: string | undefined;
  if (purpose === "approve" || purpose === "retire") {
    const rawItem = typeof body.itemId === "string" ? body.itemId.trim() : "";
    if (!LEDGER_ITEM_ID.test(rawItem)) {
      return { ok: false, error: "itemId must be a decision (d-1) or constraint (c-1) ID" };
    }
    itemId = rawItem;
    if (typeof body.projectId === "string" && body.projectId.trim()) {
      projectId = body.projectId.trim().slice(0, 120);
    }
    if (!projectId && !repository) {
      return { ok: false, error: `${purpose} needs a repository or projectId` };
    }
    if (typeof body.branch === "string" && body.branch.trim()) {
      branch = body.branch.trim().slice(0, 200);
    }
    if (purpose === "retire" && typeof body.reason === "string" && body.reason.trim()) {
      reason = body.reason.trim().slice(0, 300);
    }
  }

  return {
    ok: true,
    value: {
      purpose,
      machineName,
      ...(repository ? { repository } : {}),
      ...(projectId ? { projectId } : {}),
      ...(itemId ? { itemId } : {}),
      ...(branch ? { branch } : {}),
      ...(reason ? { reason } : {}),
    },
  };
}

export type PollOutcome =
  | { kind: "error"; error: "authorization_pending" | "slow_down" | "expired_token" | "access_denied" | "invalid_grant" }
  | { kind: "issue"; grant: DeviceGrant };

/**
 * What a poll gets. `issue` means approved and not yet consumed: the caller
 * creates the key (for connect), marks the grant consumed, and answers once.
 */
export function pollDecision(grant: DeviceGrant | null, now: number, intervalMs?: number): PollOutcome {
  if (!grant || grant.status === "consumed") return { kind: "error", error: "invalid_grant" };
  if (now >= grant.expiresAt) return { kind: "error", error: "expired_token" };
  if (grant.status === "denied") return { kind: "error", error: "access_denied" };
  if (grant.status === "approved") return { kind: "issue", grant };
  const effectiveIntervalMs =
    intervalMs ??
    ((grant.purpose === "approve" || grant.purpose === "retire" ? DEVICE_ACTION_POLL_INTERVAL_S : DEVICE_POLL_INTERVAL_S) * 1000);
  if (grant.lastPolledAt !== undefined && now - grant.lastPolledAt < effectiveIntervalMs - 250) return { kind: "error", error: "slow_down" };
  return { kind: "error", error: "authorization_pending" };
}

/** Whether this signed-in user may approve (or cancel) this grant now. */
export function approvalDecision(
  grant: DeviceGrant | null,
  input: { userId: string; now: number; project?: { id: string; userId: string; name?: string } | null; needsProject: boolean }
): { ok: true } | { ok: false; error: string } {
  if (!grant) return { ok: false, error: "That code is not valid. Check it against your terminal." };
  if (input.now >= grant.expiresAt) return { ok: false, error: "That code expired. Run the command again for a new one." };
  if (grant.status !== "pending") return { ok: false, error: "That code was already used." };
  if (grant.requestedByUserId && grant.requestedByUserId !== input.userId) {
    return { ok: false, error: "This request came from a computer connected to another Hypher account." };
  }
  if (input.project && input.project.userId !== input.userId) return { ok: false, error: "Pick one of your own projects." };
  if (input.needsProject && !input.project) return { ok: false, error: "Pick the project this repository belongs to, or name a new one." };
  return { ok: true };
}

/** The /connect picker value that means "create a project for this repository". */
export const NEW_PROJECT_CHOICE = "new";

const MAX_PROJECT_NAME = 80;

/** A project name the builder typed on /connect: single-spaced, trimmed, at most 80 characters. */
export function normalizeNewProjectName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const name = input.replace(/\s+/g, " ").trim().slice(0, MAX_PROJECT_NAME).trim();
  return name || null;
}

/** The name /connect suggests for a new project: the repository's own name ("acme/shop" → "shop"). */
export function suggestedProjectName(repository: string | null | undefined): string {
  const tail = (repository ?? "").split("/").filter(Boolean).pop() ?? "";
  return normalizeNewProjectName(tail.replace(/\.git$/i, "")) ?? "";
}

/** What the connect page shows, so the builder can spot a request they did not make (RFC 8628 §5.4). */
export function describeRequest(grant: DeviceGrant, now: number): string {
  const minutes = Math.max(0, Math.round((now - grant.requestedAt) / 60_000));
  const when = minutes < 1 ? "just now" : `${minutes} min ago`;
  const where = grant.requestIp ? ` from ${grant.requestIp}` : "";
  return `${grant.machineName} asked ${when}${where}.`;
}

/** In-memory sliding window, for the stub and for tests. Convex uses its own limiter. */
export function allowWithinWindow(history: number[], now: number, limit: { requests: number; windowMs: number }): { allowed: boolean; history: number[] } {
  const recent = history.filter((at) => now - at < limit.windowMs);
  if (recent.length >= limit.requests) return { allowed: false, history: recent };
  return { allowed: true, history: [...recent, now] };
}
