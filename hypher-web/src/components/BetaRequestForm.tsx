"use client";

import Link from "next/link";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/MarketingChrome";
import { useAction } from "convex/react";
import type { FormEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import {
  BETA_REQUEST_LIMITS,
  validateBetaRequestInput,
  type BetaRequestInput,
} from "@/lib/beta";

const initialForm: BetaRequestInput = {
  name: "",
  email: "",
  role: "",
  work: "",
  pain: "",
  link: "",
  howFound: "",
  website: "",
};

async function withSubmitTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Request timed out. Try again in a moment.")), 15_000);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function errorMessage(code: string): string {
  switch (code) {
    case "rate-limited":
      return "Too many requests. Try again in an hour.";
    case "temporarily-unavailable":
      return "We couldn’t submit your request. Try again in a moment.";
    case "name-required":
      return "Add your name.";
    case "email-invalid":
      return "Add a valid email address.";
    case "role-required":
      return "Add your role or work type.";
    case "work-required":
      return "Tell us what you are building.";
    case "pain-required":
      return "Tell us how you verify a fix.";
    case "how-found-required":
      return "Tell us how you found Hypher.";
    default:
      return "Could not submit the request.";
  }
}

export function BetaRequestForm() {
  const submitRequest = useAction(api.beta.submitRequest);
  const [form, setForm] = useState<BetaRequestInput>(initialForm);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const setField = useCallback(
    (field: keyof BetaRequestInput, value: string) => {
      setForm((current) => ({ ...current, [field]: value }));
    },
    []
  );

  const handleSubmit = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = validateBetaRequestInput(form);
    if (!parsed.ok) {
      toast.error(errorMessage(parsed.error));
      return;
    }

    setBusy(true);
    try {
      const result = await withSubmitTimeout(submitRequest(form));
      if (!result.ok) {
        toast.error(errorMessage(result.error));
        return;
      }
      setSubmitted(true);
      toast.success(result.duplicate ? "Your request is already in the queue." : "Request received.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit the request.");
    } finally {
      setBusy(false);
    }
  }, [form, submitRequest]);

  if (submitted) {
    return (
      <div className="marketing-root beta-request-page">
        <MarketingHeader />
        <main className="beta-request-shell">
          <div className="beta-request-card">
            <p className="marketing-eyebrow">Pilot</p>
            <h1 className="tw-text-balance">
              Request <span className="marketing-h2__soft">received.</span>
            </h1>
            <p className="beta-request-lede">
              Thanks for telling us how you review agent work. We read every request and email selected builders to arrange a short call.
            </p>
            <div className="beta-request-confirmation">
              <span>What happens next</span>
              <p>We’ll ask you to walk us through a recent pull request and show how you checked the fix. A public or practice example is fine.</p>
            </div>
            <div className="beta-request-actions">
              <Link href="/" className="marketing-cta marketing-cta--ghost">Back to homepage</Link>
              <Link href="/app" className="marketing-cta">I have an invite</Link>
            </div>
          </div>
        </main>
        <MarketingFooter />
      </div>
    );
  }

  return (
    <div className="marketing-root beta-request-page">
      <MarketingHeader />
      <main className="beta-request-shell">
        <div className="beta-request-wrap">
          <form className="beta-request-card" onSubmit={(event) => void handleSubmit(event)}>
            <p className="marketing-eyebrow">Pilot</p>
            <h1 className="tw-text-balance">
              Join <span className="marketing-h2__soft">the pilot.</span>
            </h1>
            <p className="beta-request-lede">
              Do you ask one agent to review another’s pull request? Show us how you verify fixes. Cloud supervision is planned.
            </p>

        <div className="beta-request-grid">
          <label>
            <span>Name</span>
            <input
              value={form.name}
              onChange={(event) => setField("name", event.target.value)}
              maxLength={BETA_REQUEST_LIMITS.name}
              autoComplete="name"
              className="settings-github-input"
              required
            />
          </label>
          <label>
            <span>Email</span>
            <input
              type="email"
              value={form.email}
              onChange={(event) => setField("email", event.target.value)}
              maxLength={BETA_REQUEST_LIMITS.email}
              autoComplete="email"
              className="settings-github-input"
              required
            />
          </label>
        </div>

        <label className="beta-request-field">
          <span>Role / work type</span>
          <input
            value={form.role}
            onChange={(event) => setField("role", event.target.value)}
            maxLength={BETA_REQUEST_LIMITS.role}
            placeholder="Solo founder, designer-developer, researcher..."
            className="settings-github-input"
            required
          />
        </label>

        <label className="beta-request-field">
          <span>What are you building?</span>
          <textarea
            value={form.work}
            onChange={(event) => setField("work", event.target.value)}
            maxLength={BETA_REQUEST_LIMITS.work}
            className="beta-request-textarea"
            required
          />
        </label>

        <label className="beta-request-field">
          <span>Which agents do you use, and do they run locally or in the cloud? How did you verify the last fix?</span>
          <textarea
            placeholder="Leave out code, private links and credentials."
            value={form.pain}
            onChange={(event) => setField("pain", event.target.value)}
            maxLength={BETA_REQUEST_LIMITS.pain}
            className="beta-request-textarea"
            required
          />
        </label>

        <div className="beta-request-grid">
          <label>
            <span>Link</span>
            <input
              value={form.link}
              onChange={(event) => setField("link", event.target.value)}
              maxLength={BETA_REQUEST_LIMITS.link}
              placeholder="X, GitHub, site, portfolio..."
              className="settings-github-input"
            />
          </label>
          <label>
            <span>How did you find Hypher?</span>
            <input
              value={form.howFound}
              onChange={(event) => setField("howFound", event.target.value)}
              maxLength={BETA_REQUEST_LIMITS.howFound}
              className="settings-github-input"
              required
            />
          </label>
        </div>

        <label className="beta-request-honeypot" aria-hidden="true">
          Website
          <input
            tabIndex={-1}
            autoComplete="off"
            value={form.website}
            onChange={(event) => setField("website", event.target.value)}
          />
        </label>

        <div className="beta-request-actions">
          <Link href="/app" className="marketing-cta marketing-cta--ghost">I have an invite</Link>
          <button type="submit" className="marketing-cta" disabled={busy}>
            {busy ? "Submitting..." : "Request access"}
          </button>
        </div>
          </form>
          <p className="marketing-footnote">
            <Link href="/" className="marketing-nav-link">
              ← Back to home
            </Link>
          </p>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
