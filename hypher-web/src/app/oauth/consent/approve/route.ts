import { NextRequest, NextResponse } from "next/server";
import { fetchMutation } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { isSameOriginPost } from "@/lib/cliRoutes";
import {
  buildOAuthAuthorizeRedirect,
  buildOAuthConsentUrl,
  buildOAuthDenyRedirect,
  generateOpaqueToken,
  oauthConsentServerSecret,
  parseOAuthConsentRequestParams,
  sha256Base64url,
} from "@/lib/oauthBridge";
import { requireBetaAccess, ServerAuthError } from "@/lib/serverAuth";

export const runtime = "nodejs";

export async function GET(_req: NextRequest) {
  return NextResponse.json(
    {
      error: "method_not_allowed",
      error_description: "Consent approval requires POST.",
    },
    {
      status: 405,
      headers: { Allow: "POST", "Cache-Control": "no-store" },
    }
  );
}

export async function POST(req: NextRequest) {
  if (!isSameOriginPost(req)) {
    return NextResponse.json(
      { error: "invalid_request", error_description: "Cross-origin consent submission refused." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "invalid_request", error_description: "Malformed consent form." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const params = new URLSearchParams();
  const consentId = form.get("consent_id");
  const csrfToken = form.get("csrf_token");
  if (typeof consentId === "string") params.set("consent_id", consentId);
  if (typeof csrfToken === "string") params.set("csrf_token", csrfToken);

  const parsed = parseOAuthConsentRequestParams(params);
  if (!parsed.ok) {
    return NextResponse.json(
      { error: "invalid_request", error_description: parsed.errorDescription },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const rawDecision = form.get("decision");
  const decision = rawDecision === "deny" ? "deny" : rawDecision === null || rawDecision === "approve" ? "approve" : null;
  if (!decision) {
    return NextResponse.json(
      { error: "invalid_request", error_description: "Invalid consent decision." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  let session;
  try {
    session = await requireBetaAccess();
  } catch (error) {
    if (error instanceof ServerAuthError && error.status === 403) {
      return NextResponse.json(
        { error: "access_denied", error_description: "Beta access is required." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }
    const returnConsentUrl = new URL(
      buildOAuthConsentUrl(req.nextUrl.origin, {
        consentId: parsed.consentId,
        csrfToken: parsed.csrfToken,
      })
    );
    const signIn = new URL("/sign-in", req.nextUrl.origin);
    signIn.searchParams.set("redirect_url", `${returnConsentUrl.pathname}${returnConsentUrl.search}`);
    return NextResponse.redirect(signIn, 303);
  }

  const convexToken = session.convexToken;
  if (!convexToken) {
    return NextResponse.json(
      { error: "server_error", error_description: "Missing Hypher auth token." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }

  const serverSecret = oauthConsentServerSecret();
  if (!serverSecret) {
    return NextResponse.json(
      { error: "server_error", error_description: "OAuth consent is not configured." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }

  const csrfTokenHash = sha256Base64url(parsed.csrfToken);
  const now = Date.now();

  if (decision === "deny") {
    const denied = await fetchMutation(
      (api as any).oauth.denyPendingConsent,
      {
        consentId: parsed.consentId as any,
        csrfTokenHash,
        now,
        serverSecret,
      },
      { token: convexToken }
    );
    if (!denied) {
      return NextResponse.json(
        { error: "invalid_request", error_description: "Consent transaction is invalid or expired." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.redirect(
      buildOAuthDenyRedirect({
        redirectUri: denied.redirectUri,
        state: denied.state,
      }),
      303
    );
  }

  const code = generateOpaqueToken("hyc");
  const issued = await fetchMutation(
    (api as any).oauth.createAuthorizationCode,
    {
      codeHash: sha256Base64url(code),
      consentId: parsed.consentId as any,
      csrfTokenHash,
      now,
      serverSecret,
    },
    { token: convexToken }
  );

  if (!issued) {
    return NextResponse.json(
      { error: "invalid_request", error_description: "Consent transaction is invalid or expired." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.redirect(
    buildOAuthAuthorizeRedirect({
      redirectUri: issued.redirectUri,
      code,
      state: issued.state,
    }),
    303
  );
}
