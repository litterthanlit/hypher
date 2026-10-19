// Reading the mark's path in tests, as numbers and not as text: a spelling or a trailing zero does not count, and a point that has
// moved does. Only what the mark uses is understood: absolute M, L, H, V, C and Z, each written out with its own letter.
import { readFileSync } from "node:fs";
import path from "node:path";

export type Point = readonly [number, number];

const ARITY = { M: 2, L: 2, H: 1, V: 1, C: 6, Z: 0 } as const;
export type Command = keyof typeof ARITY;

export interface Segment {
  command: Command;
  /** The numbers as written. */
  numbers: number[];
  /** Where the segment starts and ends, in absolute coordinates (H and V resolved, Z back to the start of the shape). */
  from: Point;
  to: Point;
  /** A cubic's two control points. */
  controls?: readonly [Point, Point];
}

export function parsePath(d: string): Segment[] {
  const segments: Segment[] = [];
  let at: Point = [0, 0];
  let start: Point = [0, 0];
  for (const [, letter, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    if (!(letter in ARITY)) throw new Error(`the path uses ${letter}, which the test kit does not read`);
    const command = letter as Command;
    const numbers = (rest.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    if (numbers.length !== ARITY[command]) throw new Error(`${command} takes ${ARITY[command]} numbers and has ${numbers.length}`);
    const from = at;
    let to: Point = at;
    let controls: readonly [Point, Point] | undefined;
    if (command === "M" || command === "L") to = [numbers[0], numbers[1]];
    else if (command === "H") to = [numbers[0], at[1]];
    else if (command === "V") to = [at[0], numbers[0]];
    else if (command === "C") {
      controls = [
        [numbers[0], numbers[1]],
        [numbers[2], numbers[3]],
      ];
      to = [numbers[4], numbers[5]];
    } else to = start;
    if (command === "M") start = to;
    segments.push({ command, numbers, from, to, controls });
    at = to;
  }
  return segments;
}

/** The path with every y moved by `dy` (H has no y, V is all y, the others are x y pairs), as the numbers of each segment. */
export function numbersShiftedInY(segments: Segment[], dy: number): number[][] {
  return segments.map(({ command, numbers }) => {
    if (command === "V") return numbers.map((n) => n + dy);
    if (command === "H" || command === "Z") return numbers;
    return numbers.map((n, i) => (i % 2 === 1 ? n + dy : n));
  });
}

/** The path's true bounds, curves included (a cubic can reach past its end points and its controls' hull is not its extent). */
export function bounds(d: string): { minX: number; minY: number; maxX: number; maxY: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const { command, from, to, controls } of parsePath(d)) {
    if (command === "Z") continue;
    // A move starts a shape where it says, not at the origin it comes from.
    if (command === "M") {
      xs.push(to[0]);
      ys.push(to[1]);
      continue;
    }
    xs.push(from[0], to[0]);
    ys.push(from[1], to[1]);
    if (!controls) continue;
    for (const axis of [0, 1] as const) {
      const [p0, p1, p2, p3] = [from[axis], controls[0][axis], controls[1][axis], to[axis]];
      // The derivative of a cubic is a quadratic: a t² + b t + c (up to a factor of 3, and of 2 for b).
      const a = -p0 + 3 * p1 - 3 * p2 + p3;
      const b = 2 * (p0 - 2 * p1 + p2);
      const c = p1 - p0;
      const roots: number[] = [];
      if (Math.abs(a) < 1e-12) {
        if (Math.abs(b) > 1e-12) roots.push(-c / b);
      } else {
        const disc = b * b - 4 * a * c;
        if (disc >= 0) roots.push((-b + Math.sqrt(disc)) / (2 * a), (-b - Math.sqrt(disc)) / (2 * a));
      }
      for (const t of roots) {
        if (t <= 0 || t >= 1) continue;
        const u = 1 - t;
        const value = u ** 3 * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t ** 3 * p3;
        (axis === 0 ? xs : ys).push(value);
      }
    }
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** The owner's lockup, as supplied (`public/brand/hypher-lockup.svg`): its box, and the `d` of each of its paths, the mark first, then the six letters. */
export function suppliedLockup(): { viewBox: string; paths: string[] } {
  const svg = readFileSync(path.resolve(__dirname, "../../public/brand/hypher-lockup.svg"), "utf8");
  return {
    viewBox: /viewBox="([^"]+)"/.exec(svg)![1],
    paths: [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]),
  };
}
