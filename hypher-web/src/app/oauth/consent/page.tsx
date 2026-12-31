import { fetchQuery } from "convex/nextjs";
import { api } from "../../../../convex/_generated/api";
import {
  oauthConsentServerSecret,
  parseOAuthConsentRequestParams,
  sha256Base64url,
} from "@/lib/oauthBridge";
import { requireBetaAccess, ServerAuthError } from "@/lib/serverAuth";

export default async function OAuthConsentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") qs.set(key, value);
  }

  const parsed = parseOAuthConsentRequestParams(qs);
  const serverSecret = oauthConsentServerSecret();
  let betaBlocked = false;
  let pendingConsent:
    | {
        clientName: string;
        scope: string;
      }
    | null = null;

  if (parsed.ok && serverSecret) {
    try {
      const session = await requireBetaAccess();
      if (session.convexToken) {
        pendingConsent = await fetchQuery((api as any).oauth.getPendingConsent, {
          consentId: parsed.consentId as any,
          csrfTokenHash: sha256Base64url(parsed.csrfToken),
          now: Date.now(),
          serverSecret,
        }, { token: session.convexToken });
      }
    } catch (err) {
      if (err instanceof ServerAuthError && err.status === 403) {
        betaBlocked = true;
      }
      pendingConsent = null;
    }
  }

  if (betaBlocked) {
    return (
      <main className="oauth-consent-page">
        <section className="oauth-consent-panel">
          <h1>Private beta access required</h1>
          <p role="alert">
            Your account does not have Hypher beta access yet. <a href="/beta/request">Request access</a>, or <a href="/app">enter your invite code</a> if you have one. Then try connecting again.
          </p>
        </section>
      </main>
    );
  }

  if (!parsed.ok || !pendingConsent) {
    return (
      <main className="oauth-consent-page">
        <section className="oauth-consent-panel">
          <h1>Authorization request invalid</h1>
          <p>{parsed.ok ? "Consent transaction is invalid or expired." : parsed.errorDescription}</p>
        </section>
      </main>
    );
  }

  return (
    <main className="oauth-consent-page">
      <section className="oauth-consent-panel">
        <h1>Authorize {pendingConsent.clientName}</h1>
        <p>
          {pendingConsent.clientName} wants access to your Hypher project context.
          This includes reading your project notes and writing session handoffs back to Hypher. It never reads your code.
        </p>
        <form method="post" action="/oauth/consent/approve" className="connect-form">
          <input type="hidden" name="consent_id" value={parsed.consentId} />
          <input type="hidden" name="csrf_token" value={parsed.csrfToken} />
          <div className="connect-actions">
            <button type="submit" name="decision" value="approve" className="settings-github-connect">
              Authorize
            </button>
            <button type="submit" name="decision" value="deny" className="btn-secondary">
              Cancel
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
