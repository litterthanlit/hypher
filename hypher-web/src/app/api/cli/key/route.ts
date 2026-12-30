import { NextRequest, NextResponse } from "next/server";
import { fetchAction, fetchMutation } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { bearerApiKey, NO_STORE, cliDeviceServerSecret } from "@/lib/cliRoutes";

export const runtime = "nodejs";

/** `hypher uninstall`: the key revokes itself. */
export async function DELETE(req: NextRequest) {
  const apiKey = bearerApiKey(req);
  if (!apiKey) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  const serverSecret = cliDeviceServerSecret();
  if (!serverSecret) return NextResponse.json({ error: "server_error" }, { status: 500, headers: NO_STORE });
  const revoke = async () => await fetchMutation(api.cliDevice.revokeSelf, { serverSecret, apiKey, now: Date.now() });
  let result = await revoke();
  if (!result.ok && await fetchAction(api.mcpApiKey.recheckKey, { key: apiKey })) result = await revoke();
  return NextResponse.json({ ok: result.ok }, { status: result.ok ? 200 : 401, headers: NO_STORE });
}
