import type { ReactNode } from "react";
import Link from "next/link";
import { MarketingBrand } from "./MarketingBrand";
import { MarketingHeaderTone } from "./MarketingHeaderTone";

export function MarketingCta({
  href,
  children,
  variant = "solid",
  className = "",
}: {
  href: string;
  children: ReactNode;
  variant?: "solid" | "ghost";
  className?: string;
}) {
  const variantClass = variant === "ghost" ? " marketing-cta--ghost" : "";
  return (
    <Link href={href} className={`marketing-cta${variantClass}${className ? ` ${className}` : ""}`}>
      {children}
    </Link>
  );
}

const navLinkClass = "marketing-nav-link";

function PrimaryNavLinks() {
  return (
    <>
      <a href="/#the-loop" className={navLinkClass}>
        How it works
      </a>
      <a href="/#trust" className={navLinkClass}>
        Trust
      </a>
      <a href="/#works-today" className={navLinkClass}>
        Where it works
      </a>
      <Link href="/pricing" className={navLinkClass}>
        Pricing
      </Link>
    </>
  );
}

/**
 * The sticky header. With `overlay` it floats on the hero under it: clear (no fill, white ink) until the hero has scrolled away,
 * then solid (see MarketingHeaderTone). Without it, the default, it is always solid. Only the landing page asks for the overlay.
 */
export function MarketingHeader({
  active,
  overlay = false,
}: {
  active?: "home" | "pricing";
  overlay?: boolean;
}) {
  return (
    <header className="marketing-header" data-tone={overlay ? "clear" : "solid"} data-overlay={overlay ? "" : undefined}>
      {overlay ? <MarketingHeaderTone /> : null}
      <div className="marketing-wrap marketing-header__row">
        <MarketingBrand />
        <div className="marketing-header__right">
          <nav className="marketing-header__nav" aria-label="Primary">
            {active === "pricing" ? (
              <Link href="/" className={navLinkClass}>
                Home
              </Link>
            ) : (
              <PrimaryNavLinks />
            )}
          </nav>
          <div className="marketing-header__actions">
            <Link href="/sign-in" className={navLinkClass}>
              Log in
            </Link>
            <MarketingCta href="/beta/request" className="marketing-cta--header">
              Join the pilot
            </MarketingCta>
          </div>
        </div>
      </div>
    </header>
  );
}

/** `dark` is for a page that ends in black (the landing page's last section), so the footer is the end of it. */
export function MarketingFooter({ dark = false }: { dark?: boolean }) {
  return (
    <footer className={`marketing-footer${dark ? " marketing-footer--dark" : ""}`}>
      <div className="marketing-wrap marketing-footer__row">
        <MarketingBrand size="sm" />
        {/* The header has no room for Pricing on a phone. This is where a phone finds it. */}
        <nav className="marketing-footer__nav" aria-label="Footer">
          <Link href="/pricing" className={navLinkClass}>
            Pricing
          </Link>
          <Link href="/sign-in" className={navLinkClass}>
            Log in
          </Link>
        </nav>
      </div>
    </footer>
  );
}
