import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { STEPS } from "./heroMark";
import { LANDING_NEXT } from "./landingCopy";

// The mark in the hero, as the server sends it: whole, with a phrase under each part of it. One agent has the first block, another the
// second, and the visitor the bridge between them. LongExposureField draws the live mark in this svg's box and shows each step's phrase
// as the light gets to it; the stylesheet hides the svg while it does, so this is also what shows with no script, no WebGL and a lost
// context.

export function HeroFigure() {
  return (
    <div className="hero-mark">
      <p className="sr-only">{LANDING_NEXT.description}</p>
      <p className="hero-mark__next" aria-hidden="true">
        {LANDING_NEXT.note}
      </p>
      <div className="hero-mark__box" data-hero-mark aria-hidden="true">
        <svg viewBox={HYPHER_MARK_VIEWBOX} fill="currentColor" focusable="false">
          <path d={HYPHER_MARK_PATH} />
        </svg>
      </div>
      <div className="hero-mark__labels" data-hero-labels aria-hidden="true">
        {STEPS.map((step) => (
          <span key={step} className="hero-mark__step" data-step={step}>
            {LANDING_NEXT.steps[step]}
          </span>
        ))}
      </div>
    </div>
  );
}
