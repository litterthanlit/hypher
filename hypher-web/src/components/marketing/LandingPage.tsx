import type { CSSProperties } from "react";
import { MarketingCta, MarketingFooter, MarketingHeader } from "./MarketingChrome";
import { HeroFigure } from "./HeroFigure";
import { LongExposureField } from "./LongExposureField";
import { MarketingMotion } from "./MarketingMotion";
import { MarketingPhoto } from "./MarketingPhoto";
import { AgentMark } from "./agentLogos";
import { AnnotatedNote, WithCommands } from "./LandingVisuals";
import { LANDING_CTA, LANDING_HERO, LANDING_LOOP, LANDING_TRUST, LANDING_WORKS } from "./landingCopy";

type Delay = CSSProperties & { "--d"?: number };

const delay = (d: number): Delay => ({ "--d": d });

function SectionIntro({ id, heading, lede }: { id: string; heading: string; lede: string }) {
  return (
    <div className="marketing-lead" data-reveal>
      <h2 id={id} className="tw-text-balance">
        {heading}
      </h2>
      <p className="tw-text-pretty">
        <WithCommands text={lede} />
      </p>
    </div>
  );
}

function PilotActions({ className = "", style }: { className?: string; style?: Delay }) {
  return (
    <div className={`marketing-hero__actions${className}`} style={style}>
      <MarketingCta href="/beta/request">{LANDING_HERO.primaryCta}</MarketingCta>
      <MarketingCta href="/app" variant="ghost">
        {LANDING_HERO.secondaryCta}
      </MarketingCta>
    </div>
  );
}

export function LandingPage() {
  return (
    <div className="marketing-root">
      <MarketingHeader overlay />

      <main>
        {/* The dark card is what the header's tone watches (data-header-overlay), not the section: the section goes on past it, into
            the horizon (.marketing-horizon, decorative) that carries the black into the page as a curved front of light, and the
            header must turn solid as the dark part passes under it, not after the horizon. */}
        <section className="marketing-hero" aria-labelledby="hero-heading">
          <div className="marketing-hero__card" data-header-overlay>
            <LongExposureField />
            <div className="marketing-wrap hero-stage">
              <HeroFigure />
              <div className="marketing-hero__copy" data-hero-copy>
                <h1 id="hero-heading" className="tw-text-balance marketing-intro" style={delay(0)}>
                  {LANDING_HERO.headline}
                </h1>
                <div className="marketing-hero__side">
                  <p className="marketing-hero__lede tw-text-pretty marketing-intro" style={delay(1)}>
                    {LANDING_HERO.lede}
                  </p>
                  <PilotActions className=" marketing-intro" style={delay(2)} />
                </div>
              </div>
            </div>
          </div>
          <div className="marketing-horizon" aria-hidden="true">
            <div className="marketing-horizon__dome" />
          </div>
        </section>

        <section id="the-loop" className="marketing-section marketing-section--first" aria-labelledby="loop-heading">
          <div className="marketing-wrap">
            <SectionIntro id="loop-heading" heading={LANDING_LOOP.heading} lede={LANDING_LOOP.lede} />
            <MarketingPhoto where="note" />
            <AnnotatedNote />
          </div>
        </section>

        <section id="trust" className="marketing-section" aria-labelledby="trust-heading">
          <div className="marketing-wrap">
            <SectionIntro id="trust-heading" heading={LANDING_TRUST.heading} lede={LANDING_TRUST.lede} />
            {/* What the CLI never sends is on the black panel, and its edge is the point: one list is inside it and the other is not. */}
            <div className="marketing-edge" data-reveal>
              {[LANDING_TRUST.stays, LANDING_TRUST.leaves].map((side) => (
                <div key={side.title} className="marketing-edge__side">
                  <h3>{side.title}</h3>
                  <ul>
                    {side.items.map((item) => (
                      <li key={item} className="tw-text-balance">
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="works-today" className="marketing-section" aria-labelledby="works-heading">
          <div className="marketing-wrap">
            <SectionIntro id="works-heading" heading={LANDING_WORKS.heading} lede={LANDING_WORKS.lede} />
            <ul className="marketing-works" data-reveal>
              {LANDING_WORKS.items.map((item) => (
                <li key={item.name} className="marketing-works__item">
                  <h3>
                    <AgentMark name={item.name} className="marketing-works__mark" />
                    {item.name}
                  </h3>
                  <p className="tw-text-balance">
                    <WithCommands text={item.body} />
                  </p>
                  <span className="marketing-works__status" data-status={item.status}>
                    {item.status}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="pilot" className="marketing-end" aria-labelledby="final-cta-heading">
          <div className="marketing-end__dusk" aria-hidden="true" />
          <MarketingPhoto where="end" />
          <div className="marketing-wrap" data-reveal>
            <h2 id="final-cta-heading" className="tw-text-balance">
              {LANDING_CTA.heading}
            </h2>
            <ol className="marketing-relay" data-reveal>
              {LANDING_CTA.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <div className="marketing-end__side">
              <p className="tw-text-balance">{LANDING_CTA.lede}</p>
              <PilotActions />
            </div>
          </div>
        </section>
      </main>

      <MarketingFooter dark />
      <MarketingMotion />
    </div>
  );
}
