import type { CSSProperties } from "react";
import { MarketingCta, MarketingFooter, MarketingHeader } from "./MarketingChrome";
import { HeroNotePreview } from "./HeroNotePreview";
import { LongExposureField } from "./LongExposureField";
import { MarketingHeroStage } from "./MarketingHeroStage";
import { MarketingMotion } from "./MarketingMotion";
import { MarketingPhoto } from "./MarketingPhoto";
import { AgentMark } from "./agentLogos";
import { BriefMock, CaptureMock, NoteMock, TrustMock, WritebackMock } from "./LandingVisuals";
import { ILLUSTRATION_NOTE } from "./marketingVisuals";
import { PHOTO_PLACEMENTS } from "./marketingPhotos";
import {
  LANDING_CTA,
  LANDING_DOORS,
  LANDING_FAQ,
  LANDING_HANDOFF,
  LANDING_HERO,
  LANDING_LOOP,
  LANDING_SUPPORT,
  LANDING_SWITCH,
  LANDING_TRUST,
  type SupportCell,
} from "./landingCopy";

type Delay = CSSProperties & { "--d"?: number; "--i"?: number };

const delay = (d: number): Delay => ({ "--d": d });

const MODE_LABEL: Record<SupportCell["mode"], string> = {
  auto: "Automatic",
  manual: "You run it",
  human: "Human only",
  none: "Nothing to do",
  gap: "Not available yet",
};

function SupportMark({ cell }: { cell: SupportCell }) {
  return (
    <span className={`marketing-support__cell marketing-support__cell--${cell.mode}`}>
      <span className="marketing-support__glyph" aria-hidden />
      <span className="marketing-support__label">{cell.label}</span>
      <span className="sr-only"> — {MODE_LABEL[cell.mode]}</span>
    </span>
  );
}

function SectionIntro({
  id,
  eyebrow,
  heading,
  lede,
  centered = false,
  split = false,
  softFrom,
}: {
  id: string;
  eyebrow: string;
  heading: string;
  lede?: string;
  centered?: boolean;
  /** Heading on the left, lede on the right on wide screens. */
  split?: boolean;
  /** Set the heading from this text on in the softer tone. The words stay exactly the same. */
  softFrom?: string;
}) {
  const cut = softFrom ? heading.indexOf(softFrom) : -1;
  return (
    <div
      className={`marketing-section__intro${centered ? " marketing-section__intro--center" : ""}${
        split ? " marketing-section__intro--split" : ""
      }`}
      data-reveal
    >
      <p className="marketing-eyebrow">{eyebrow}</p>
      <h2 id={id} className="tw-text-balance">
        {cut > 0 ? (
          <>
            {heading.slice(0, cut)}
            <span className="marketing-h2__soft">{heading.slice(cut)}</span>
          </>
        ) : (
          heading
        )}
      </h2>
      {lede ? <p className="marketing-section__lede tw-text-pretty">{lede}</p> : null}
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
            <div className="marketing-wrap">
              <div className="marketing-hero__grid">
                <div className="marketing-hero__copy">
                  <h1 id="hero-heading" className="tw-text-balance marketing-intro" style={delay(0)}>
                    {LANDING_HERO.headline}
                  </h1>
                  <p className="marketing-hero__lede tw-text-pretty marketing-intro" style={delay(1)}>
                    {LANDING_HERO.lede}
                  </p>
                  <div className="marketing-hero__actions marketing-intro" style={delay(2)}>
                    <MarketingCta href="/beta/request">{LANDING_HERO.primaryCta}</MarketingCta>
                    <MarketingCta href="/app" variant="ghost">
                      {LANDING_HERO.secondaryCta}
                    </MarketingCta>
                  </div>
                </div>
                <HeroNotePreview />
              </div>
            </div>
          </div>
          <div className="marketing-horizon" aria-hidden="true">
            <div className="marketing-horizon__dome" />
          </div>
        </section>

        <section id="handoff" className="marketing-section" aria-labelledby="switch-heading">
          <div className="marketing-wrap">
            <SectionIntro
              id="switch-heading"
              eyebrow={LANDING_SWITCH.eyebrow}
              heading={LANDING_SWITCH.heading}
              lede={LANDING_SWITCH.lede}
              split
              softFrom="Resume in Codex."
            />
            <div className="marketing-aperture" data-reveal>
              <MarketingHeroStage />
            </div>
            <p className="marketing-switch__caption" data-reveal>
              {LANDING_SWITCH.caption}
            </p>
          </div>
        </section>

        <section id="support" className="marketing-section" aria-labelledby="support-heading">
          <div className="marketing-wrap">
            <SectionIntro
              id="support-heading"
              eyebrow={LANDING_SUPPORT.eyebrow}
              heading={LANDING_SUPPORT.heading}
              lede={LANDING_SUPPORT.lede}
              split
              softFrom="what's manual."
            />
            <div className="marketing-support" role="region" aria-label="Support table" tabIndex={0} data-reveal>
              <table>
                <caption className="sr-only">
                  Which handoff steps are automatic, manual, or human-only in each agent
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Step</th>
                    {LANDING_SUPPORT.columns.map((column) => (
                      <th key={column} scope="col">
                        <span className="marketing-support__head">
                          <AgentMark name={column} className="marketing-support__mark" />
                          <span>{column}</span>
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {LANDING_SUPPORT.rows.map((row) => (
                    <tr key={row.step}>
                      <th scope="row">{row.step}</th>
                      {row.cells.map((cell, index) => (
                        <td key={LANDING_SUPPORT.columns[index]}>
                          <SupportMark cell={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="marketing-footnote" data-reveal>
              {LANDING_SUPPORT.footnote}
            </p>
          </div>
        </section>

        <section id="the-loop" className="marketing-section marketing-section--visual" aria-labelledby="loop-heading">
          <div className="marketing-wrap">
            <SectionIntro
              id="loop-heading"
              eyebrow={LANDING_LOOP.eyebrow}
              heading={LANDING_LOOP.heading}
              lede={LANDING_LOOP.lede}
              split
              softFrom="writeback."
            />
            <ol className="marketing-vcards">
              {LANDING_LOOP.beats.map((beat, index) => {
                const Mock = LOOP_TILES[index];
                return (
                  <li key={beat.step} className="marketing-vcard" data-reveal style={delay(index)}>
                    <div className="marketing-vtile" aria-hidden="true">
                      <MarketingPhoto placement={PHOTO_PLACEMENTS.loop[index]} />
                      <Mock />
                    </div>
                    <div className="marketing-vcard__copy">
                      <p className="marketing-vcard__index">{beat.step}</p>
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

        <section id="brief" className="marketing-section marketing-section--visual" aria-labelledby="brief-heading">
          <div className="marketing-wrap">
            <SectionIntro
              id="brief-heading"
              eyebrow={LANDING_HANDOFF.eyebrow}
              heading={LANDING_HANDOFF.heading}
              lede={LANDING_HANDOFF.lede}
              split
              softFrom="reads."
            />
            <div className="marketing-handoff-body">
              <ol className="marketing-spec">
                {LANDING_HANDOFF.items.map((item, index) => (
                  <li
                    key={item.title}
                    className="marketing-spec__item"
                    data-reveal
                    style={{ ...delay(index % 2), "--i": index } as Delay}
                  >
                    <span className="marketing-spec__index" aria-hidden>
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div>
                      <h3>{item.title}</h3>
                      <p>{item.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <div className="marketing-vtile marketing-vtile--brief" data-reveal aria-hidden="true">
                <MarketingPhoto placement={PHOTO_PLACEMENTS.brief} />
                <BriefMock />
              </div>
            </div>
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
                  split
                  softFrom="your machine."
                />
                <div className="marketing-trust__visual">
                  <div className="marketing-vtile marketing-vtile--trust" data-live aria-hidden="true">
                    <MarketingPhoto placement={PHOTO_PLACEMENTS.trustTile} />
                    <TrustMock />
                  </div>
                  <p className="marketing-footnote marketing-trust__note">{ILLUSTRATION_NOTE}</p>
                </div>
                <div className="marketing-trust__cols">
                  {[LANDING_TRUST.leaves, LANDING_TRUST.stays].map((column, index) => (
                    <div key={column.title} className="marketing-trust__col" data-reveal style={delay(index + 1)}>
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

        <section id="doors" className="marketing-section" aria-labelledby="doors-heading">
          <div className="marketing-wrap">
            <SectionIntro
              id="doors-heading"
              eyebrow={LANDING_DOORS.eyebrow}
              heading={LANDING_DOORS.heading}
              lede={LANDING_DOORS.lede}
              split
              softFrom="from each agent."
            />
            <div className="marketing-doors">
              {LANDING_DOORS.items.map((door, index) => (
                <article key={door.name} className="marketing-door" data-reveal data-spot style={delay(index % 3)}>
                  <div className="marketing-door__head">
                    <h3>
                      <AgentMark name={door.mark} className="marketing-door__mark" />
                      <span className="marketing-door__name">{door.name}</span>
                    </h3>
                    <span className={`marketing-status marketing-status--${door.tone}`}>{door.status}</span>
                  </div>
                  <p>{door.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className="marketing-section" aria-labelledby="faq-heading">
          <div className="marketing-wrap marketing-faq-layout">
            <SectionIntro
              id="faq-heading"
              eyebrow={LANDING_FAQ.eyebrow}
              heading={LANDING_FAQ.heading}
              lede={LANDING_FAQ.lede}
              softFrom="honest answers."
            />
            <div className="marketing-faq" data-reveal>
              {LANDING_FAQ.items.map((item) => (
                <details key={item.q} className="marketing-faq__item">
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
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
                  split
                  softFrom="where the last one stopped."
                />
                <div className="marketing-hero__actions">
                  <MarketingCta href="/beta/request">{LANDING_HERO.primaryCta}</MarketingCta>
                  <MarketingCta href="/app" variant="ghost">
                    {LANDING_HERO.secondaryCta}
                  </MarketingCta>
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
