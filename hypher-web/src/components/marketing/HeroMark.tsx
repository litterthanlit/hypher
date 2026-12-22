import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { AGENTS, DEMO_DIRECTIONS, heroIllustrationDescription } from "./marketingHeroDemo";

// The mark in the hero, as the server sends it: whole, in the logo's white, with the agent you leave under its first block and the
// one you start in under its second. LongExposureField draws the live mark in this svg's box and the stylesheet then hides the svg, so
// this is also what shows with no script, no WebGL and a lost context.

const [{ from, to }] = DEMO_DIRECTIONS;

function Label({ name, command }: { name: string; command: string }) {
  return (
    <div className="hero-mark__label">
      <span className="hero-mark__name">{name}</span>
      <span className="hero-mark__command">{command}</span>
    </div>
  );
}

export function HeroMark() {
  return (
    <div className="hero-mark">
      <p className="sr-only">{heroIllustrationDescription(from, to)}</p>
      <div className="hero-mark__box" data-hero-mark aria-hidden="true">
        <svg viewBox={HYPHER_MARK_VIEWBOX} fill="currentColor" focusable="false">
          <path d={HYPHER_MARK_PATH} />
        </svg>
      </div>
      <div className="hero-mark__labels" data-hero-copy aria-hidden="true">
        <Label name={AGENTS[from].name} command={AGENTS[from].save} />
        <Label name={AGENTS[to].name} command={AGENTS[to].resume} />
      </div>
    </div>
  );
}
