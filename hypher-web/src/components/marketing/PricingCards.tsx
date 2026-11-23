"use client";

import { useState } from "react";
import Link from "next/link";
import { SignUpButton } from "@clerk/nextjs";
import { toast } from "sonner";

type Variant = "compact" | "expanded";

// Hypher is in invite-only private beta. While true, the pricing page is
// informational only: paid checkout is disabled so nobody can pay and then
// hit the invite gate at /app. Flip to false when self-serve billing opens.
const BETA_INVITE_ONLY = true;

export function PricingCards({ variant }: { variant: Variant }) {
  const [loading, setLoading] = useState<"pro" | "lifetime" | null>(null);

  const startCheckout = async (plan: "pro_monthly" | "lifetime") => {
    setLoading(plan === "pro_monthly" ? "pro" : "lifetime");
    try {
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      const data = await res.json();
      if (!res.ok) {
        console.error(data);
        const msg =
          typeof data?.error === "string"
            ? data.error
            : res.status === 401
              ? "Sign in to continue to checkout."
              : "Checkout could not start. Try again or check billing settings.";
        toast.error(msg);
        setLoading(null);
        return;
      }
      if (data.url) window.location.href = data.url;
    } catch {
      setLoading(null);
    }
  };

  const cardBase =
    "marketing-tile tw-flex tw-flex-col";
  const desc = variant === "expanded" ? "tw-mt-3 tw-text-[15px] tw-leading-relaxed tw-text-[var(--text-secondary)]" : "tw-mt-2 tw-text-sm tw-leading-relaxed tw-text-[var(--text-secondary)]";
  // One marker per line: the list's own disc, set inside so it sits in the text column. The items carry no typed bullet.
  const listClass = `tw-mt-6 tw-list-inside tw-list-disc tw-pl-0 tw-space-y-2 tw-text-sm tw-text-[var(--text-secondary)] ${variant === "expanded" ? "tw-min-h-[120px]" : ""}`;
  const lockedBtn =
    "tw-inline-flex tw-h-[42px] tw-w-full tw-items-center tw-justify-center tw-rounded-[6px] tw-border tw-border-[var(--m-line-strong)] tw-bg-transparent tw-px-5 tw-text-sm tw-font-medium tw-text-[var(--m-muted)] tw-cursor-default";

  return (
    <div className="tw-grid tw-gap-6 md:tw-grid-cols-3">
      <div className={cardBase}>
        <p className="marketing-eyebrow tw-mb-0">Trial</p>
        <h3 className="tw-mt-4 tw-font-sans tw-text-2xl tw-font-medium tw-tracking-tight tw-text-[var(--m-ink)]">Free</h3>
        <p className="tw-mt-1 tw-text-sm tw-text-[var(--m-muted)]">14 days</p>
        {variant === "expanded" && (
          <p className={desc}>
            Full access while you trial Hypher: capture, one project note, and writeback from your agents. No card to start.
          </p>
        )}
        <ul className={listClass}>
          <li>Capture, the note, writeback</li>
          <li>Explicit save and resume</li>
          <li>Claude Code, Codex, Cursor, and MCP</li>
        </ul>
        <div className="tw-mt-auto tw-pt-8 tw-space-y-2">
          {BETA_INVITE_ONLY ? (
            <>
              <Link
                href="/beta/request"
                className="marketing-cta marketing-cta--block"
              >
                Join the pilot
              </Link>
              <p className="tw-text-center tw-text-xs tw-text-[var(--m-muted)]">Hand-onboarded pilot</p>
            </>
          ) : (
            <>
              <SignUpButton mode="modal">
                <button
                  type="button"
                  className="marketing-cta marketing-cta--ghost marketing-cta--block"
                >
                  Start free
                </button>
              </SignUpButton>
              <p className="tw-text-center tw-text-xs tw-text-[var(--m-muted)]">No card required</p>
            </>
          )}
        </div>
      </div>

      <div className={`${cardBase} marketing-tile--featured`}>
        <p className="marketing-eyebrow tw-mb-0">Pro</p>
        <h3 className="tw-mt-4 tw-font-sans tw-text-2xl tw-font-medium tw-tracking-tight tw-text-[var(--m-ink)]">$10<span className="tw-text-base tw-font-normal tw-text-[var(--m-muted)]">/mo</span></h3>
        <p className="tw-mt-1 tw-text-sm tw-text-[var(--m-muted)]">Billed monthly</p>
        {variant === "expanded" && (
          <p className={desc}>
            For builders drowning in agent sessions: larger briefs, more writebacks, GitHub as a signal — not a second repo.
          </p>
        )}
        <ul className={listClass}>
          <li>Everything in Free</li>
          <li>Larger briefs and agent context</li>
          <li>API, MCP, and GitHub signals</li>
        </ul>
        <div className="tw-mt-auto tw-pt-8 tw-space-y-2">
          {BETA_INVITE_ONLY ? (
            <>
              <button type="button" disabled className={lockedBtn}>
                Opens after the pilot
              </button>
              <p className="tw-text-center tw-text-xs tw-text-[var(--m-muted)]">Free during the pilot</p>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={loading !== null}
                onClick={() => void startCheckout("pro_monthly")}
                className="marketing-cta marketing-cta--block"
              >
                {loading === "pro" ? "Redirecting…" : "Subscribe"}
              </button>
              <p className="tw-text-center tw-text-xs tw-text-[var(--m-muted)]">Stripe Checkout</p>
            </>
          )}
        </div>
      </div>

      <div className={cardBase}>
        <p className="marketing-eyebrow tw-mb-0">Lifetime</p>
        <h3 className="tw-mt-4 tw-font-sans tw-text-2xl tw-font-medium tw-tracking-tight tw-text-[var(--m-ink)]">$150</h3>
        <p className="tw-mt-1 tw-text-sm tw-text-[var(--m-muted)]">Pay once</p>
        {variant === "expanded" && (
          <p className={desc}>
            Lock in Hypher as the memory under your agents. One payment, every Pro capability, no recurring fees.
          </p>
        )}
        <ul className={listClass}>
          <li>All Pro features</li>
          <li>No recurring fees</li>
          <li>Early supporter pricing</li>
        </ul>
        <div className="tw-mt-auto tw-pt-8 tw-space-y-2">
          {BETA_INVITE_ONLY ? (
            <>
              <button type="button" disabled className={lockedBtn}>
                Opens after the pilot
              </button>
              <p className="tw-text-center tw-text-xs tw-text-[var(--m-muted)]">Early supporter pricing at launch</p>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={loading !== null}
                onClick={() => void startCheckout("lifetime")}
                className="marketing-cta marketing-cta--ghost marketing-cta--block"
              >
                {loading === "lifetime" ? "Redirecting…" : "Buy lifetime"}
              </button>
              <p className="tw-text-center tw-text-xs tw-text-[var(--m-muted)]">Stripe Checkout</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
