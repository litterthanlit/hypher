"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getAppReturnPath, getUnsignedAppSignInHref } from "@/lib/activation";
import { MarketingBrand } from "@/components/marketing/MarketingBrand";

export function SignInRequired() {
  const router = useRouter();
  const [href, setHref] = useState(() => getUnsignedAppSignInHref("/app"));

  useEffect(() => {
    const next = getUnsignedAppSignInHref(getAppReturnPath(window.location.search));
    setHref(next);
    router.replace(next);
  }, [router]);

  return (
    <div className="marketing-root beta-gate-root">
      <div className="marketing-atmosphere" aria-hidden />
      <div className="beta-gate-card">
        <div className="beta-gate-top">
          <MarketingBrand />
        </div>
        <p className="launch-eyebrow">Sign in required</p>
        <h1>Sign in to open Hypher.</h1>
        <p>An account is needed before Hypher can keep context, briefs, and writebacks.</p>
        <div className="auth-required-actions">
          <a className="btn-primary" href={href}>Sign in</a>
          <a className="btn-secondary auth-required-secondary" href="/beta/request">Join the pilot</a>
        </div>
      </div>
    </div>
  );
}
