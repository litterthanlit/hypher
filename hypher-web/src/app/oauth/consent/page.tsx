import Link from "next/link";
import { fetchQuery } from "convex/nextjs";
import { api } from "../../../../convex/_generated/api";
import {
  buildOAuthApproveConsentUrl,
  oauthConsentServerSecret,
  parseOAuthConsentRequestParams,
  sha256Base64url,
} from "@/lib/oauthBridge";
import { requireBetaAccess } from "@/lib/serverAuth";
import { HypherMark } from "@/components/HypherMark";

function ConsentBrand({ label }: { label: string }) {
  return (
    <div className="oauth-consent-brand">
      <span className="oauth-consent-lockup">
        <HypherMark />
        <span>hypher</span>
      </span>
      <span className="oauth-consent-tag">{label}</span>
    </div>
  );
}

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
    } catch {
      pendingConsent = null;
    }
  }

  if (!parsed.ok || !pendingConsent) {
    return (
      <main className="oauth-consent-page">
        <section className="oauth-consent-panel">
          <ConsentBrand label="Authorization" />
          <h1>Authorization request invalid</h1>
          <p>{parsed.ok ? "Consent transaction is invalid or expired." : parsed.errorDescription}</p>
          <div className="connect-actions">
            <Link href="/app" className="btn-secondary">
              Back to Hypher
            </Link>
          </div>
        </section>
      </main>
    );
  }

  const approveHref = buildOAuthApproveConsentUrl(parsed);

  return (
    <main className="oauth-consent-page">
      <section className="oauth-consent-panel">
        <ConsentBrand label="MCP Authorization" />
        <h1>Authorize {pendingConsent.clientName}</h1>
        <p>
          {pendingConsent.clientName} wants access to your Hypher project context.
          This includes reading your project notes and writing session handoffs back to Hypher. It never reads your code.
        </p>
        <div className="connect-actions">
          <a href={approveHref} className="settings-github-connect">
            Authorize
          </a>
        </div>
      </section>
    </main>
  );
}
