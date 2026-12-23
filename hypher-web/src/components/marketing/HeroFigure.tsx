import type { CSSProperties } from "react";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { LANDING_NEXT } from "./landingCopy";

// The hero's picture, from the owner's storyboard: the mark's two blocks come into focus, and its bridge is the work that passes between
// them. It is lit like a long exposure: the work is soft light, little of it in focus, under film grain. The focus follows the turn. Work
// goes out and the second block sharpens, fixes come back and the first one does, and then the light gathers into the bridge and the whole
// mark is sharp while you decide. Everything is SVG and CSS (globals.css, .hero-mark), so the server sends all of it. Without motion it
// is one still moment.

/** The mark's two halves without the bridge: the supplied path (HYPHER_MARK_PATH), each closed along the side the bridge joined. */
export const BLOCKS = {
  first:
    "M0 8.0598C0 5.8507 1.79086 4.0598 4 4.0598H133.02C135.229 4.0598 137.02 5.8507 137.02 8.0598V90C137.02 92.209 135.229 94 133.02 94H2C0.895431 94 0 93.105 0 92V8.0598Z",
  second:
    "M278.158 4C278.158 1.7909 279.949 0 282.158 0H409.158C412.543 0 415.561 2.1307 416.695 5.3203L445.102 85.2249C446.027 87.8289 444.096 90.565 441.333 90.565H312.483C309.857 90.565 307.27 89.918 304.952 88.6815L280.281 75.52C278.976 74.824 278.158 73.465 278.158 71.986V4Z",
} as const;

export type Piece = {
  way: "out" | "back";
  /** How far it is from the plane of focus: a fine streak, a soft one, or a haze. */
  focus: "sharp" | "soft" | "haze";
  /** The middle of its track where it leaves and where it lands, down the bridge, and its size: shares of the bridge. */
  tracks: readonly [number, number];
  length: number;
  height: number;
  /** When it leaves, in seconds after its side starts to send, and where it is in the still picture (a share of the bridge). */
  leaves: number;
  rest: number;
};

const LENS = {
  sharp: { length: 0.5, height: 0.06, spread: 0.95 },
  soft: { length: 0.7, height: 0.24, spread: 0.9 },
  haze: { length: 1.2, height: 0.95, spread: 0.5 },
} as const;
const frac = (n: number) => n - Math.floor(n);

/** Scattered evenly without looking regular: steps of irrational numbers, so it is the same on every load. */
function pieces(way: Piece["way"], focus: Piece["focus"], count: number, seed: number): Piece[] {
  const { length, height, spread } = LENS[focus];
  const track = (n: number) => 0.5 + (frac(n) - 0.5) * spread;
  return Array.from({ length: count }, (_, i) => {
    const from = track(seed + i * 0.618034);
    return {
      way,
      focus,
      tracks: [from, from + (track(seed + i * 0.414214) - from) * 0.35],
      length: length * (0.7 + 0.6 * frac(seed + i * 0.754878)),
      height: height * (0.7 + 0.6 * frac(seed + i * 0.56984)),
      leaves: (1.6 * (i + frac(seed + i * 0.324718))) / count,
      rest: frac(seed + i * 0.754878) * 0.9 - 0.2,
    };
  });
}

export const WORK: readonly Piece[] = (["out", "back"] as const).flatMap((way, i) => [
  ...pieces(way, "haze", 5, 0.12 + i * 0.35),
  ...pieces(way, "soft", 9, 0.31 + i * 0.35),
  ...pieces(way, "sharp", 11, 0.07 + i * 0.35),
]);

/** The bridge's height as a share of its length. */
const RATIO = (73.3887 - 25.608) / (278.158 - 137.02);

function style({ way, tracks, length, height, leaves, rest }: Piece) {
  const rise = (tracks[1] - tracks[0]) * RATIO;
  const turn = Math.atan(way === "out" ? rise : -rise) * (180 / Math.PI);
  return {
    top: `${((tracks[0] - height / 2) * 100).toFixed(1)}%`,
    width: `${(length * 100).toFixed(1)}%`,
    height: `${(height * 100).toFixed(1)}%`,
    "--rise": `${(rise * 100).toFixed(2)}cqw`,
    "--turned": `${turn.toFixed(2)}deg`,
    "--rest": `${(rest * 100).toFixed(1)}cqw`,
    "--leaves": `${leaves.toFixed(2)}s`,
  } as CSSProperties;
}

export function HeroFigure() {
  return (
    <div className="hero-mark">
      <p className="sr-only">{LANDING_NEXT.description}</p>
      <p className="hero-mark__next" aria-hidden="true">
        {LANDING_NEXT.note}
      </p>
      <div className="hero-mark__box" aria-hidden="true">
        <div className="hero-mark__work">
          {WORK.map((piece, i) => (
            <span key={i} data-way={piece.way} data-focus={piece.focus} style={style(piece)} />
          ))}
        </div>
        {(["first", "second"] as const).map((block) => (
          <div key={block} className="hero-mark__block" data-block={block}>
            <svg viewBox={HYPHER_MARK_VIEWBOX} focusable="false">
              <defs>
                <linearGradient id={`hero-${block}`} x1={block === "first" ? 1 : 0} x2={block === "first" ? 0 : 1} y1="0" y2="0.5">
                  <stop offset="0" stopColor="#ffffff" />
                  <stop offset="0.45" stopColor="#d2d2d2" />
                  <stop offset="1" stopColor="#8f8f8f" />
                </linearGradient>
              </defs>
              <path d={BLOCKS[block]} fill={`url(#hero-${block})`} />
            </svg>
          </div>
        ))}
        <svg className="hero-mark__whole" viewBox={HYPHER_MARK_VIEWBOX} focusable="false">
          <path d={HYPHER_MARK_PATH} fill="#ffffff" />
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
