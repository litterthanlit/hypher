import type { CSSProperties } from "react";
import { LANDING_NEXT } from "./landingCopy";

// The hero's picture, after the owner's sketch: two agents as two blocks, and the work that passes between them. The blocks come into
// focus out of a blur, and as they do the work starts to move: over the top to the second block, and back along the bottom. It is plain
// SVG and CSS (globals.css, .hero-mark), so the server sends all of it. Without motion it is the sketch's last frame.

/** The picture's own units: the first block, the gap between them, and the second block, whose far side slants. */
export const FIGURE = { width: 380, height: 102, first: 113, second: 241 } as const;

/** The work, after the sketch: where each piece starts, its own track, its length, and how fast it goes in units a second. */
export const WORK = [
  { x: 118, y: 41, length: 34, speed: 25 },
  { x: 191, y: 44.5, length: 31, speed: 29 },
  { x: 124, y: 48, length: 21, speed: 34 },
  { x: 156, y: 51.5, length: 21, speed: -31 },
  { x: 183, y: 55, length: 21, speed: -27 },
  { x: 124, y: 58.5, length: 26, speed: -23 },
  { x: 210, y: 62, length: 21, speed: -33 },
] as const;

type Moving = CSSProperties & { "--from": string; "--to": string };

/**
 * One crossing, out of one block and into the other, starting where the sketch has it. It begins and ends out of sight, so it can repeat
 * without a jump.
 */
export function crossing({ x, length, speed }: (typeof WORK)[number]): Moving {
  const ends = [FIGURE.first - length - x, FIGURE.second - x];
  const [from, to] = speed > 0 ? ends : [ends[1], ends[0]];
  const seconds = (to - from) / speed;
  return {
    "--from": `${from}px`,
    "--to": `${to}px`,
    animationDuration: `${seconds.toFixed(2)}s`,
    animationDelay: `${(from / speed).toFixed(2)}s`,
  };
}

export function HeroFigure() {
  const { width, height, first, second } = FIGURE;
  return (
    <div className="hero-mark">
      <p className="sr-only">{LANDING_NEXT.description}</p>
      <p className="hero-mark__next" aria-hidden="true">
        {LANDING_NEXT.note}
      </p>
      <div className="hero-mark__box" aria-hidden="true">
        <svg className="hero-mark__blocks" viewBox={`0 0 ${width} ${height}`} fill="currentColor" focusable="false">
          <path d={`M0 0H${first}V${height}H0Z`} />
          <path d={`M${second} 0H349L${width} ${height}H${second}Z`} />
        </svg>
        <svg className="hero-mark__work" viewBox={`${first} 0 ${second - first} ${height}`} fill="currentColor" focusable="false">
          {WORK.map((piece) => (
            <rect key={piece.y} x={piece.x} y={piece.y - 1} width={piece.length} height="2" style={crossing(piece)} />
          ))}
        </svg>
      </div>
      <div className="hero-mark__labels" aria-hidden="true">
        <span>{LANDING_NEXT.steps.build}</span>
        <span>{LANDING_NEXT.steps.decide}</span>
        <span>{LANDING_NEXT.steps.check}</span>
      </div>
    </div>
  );
}
