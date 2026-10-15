// The Hypher mark as a signed distance field on the demo's cell grid. The demo needs the mark's
// outline as numbers (how far is this cell from the edge, and on which side), so the dither can
// fray the edge and the sphere's field can be interpolated into it. Pure maths, no canvas, so it
// runs the same in the browser and in tests.
//
// The mark is the canonical path in `hypherMarkPath.ts`: absolute M, L, A and Z only. Its arcs are
// corner roundings of 2 to 4 units in a 397 unit wide viewBox: under one cell at any size the demo
// draws (the mark is 120 to 340 px wide, a cell about 3.5 px). So each arc is taken as the chord
// to its end point.

import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";

export interface Point {
  x: number;
  y: number;
}

const ARITY: Record<string, number> = { M: 2, L: 2, A: 7, Z: 0 };

/** The outline's vertices, in viewBox units, in order. Throws on any command the mark does not use. */
export function markOutline(d: string = HYPHER_MARK_PATH): Point[] {
  const tokens = d.match(/[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const out: Point[] = [];
  let i = 0;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    const n = ARITY[cmd];
    if (n === undefined) throw new Error(`markOutline: unsupported command "${cmd}"`);
    const args = tokens.slice(i, i + n).map(Number);
    if (args.length !== n || args.some((v) => !Number.isFinite(v))) throw new Error(`markOutline: bad arguments for "${cmd}"`);
    i += n;
    if (cmd === "Z") continue;
    out.push({ x: args[n - 2], y: args[n - 1] });
  }
  if (out.length < 3) throw new Error("markOutline: not enough points for an outline");
  return out;
}

export function outlineBounds(points: readonly Point[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}

/** The convex hull of the points (Andrew's monotone chain), counter-clockwise in a y-up frame. */
export function convexHull(points: readonly Point[]): Point[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** The mark's width / height. */
export const MARK_ASPECT: number = (() => {
  const [, , w, h] = HYPHER_MARK_VIEWBOX.split(/\s+/).map(Number);
  return h / w;
})();

/** The outline scaled to `width` px wide and centred on `centre`, in px. */
export function placeOutline(points: readonly Point[], centre: Point, width: number): Point[] {
  const b = outlineBounds(points);
  const k = width / (b.x1 - b.x0);
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;
  return points.map((p) => ({ x: centre.x + (p.x - cx) * k, y: centre.y + (p.y - cy) * k }));
}

/** Distance from (x, y) to the outline (px, always >= 0) and whether the point is inside it. */
export function outlineDistance(points: readonly Point[], x: number, y: number): { dist: number; inside: boolean } {
  let best = Infinity;
  let inside = false;
  const n = points.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = points[j].x;
    const ay = points[j].y;
    const bx = points[i].x;
    const by = points[i].y;
    // Even-odd crossing.
    if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx) inside = !inside;
    // Point to segment.
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len2));
    const px = ax + t * dx - x;
    const py = ay + t * dy - y;
    const d2 = px * px + py * py;
    if (d2 < best) best = d2;
  }
  return { dist: Math.sqrt(best), inside };
}

/** Signed distance in px: negative inside the outline, positive outside. */
export function signedDistance(points: readonly Point[], x: number, y: number): number {
  const { dist, inside } = outlineDistance(points, x, y);
  return inside ? -dist : dist;
}

/**
 * Fill `out` (cols x rows) with the signed distance, in px, from each cell's centre to the outline.
 * The grid's top-left cell starts at (`x0`, `y0`) px and cells are `cell` px square.
 */
export function fillSignedDistance(
  out: Float32Array,
  points: readonly Point[],
  grid: { x0: number; y0: number; cols: number; rows: number; cell: number },
): void {
  const { x0, y0, cols, rows, cell } = grid;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) out[j * cols + i] = signedDistance(points, x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell);
  }
}
