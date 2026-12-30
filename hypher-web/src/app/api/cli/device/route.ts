import { NextRequest, NextResponse } from "next/server";
import { fetchAction, fetchMutation } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { DEVICE_START_LIMIT, generateDeviceCode, generateUserCode, parseDeviceStart } from "../../../../../shared/cliDevice";
import { ratelimitUser } from "@/lib/rateLimit";
import { isRequestBodyTooLarge, readJsonWithLimit } from "@/lib/requestBody";
import { bearerApiKey, callerIp, hashDeviceCode, NO_STORE, randomBytesFor, cliDeviceServerSecret } from "@/lib/cliRoutes";

export const runtime = "nodejs";

function error(code: string, description: string, status = 400) {
  return NextResponse.json({ error: code, error_description: description }, { status, headers: NO_STORE });
}

/** Start a device connection: a short user code to show, a device code to poll with. */
export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await readJsonWithLimit(req, 4_000);
  } catch (err) {
    return error("invalid_request", isRequestBodyTooLarge(err) ? "Request body too large." : "Expected JSON.");
  }
  const parsed = parseDeviceStart(body);
  if (!parsed.ok) return error("invalid_request", parsed.error);
  const ip = callerIp(req);
  const allowed = await ratelimitUser(`cli-device:${ip}`, "cli-device-start", {
    requests: DEVICE_START_LIMIT.requests,
    window: "10m",
  });
  if (!allowed) return error("slow_down", "Too many connection requests. Wait a few minutes.", 429);
  const serverSecret = cliDeviceServerSecret();
  if (!serverSecret) return error("server_error", "CLI connect is not configured.", 500);
  const apiKey = bearerApiKey(req);
  const needsKey = parsed.value.purpose === "link" || parsed.value.purpose === "approve" || parsed.value.purpose === "retire";
  if (needsKey && !apiKey) return error("invalid_client", "This action needs this computer's key. Run hypher init.", 401);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const userCode = generateUserCode(randomBytesFor);
    const deviceCode = generateDeviceCode(randomBytesFor);
    const started = await fetchMutation(api.cliDevice.start, {
      serverSecret,
      userCode,
      deviceCodeHash: hashDeviceCode(deviceCode),
      purpose: parsed.value.purpose,
      machineName: parsed.value.machineName,
      ...(parsed.value.repository ? { repository: parsed.value.repository } : {}),
      ...(parsed.value.projectId ? { projectId: parsed.value.projectId } : {}),
      ...(parsed.value.itemId ? { itemId: parsed.value.itemId } : {}),
      ...(parsed.value.branch ? { branch: parsed.value.branch } : {}),
      ...(parsed.value.reason ? { reason: parsed.value.reason } : {}),
      ...(apiKey ? { apiKey } : {}),
      requestIp: ip,
      requestUserAgent: req.headers.get("user-agent") ?? undefined,
      now: Date.now(),
    });
    if (started.ok) {
      const verificationUri = new URL("/connect", req.nextUrl.origin).toString();
      return NextResponse.json({
        deviceCode,
        userCode,
        verificationUri,
        verificationUriComplete: `${verificationUri}?code=${encodeURIComponent(userCode)}`,
        expiresIn: started.expiresIn,
        interval: started.interval,
      }, { headers: NO_STORE });
    }
    if (started.error === "unauthorized" && attempt === 0 && apiKey) {
      const recheck = await fetchAction(api.mcpApiKey.recheckKey, { key: apiKey });
      if (recheck === "rate-limited") return error("slow_down", "Too many requests with this key. Wait a minute.", 429);
      if (recheck === "ok") continue;
    }
    if (started.error === "unauthorized") return error("invalid_client", "Hypher did not accept this computer's key. Run hypher init.", 401);
    if (started.error !== "collision") return error("invalid_request", started.error, 400);
  }
  return error("server_error", "Could not issue a code. Try again.", 503);
}
