import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { LANDING_NEXT } from "./landingCopy";
import { LOOP_PATH } from "./loopStory";

// The hero's picture and the words under it. HeroLoop.tsx draws the line round the mark and its light. The filled mark is the supplied drawing: it comes in
// once the line has closed, and it is there from the start with no script or with reduced motion.

export function HeroFigure() {
  return (
    <div className="hero-mark">
      <p className="sr-only">{LANDING_NEXT.description}</p>
      <p className="hero-mark__next" aria-hidden="true">
        {LANDING_NEXT.note}
      </p>
      <div className="hero-mark__box" aria-hidden="true">
        <canvas className="hero-mark__light" />
        <svg viewBox={HYPHER_MARK_VIEWBOX} fill="none" focusable="false">
          <path className="hero-mark__line" d={LOOP_PATH} pathLength={1} />
          <path className="hero-mark__tip" d={LOOP_PATH} pathLength={1} />
          <path className="hero-mark__whole" d={HYPHER_MARK_PATH} />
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
