import { NextRequest, NextResponse } from "next/server";
import { fetchAction } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { isRequestBodyTooLarge, readJsonWithLimit } from "@/lib/requestBody";
import { bearerApiKey, NO_STORE } from "@/lib/cliRoutes";

export const runtime = "nodejs";

function reply(result: { ok: boolean; status: number; error?: string; code?: string }) {
  const { status, ...body } = result;
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** The CLI reports what its truth check found on a resume receipt: counts and flags only. */
export async function POST(req: NextRequest) {
  const apiKey = bearerApiKey(req);
  if (!apiKey) return reply({ ok: false, status: 401, error: "unauthorized" });
  let payload: unknown;
  try {
    payload = await readJsonWithLimit(req, 4_000);
  } catch (error) {
    return reply({ ok: false, status: isRequestBodyTooLarge(error) ? 413 : 400, error: "invalid body" });
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return reply({ ok: false, status: 400, error: "invalid body" });
  }
  const { receiptId, verdict } = payload as { receiptId?: unknown; verdict?: unknown };
  if (typeof receiptId !== "string" || !receiptId.trim()) {
    return reply({ ok: false, status: 400, error: "invalid body" });
  }
  return reply(await fetchAction(api.handoffVerdicts.recordFromApiRequest, { apiKey, receiptId, report: verdict }));
}
