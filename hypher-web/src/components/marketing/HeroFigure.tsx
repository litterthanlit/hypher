import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { LANDING_NEXT } from "./landingCopy";

// The hero's picture and the words under it. HeroScreen.tsx draws on the canvas. The mark over it is the supplied drawing: it takes over once
// the cells have closed up, and it is there from the start with no script or no WebGL.

export function HeroFigure() {
  return (
    <div className="hero-mark">
      <p className="sr-only">{LANDING_NEXT.description}</p>
      <p className="hero-mark__next" aria-hidden="true">
        {LANDING_NEXT.note}
      </p>
      <div className="hero-mark__box" aria-hidden="true">
        <canvas className="hero-screen" />
        <svg viewBox={HYPHER_MARK_VIEWBOX} fill="currentColor" focusable="false">
          <path d={HYPHER_MARK_PATH} />
        </svg>
      </div>
      <div className="hero-mark__labels" aria-hidden="true">
        {(["build", "fix", "decide", "check"] as const).map((step) => (
          <span key={step} data-step={step}>
            {LANDING_NEXT.steps[step]}
          </span>
        ))}
      </div>
    </div>
  );
}
