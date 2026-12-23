import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { LANDING_NEXT } from "./landingCopy";

// The place the hero's picture is drawn in (HeroDust.tsx), and the words under it. The server sends the plain mark, which stands in for the
// dust with no script and no WebGL.

export function HeroFigure() {
  return (
    <div className="hero-mark">
      <p className="sr-only">{LANDING_NEXT.description}</p>
      <p className="hero-mark__next" aria-hidden="true">
        {LANDING_NEXT.note}
      </p>
      <div className="hero-mark__box" aria-hidden="true">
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
