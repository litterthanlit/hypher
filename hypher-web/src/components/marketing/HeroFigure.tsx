import type { CSSProperties } from "react";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { LANDING_NEXT } from "./landingCopy";

// The hero's picture, from the owner's storyboard: the mark's two blocks come into focus, and its bridge is the work that passes between
// them. A turn is one exchange: work goes out, the second block lights as it lands, fixes come back, and then the lines lock into the
// bridge and the mark is whole while you decide. Everything is SVG and CSS (globals.css, .hero-mark), so the server sends all of it.
// Without motion it is one still moment.

/** The mark's two halves without the bridge: the supplied path (HYPHER_MARK_PATH), each closed along the side the bridge joined. */
export const BLOCKS = {
  first:
    "M0 8.0598C0 5.8507 1.79086 4.0598 4 4.0598H133.02C135.229 4.0598 137.02 5.8507 137.02 8.0598V90C137.02 92.209 135.229 94 133.02 94H2C0.895431 94 0 93.105 0 92V8.0598Z",
  second:
    "M278.158 4C278.158 1.7909 279.949 0 282.158 0H409.158C412.543 0 415.561 2.1307 416.695 5.3203L445.102 85.2249C446.027 87.8289 444.096 90.565 441.333 90.565H312.483C309.857 90.565 307.27 89.918 304.952 88.6815L280.281 75.52C278.976 74.824 278.158 73.465 278.158 71.986V4Z",
} as const;

export type Piece = {
  way: "out" | "back";
  /** Nearer pieces are thicker, brighter and quicker. "drift" is the faint work that is always there. */
  depth: "near" | "mid" | "far" | "drift";
  /** How far down the bridge its track is, and how long it is: shares of the bridge's height and length. */
  track: number;
  length: number;
  /** When it leaves, in seconds after its side starts to send, and where it is in the still picture (a share of the bridge). */
  leaves: number;
  rest: number;
};

const LENGTH = { near: 0.3, mid: 0.22, far: 0.15, drift: 0.1 } as const;
const DEPTHS = ["near", "far", "mid", "far", "mid", "near", "far", "mid"] as const;
const frac = (n: number) => n - Math.floor(n);

/** Scattered evenly without looking regular: steps of the golden ratio, so it is the same on every load. */
function pieces(way: Piece["way"], count: number, depth: (i: number) => Piece["depth"], seed: number, span: number): Piece[] {
  return Array.from({ length: count }, (_, i) => {
    const at = depth(i);
    return {
      way,
      depth: at,
      track: frac(seed + i * 0.618034),
      length: LENGTH[at] * (0.8 + 0.5 * frac(seed + i * 0.754878)),
      leaves: (span * (i + frac(seed + i * 0.569840))) / count,
      rest: frac(seed + i * 0.414214) * 0.8,
    };
  });
}

export const WORK: readonly Piece[] = [
  ...pieces("out", 24, (i) => DEPTHS[i % DEPTHS.length], 0.12, 1.7),
  ...pieces("back", 22, (i) => DEPTHS[(i + 3) % DEPTHS.length], 0.47, 1.5),
  ...pieces("out", 3, () => "drift", 0.31, 8),
  ...pieces("back", 3, () => "drift", 0.83, 8),
];

/** How many lines the finished bridge is made of. */
export const BARS = 20;

const share = (n: number) => `${(n * 100).toFixed(1)}%`;

function style({ track, length, leaves, rest }: Piece) {
  return { top: share(track), width: share(length), "--rest": `${(rest * 100).toFixed(1)}cqw`, "--leaves": `${leaves.toFixed(2)}s` } as CSSProperties;
}

export function HeroFigure() {
  return (
    <div className="hero-mark">
      <p className="sr-only">{LANDING_NEXT.description}</p>
      <p className="hero-mark__next" aria-hidden="true">
        {LANDING_NEXT.note}
      </p>
      <div className="hero-mark__box" aria-hidden="true">
        {(["first", "second"] as const).map((block) => (
          <svg key={block} className="hero-mark__block" data-block={block} viewBox={HYPHER_MARK_VIEWBOX} focusable="false">
            <path d={BLOCKS[block]} fill="#e0e0e0" />
            <path className="hero-mark__light" d={BLOCKS[block]} fill="#ffffff" />
          </svg>
        ))}
        <div className="hero-mark__work">
          {WORK.map((piece, i) => (
            <span key={i} data-way={piece.way} data-depth={piece.depth} style={style(piece)} />
          ))}
          {Array.from({ length: BARS }, (_, i) => (
            <i
              key={i}
              data-way={frac(i * 0.754878) < 0.5 ? "out" : "back"}
              style={{ top: share(i / BARS), "--leaves": `${(0.5 * frac(0.3 + i * 0.618034)).toFixed(2)}s` } as CSSProperties}
            />
          ))}
        </div>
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
