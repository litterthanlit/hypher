import type { CSSProperties } from "react";
import { MarketingCta, MarketingFooter, MarketingHeader } from "./MarketingChrome";
import { HeroFigure } from "./HeroFigure";
import { HeroLoop } from "./HeroLoop";
import { LongExposureField } from "./LongExposureField";
import { MarketingMotion } from "./MarketingMotion";
import { MarketingPhoto } from "./MarketingPhoto";
import { AgentMark } from "./agentLogos";
import { NoteSteps, WithCommands } from "./LandingVisuals";
import { LANDING_CTA, LANDING_FAQ, LANDING_HERO, LANDING_LOOP, LANDING_TRUST, LANDING_WORKS } from "./landingCopy";

type Delay = CSSProperties & { "--d"?: number };

const delay = (d: number): Delay => ({ "--d": d });

/** A heading in two tones: `soft` is the part of it set in grey. The words are read as one sentence. */
function SectionIntro({ id, heading, soft, lede }: { id: string; heading: string; soft: string; lede?: string }) {
  const [before, after] = heading.split(soft);
  return (
    <div className="marketing-lead" data-reveal>
      <h2 id={id}>
        {before}
        <span className="marketing-lead__soft">{soft}</span>
        {after}
      </h2>
      {lede ? (
        <p className="tw-text-pretty">
          <WithCommands text={lede} />
        </p>
      ) : null}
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
              <div className="marketing-hero__copy">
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
            <HeroLoop />
          </div>
          <div className="marketing-horizon" aria-hidden="true">
            <div className="marketing-horizon__dome" />
          </div>
        </section>

        <section id="the-loop" className="marketing-section marketing-section--first" aria-labelledby="loop-heading">
          <div className="marketing-wrap">
            <SectionIntro id="loop-heading" heading={LANDING_LOOP.heading} soft={LANDING_LOOP.soft} lede={LANDING_LOOP.lede} />
            <NoteSteps />
          </div>
        </section>

        <section id="trust" className="marketing-section" aria-labelledby="trust-heading">
          <div className="marketing-wrap">
            <SectionIntro id="trust-heading" heading={LANDING_TRUST.heading} soft={LANDING_TRUST.soft} lede={LANDING_TRUST.lede} />
            {/* What the CLI skips by default is on the black panel, and its edge is the point: one list is inside it and the other is not. */}
            <div className="marketing-stage marketing-stage--edge" data-reveal>
              <MarketingPhoto where="trust" />
              <div className="marketing-edge">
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
          </div>
        </section>

        <section id="works-today" className="marketing-section" aria-labelledby="works-heading">
          <div className="marketing-wrap">
            <SectionIntro id="works-heading" heading={LANDING_WORKS.heading} soft={LANDING_WORKS.soft} lede={LANDING_WORKS.lede} />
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

        <section id="faq" className="marketing-section" aria-labelledby="faq-heading">
          <div className="marketing-wrap marketing-faq-layout">
            <SectionIntro id="faq-heading" heading={LANDING_FAQ.heading} soft={LANDING_FAQ.soft} />
            <div className="marketing-faq" data-reveal>
              {LANDING_FAQ.items.map((item) => (
                <details key={item.q} className="marketing-faq__item">
                  <summary>{item.q}</summary>
                  <p className="tw-text-pretty">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section id="pilot" className="marketing-section marketing-end" aria-labelledby="final-cta-heading">
          <div className="marketing-wrap">
            <div className="marketing-stage" data-reveal>
              <MarketingPhoto where="end" />
              <div className="marketing-end__panel">
                <h2 id="final-cta-heading" className="tw-text-balance">
                  {LANDING_CTA.heading}
                </h2>
                <div className="marketing-end__side">
                  <p className="tw-text-balance">{LANDING_CTA.lede}</p>
                  <PilotActions />
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <MarketingFooter />
      <MarketingMotion />
    </div>
  );
}
