import { NextRequest, NextResponse } from "next/server";
import { fetchAction } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { isRequestBodyTooLarge, readJsonWithLimit } from "@/lib/requestBody";
import { NO_STORE } from "@/lib/cliRoutes";

export const runtime = "nodejs";

function bearerHumanToken(req: NextRequest): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(hyh_[0-9a-f]{64})$/i.exec(header.trim());
  return match ? match[1].toLowerCase() : null;
}

export async function POST(req: NextRequest) {
  const humanToken = bearerHumanToken(req);
  if (!humanToken) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  let body: Record<string, unknown>;
  try {
    const raw = await readJsonWithLimit(req, 16_000);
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
  const action = body.action;
  if (action !== "approve" && action !== "retire" && action !== "dont" && action !== "seed") {
    return NextResponse.json({ ok: false, error: "invalid action" }, { status: 400, headers: NO_STORE });
  }
  const result = await fetchAction(api.cliHuman.executeFromHumanRequest, {
    humanToken,
    action,
    ...(typeof body.projectId === "string" ? { projectId: body.projectId } : {}),
    ...(typeof body.repository === "string" ? { repository: body.repository } : {}),
    ...(typeof body.branch === "string" ? { branch: body.branch } : {}),
    ...(typeof body.itemId === "string" ? { itemId: body.itemId } : {}),
    ...(typeof body.reason === "string" ? { reason: body.reason } : {}),
    ...(typeof body.text === "string" ? { text: body.text } : {}),
    ...(Array.isArray(body.rules) ? { rules: body.rules.filter((r): r is string => typeof r === "string") } : {}),
  });
  const { status, ...payload } = result;
  return NextResponse.json(payload, { status: status ?? (result.ok ? 200 : 400), headers: NO_STORE });
}
