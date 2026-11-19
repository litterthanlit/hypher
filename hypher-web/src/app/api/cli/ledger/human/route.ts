import { NextRequest, NextResponse } from "next/server";
import { fetchAction } from "convex/nextjs";
import { api } from "../../../../../../convex/_generated/api";
import { bearerApiKey, NO_STORE } from "@/lib/cliRoutes";
import { isRequestBodyTooLarge, readJsonWithLimit } from "@/lib/requestBody";

export const runtime = "nodejs";
const MAX_BODY_BYTES = 4_096;

function reply(result: { ok: boolean; status?: number } & Record<string, unknown>) {
  const { status, ...body } = result;
  return NextResponse.json(body, { status: status ?? (result.ok ? 200 : 400), headers: NO_STORE });
}

/**
 * Explicit human ledger actions from the CLI (`hypher approve <id>`, `hypher retire <id>`).
 * Backed by `ledgerHuman.humanActionFromApiRequest`, which enforces API-key ownership, rate limits,
 * and server-verified `origin: "human"` (approvals create or reuse a pinned decision capture).
 */
export async function POST(req: NextRequest) {
  const apiKey = bearerApiKey(req);
  if (!apiKey) return reply({ ok: false, status: 401, error: "unauthorized" });

  let body: Record<string, unknown>;
  try {
    body = await readJsonWithLimit<Record<string, unknown>>(req, MAX_BODY_BYTES);
  } catch (error) {
    if (isRequestBodyTooLarge(error)) {
      return reply({ ok: false, status: 413, code: "too-large", error: "Request body too large." });
    }
    return reply({ ok: false, status: 400, code: "invalid", error: "Invalid JSON body." });
  }

  const action = typeof body.action === "string" ? body.action.trim() : "";
  const itemId = typeof body.itemId === "string" ? body.itemId.trim() : "";
  if ((action !== "approve" && action !== "retire") || !itemId) {
    return reply({ ok: false, status: 400, code: "invalid", error: 'Expected action ("approve" | "retire") and itemId.' });
  }

  return reply(await fetchAction(api.ledgerHuman.humanActionFromApiRequest, {
    apiKey,
    action,
    itemId,
    ...(typeof body.projectId === "string" && body.projectId.trim() ? { projectId: body.projectId.trim() } : {}),
    ...(typeof body.repository === "string" && body.repository.trim() ? { repository: body.repository.trim() } : {}),
    ...(typeof body.branch === "string" && body.branch.trim() ? { branch: body.branch.trim() } : {}),
    ...(typeof body.reason === "string" && body.reason.trim() ? { reason: body.reason.trim() } : {}),
  }));
}
