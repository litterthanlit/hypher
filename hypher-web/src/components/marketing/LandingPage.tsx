import type { CSSProperties } from "react";
import { MarketingCta, MarketingFooter, MarketingHeader } from "./MarketingChrome";
import { HeroMark } from "./HeroMark";
import { LongExposureField } from "./LongExposureField";
import { MarketingMotion } from "./MarketingMotion";
import { MarketingPhoto } from "./MarketingPhoto";
import { AgentMark } from "./agentLogos";
import { CaptureMock, NoteMock, WritebackMock } from "./LandingVisuals";
import { ILLUSTRATION_NOTE } from "./marketingVisuals";
import { PHOTO_PLACEMENTS } from "./marketingPhotos";
import { LANDING_CTA, LANDING_HERO, LANDING_LOOP, LANDING_TRUST, LANDING_WORKS } from "./landingCopy";

type Delay = CSSProperties & { "--d"?: number };

const delay = (d: number): Delay => ({ "--d": d });

function SectionIntro({
  id,
  eyebrow,
  heading,
  lede,
  softFrom,
}: {
  id: string;
  eyebrow: string;
  heading: string;
  lede?: string;
  /** Set the heading from this text on in the softer tone. The words stay exactly the same. */
  softFrom: string;
}) {
  const cut = heading.indexOf(softFrom);
  return (
    <div className="marketing-section__intro marketing-section__intro--split" data-reveal>
      <p className="marketing-eyebrow">{eyebrow}</p>
      <h2 id={id} className="tw-text-balance">
        {heading.slice(0, cut)}
        <span className="marketing-h2__soft">{heading.slice(cut)}</span>
      </h2>
      {lede ? <p className="marketing-section__lede tw-text-pretty">{lede}</p> : null}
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

const LOOP_TILES = [CaptureMock, NoteMock, WritebackMock] as const;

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
              <HeroMark />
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
            <SectionIntro
              id="loop-heading"
              eyebrow={LANDING_LOOP.eyebrow}
              heading={LANDING_LOOP.heading}
              lede={LANDING_LOOP.lede}
              softFrom="writeback."
            />
            <ol className="marketing-vcards">
              {LANDING_LOOP.beats.map((beat, index) => {
                const Mock = LOOP_TILES[index];
                return (
                  <li key={beat.title} className="marketing-vcard" data-reveal style={delay(index)}>
                    <div className="marketing-vtile" aria-hidden="true">
                      <MarketingPhoto placement={PHOTO_PLACEMENTS.loop[index]} />
                      <Mock />
                    </div>
                    <div className="marketing-vcard__copy">
                      <h3>{beat.title}</h3>
                      <p>{beat.body}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
            <p className="marketing-footnote marketing-vcards__note">{ILLUSTRATION_NOTE}</p>
          </div>
        </section>

        <section id="trust" className="marketing-section" aria-labelledby="trust-heading">
          <div className="marketing-wrap">
            <div className="marketing-trust" data-reveal>
              <MarketingPhoto placement={PHOTO_PLACEMENTS.trust} />
              <div className="marketing-trust__panel">
                <SectionIntro
                  id="trust-heading"
                  eyebrow={LANDING_TRUST.eyebrow}
                  heading={LANDING_TRUST.heading}
                  lede={LANDING_TRUST.lede}
                  softFrom="your machine."
                />
                <div className="marketing-trust__cols">
                  {[LANDING_TRUST.stays, LANDING_TRUST.leaves].map((column) => (
                    <div key={column.title} className="marketing-trust__col">
                      <h3>{column.title}</h3>
                      <ul>
                        {column.items.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="works-today" className="marketing-section" aria-labelledby="works-heading">
          <div className="marketing-wrap marketing-works">
            <SectionIntro
              id="works-heading"
              eyebrow={LANDING_WORKS.eyebrow}
              heading={LANDING_WORKS.heading}
              softFrom="today."
            />
            <div data-reveal>
              <ul className="marketing-works__list">
                {LANDING_WORKS.items.map((item) => (
                  <li key={item.name} className="marketing-works__item">
                    <AgentMark name={item.name} className="marketing-works__mark" />
                    <h3>{item.name}</h3>
                    <p>{item.body}</p>
                    <span className={`marketing-status marketing-status--${item.tone}`}>{item.status}</span>
                  </li>
                ))}
              </ul>
              <p className="marketing-footnote">{LANDING_WORKS.footnote}</p>
            </div>
          </div>
        </section>

        <section id="pilot" className="marketing-section marketing-section--cta" aria-labelledby="final-cta-heading">
          <div className="marketing-wrap">
            <div className="marketing-cta-stage" data-reveal>
              <MarketingPhoto placement={PHOTO_PLACEMENTS.cta} />
              <div className="marketing-cta-panel">
                <SectionIntro
                  id="final-cta-heading"
                  eyebrow={LANDING_CTA.eyebrow}
                  heading={LANDING_CTA.heading}
                  lede={LANDING_CTA.lede}
                  softFrom="where the last one stopped."
                />
                <PilotActions />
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
