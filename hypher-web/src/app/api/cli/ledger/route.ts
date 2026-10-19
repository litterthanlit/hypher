import { NextRequest, NextResponse } from "next/server";
import { fetchAction } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { bearerApiKey, NO_STORE } from "@/lib/cliRoutes";

export const runtime = "nodejs";

function reply(result: { ok: boolean; status?: number } & Record<string, unknown>) {
  const { status, ...body } = result;
  return NextResponse.json(body, { status: status ?? (result.ok ? 200 : 400), headers: NO_STORE });
}

/**
 * The decision ledger, read by the CLI (M2 slice 5; the CLI moves to it in slice 6). For a project whose
 * ledger is on: the budgeted note for the caller's branch and the structured items, disputes, and
 * workstreams, in pages. For any other project: `{ ok: true, ledgerOn: false, … }` and a plain message.
 *
 *   GET /api/cli/ledger?repository=owner/repo&branch=main
 *   GET /api/cli/ledger?repository=owner/repo&section=items&cursor=s:17&limit=50
 *
 * Query: `repository` or `projectId`; `branch`; `section` (all, items, disputes, workstreams); `kind`
 * (decision, constraint); `includeRetired`; `cursor` (the `next` of a list); `limit`. The bearer key is
 * the one the CLI already holds. The same answer is the MCP tool `read_ledger`.
 */
export async function GET(req: NextRequest) {
  const apiKey = bearerApiKey(req);
  if (!apiKey) return reply({ ok: false, status: 401, error: "unauthorized" });
  const query = Object.fromEntries(req.nextUrl.searchParams.entries());
  return reply(await fetchAction(api.ledgerApi.readFromApiRequest, { apiKey, query }));
}
