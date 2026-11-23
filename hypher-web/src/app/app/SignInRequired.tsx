"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { getUnsignedAppSignInHref } from "@/lib/activation";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/MarketingChrome";

export function SignInRequired() {
  const router = useRouter();
  const href = getUnsignedAppSignInHref("/app");

  useEffect(() => {
    router.replace(href);
  }, [href, router]);

  return (
    <div className="marketing-root beta-request-page">
      <MarketingHeader />
      <main className="beta-gate-root">
        <div className="beta-gate-card">
          <p className="marketing-eyebrow">Sign in required</p>
          <h1 className="tw-text-balance">
            Sign in <span className="marketing-h2__soft">to open Hypher.</span>
          </h1>
          <p>An account is needed before Hypher can keep your project note and session handoffs.</p>
          <div className="auth-required-actions">
            <a className="marketing-cta" href={href}>Sign in</a>
            <a className="marketing-cta marketing-cta--ghost" href="/beta/request">Join the pilot</a>
          </div>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
