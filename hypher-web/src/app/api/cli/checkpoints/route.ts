import { NextRequest, NextResponse } from "next/server";
import { fetchAction } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { isRequestBodyTooLarge, readJsonWithLimit } from "@/lib/requestBody";
import { bearerApiKey, NO_STORE } from "@/lib/cliRoutes";
import { HYPHER_LATEST_CLI_VERSION } from "@/lib/agentCliSetup";

export const runtime = "nodejs";

function reply(result: { ok: boolean; status: number; error?: string; code?: string; checkpoint?: unknown; others?: unknown }) {
  const { status, ...body } = result;
  return NextResponse.json(body, { status, headers: { ...NO_STORE, "x-hypher-latest-cli": HYPHER_LATEST_CLI_VERSION } });
}

/** The CLI outbox uploads a checkpoint: commit, tree hash, changed file names. */
export async function POST(req: NextRequest) {
  const apiKey = bearerApiKey(req);
  if (!apiKey) return reply({ ok: false, status: 401, error: "unauthorized" });
  let checkpoint: unknown;
  try {
    checkpoint = await readJsonWithLimit(req, 40_000);
  } catch (error) {
    return reply({ ok: false, status: isRequestBodyTooLarge(error) ? 413 : 400, error: "invalid body" });
  }
  return reply(await fetchAction(api.handoffCheckpoints.recordFromApiRequest, { apiKey, checkpoint }));
}

/** The latest checkpoint for this repository and branch. With `agent`: the other agents at work now (shared/otherWork.ts). */
export async function GET(req: NextRequest) {
  const apiKey = bearerApiKey(req);
  if (!apiKey) return reply({ ok: false, status: 401, error: "unauthorized" });
  const repository = req.nextUrl.searchParams.get("repository") ?? "";
  const branch = req.nextUrl.searchParams.get("branch") ?? "";
  if (!repository || !branch) return reply({ ok: false, status: 400, error: "repository and branch are required" });
  const agent = req.nextUrl.searchParams.get("agent");
  if (agent) return reply(await fetchAction(api.handoffCheckpoints.agentsNowFromApiRequest, { apiKey, repository, branch, agent }));
  return reply(await fetchAction(api.handoffCheckpoints.latestFromApiRequest, { apiKey, repository, branch }));
}
