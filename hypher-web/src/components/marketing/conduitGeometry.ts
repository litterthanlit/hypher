// Geometry of the hero's "Conduit": where everything sits, and the shape of the streams. Pure maths,
// no DOM, so every rule here is unit-tested; the stage (MarketingHeroStage.tsx) only renders what
// `buildScene` returns, and conduitMotion.ts times it.
//
// The picture is drawn on a fixed canvas in CSS px that the stage scales as a whole (a wide band, and a
// vertical conduit for narrow stages). Both layouts share one way of thinking about the stream:
//
//   u   along the stream: 0 at the first agent's centre, growing toward the second agent
//   v   across it
//
// `toPoint` maps (u, v) onto the canvas for a layout. The wide band runs along x; the tall one down y.
// A stream is a bundle of lanes. A lane is a cubic Bezier from one end to the other that bulges to one
// side by `h` (the lens of a long exposure: the ribbons pinch together at both ends), and its shape is
// the same for every lane of a bundle (only `h` changes), which is what lets one set of keyframes drive
// every comet on every lane (see `runSamples`).
//
//   stream A   the first agent  ->  the mark   bulges early (it gathers as it nears the mark)
//   stream B   the mark  ->  the second agent  bulges late (it fans out of the mark), A's mirror image

import { DEMO_CARRIED } from "./marketingHeroDemo";
import { MARK_CLIPS, MARK_STAGE } from "./hypherMarkMorph";

export type LayoutId = "wide" | "tall";

export interface Point {
  x: number;
  y: number;
}

/** Where the stream's widest part is, as a share of its length. Stream B is stream A's mirror image. */
export const SKEW = { a: 0.36, b: 0.64 } as const;

/** How far a lane's two ends sit inside the thing they meet, so a comet disappears behind it, not at it. */
export const TUCK = 6;

/** Where the chips crystallise, as a share of a stream's length. */
export const CHIP_AT = 0.5;

/** The middle control points of a lane are this far apart (a share of its length). */
const SPREAD = 0.3;

/** A cubic lane: both middle control points share one height, so its bulge is `h` at its widest. */
export interface Curve {
  /** x (share of the length) of the two middle control points. */
  a: number;
  b: number;
}

/**
 * The curve whose widest point (the cubic at t = 0.5, where y peaks) sits `skew` of the way along.
 * x(0.5) = 0.375 (a + b) + 0.125 for a cubic from 0 to 1.
 */
export function curveFor(skew: number): Curve {
  const sum = (skew - 0.125) / 0.375;
  const a = (sum - SPREAD) / 2;
  return { a, b: a + SPREAD };
}

/** x along a lane at parameter t, as a share of its length. */
export function curveX(curve: Curve, t: number): number {
  const m = 1 - t;
  return 3 * m * m * t * curve.a + 3 * m * t * t * curve.b + t * t * t;
}

/** dx/dt, as a share of the length. */
export function curveDx(curve: Curve, t: number): number {
  const m = 1 - t;
  return 3 * m * m * curve.a + 6 * m * t * (curve.b - curve.a) + 3 * t * t * (1 - curve.b);
}

/** y across a lane at parameter t for a lane that bulges by 1 (the bulge is the lane's `h`). */
export function curveY(t: number): number {
  return 4 * t * (1 - t);
}

/** The parameter at which the lane has travelled `share` of its length. x rises monotonically, so bisect. */
export function tAtShare(curve: Curve, share: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (curveX(curve, mid) < share) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** A point on a lane of length `length` that bulges by `h`: (u from the lane's start, v across). */
export function lanePoint(curve: Curve, length: number, h: number, t: number): { u: number; v: number } {
  return { u: curveX(curve, t) * length, v: curveY(t) * h };
}

/**
 * A crescent: the lens between two lanes `half` either side of one that bulges by `h`. Both edges meet at the
 * lane's ends, so it pinches to a point there. SVG path data in the lane's own frame (u right, v down).
 */
export function crescentPath(curve: Curve, length: number, h: number, half: number): string {
  const k = 1 / 0.75; // a cubic with both middle control points at height c peaks at 0.75 c
  const near = (h - half) * k;
  const far = (h + half) * k;
  const r = (n: number) => Math.round(n * 100) / 100;
  const a = r(curve.a * length);
  const b = r(curve.b * length);
  const l = r(length);
  return `M0 0C${a} ${r(near)} ${b} ${r(near)} ${l} 0C${b} ${r(far)} ${a} ${r(far)} 0 0Z`;
}

/** One sample of a comet's run, normalised so every lane of a bundle shares it. */
export interface RunSample {
  /** Share of the run's time. */
  at: number;
  /** u as a share of the lane's length. */
  x: number;
  /** v as a share of the lane's bulge. */
  y: number;
  /** The lane's direction here: du/dt as a share of the length, and dv/dt as a share of the bulge. The stage turns
   *  them into an angle with CSS `atan2()`, so a comet follows its own lane whatever the lane's length and bulge. */
  dx: number;
  dy: number;
}

/**
 * Samples of a comet that runs a lane from its start to `tEnd` (the lane's parameter at which it stops), on
 * `ease`: progress over time, 0 to 1. The stage draws them as keyframes, so the comet leaves, bends and
 * arrives along the lane's own curve at whatever pace the easing gives it, with transforms only.
 */
export function runSamples(curve: Curve, tEnd: number, ease: (progress: number) => number, steps: number): RunSample[] {
  const out: RunSample[] = [];
  for (let i = 0; i <= steps; i++) {
    const at = i / steps;
    const t = ease(at) * tEnd;
    out.push({ at, x: curveX(curve, t), y: curveY(t), dx: curveDx(curve, t), dy: 4 * (1 - 2 * t) });
  }
  return out;
}

// ── Layouts ───────────────────────────────────────────────────────────────────────────────────────

export interface LayoutSpec {
  id: LayoutId;
  /** The canvas, CSS px. The stage scales it as a whole. */
  width: number;
  height: number;
  /** The first agent's centre: u = 0, v = 0. */
  origin: Point;
  /** Unit vectors of +u and +v on the canvas. */
  dir: Point;
  cross: Point;
  /** Degrees to turn a lane's frame (u right, v down) onto the canvas. */
  frame: 0 | 90;
  nodeRadius: number;
  /** u of the mark's near and far edge, and of the second agent's centre. */
  markNear: number;
  markFar: number;
  nodeB: number;
  /** The mark is MARK_STAGE's box scaled by this. */
  markScale: number;
  /** How far lanes bulge and how wide ribbons are, relative to the wide band. */
  spread: number;
  /** The hot core crosses the mark along u: how far it travels (px, in the mark's box) and the turn that puts it on the canvas. */
  core: { length: number; rotation: 0 | 90 };
  /** Whether each agent's label hangs before or after its node along the canvas (above or below it). */
  labelA: "before" | "after";
  labelB: "before" | "after";
}

export const LAYOUTS: Record<LayoutId, LayoutSpec> = {
  wide: {
    id: "wide",
    width: 1280,
    height: 400,
    origin: { x: 104, y: 184 },
    dir: { x: 1, y: 0 },
    cross: { x: 0, y: 1 },
    frame: 0,
    nodeRadius: 31,
    markNear: 326,
    markFar: 746,
    nodeB: 1072,
    markScale: 1,
    spread: 1,
    core: { length: MARK_STAGE.width, rotation: 0 },
    labelA: "after",
    labelB: "after",
  },
  tall: {
    id: "tall",
    width: 360,
    height: 606,
    origin: { x: 180, y: 104 },
    dir: { x: 0, y: 1 },
    // Turning a lane's frame by 90 degrees puts +u down the canvas and +v to the left.
    cross: { x: -1, y: 0 },
    frame: 90,
    nodeRadius: 29,
    // The stream drops into the notch above the mark's bridge and leaves through the notch below it, so the
    // mark's "edges" are the bridge's: the notch is 34px deep once the mark is scaled.
    markNear: 184,
    markFar: 218,
    nodeB: 402,
    markScale: 0.76,
    spread: 0.6,
    core: { length: MARK_STAGE.height, rotation: 90 },
    labelA: "before",
    labelB: "after",
  },
};

/** The canvas point at (u, v) of a layout. */
export function toPoint(layout: LayoutSpec, u: number, v: number): Point {
  return {
    x: layout.origin.x + layout.dir.x * u + layout.cross.x * v,
    y: layout.origin.y + layout.dir.y * u + layout.cross.y * v,
  };
}

/** A stream's lanes. `h` is how far the lane bulges (negative: the other side); the rest is how its ribbon looks. */
export interface RibbonSpec {
  h: number;
  /** Half the crescent's thickness at its widest. */
  half: number;
  tone: "cool" | "deep" | "pale" | "hot" | "dark";
  alpha: number;
}

/** The ribbons of one stream, in the wide band (a layout's `spread` scales them). */
export const RIBBONS: readonly RibbonSpec[] = [
  { h: -66, half: 3.6, tone: "deep", alpha: 0.6 },
  { h: -52, half: 6.6, tone: "pale", alpha: 0.95 },
  { h: -38, half: 4.4, tone: "cool", alpha: 0.9 },
  { h: -24, half: 9, tone: "pale", alpha: 1 },
  { h: -10, half: 4.2, tone: "hot", alpha: 1 },
  { h: 4, half: 5.6, tone: "deep", alpha: 0.7 },
  { h: 17, half: 10, tone: "cool", alpha: 0.95 },
  { h: 31, half: 4.8, tone: "pale", alpha: 0.95 },
  { h: 45, half: 7.4, tone: "cool", alpha: 0.85 },
  { h: 60, half: 3.4, tone: "dark", alpha: 0.6 },
];

/** Broad, soft lenses behind the ribbons: the haze a long exposure leaves around its streaks. */
export const HAZE: readonly RibbonSpec[] = [
  { h: -6, half: 34, tone: "pale", alpha: 0.55 },
  { h: 18, half: 24, tone: "cool", alpha: 0.4 },
];

/** An ambient comet: it runs a lane over and over, on its own period, and never carries anything. */
export interface AmbientSpec {
  /** Index into RIBBONS: the lane it runs. */
  lane: number;
  /** "swift" runs its lane in a short burst on a short period; "drift" takes its time. */
  pace: "swift" | "drift";
  /**
   * Which of the pace's run windows it uses (conduitMotion's AMBIENT_PACE), and how many staggers it is put along its
   * period. Phases are whole staggers so that every animation in the stage turns over at the same instants.
   */
  slot: 0 | 1;
  step: number;
  /** Length of its tail, px. */
  tail: number;
}

/** Stream A's ambient comets. Stream B runs them on other lanes, in other slots (see `ambientFor`). */
export const AMBIENT: readonly AmbientSpec[] = [
  { lane: 1, pace: "swift", slot: 0, step: 0, tail: 150 },
  { lane: 6, pace: "drift", slot: 1, step: 0, tail: 190 },
  { lane: 3, pace: "swift", slot: 1, step: 1, tail: 120 },
  { lane: 8, pace: "drift", slot: 1, step: 3, tail: 170 },
  { lane: 5, pace: "swift", slot: 0, step: 1, tail: 130 },
  { lane: 2, pace: "drift", slot: 0, step: 2, tail: 180 },
];

/** The lanes of the four things that ride the stream, one each, spread so the chips never stack. */
export const ITEM_LANES: readonly number[] = [2, 6, 4, 7];

/** What the stage draws for one lane of ambient flow. */
export interface AmbientComet extends AmbientSpec {
  h: number;
}

/**
 * A stream's ambient comets for a layout. Stream B runs the lanes in the other order, in the other slot and two
 * staggers on, so the two sides neither mirror each other nor send a comet at the same moment.
 */
export function ambientFor(layout: LayoutSpec, side: "a" | "b"): AmbientComet[] {
  return AMBIENT.map((spec) => {
    const lane = side === "a" ? spec.lane : RIBBONS.length - 1 - spec.lane;
    return {
      ...spec,
      lane,
      h: round(RIBBONS[lane].h * layout.spread),
      slot: side === "a" ? spec.slot : ((1 - spec.slot) as 0 | 1),
      step: side === "a" ? spec.step : spec.step + 2,
    };
  });
}

/** A stream of a layout: where its frame sits and how long it is. */
export interface StreamSpec {
  side: "a" | "b";
  /** Where the frame's origin sits on the canvas, and its length (u0 to u1). */
  origin: Point;
  length: number;
  curve: Curve;
  /** The lane's start and end, in u. */
  u0: number;
  u1: number;
}

export function streamsOf(layout: LayoutSpec): { a: StreamSpec; b: StreamSpec } {
  const margin = layout.nodeRadius + 8;
  const aU0 = margin - 4;
  const aU1 = layout.markNear + TUCK;
  const bU0 = layout.markFar - TUCK;
  const bU1 = layout.nodeB - margin + 4;
  return {
    a: { side: "a", origin: toPoint(layout, aU0, 0), length: aU1 - aU0, curve: curveFor(SKEW.a), u0: aU0, u1: aU1 },
    b: { side: "b", origin: toPoint(layout, bU0, 0), length: bU1 - bU0, curve: curveFor(SKEW.b), u0: bU0, u1: bU1 },
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** The canvas point where a chip crystallises on lane `h` of a stream. */
export function chipPoint(layout: LayoutSpec, stream: StreamSpec, h: number): Point {
  const t = tAtShare(stream.curve, CHIP_AT);
  const { u, v } = lanePoint(stream.curve, stream.length, h, t);
  const at = toPoint(layout, stream.u0 + u, v);
  return { x: round(at.x), y: round(at.y) };
}

export interface ItemPlan {
  kind: string;
  text: string;
  /** The lane it rides, as `h`, in this layout. */
  h: number;
  /** Where its chip crystallises on stream A (beside the mark) and on stream B (beside the second agent). */
  chipA: Point;
  chipB: Point;
}

export interface Scene {
  layout: LayoutSpec;
  streams: { a: StreamSpec; b: StreamSpec };
  nodeA: Point;
  nodeB: Point;
  /** The mark's box centre. */
  mark: Point;
  /** Where lights enter and leave the mark (centre of its near and far edge). */
  entry: Point;
  exit: Point;
  items: ItemPlan[];
  /** Top-centre of each label. */
  labelA: Point;
  labelB: Point;
  labelMark: Point | null;
}

/** The height of an agent's label (name over command), px. */
export const LABEL_HEIGHT = 50;
const LABEL_GAP = 12;

/** Everything that has a place on the canvas, for one layout. */
export function buildScene(layout: LayoutSpec): Scene {
  const streams = streamsOf(layout);
  const nodeA = toPoint(layout, 0, 0);
  const nodeB = toPoint(layout, layout.nodeB, 0);
  const markHeight = MARK_CLIPS.markSize.height * layout.markScale;
  const mark = toPoint(layout, layout.markNear + (layout.markFar - layout.markNear) / 2, 0);
  const label = (node: Point, where: "before" | "after"): Point => ({
    x: node.x,
    y: where === "before" ? node.y - layout.nodeRadius - LABEL_GAP - LABEL_HEIGHT : node.y + layout.nodeRadius + LABEL_GAP,
  });
  return {
    layout,
    streams,
    nodeA,
    nodeB,
    mark,
    entry: toPoint(layout, layout.markNear, 0),
    exit: toPoint(layout, layout.markFar, 0),
    items: DEMO_CARRIED.map((item, index) => {
      const h = round(RIBBONS[ITEM_LANES[index]].h * layout.spread);
      return {
        kind: item.kind,
        text: item.text,
        h,
        chipA: chipPoint(layout, streams.a, h),
        chipB: chipPoint(layout, streams.b, h),
      };
    }),
    labelA: label(nodeA, layout.labelA),
    labelB: label(nodeB, layout.labelB),
    // The mark's own label hangs under it on the wide band; the tall one has no room for it.
    labelMark: layout.id === "wide" ? { x: mark.x, y: mark.y + markHeight / 2 + 26 } : null,
  };
}
