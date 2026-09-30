import { NextRequest, NextResponse } from "next/server";
import { fetchMutation } from "convex/nextjs";
import { api } from "../../../../../../convex/_generated/api";
import { DEVICE_APPROVE_LIMIT, NEW_PROJECT_CHOICE, normalizeUserCode } from "../../../../../../shared/cliDevice";
import { ratelimitUser } from "@/lib/rateLimit";
import { requireBetaAccess, ServerAuthError } from "@/lib/serverAuth";

export const runtime = "nodejs";

function back(req: NextRequest, params: Record<string, string>) {
  const url = new URL("/connect", req.nextUrl.origin);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return NextResponse.redirect(url, 303);
}

/**
 * The Approve and Cancel buttons on /connect. A POST from the signed-in
 * session only; a GET or a pre-filled link can never approve.
 */
export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (origin && origin !== req.nextUrl.origin) return NextResponse.json({ error: "cross-origin" }, { status: 403 });
  let session;
  try {
    session = await requireBetaAccess();
  } catch (error) {
    if (error instanceof ServerAuthError && error.status === 403) return NextResponse.json({ error: "beta access required" }, { status: 403 });
    return NextResponse.redirect(new URL("/sign-in?redirect_url=/connect", req.nextUrl.origin), 303);
  }
  const form = await req.formData();
  const code = normalizeUserCode(form.get("code"));
  const action = form.get("action") === "cancel" ? "cancel" : "approve";
  const choice = typeof form.get("projectId") === "string" ? String(form.get("projectId")) : undefined;
  // "A new project": the builder typed its name; Convex creates it and binds this repository.
  const creating = choice === NEW_PROJECT_CHOICE;
  const projectId = creating ? undefined : choice;
  const typedName = form.get("newProjectName");
  const newProjectName = creating ? (typeof typedName === "string" ? typedName : "") : undefined;
  if (!code) return back(req, { error: "That code is not valid. Check it against your terminal." });
  const allowed = await ratelimitUser(session.userId, "cli-device-approve", { requests: DEVICE_APPROVE_LIMIT.requests, window: "10m" });
  if (!allowed) return back(req, { code, error: "Too many attempts. Wait a few minutes." });
  const result = action === "cancel"
    ? await fetchMutation(api.cliDevice.deny, { userCode: code, now: Date.now() }, { token: session.convexToken })
    : await fetchMutation(
      api.cliDevice.approve,
      { userCode: code, projectId: projectId || undefined, newProjectName, now: Date.now() },
      { token: session.convexToken }
    );
  if (!result.ok) return back(req, { code, error: result.error });
  return back(req, { code, done: action === "cancel" ? "cancelled" : "approved" });
}
