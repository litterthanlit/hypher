// Geometry for the hero demo's centre piece: the Hypher mark, and the circle it resolves
// out of in the intro (played once, when the stage first comes into view). Pure maths, no
// DOM, so every rule here is unit-tested.
//
// The mark is the canonical path in `hypherMarkPath.ts`. CSS can animate between two
// `clip-path: path()` values (no JS per frame), but only when both paths have exactly the
// same commands in the same order. So the circle is not drawn by hand: it is built from
// the mark's own command list, one command for one command.
//
//   - Each of the mark's 8 rounded corners (the convex arcs) becomes a 45 degree arc of the
//     circle, going clockwise from the west point, like the mark's own outline.
//   - Every other command (the straight edges, and the 4 small inner fillets where the
//     bridge meets the blocks) collapses to a point on that circle.
//
// Mid-way it is a pill that grows a waist, then two blocks joined by a bridge: the circle
// "splits" into the left block, the bridge and the slanted right block.

import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";

export type PathCommand =
  | { cmd: "M" | "L"; x: number; y: number }
  | { cmd: "A"; rx: number; ry: number; rot: number; large: 0 | 1; sweep: 0 | 1; x: number; y: number }
  | { cmd: "Z" };

const ARITY: Record<string, number> = { M: 2, L: 2, A: 7, Z: 0 };

/** Absolute M, L, A and Z only: that is all the mark uses, and anything else is a mistake worth failing on. */
export function parsePathData(d: string): PathCommand[] {
  const tokens = d.match(/[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const out: PathCommand[] = [];
  let i = 0;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    const n = ARITY[cmd];
    if (n === undefined) throw new Error(`parsePathData: unsupported command "${cmd}"`);
    const args = tokens.slice(i, i + n).map(Number);
    if (args.length !== n || args.some((v) => !Number.isFinite(v))) throw new Error(`parsePathData: bad arguments for "${cmd}"`);
    i += n;
    if (cmd === "Z") out.push({ cmd: "Z" });
    else if (cmd === "A") {
      const [rx, ry, rot, large, sweep, x, y] = args;
      if ((large !== 0 && large !== 1) || (sweep !== 0 && sweep !== 1)) throw new Error("parsePathData: arc flags must be 0 or 1");
      out.push({ cmd: "A", rx, ry, rot, large, sweep, x, y });
    } else out.push({ cmd: cmd as "M" | "L", x: args[0], y: args[1] });
  }
  return out;
}

const round = (n: number, digits: number) => {
  const v = Number(n.toFixed(digits));
  return Object.is(v, -0) ? 0 : v;
};

/** Compact path data, numbers rounded to `digits` places. */
export function formatPathData(commands: readonly PathCommand[], digits = 2): string {
  return commands
    .map((c) => {
      if (c.cmd === "Z") return "Z";
      if (c.cmd === "A") {
        const nums = [round(c.rx, digits), round(c.ry, digits), round(c.rot, digits), c.large, c.sweep, round(c.x, digits), round(c.y, digits)];
        return `A${nums.join(" ")}`;
      }
      return `${c.cmd}${round(c.x, digits)} ${round(c.y, digits)}`;
    })
    .join("");
}

/**
 * The command letters, with each arc's two flags. Two paths can be animated into one another
 * only if these are identical (CSS refuses to interpolate otherwise and flips at the midpoint).
 */
export function pathSignature(commands: readonly PathCommand[]): string {
  return commands.map((c) => (c.cmd === "A" ? `A${c.large}${c.sweep}` : c.cmd)).join(" ");
}

/** Box around every command's end point. Exact for the mark: its curves are all small corner arcs that stay inside their end points. */
export function pathBounds(commands: readonly PathCommand[]): { x0: number; y0: number; x1: number; y1: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const c of commands) {
    if (c.cmd === "Z") continue;
    xs.push(c.x);
    ys.push(c.y);
  }
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** The path scaled by `scale` and moved by (`x`, `y`) afterwards. Arc radii scale; flags and rotation do not change. */
export function placePath(commands: readonly PathCommand[], at: { scale: number; x: number; y: number }): PathCommand[] {
  return commands.map((c) => {
    if (c.cmd === "Z") return c;
    const x = c.x * at.scale + at.x;
    const y = c.y * at.scale + at.y;
    return c.cmd === "A" ? { ...c, rx: c.rx * at.scale, ry: c.ry * at.scale, x, y } : { ...c, x, y };
  });
}

/**
 * A circle with exactly the mark's command structure (see the header). `mark` is the mark already
 * placed where it should end up; the circle is centred on `centre` with radius `radius`.
 *
 * Going clockwise from the west point, every rounded corner takes an equal slice of the circle
 * (40 degrees for the mark's eight). A run of three or more commands between two corners (the
 * bridge's top edge, and its bottom edge) is spread over `bridgeSpread` degrees, centred on the top
 * and bottom of the circle, so the waist opens smoothly there instead of as a step. Shorter runs (one
 * straight edge between two corners) have no length on a circle and sit where the last corner ended.
 */
export function circleLike(
  mark: readonly PathCommand[],
  centre: { x: number; y: number },
  radius: number,
  bridgeSpread = 20,
): PathCommand[] {
  const isCorner = (c: PathCommand) => c.cmd === "A" && c.sweep === 1;
  const corners = mark.filter(isCorner).length;
  if (corners < 3) throw new Error("circleLike: the path has no rounded corners to build a circle from");

  // Runs of non-corner commands between corners; the wide ones get angular room.
  const runs: number[] = []; // length of each run, in order, ending at each corner (and one trailing run)
  let run = 0;
  for (const c of mark) {
    if (c.cmd === "M" || c.cmd === "Z") continue;
    if (isCorner(c)) {
      runs.push(run);
      run = 0;
    } else run += 1;
  }
  runs.push(run);
  const wide = runs.filter((n) => n >= 3).length;
  const cornerDeg = (360 - wide * bridgeSpread) / corners;
  if (cornerDeg <= 0 || cornerDeg >= 180) throw new Error("circleLike: the bridge spread leaves no room for the corners");

  const pointAt = (deg: number) => {
    // Clockwise from the west point; with y pointing down, the angle grows clockwise.
    const a = Math.PI + (deg * Math.PI) / 180;
    return { x: centre.x + radius * Math.cos(a), y: centre.y + radius * Math.sin(a) };
  };

  const out: PathCommand[] = [];
  let deg = 0;
  let here = pointAt(0);
  let runIndex = 0; // which run of non-corner commands we are in
  let inRun = 0; // how many of that run are placed
  for (const c of mark) {
    if (c.cmd === "Z") {
      out.push(c);
    } else if (c.cmd === "M") {
      out.push({ cmd: "M", ...here });
    } else if (isCorner(c)) {
      // The corner ends one slice past where its run's window closed.
      deg += cornerDeg + (runs[runIndex] >= 3 ? bridgeSpread : 0);
      here = pointAt(deg);
      out.push({ cmd: "A", rx: radius, ry: radius, rot: 0, large: 0, sweep: 1, ...here });
      runIndex += 1;
      inRun = 0;
    } else {
      const n = runs[runIndex];
      if (n >= 3) {
        inRun += 1;
        here = pointAt(deg + (bridgeSpread * inRun) / (n + 1));
      }
      // Fillets keep the mark's own radius as a hint but sit on the circle; edges are straight chords of it.
      out.push(c.cmd === "A" ? { ...c, rx: radius, ry: radius, ...here } : { cmd: "L", ...here });
    }
  }
  return out;
}

/** Where everything sits, in CSS px. The piece is a box of `width` x `height` that CSS scales as a whole. */
export const MARK_STAGE = {
  width: 460,
  height: 210,
  /** The finished mark's width. */
  markWidth: 420,
  /** The circle's radius. */
  orbRadius: 84,
} as const;

export interface MarkClips {
  /** `clip-path` value for the circle. */
  orb: string;
  /** `clip-path` value for the mark. */
  mark: string;
  /** Same commands, in the same order: what lets CSS animate one into the other. */
  signature: string;
  /** The finished mark's size in the box, px. */
  markSize: { width: number; height: number };
}

const clip = (d: string) => `path("${d}")`;

/** Both `clip-path` values for the stage, from the canonical mark. */
export function buildMarkClips(
  stage: typeof MARK_STAGE = MARK_STAGE,
  markPath: string = HYPHER_MARK_PATH,
  viewBox: string = HYPHER_MARK_VIEWBOX,
): MarkClips {
  const parsed = parsePathData(markPath);
  const box = pathBounds(parsed);
  const [, , vbW, vbH] = viewBox.split(/\s+/).map(Number);
  if (box.x0 < 0 || box.y0 < 0 || box.x1 > vbW || box.y1 > vbH) throw new Error("buildMarkClips: the mark path leaves its viewBox");
  const scale = stage.markWidth / (box.x1 - box.x0);
  const centre = { x: stage.width / 2, y: stage.height / 2 };
  const placed = placePath(parsed, {
    scale,
    x: centre.x - ((box.x0 + box.x1) / 2) * scale,
    y: centre.y - ((box.y0 + box.y1) / 2) * scale,
  });
  const orb = circleLike(placed, centre, stage.orbRadius);
  return {
    orb: clip(formatPathData(orb, 3)),
    mark: clip(formatPathData(placed, 3)),
    signature: pathSignature(placed),
    markSize: { width: stage.markWidth, height: (box.y1 - box.y0) * scale },
  };
}

/** The ready-made clips the hero demo uses. */
export const MARK_CLIPS: MarkClips = buildMarkClips();
