import { NextRequest, NextResponse } from "next/server";
import { fetchAction } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { isRequestBodyTooLarge, readJsonWithLimit } from "@/lib/requestBody";
import { bearerApiKey, NO_STORE } from "@/lib/cliRoutes";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const apiKey = bearerApiKey(req);
  if (!apiKey) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  let body: Record<string, unknown>;
  try {
    const raw = await readJsonWithLimit(req, 20_000);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return NextResponse.json({ ok: false, error: "invalid body" }, { status: 400, headers: NO_STORE });
    }
    body = raw as Record<string, unknown>;
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: isRequestBodyTooLarge(err) ? "body too large" : "invalid body" },
      { status: isRequestBodyTooLarge(err) ? 413 : 400, headers: NO_STORE }
    );
  }
  const kind = body.kind;
  if (kind !== "note" && kind !== "constraint" && kind !== "seed") {
    return NextResponse.json({ ok: false, error: "invalid kind" }, { status: 400, headers: NO_STORE });
  }
  const result = await fetchAction(api.cliCapture.captureFromApiRequest, {
    apiKey,
    kind,
    ...(typeof body.projectId === "string" ? { projectId: body.projectId } : {}),
    ...(typeof body.repository === "string" ? { repository: body.repository } : {}),
    ...(typeof body.branch === "string" ? { branch: body.branch } : {}),
    ...(typeof body.text === "string" ? { text: body.text } : {}),
    ...(Array.isArray(body.rules) ? { rules: body.rules.filter((r): r is string => typeof r === "string") } : {}),
  });
  const { status, ...payload } = result;
  return NextResponse.json(payload, { status: status ?? (result.ok ? 200 : 400), headers: NO_STORE });
}
