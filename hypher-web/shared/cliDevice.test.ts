import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DEVICE_CODE_TTL_MS,
  DEVICE_START_LIMIT,
  USER_CODE_ALPHABET,
  allowWithinWindow,
  approvalDecision,
  generateDeviceCode,
  generateUserCode,
  normalizeNewProjectName,
  normalizeUserCode,
  parseDeviceStart,
  pollDecision,
  suggestedProjectName,
  type DeviceGrant,
} from "./cliDevice";

const random = (size: number) => new Uint8Array(randomBytes(size));
const now = 1_800_000_000_000;

function grant(overrides: Partial<DeviceGrant> = {}): DeviceGrant {
  return {
    userCode: "KQ7-M2P", deviceCodeHash: "h", purpose: "connect", machineName: "studio-mbp",
    requestedAt: now, expiresAt: now + DEVICE_CODE_TTL_MS, status: "pending", ...overrides,
  };
}

describe("device codes", () => {
  it("issues short unambiguous user codes and long device codes", () => {
    for (let index = 0; index < 50; index += 1) {
      const code = generateUserCode(random);
      expect(code).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
      for (const char of code.replace("-", "")) expect(USER_CODE_ALPHABET).toContain(char);
    }
    expect(generateDeviceCode(random)).toMatch(/^hdc_[0-9a-f]{64}$/);
    expect(normalizeUserCode("kq7 m2p")).toBe("KQ7-M2P");
    expect(normalizeUserCode("KQ0-M2P")).toBeNull();
  });

  it("parses a start request and needs a repository to link", () => {
    expect(parseDeviceStart({ machineName: "mac<script>", repository: "acme/checkout" }))
      .toEqual({ ok: true, value: { purpose: "connect", machineName: "macscript", repository: "acme/checkout" } });
    expect(parseDeviceStart({ purpose: "link" }).ok).toBe(false);
    expect(parseDeviceStart({ repository: "not a repo" }).ok).toBe(false);
  });
});

describe("polling", () => {
  it("is pending, then slows a fast poller, then issues once approved", () => {
    expect(pollDecision(grant(), now)).toEqual({ kind: "error", error: "authorization_pending" });
    expect(pollDecision(grant({ lastPolledAt: now - 1_000 }), now)).toEqual({ kind: "error", error: "slow_down" });
    expect(pollDecision(grant({ status: "approved", userId: "u1" }), now).kind).toBe("issue");
  });

  it("expires after 10 minutes and never answers twice (replay)", () => {
    expect(pollDecision(grant({ status: "approved" }), now + DEVICE_CODE_TTL_MS)).toEqual({ kind: "error", error: "expired_token" });
    expect(pollDecision(grant({ status: "consumed" }), now)).toEqual({ kind: "error", error: "invalid_grant" });
    expect(pollDecision(grant({ status: "denied" }), now)).toEqual({ kind: "error", error: "access_denied" });
    expect(pollDecision(null, now)).toEqual({ kind: "error", error: "invalid_grant" });
  });
});

describe("approval", () => {
  const mine = { id: "p1", userId: "u1", name: "Checkout" };
  it("refuses expired and already used codes", () => {
    expect(approvalDecision(grant(), { userId: "u1", now: now + DEVICE_CODE_TTL_MS, needsProject: false })).toMatchObject({ ok: false, error: expect.stringContaining("expired") });
    expect(approvalDecision(grant({ status: "consumed" }), { userId: "u1", now, needsProject: false })).toMatchObject({ ok: false, error: expect.stringContaining("already used") });
  });

  it("refuses the wrong user: another account's link request, or another account's project", () => {
    expect(approvalDecision(grant({ purpose: "link", repository: "acme/x", requestedByUserId: "u2" }), { userId: "u1", now, project: mine, needsProject: true }))
      .toMatchObject({ ok: false, error: expect.stringContaining("another Hypher account") });
    expect(approvalDecision(grant({ repository: "acme/x" }), { userId: "u1", now, project: { ...mine, userId: "u2" }, needsProject: true }))
      .toMatchObject({ ok: false, error: expect.stringContaining("your own projects") });
  });

  it("needs a human-picked project for an unlinked repository", () => {
    expect(approvalDecision(grant({ repository: "acme/x" }), { userId: "u1", now, project: null, needsProject: true })).toMatchObject({ ok: false });
    expect(approvalDecision(grant({ repository: "acme/x" }), { userId: "u1", now, project: mine, needsProject: true })).toEqual({ ok: true });
  });

  it("rate-limits starts per address", () => {
    let history: number[] = [];
    for (let index = 0; index < DEVICE_START_LIMIT.requests; index += 1) {
      const result = allowWithinWindow(history, now + index, DEVICE_START_LIMIT);
      expect(result.allowed).toBe(true);
      history = result.history;
    }
    expect(allowWithinWindow(history, now + 100, DEVICE_START_LIMIT).allowed).toBe(false);
    expect(allowWithinWindow(history, now + DEVICE_START_LIMIT.windowMs + 100, DEVICE_START_LIMIT).allowed).toBe(true);
  });

  it("normalizes a new project's name and suggests the repository's own", () => {
    expect(normalizeNewProjectName("  Guest   checkout \n")).toBe("Guest checkout");
    expect(normalizeNewProjectName("   ")).toBeNull();
    expect(normalizeNewProjectName(42)).toBeNull();
    expect(normalizeNewProjectName("x".repeat(200))).toHaveLength(80);
    expect(suggestedProjectName("acme/shop")).toBe("shop");
    expect(suggestedProjectName("acme/shop.git")).toBe("shop");
    expect(suggestedProjectName(null)).toBe("");
  });
});
