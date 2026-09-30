import { NextRequest, NextResponse } from "next/server";
import { fetchMutation } from "convex/nextjs";
import { api } from "../../../../../../convex/_generated/api";
import { ratelimitUser } from "@/lib/rateLimit";
import { readJsonWithLimit } from "@/lib/requestBody";
import { callerIp, hashDeviceCode, NO_STORE, cliDeviceServerSecret } from "@/lib/cliRoutes";

export const runtime = "nodejs";

/** Poll with the device code. Answers once with the key after approval (RFC 8628 §3.5 errors otherwise). */
export async function POST(req: NextRequest) {
  let deviceCode = "";
  try {
    const body = await readJsonWithLimit<{ deviceCode?: unknown }>(req, 2_000);
    deviceCode = typeof body?.deviceCode === "string" ? body.deviceCode : "";
  } catch {
    deviceCode = "";
  }
  if (!/^hdc_[0-9a-f]{64}$/.test(deviceCode)) {
    return NextResponse.json({ error: "invalid_grant" }, { status: 400, headers: NO_STORE });
  }
  const allowed = await ratelimitUser(`cli-poll:${callerIp(req)}`, "cli-device-poll", { requests: 240, window: "10m" });
  if (!allowed) return NextResponse.json({ error: "slow_down" }, { status: 400, headers: NO_STORE });
  const serverSecret = cliDeviceServerSecret();
  if (!serverSecret) return NextResponse.json({ error: "server_error" }, { status: 500, headers: NO_STORE });
  const result = await fetchMutation(api.cliDevice.poll, { serverSecret, deviceCodeHash: hashDeviceCode(deviceCode), now: Date.now() });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400, headers: NO_STORE });
  const { ok: _ok, ...approved } = result;
  return NextResponse.json(approved, { headers: NO_STORE });
}
