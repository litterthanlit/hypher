import { fetchAction } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { isRequestBodyTooLarge, readJsonWithLimit } from "@/lib/requestBody";
import { withApprovalAsk } from "../../../../../shared/decisionApproval";
import { readRecordOpsPayload } from "../../../../../shared/ledgerApi";

export const runtime = "nodejs";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};

const CONVEX_URL =
  process.env.NEXT_PUBLIC_CONVEX_URL ??
  process.env.CONVEX_URL ??
  "https://build-placeholder.convex.cloud";
const MAX_BODY_BYTES = 50_000;

function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: Request) {
  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) {
    return Response.json({ ok: false, error: "Payload too large" }, { status: 413, headers: CORS_HEADERS });
  }

  const apiKey = bearerToken(req);
  if (!apiKey) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: CORS_HEADERS });
  }

  let payload: unknown;
  try {
    payload = await readJsonWithLimit(req, MAX_BODY_BYTES);
  } catch (error) {
    if (isRequestBodyTooLarge(error)) {
      return Response.json({ ok: false, error: "Payload too large" }, { status: 413, headers: CORS_HEADERS });
    }
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400, headers: CORS_HEADERS });
  }

  // `record_ops` (M2 slice 5): a call to the decision ledger, as the same API-key caller. Everything else is an event, as it always was.
  const recordOps = readRecordOpsPayload(payload);
  if (recordOps) {
    if (!recordOps.ok) return Response.json({ ok: false, status: 400, code: "invalid", error: recordOps.error }, { status: 400, headers: CORS_HEADERS });
    try {
      const answer = await fetchAction(
        api.ledgerApi.recordOpsFromApiRequest,
        { apiKey, request: recordOps.request, ...(req.headers.get("user-agent") ? { userAgent: req.headers.get("user-agent") as string } : {}) },
        { url: CONVEX_URL }
      );
      return Response.json(withApprovalAsk(answer, new URL(req.url).origin), { status: answer.status ?? (answer.ok ? 200 : 400), headers: CORS_HEADERS });
    } catch (error) {
      console.error("[agent/events record_ops]", error instanceof Error ? error.message : "request failed");
      return Response.json({ ok: false, error: "Agent event request failed" }, { status: 500, headers: CORS_HEADERS });
    }
  }

  let result: { ok: boolean; status?: number; error?: string; matchedProjectId?: string | null; awaitingApproval?: string[] };
  try {
    result = await fetchAction(
      (api as any).agentEvents.createFromApiRequest,
      { apiKey, payload },
      { url: CONVEX_URL }
    ) as typeof result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Agent event request failed";
    console.error("[agent/events]", message);
    return Response.json(
      { ok: false, error: "Agent event request failed" },
      { status: 500, headers: CORS_HEADERS }
    );
  }

  return Response.json(withApprovalAsk(result, new URL(req.url).origin), {
    status: result.status ?? (result.ok ? 200 : 400),
    headers: CORS_HEADERS,
  });
}
