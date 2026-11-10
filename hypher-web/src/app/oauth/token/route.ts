import { NextRequest, NextResponse } from "next/server";
import { fetchMutation } from "convex/nextjs";
import { api } from "../../../../convex/_generated/api";
import {
  HYPHER_MCP_SCOPE,
  baseUrlFromRequest,
  codeChallengeS256,
  generateOpaqueToken,
  getRegisteredOAuthClient,
  isRedirectUriRegistered,
  oauthConsentServerSecret,
  sha256Base64url,
} from "@/lib/oauthBridge";
import { canonicalizeOAuthResource } from "../../../../shared/oauthResources";
import { ratelimitUser } from "@/lib/rateLimit";
import { isRequestBodyTooLarge, readTextWithLimit } from "@/lib/requestBody";

export const runtime = "nodejs";
const MAX_BODY_BYTES = 10_000;

function oauthError(error: string, description: string, status = 400) {
  return NextResponse.json({ error, error_description: description }, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(req: NextRequest) {
  const contentType = req.headers.get("content-type") ?? "";
  const params = new URLSearchParams();
  let rawBody: string;
  try {
    rawBody = await readTextWithLimit(req, MAX_BODY_BYTES);
  } catch (error) {
    if (isRequestBodyTooLarge(error)) {
      return oauthError("invalid_request", "Request body is too large.", 413);
    }
    return oauthError("invalid_request", "Invalid request body.");
  }

  try {
    if (contentType.includes("application/json")) {
      const body = JSON.parse(rawBody || "{}") as Record<string, string>;
      for (const [key, value] of Object.entries(body)) {
        if (typeof value === "string") params.set(key, value);
      }
    } else {
      for (const [key, value] of new URLSearchParams(rawBody)) {
        params.set(key, value);
      }
    }
  } catch {
    return oauthError("invalid_request", "Invalid request body.");
  }

  const grantType = params.get("grant_type");
  const code = params.get("code") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const clientId = params.get("client_id") ?? "";
  const codeVerifier = params.get("code_verifier") ?? "";
  const presentedResource = params.get("resource") || baseUrlFromRequest(req.url);
  const resource = canonicalizeOAuthResource(presentedResource) ?? presentedResource;

  if (grantType !== "authorization_code") {
    return oauthError("unsupported_grant_type", "Hypher only supports authorization_code.");
  }
  if (!code || !redirectUri || !clientId || !codeVerifier) {
    return oauthError("invalid_request", "Missing code, redirect_uri, client_id, or code_verifier.");
  }
  const client = getRegisteredOAuthClient(clientId);
  if (!client) {
    return oauthError("unauthorized_client", "OAuth client is not registered with Hypher.", 401);
  }
  if (!isRedirectUriRegistered(client, redirectUri)) {
    return oauthError("invalid_request", "redirect_uri is not registered for this OAuth client.");
  }

  // Public client IDs are shared by every user of that app (all Claude Code
  // installs send the same one), so limit per client and caller address.
  const callerIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const allowed = await ratelimitUser(`${clientId}:${callerIp}`, "oauth-token", {
    requests: 30,
    window: "1h",
  });
  if (!allowed) {
    return oauthError("slow_down", "Too many token exchange attempts.", 429);
  }

  const serverSecret = oauthConsentServerSecret();
  if (!serverSecret) {
    console.error("[oauth/token] HYPHER_OAUTH_CONSENT_SECRET missing");
    return oauthError("server_error", "OAuth token exchange is not configured.", 500);
  }

  const accessToken = generateOpaqueToken("hya");
  const exchanged = await fetchMutation((api as any).oauth.exchangeAuthorizationCode, {
    codeHash: sha256Base64url(code),
    clientId,
    redirectUri,
    codeChallenge: codeChallengeS256(codeVerifier),
    resource,
    accessTokenHash: sha256Base64url(accessToken),
    now: Date.now(),
    serverSecret,
  });

  if (!exchanged) {
    return oauthError("invalid_grant", "Authorization code is invalid, expired, already used, or not bound to this client.");
  }

  return NextResponse.json({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: exchanged.expiresIn,
    scope: exchanged.scope || HYPHER_MCP_SCOPE,
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}
