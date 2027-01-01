import { NextRequest, NextResponse } from "next/server";
import { fetchMutation } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { approvalPath, parseApprovalIds } from "../../../../../shared/decisionApproval";
import { isSameOriginPost } from "@/lib/cliRoutes";
import { ratelimitUser } from "@/lib/rateLimit";
import { requireBetaAccess, ServerAuthError } from "@/lib/serverAuth";

export const runtime = "nodejs";

/** The buttons on /approve. A POST from the signed-in person's own page only: a link, a GET, or an API key can never approve. */
export async function POST(req: NextRequest) {
  if (!isSameOriginPost(req)) return NextResponse.json({ error: "cross-origin" }, { status: 403 });
  const form = await req.formData();
  const projectId = String(form.get("projectId") ?? "");
  const decisions = form.getAll("decision").map((value) => {
    const [id = "", shown = ""] = String(value).split(":");
    return { id, shown };
  });
  const ids = parseApprovalIds(decisions.map((item) => item.id).join(","));
  const action = form.get("answer");
  // The reason box sits beside both buttons, and only a no has use for it.
  const reason = action === "reject" ? String(form.get("reason") ?? "").trim() : "";
  if (!projectId || !ids || (action !== "approve" && action !== "reject")) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const page = new URL(approvalPath(projectId, ids), req.nextUrl.origin);
  const back = (problem?: "changed" | "secret" | "busy" | "failed") => {
    if (problem) page.searchParams.set("problem", problem);
    return NextResponse.redirect(page, 303);
  };

  let session;
  try {
    session = await requireBetaAccess();
  } catch (error) {
    // The page itself asks for the sign-in or explains the missing access.
    if (error instanceof ServerAuthError) return back();
    throw error;
  }
  if (!(await ratelimitUser(session.userId, "decision-answer", { requests: 60, window: "10m" }))) return back("busy");
  try {
    const result = await fetchMutation(
      api.ledgerHuman.answerDecisions,
      { projectId, answer: action, ...(reason ? { reason } : {}), decisions },
      { token: session.convexToken }
    );
    return back(result.ok ? undefined : result.code === "secret" ? "secret" : "changed");
  } catch (error) {
    console.error("[decisions/answer]", error instanceof Error ? error.message : "request failed");
    return back("failed");
  }
}
