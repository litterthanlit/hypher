/**
 * The Hypher mark rebuilt from its sharp polygon and corner radii, and the app
 * icons' glyph ("lean split") built from the mark's own measures.
 *
 * The mark (src/components/hypherMarkPath.ts, viewBox 0 0 397 84) is a left
 * block, a bridge, and a right block that leans about 20° and has a chamfered
 * bottom-left corner. Three widths set its length: the left block, the bridge,
 * and the right block's top edge.
 *
 *   ORIGINAL_WIDTHS  the mark as drawn. roundedPath(markPolygon(ORIGINAL_WIDTHS))
 *                    is HYPHER_MARK_PATH, which the tests check. That is what
 *                    proves LEAN below is the mark's own.
 *   LEAN             the right block's lean, read from the mark's right edge.
 *   leanSplit        the app-icon glyph: the mark without its bridge. A left
 *                    block and a right block, split by a gap that leans like
 *                    the mark. Both blocks are as tall as the mark (2·unit)
 *                    and as wide at the top as its bridge is high (unit).
 *   GLYPH_LARGE      the glyph's drawing for outputs of 48px and up: gap 10.
 *   GLYPH_SMALL      the glyph's drawing for outputs of 32px and below: gap 16,
 *                    so the diagonal gap stays open at favicon size.
 *
 * The full mark stays the logo (hypher-logo.svg, hypher-mark.svg). Only the
 * app icons draw the glyph.
 *
 * No dependencies.
 */

const round3 = (n) => Math.round(n * 1000) / 1000;

/** @typedef {[number, number, number]} Corner x, y, corner radius */

export const ORIGINAL_WIDTHS = Object.freeze({ left: 122, gap: 125, top: 121 });

/** The mark's corner radii: outer corners 4, the bridge's two concave corners 2. */
const OUTER = 4;
const INNER = 2;

// The original mark's lines, read from its path.
const RIGHT_EDGE = [[368.97, 4.61], [395.03, 74.7]];
const BOTTOM_EDGE = [[391.35, 80.09], [275.25, 81.98]];
const CHAMFER = [[272.96, 81.31], [247.5, 64.34]];

/** The right block's lean: run per unit of height along its right edge. About 0.372, 20.4° from vertical. */
export const LEAN = (RIGHT_EDGE[1][0] - RIGHT_EDGE[0][0]) / (RIGHT_EDGE[1][1] - RIGHT_EDGE[0][1]);

/** Where the right block's left edge sits in the original: the left block plus the bridge. */
const ORIGINAL_RIGHT_BLOCK_X = ORIGINAL_WIDTHS.left + ORIGINAL_WIDTHS.gap;

/** Intersection of the line through p1, p2 with the line through p3, p4. */
function intersect(p1, p2, p3, p4) {
  const d = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
  const a = p1[0] * p2[1] - p1[1] * p2[0];
  const b = p3[0] * p4[1] - p3[1] * p4[0];
  return [(a * (p3[0] - p4[0]) - (p1[0] - p2[0]) * b) / d, (a * (p3[1] - p4[1]) - (p1[1] - p2[1]) * b) / d];
}

// The right block's corners before rounding, from the lines above.
const BOTTOM_RIGHT = intersect(RIGHT_EDGE[0], RIGHT_EDGE[1], BOTTOM_EDGE[0], BOTTOM_EDGE[1]);
const CHAMFER_FOOT = intersect(BOTTOM_EDGE[0], BOTTOM_EDGE[1], CHAMFER[0], CHAMFER[1]);
const TOP_RIGHT = intersect(RIGHT_EDGE[0], RIGHT_EDGE[1], [0, 2], [1, 2]);
const CHAMFER_TOP = intersect(CHAMFER[0], CHAMFER[1], [0, 64], [1, 64]);

/**
 * The mark's corners with chosen widths, clockwise on screen from the left
 * block's top-left. left: left block width. gap: bridge length. top: right
 * block's top width. The right block's left-side corners move with its left
 * edge and its right-side corners with its top-right corner, so the lean, the
 * chamfer, the heights, and the radii stay the original's.
 *
 * @param {{ left: number, gap: number, top: number }} widths
 * @returns {Corner[]}
 */
export function markPolygon({ left, gap, top }) {
  const x0 = left + gap;
  const dl = x0 - ORIGINAL_RIGHT_BLOCK_X;
  const dr = x0 + top - TOP_RIGHT[0];
  return [
    [0, 2, OUTER],
    [left, 2, OUTER],
    [left, 24, INNER],
    [x0, 24, INNER],
    [x0, 2, OUTER],
    [TOP_RIGHT[0] + dr, 2, OUTER],
    [BOTTOM_RIGHT[0] + dr, BOTTOM_RIGHT[1], OUTER],
    [CHAMFER_FOOT[0] + dl, CHAMFER_FOOT[1], OUTER],
    [CHAMFER_TOP[0] + dl, 64, INNER],
    [left, 64, INNER],
    [left, 82, OUTER],
    [0, 82, OUTER],
  ];
}

/** The glyph's measure: the mark's bridge height (y 24 to 64). Each block's top width, and half the glyph's height. */
const UNIT = 64 - 24;

/**
 * The two drawings of the glyph. Same blocks, different gap: LARGE for outputs
 * of 48px and up; SMALL for 32px and below, where a gap of 10 would be about a
 * pixel wide at 16px and close up.
 */
export const GLYPH_LARGE = Object.freeze({ unit: UNIT, gap: 10 });
export const GLYPH_SMALL = Object.freeze({ unit: UNIT, gap: 16 });

/**
 * The lean-split glyph, clockwise on screen: [left, right]. It is the mark
 * without its bridge.
 *
 * Both blocks are 2·unit high, the mark's height. The left block has a
 * vertical left edge, a top edge `unit` wide, and a right edge that leans like
 * the mark's right block (LEAN). The right block is a parallelogram: its top
 * edge is `unit` wide, its left edge runs parallel to the left block's right
 * edge, and its right edge leans by LEAN too. The two blocks are `gap` apart
 * measured across the lean, so the gap is the same from top to bottom.
 *
 * Every corner is rounded to 4, the mark's outer radius. There are no concave
 * corners.
 *
 * @param {{ unit: number, gap: number }} measures
 *   unit: each block's top width (the mark's bridge height, 40); half the height.
 *   gap: the cut between the blocks, measured perpendicular to the lean.
 * @returns {Corner[][]}
 */
export function leanSplit({ unit, gap }) {
  const height = 2 * unit;
  const run = height * LEAN; // how far a lean edge moves right over the full height
  // Two parallel lines `gap` apart across are `gap * hypot(1, LEAN)` apart along a row.
  const rowGap = gap * Math.hypot(1, LEAN);
  const x0 = unit + rowGap; // the right block's top-left

  const left = [
    [0, 0, OUTER],
    [unit, 0, OUTER],
    [unit + run, height, OUTER],
    [0, height, OUTER],
  ];
  const right = [
    [x0, 0, OUTER],
    [x0 + unit, 0, OUTER],
    [x0 + unit + run, height, OUTER],
    [x0 + run, height, OUTER],
  ];
  return [left, right];
}

/**
 * Each corner's fillet: where it starts and ends, its radius, its centre, the
 * arc's sweep flag, and the interior angle it rounds.
 */
function fillets(corners) {
  const n = corners.length;
  return corners.map(([px, py, r], i) => {
    const [ax, ay] = corners[(i - 1 + n) % n];
    const [bx, by] = corners[(i + 1) % n];
    const ul = Math.hypot(ax - px, ay - py);
    const vl = Math.hypot(bx - px, by - py);
    const u = [(ax - px) / ul, (ay - py) / ul];
    const v = [(bx - px) / vl, (by - py) / vl];
    const theta = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1])));
    const t = r / Math.tan(theta / 2);
    // The bisector of the two edges points from the corner toward the arc's centre.
    const bl = Math.hypot(u[0] + v[0], u[1] + v[1]);
    const toCentre = [(u[0] + v[0]) / bl, (u[1] + v[1]) / bl];
    const centreDistance = r / Math.sin(theta / 2);
    // Cross of incoming (P - A) and outgoing (B - P): above 0 is a right (clockwise) turn on screen.
    const cross = (px - ax) * (by - py) - (py - ay) * (bx - px);
    return {
      r,
      theta,
      toCentre,
      from: [px + u[0] * t, py + u[1] * t],
      to: [px + v[0] * t, py + v[1] * t],
      centre: [px + toCentre[0] * centreDistance, py + toCentre[1] * centreDistance],
      sweep: cross > 0 ? 1 : 0,
    };
  });
}

/**
 * SVG path data for a polygon with every corner rounded to its own radius.
 * Numbers carry three decimals.
 *
 * @param {Corner[]} corners clockwise on screen
 */
export function roundedPath(corners) {
  const arcs = fillets(corners);
  let d = `M${round3(arcs[0].to[0])} ${round3(arcs[0].to[1])}`;
  for (let i = 1; i <= arcs.length; i += 1) {
    const a = arcs[i % arcs.length];
    d += `L${round3(a.from[0])} ${round3(a.from[1])}A${round3(a.r)} ${round3(a.r)} 0 0 ${a.sweep} ${round3(a.to[0])} ${round3(a.to[1])}`;
  }
  return `${d}Z`;
}

/**
 * The box of the sharp polygon. For the original mark this is the viewBox
 * (0 to 397).
 *
 * @param {Corner[]} corners
 */
export function bounds(corners) {
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/**
 * The box of the drawn shape, with every corner rounded. It is inside the
 * polygon's box where a rounded corner pulls the shape in, such as the
 * lower-right tip. Centre a glyph on this box so its drawn ink is centred.
 *
 * @param {Corner[]} corners
 */
export function inkBounds(corners) {
  const points = [];
  for (const f of fillets(corners)) {
    points.push(f.from, f.to);
    // The arc spans the angle (π − theta) around the direction from its centre to the corner.
    // It reaches an axis extreme when that axis direction falls inside the span.
    const towardCorner = [-f.toCentre[0], -f.toCentre[1]];
    const halfSpan = (Math.PI - f.theta) / 2;
    for (const axis of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (axis[0] * towardCorner[0] + axis[1] * towardCorner[1] >= Math.cos(halfSpan) - 1e-9) {
        points.push([f.centre[0] + axis[0] * f.r, f.centre[1] + axis[1] * f.r]);
      }
    }
  }
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/** The smallest box holding all the boxes. */
function union(boxes) {
  return {
    minX: Math.min(...boxes.map((b) => b.minX)),
    maxX: Math.max(...boxes.map((b) => b.maxX)),
    minY: Math.min(...boxes.map((b) => b.minY)),
    maxY: Math.max(...boxes.map((b) => b.maxY)),
  };
}

/**
 * The box of a glyph's sharp polygons together.
 *
 * @param {Corner[][]} polygons
 */
export function glyphBounds(polygons) {
  return union(polygons.map(bounds));
}

/**
 * The box of a glyph's drawn shapes together, every corner rounded.
 *
 * @param {Corner[][]} polygons
 */
export function glyphInkBounds(polygons) {
  return union(polygons.map(inkBounds));
}
