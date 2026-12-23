import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import type { Step } from "./heroMark";
import { LANDING_NEXT } from "./landingCopy";

// The mark in the hero, as the server sends it: whole, with who does what under each part of it. One agent has the first block, another
// the second, and the visitor the bridge between them. LongExposureField draws the live mark in this svg's box and lights each step's
// words as the light gets to it; the stylesheet hides the svg while it does, so this is also what shows with no script, no WebGL and a
// lost context.

function Label({ name, steps }: { name: string; steps: Partial<Record<Step, string>> }) {
  return (
    <div className="hero-mark__label">
      <span className="hero-mark__name">{name}</span>
      {Object.entries(steps).map(([step, words]) => (
        <span key={step} className="hero-mark__step" data-step={step}>
          {words}
        </span>
      ))}
    </div>
  );
}

export function HeroFigure() {
  const { first, you, second } = LANDING_NEXT.who;
  return (
    <div className="hero-mark">
      <p className="sr-only">{LANDING_NEXT.description}</p>
      <div className="hero-mark__box" data-hero-mark aria-hidden="true">
        <svg viewBox={HYPHER_MARK_VIEWBOX} fill="currentColor" focusable="false">
          <path d={HYPHER_MARK_PATH} />
        </svg>
      </div>
      <div className="hero-mark__labels" data-hero-labels aria-hidden="true">
        {[first, you, second].map((label) => (
          <Label key={label.name} {...label} />
        ))}
        <p className="hero-mark__next">{LANDING_NEXT.note}</p>
      </div>
    </div>
  );
}
