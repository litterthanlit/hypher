import type { CSSProperties } from "react";
import { AgentMark } from "./agentLogos";
import { DitherCanvas } from "./DitherCanvas";
import { DitherField } from "./DitherField";
import { MarketingCta, MarketingFooter, MarketingHeader } from "./MarketingChrome";
import { MarketingHeroStage } from "./MarketingHeroStage";
import { MarketingMotion } from "./MarketingMotion";
import {
  LANDING_CTA,
  LANDING_DOORS,
  LANDING_FAQ,
  LANDING_HANDOFF,
  LANDING_HERO,
  LANDING_LOOP,
  LANDING_SUPPORT,
  LANDING_TRUST,
  type SupportCell,
} from "./landingCopy";

type Delay = CSSProperties & { "--d"?: number };
type Offset = CSSProperties & { "--o"?: number };

const delay = (d: number): Delay => ({ "--d": d });
const offset = (o: number): Offset => ({ "--o": o });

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
}: {
  id: string;
  eyebrow: string;
  heading: string;
  lede?: string;
  centered?: boolean;
}) {
  return (
    <div
      className={`marketing-section__intro${centered ? " marketing-section__intro--center" : ""}`}
      data-reveal
    >
      <p className="marketing-eyebrow">{eyebrow}</p>
      <h2 id={id} className="tw-text-balance">
        {heading}
      </h2>
      {lede ? <p className="marketing-section__lede tw-text-pretty">{lede}</p> : null}
    </div>
  );
}

/** A divider made of streaks, the hero's thin marks laid end to end. `o` slides the pattern so no two match. */
function Rule({ o }: { o: number }) {
  return <div className="marketing-rule" aria-hidden data-reveal style={offset(o)} />;
}

// The landing page is the dark, 1-bit one: `marketing-root--dark` redefines the
// marketing tokens (globals.css), so pricing, sign-in and the rest of the
// marketing pages keep their light paper.
export function LandingPage() {
  return (
    <div className="marketing-root marketing-root--dark">
      <MarketingHeader />

      <main>
        <section className="marketing-hero" aria-labelledby="hero-heading">
          <div className="marketing-hero__poster">
            <DitherField />
            {/* Shown only when WebGL is not (see DitherField's data-fallback); never painted otherwise. */}
            <DitherCanvas variant="echo" level={1} seed={71} voidShare={0.4} fade className="marketing-hero__fallback" />
            <div className="marketing-wrap marketing-hero__copy">
              <p className="marketing-pill marketing-intro" style={delay(0)}>
                {LANDING_HERO.eyebrow}
              </p>
              <h1 id="hero-heading" className="tw-text-balance marketing-intro" style={delay(1)}>
                {LANDING_HERO.headline}
              </h1>
              <p className="marketing-hero__lede tw-text-pretty marketing-intro" style={delay(2)}>
                {LANDING_HERO.lede}
              </p>
              <div className="marketing-hero__actions marketing-intro" style={delay(3)}>
                <MarketingCta href="/beta/request">{LANDING_HERO.primaryCta}</MarketingCta>
                <MarketingCta href="/app" variant="ghost">
                  {LANDING_HERO.secondaryCta}
                </MarketingCta>
              </div>
              <p className="marketing-hero__hint tw-text-pretty marketing-intro" style={delay(4)}>
                {LANDING_HERO.hint}
              </p>
            </div>
          </div>
          <div className="marketing-wrap marketing-intro" style={delay(5)}>
            <div className="marketing-aperture">
              <MarketingHeroStage />
              <DitherCanvas variant="edge" edge="top" seed={11} level={0.75} fade className="marketing-aperture__drip" />
            </div>
            <p className="marketing-hero__caption">{LANDING_HERO.demoCaption}</p>
          </div>
        </section>

        <section id="support" className="marketing-section" aria-labelledby="support-heading">
          <div className="marketing-wrap">
            <Rule o={0} />
            <SectionIntro
              id="support-heading"
              eyebrow={LANDING_SUPPORT.eyebrow}
              heading={LANDING_SUPPORT.heading}
              lede={LANDING_SUPPORT.lede}
            />
            <div className="marketing-support-wrap">
              <DitherCanvas variant="corner" corner="br" level={0.95} seed={21} scale={1} className="marketing-support__burst" />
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
                        {column}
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
            </div>
            <p className="marketing-footnote" data-reveal>
              {LANDING_SUPPORT.footnote}
            </p>
          </div>
        </section>

        <section id="the-loop" className="marketing-section" aria-labelledby="loop-heading">
          <div className="marketing-wrap">
            <Rule o={90} />
            <SectionIntro
              id="loop-heading"
              eyebrow={LANDING_LOOP.eyebrow}
              heading={LANDING_LOOP.heading}
              lede={LANDING_LOOP.lede}
            />
            <div className="marketing-path-wrap">
            <div className="marketing-path__rail" aria-hidden />
            <ol className="marketing-path">
              {LANDING_LOOP.beats.map((beat, index) => (
                <li key={beat.step} className="marketing-path__step" data-reveal style={delay(index)}>
                  <DitherCanvas
                    variant="corner"
                    corner="tr"
                    level={0.5 + index * 0.32}
                    seed={31 + index * 4}
                    className="marketing-path__burst"
                  />
                  <span className="marketing-path__node" aria-hidden />
                  <p className="marketing-path__index">{beat.step}</p>
                  <h3>{beat.title}</h3>
                  <p>{beat.body}</p>
                </li>
              ))}
            </ol>
            </div>
          </div>
        </section>

        <section id="handoff" className="marketing-section" aria-labelledby="handoff-heading">
          <div className="marketing-wrap marketing-handoff">
            <Rule o={210} />
            <SectionIntro
              id="handoff-heading"
              eyebrow={LANDING_HANDOFF.eyebrow}
              heading={LANDING_HANDOFF.heading}
              lede={LANDING_HANDOFF.lede}
            />
            <ol className="marketing-spec">
              {LANDING_HANDOFF.items.map((item, index) => (
                <li key={item.title} className="marketing-spec__item" data-reveal style={delay(index % 2)}>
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
          </div>
        </section>

        <section id="trust" className="marketing-section" aria-labelledby="trust-heading">
          <div className="marketing-wrap">
            <div className="marketing-trust" data-reveal>
              <DitherCanvas variant="edge" edge="top" level={0.62} seed={41} scale={1} className="marketing-trust__band" />
              <SectionIntro
                id="trust-heading"
                eyebrow={LANDING_TRUST.eyebrow}
                heading={LANDING_TRUST.heading}
                lede={LANDING_TRUST.lede}
              />
              <div className="marketing-trust__cols">
                {[LANDING_TRUST.leaves, LANDING_TRUST.stays].map((column, index) => (
                  <div
                    key={column.title}
                    className={`marketing-trust__col${index === 1 ? " marketing-trust__col--stays" : ""}`}
                    data-reveal
                    style={delay(index + 1)}
                  >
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
        </section>

        <section id="doors" className="marketing-section" aria-labelledby="doors-heading">
          <div className="marketing-wrap">
            <Rule o={150} />
            <SectionIntro
              id="doors-heading"
              eyebrow={LANDING_DOORS.eyebrow}
              heading={LANDING_DOORS.heading}
              lede={LANDING_DOORS.lede}
            />
            <div className="marketing-doors">
              {LANDING_DOORS.items.map((door, index) => (
                <article key={door.name} className="marketing-door" data-reveal style={delay(index)}>
                  <div className="marketing-door__head">
                    <h3 className="marketing-door__name">
                      <AgentMark name={door.name} className="marketing-door__logo" />
                      <span className="sr-only">{door.name}</span>
                    </h3>
                    <span className={`marketing-status marketing-status--${door.tone}`}>{door.status}</span>
                  </div>
                  <p>{door.body}</p>
                  <DitherCanvas
                    variant="edge"
                    edge="bottom"
                    level={0.7}
                    seed={51 + index * 3}
                    className="marketing-door__tex"
                  />
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className="marketing-section" aria-labelledby="faq-heading">
          <div className="marketing-wrap marketing-faq-layout">
            <Rule o={60} />
            <SectionIntro id="faq-heading" eyebrow={LANDING_FAQ.eyebrow} heading={LANDING_FAQ.heading} />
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
            <div className="marketing-cta-panel" data-reveal>
              <p className="marketing-eyebrow">{LANDING_CTA.eyebrow}</p>
              <h2 id="final-cta-heading" className="tw-text-balance">
                {LANDING_CTA.heading}
              </h2>
              <p className="marketing-section__lede tw-text-pretty">{LANDING_CTA.lede}</p>
              <div className="marketing-hero__actions">
                <MarketingCta href="/beta/request">{LANDING_HERO.primaryCta}</MarketingCta>
                <MarketingCta href="/app" variant="ghost">
                  {LANDING_HERO.secondaryCta}
                </MarketingCta>
              </div>
            </div>
          </div>
          <DitherCanvas variant="echo" level={1} seed={61} className="marketing-cta-echo" />
        </section>
      </main>

      <MarketingFooter />
      <MarketingMotion />
    </div>
  );
}
