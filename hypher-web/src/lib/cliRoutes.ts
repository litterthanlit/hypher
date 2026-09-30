// Shared bits for the Hypher CLI routes (/api/cli/*): the caller's address for
// rate limits, the bearer key, and hashing the device code before it is stored.
import { createHash, randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";

export function callerIp(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "unknown";
}

export function bearerApiKey(req: NextRequest): string | null {
  const match = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(hyp_[A-Za-z0-9]+)$/i);
  return match?.[1] ?? null;
}

export function hashDeviceCode(deviceCode: string): string {
  return createHash("sha256").update(deviceCode).digest("hex");
}

export function randomBytesFor(size: number): Uint8Array {
  return randomBytes(size);
}

export const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Same secret the Convex module checks; only these routes can start or poll. */
export function cliDeviceServerSecret(): string | null {
  return process.env.HYPHER_CLI_DEVICE_SECRET || process.env.HYPHER_OAUTH_CONSENT_SECRET || null;
}
