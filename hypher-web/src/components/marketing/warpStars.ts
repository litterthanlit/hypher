// The hero "Warp stars" as numbers. Pure, so the picture can be tested; the canvas (warpCanvas.ts) only paints what this
// file says, and owns the one frame loop. The stage's CSS (globals.css, `.ws`) holds how it looks.
//
// The Hypher mark is cut into parts: a block on the left (the agent you leave), a block on the right (the agent you
// start in), and between them the bridge, which is open to the stage at every moment. The picture is one crescendo,
// told on a loop: context leaves the left block as a sparse, slow trickle of small stars, and speed and density climb
// together on one accelerating curve until the bridge is so full of racing light that, from a distance, it almost reads
// as the mark itself, though it is still made of streaks. Then the stream is cut, its tail rushes on into the right
// block, the right block flares as the last light enters, and everything fades, to start again from the trickle.
// Nothing closes and nothing stops. Everything here is in the mark's own units (its viewBox, 446 by 94), and times are
// seconds from the start of a turn.
//
//   intensity  one curve I(t), 0 to 1, drives the whole picture: calm (a trickle), a long ease-in build, a plateau at 1
//              while the stream is cut and its tail is delivered, and a fall to 0 as the last light enters the right
//              block. It is a piecewise polynomial, smooth where its pieces meet, and it is 0 at both ends of the turn,
//              so the loop's wrap has nothing to jump to
//   clock      the speed factor is linear in I, s = SPEED.min + (SPEED.max - SPEED.min) * I, and the warp clock tau(t) is
//              its exact integral. Stars are placed, emitted and recycled on tau and not on t, so speeding up and
//              slowing down never makes a star jump
//   density    how many of the pool's trips are let out is a function of I too, and each trip's visibility is decided
//              once, at its spawn: a per-trip hash against the density at the warp clock where the trip begins. So
//              density rises without a star ever appearing or vanishing mid-bridge. At the cut, which is the end of the
//              peak, the density has tapered to 0 and nothing spawns again: the stars already in flight finish their
//              trip into the right block
//   layers     three depths. Far stars are many, thin, dim and the slowest; near stars are few, thicker, bright and the
//              fastest; mid is between. Inside a layer, one number (a star's depth) sets its speed, thickness and the
//              ends of its range together, so a faster star is also a thicker one
//   streak     each star is drawn as a streak: a bright head and a tail that fades out, like a short exposure. Its length
//              is its speed over 30 (a shutter of 1/30 s), clamped, times s: long and thin when fast, and a point when
//              it is slow. As I rises every star gets a little brighter and a touch thicker
//   height     every trip is at a height drawn uniformly across the bridge: no lanes, no gaps, no slant
//   trip       a star's head starts at the bridge's left edge (its tail still under the left block), crosses at its own
//              speed, and the star is gone when its tail is past the right edge. The same instant the next trip of that
//              slot starts at the left edge, at a new height and brightness, if it is let out. A slot's first trip is the
//              first that begins after tau = 0: the bridge starts empty and ends empty
//   glows      each block has a tight glow and a wider, softer bloom behind it. The left block's builds first, as the
//              stream leaves it; the right block's builds as the stream reaches it and pours in, and flares to its
//              strongest as the last stars enter; then all of them fade out. (There is no glow behind the whole mark: the
//              silhouette of a mark with a bridge in it would light a bar between the blocks, and the bridge stays open). A glow is
//              set in hundredths, so a slow one is painted again a few times a second and not every frame
//   bloom      the stars' own light blooms on the canvas, more as I grows (warpCanvas.ts says how)
//
// Nothing here is random at run time and nothing is remembered. A slot's place is a function of the time alone (its
// speed, its phase and the number of trips made), and every trip's height, brightness and visibility come from a hash of
// the slot and the trip, so the same seed and the same time give the same frame at any frame rate, in any order.

import { HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";

/** The mark's own box, from its viewBox. */
const [, , MARK_WIDTH, MARK_HEIGHT] = HYPHER_MARK_VIEWBOX.split(" ").map(Number);
export const MARK_BOX = { width: MARK_WIDTH, height: MARK_HEIGHT } as const;

/**
 * Where the mark's mask is painted: its box, and a unit more on every side. The mark itself is cut by the mask, so the
 * mask must reach past the mark's outline: a box that ended where the outline does would soften its edge twice.
 */
export const PAINT = { x: -1, y: -1, width: MARK_BOX.width + 2, height: MARK_BOX.height + 2 } as const;

// The numbers below are read off the mark's path (HYPHER_MARK_PATH, hypherMarkPath.ts), each from the segment it quotes, and
// the rest of this file is worked out from them. warpStars.test.ts parses the path and holds every one of them to it, so a
// change to the mark that moves its bridge fails there, and not on the stage.

/** The left block's right wall, where the bridge begins: `…H133.02C135.229 4.0598 137.02 5.8507 137.02 8.0598V21.608…`. */
const LEFT_WALL = 137.02;
/** The right block's left wall, where the bridge ends: `…H274.158C276.367 25.608 278.158 23.8171 278.158 21.608V4…`. */
const RIGHT_WALL = 278.158;
/** The bridge's top edge: `…V21.608C137.02 23.8171 138.811 25.608 141.02 25.608H274.158…`. */
const BRIDGE_TOP = 25.608;
/** The bridge's bottom edge: `…C277.499 74.0355 274.912 73.3887 272.285 73.3887H141.02…`. */
const BRIDGE_BOTTOM = 73.3887;
/** A number to a ten-thousandth of a unit (under a thousandth of a pixel on the stage), so a sum of the path's decimals carries none of the noise of floating point. */
const units = (n: number) => Math.round(n * 1e4) / 1e4;

/** The inside of the bridge, where the mark is open and the stars run. */
export const BRIDGE = { x: LEFT_WALL, y: BRIDGE_TOP, width: units(RIGHT_WALL - LEFT_WALL), height: units(BRIDGE_BOTTOM - BRIDGE_TOP) } as const;
/**
 * Where the bridge meets a block it has a concave fillet of 4 units, part of the mark and part of the field the stars are cut to: the
 * path's corner from `137.02 21.608` to `141.02 25.608` is a quarter circle of 4, and so are the other two that meet a wall. The fourth
 * corner, at the bottom right, has no fillet: the chamfer under the right block begins there, at x 272.285 (a little to the left of the
 * wall), and the stars are cut to its curve by the path itself.
 */
export const FILLET = 4;
/** The box the field fills: the bridge and its fillets. The mark is cut open exactly here. */
export const FIELD = { x: BRIDGE.x, y: BRIDGE.y - FILLET, width: BRIDGE.width, height: units(BRIDGE.height + 2 * FILLET) } as const;
/** Where the bridge meets the left block and the right block. */
export const EDGE = { left: LEFT_WALL, right: RIGHT_WALL } as const;
/** How far a star travels from the left edge to the right one, head to head. */
export const TRAVEL = units(EDGE.right - EDGE.left);

/**
 * The stars' speeds were tuned on the mark before this one, whose bridge was 125 units long, and a star should cross the bridge in
 * the time it did. So each speed is written for that bridge (in `paced`) and scaled by how much longer this one is.
 */
const TUNED_TRAVEL = 125;
export const PACE = TRAVEL / TUNED_TRAVEL;
/** A range of speeds written for a bridge of TUNED_TRAVEL units, for this one. */
const paced = (from: number, to: number): Range => [from * PACE, to * PACE];

/** How far past the bridge's sides, and past the mark's top and bottom, the live canvas reaches: room for the bloom to spill. */
export const LIVE_MARGIN = 6;
/**
 * The live canvas's box: the mark's whole height and the bridge's width, and a margin all round. The crisp stars are cut
 * to the supplied path, which is the bridge (and the blocks, which they cannot be seen on); only the bloom spills past
 * the bridge's top and bottom edges, onto the dark stage in the notches above and below it.
 */
export const LIVE = {
  x: EDGE.left - LIVE_MARGIN,
  y: -LIVE_MARGIN,
  width: units(TRAVEL + 2 * LIVE_MARGIN),
  height: MARK_BOX.height + 2 * LIVE_MARGIN,
} as const;

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export type Range = readonly [number, number];
/** A point along a range: 0 is its start, 1 its end. */
export const mix = (range: Range, t: number) => range[0] + (range[1] - range[0]) * t;

// ── Randomness ─────────────────────────────────────────────────────────────────────────────────

/** A small seeded generator (mulberry32): the same seed always gives the same stream. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function scramble(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A number in [0, 1) that depends on nothing but its four arguments: how a trip's height, brightness and visibility are drawn. */
export function hash01(seed: number, slot: number, trip: number, salt: number): number {
  let h = scramble((seed ^ 0x9e3779b9) | 0);
  h = scramble(h ^ Math.imul(slot + 1, 0x85ebca6b));
  h = scramble(h ^ Math.imul((trip | 0) + 1, 0xc2b2ae35));
  h = scramble(h ^ Math.imul(salt + 1, 0x27d4eb2f));
  return h / 4294967296;
}

export const STAR_SEED = 20261017;

// ── The turn ───────────────────────────────────────────────────────────────────────────────────

/** Seconds from the start of a turn to each beat of the story. */
export const TIMES = {
  /** Calm ends: the build begins. */
  build: 0.8,
  /** The peak begins: the bridge is nearly saturated with light. */
  peak: 5.5,
  /** Intensity reaches 1 and holds there. */
  full: 6.0,
  /** The cut, and the end of the peak: no star is let out from here, and Delivery begins. */
  cut: 6.5,
  /** The last stars enter the right block, which flares to its strongest; the fall begins. */
  flare: 6.95,
  /** Delivery ends: every light is out. */
  dark: 7.8,
} as const;
/** One turn of the loop, in seconds: the story, then a short rest with only the blocks. */
export const CYCLE = 8.4;
/** The rest at the end of the turn: nothing but the two blocks, until the trickle begins. */
export const REST = CYCLE - TIMES.dark;

/**
 * Where the first turn of a visit begins, in seconds into the turn. The turn's own start is a calm (two blocks and a sparse
 * trickle), and a visitor who scrolls to the stage should not open on that: their first turn starts partway into the build,
 * with stars already in flight, and goes on from there to the peak, the cut and the delivery as every turn does. Every later turn
 * begins at 0 and tells the whole story, from the calm. Nothing else changes: the picture is a function of the time alone
 * (the stars, the glows and the bloom are all read at this time), so a turn that begins here shows exactly the moment of the
 * full turn that is here, and the way in is as smooth as the story is. Between 2.5 and 3 seconds is the build with a stream
 * already running (at 3 seconds about a sixth of the pool is let out, at about a third of the peak's speed, and a hundred and
 * forty or so streaks are on the bridge) and a long way to climb still.
 */
export const START_OFFSET = 3.0;

/** The five phases, in the order they are told. */
export const PHASES = [
  { name: "calm", from: 0, to: TIMES.build },
  { name: "build", from: TIMES.build, to: TIMES.peak },
  { name: "peak", from: TIMES.peak, to: TIMES.cut },
  { name: "delivery", from: TIMES.cut, to: TIMES.dark },
  { name: "rest", from: TIMES.dark, to: CYCLE },
] as const;
export type PhaseName = (typeof PHASES)[number]["name"];

/** Time inside a turn: a time that is not a time, or is before the start, is the start; one past the end of the turn is its end. */
const inTurn = (time: number) => (Number.isNaN(time) ? 0 : clamp(time, 0, CYCLE));
/** Time on the loop: the turn goes round, so a time past its end is where it is in the next. */
export const turnTime = (time: number) => (Number.isFinite(time) && time > 0 ? time % CYCLE : 0);

/** The phase the story is in at `time`, on the loop. */
export function phaseAt(time: number): PhaseName {
  const t = turnTime(time);
  let name: PhaseName = PHASES[0].name;
  for (const phase of PHASES) if (t >= phase.from) name = phase.name;
  return name;
}

/** How far through a window the time is: 0 before it (and for a time that is not a time), 1 after it. */
const along = (t: number, from: number, to: number) => {
  const u = (t - from) / (to - from);
  return u > 0 ? Math.min(1, u) : 0;
};

/**
 * Two ways to ease from 0 to 1, each with its integral (for the warp clock). Both start and finish with no speed of
 * their own, so a curve made of them is smooth where they meet: nothing in the story ever jumps.
 */
interface Ease {
  at(u: number): number;
  area(u: number): number;
}
const EASE = {
  /** 3u^2 - 2u^3: slow at both ends. */
  smooth: { at: (u) => u * u * (3 - 2 * u), area: (u) => u * u * u * (1 - u / 2) },
  /** 4u^3 - 3u^4: builds and builds, then meets its top with no speed left: a hard ease-in. */
  in: { at: (u) => u * u * u * (4 - 3 * u), area: (u) => u * u * u * u * (1 - 0.6 * u) },
} satisfies Record<string, Ease>;

// ── Intensity, speed and the warp clock ────────────────────────────────────────────────────────

/** The speed factor s runs between these: 1 is what a star's own speed says, and the peak is a lot more than that. */
export const SPEED = { min: 0.08, max: 1.6 } as const;
/** Intensity at the end of the calm: enough for a sparse trickle of small stars, and not a star more. */
export const CALM = 0.1;

interface Segment {
  from: number;
  to: number;
  a: number;
  b: number;
  ease: Ease;
  /** The warp clock where the segment begins. */
  tau: number;
}

/**
 * I(t) in pieces, each `a + (b - a) * ease(u)` over its window:
 *   calm      from nothing to a trickle
 *   build     a hard ease-in from the trickle to 1: slow at first, then faster and faster, the energy piling up late
 *   hold      1, through the peak, the cut and the delivery of the stream's tail
 *   fall      from 1 to nothing as the last light enters the right block
 *   rest      nothing: the loop's wrap is inside it
 */
const SEGMENTS: readonly Segment[] = (() => {
  const pieces = [
    { from: 0, to: TIMES.build, a: 0, b: CALM, ease: EASE.smooth },
    { from: TIMES.build, to: TIMES.full, a: CALM, b: 1, ease: EASE.in },
    { from: TIMES.full, to: TIMES.flare, a: 1, b: 1, ease: EASE.smooth },
    { from: TIMES.flare, to: TIMES.dark, a: 1, b: 0, ease: EASE.smooth },
    { from: TIMES.dark, to: CYCLE, a: 0, b: 0, ease: EASE.smooth },
  ];
  const span = SPEED.max - SPEED.min;
  let tau = 0;
  return pieces.map((piece) => {
    const segment = { ...piece, tau };
    tau += (piece.to - piece.from) * (SPEED.min + span * (piece.a + (piece.b - piece.a) * piece.ease.area(1)));
    return segment;
  });
})();
const LAST = SEGMENTS[SEGMENTS.length - 1];

const segmentAt = (t: number) => SEGMENTS.find((segment) => t < segment.to) ?? LAST;
const within = (segment: Segment, t: number) => (t - segment.from) / (segment.to - segment.from);

/** The intensity I at `time`: 0 at both ends of the turn. */
export function intensityAt(time: number): number {
  const t = inTurn(time);
  const segment = segmentAt(t);
  return segment.a + (segment.b - segment.a) * segment.ease.at(within(segment, t));
}

/** The speed factor s at `time`. */
export function speedAt(time: number): number {
  return SPEED.min + (SPEED.max - SPEED.min) * intensityAt(time);
}

/** The warp clock at the end of the turn: how far the field has run in all, in seconds at the stars' own speed. */
export const TAU_END = LAST.tau + (LAST.to - LAST.from) * (SPEED.min + (SPEED.max - SPEED.min) * (LAST.a + (LAST.b - LAST.a) * LAST.ease.area(1)));

/** The warp clock tau(t): the integral of s from 0 to `time`, in closed form. It never decreases, and it is strictly growing, however slowly. */
export function warpClock(time: number): number {
  const t = inTurn(time);
  const segment = segmentAt(t);
  const u = within(segment, t);
  const span = SPEED.max - SPEED.min;
  return segment.tau + (segment.to - segment.from) * (SPEED.min * u + span * (segment.a * u + (segment.b - segment.a) * segment.ease.area(u)));
}

// ── Density ────────────────────────────────────────────────────────────────────────────────────

/**
 * How much of the pool is let out. `floor` is the share of I that is added to I squared: it lifts the calm, so there is
 * a trickle to see, while the climb still piles up late. `taper` is how long before the cut the stream thins to nothing,
 * so its tail is a fade and not an edge.
 */
export const DENSITY = { floor: 0.45, taper: 0.3 } as const;

/**
 * The share of trips let out at `time`, 0 to 1: 0 at the start of the turn, rising with I (so it is monotonic through the
 * build), 1 at the peak, thinning to 0 at the cut, and 0 from there to the end of the turn. It is continuous everywhere.
 */
export function densityAt(time: number): number {
  const t = inTurn(time);
  if (t >= TIMES.cut) return 0;
  const i = intensityAt(t);
  return ((1 - DENSITY.floor) * i * i + DENSITY.floor * i) * (1 - EASE.smooth.at(along(t, TIMES.cut - DENSITY.taper, TIMES.cut)));
}

/** The warp clock at the cut: no trip that begins at or after it is let out. */
export const TAU_CUT = warpClock(TIMES.cut);

/** densityAt against the warp clock, sampled finely once: a trip is decided where it begins, and that is a warp clock and not a time. */
const DENSITY_TABLE = (() => {
  const steps = 4096;
  const taus = new Float64Array(steps + 1);
  const values = new Float64Array(steps + 1);
  for (let i = 0; i <= steps; i++) {
    const t = (CYCLE * i) / steps;
    taus[i] = warpClock(t);
    values[i] = densityAt(t);
  }
  return { taus, values };
})();

/** The density a trip is judged by when it begins at warp clock `tau`: the density of the moment the clock reads that. 0 from the cut on. */
export function densityAtTau(tau: number): number {
  if (!(tau > 0) || tau >= TAU_CUT) return 0;
  const { taus, values } = DENSITY_TABLE;
  let low = 0;
  let high = taus.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (taus[middle] <= tau) low = middle;
    else high = middle;
  }
  const u = (tau - taus[low]) / (taus[high] - taus[low]);
  return values[low] + (values[high] - values[low]) * u;
}

// ── Exposure and bloom ─────────────────────────────────────────────────────────────────────────

/**
 * What rising intensity does to the stars themselves. Every star's brightness is lifted towards full by up to `lift`
 * (as I to the power `liftPower`), every star is made up to `thicken` thicker, and the bloom on the canvas grows as I to
 * the power `bloomPower`. All are 0 (or 1, for the thickness) at both ends of the turn.
 */
export const EXPOSURE = { lift: 0.4, liftPower: 1.4, thicken: 0.35, bloomPower: 1.5 } as const;
export const liftAt = (time: number) => EXPOSURE.lift * intensityAt(time) ** EXPOSURE.liftPower;
export const thickAt = (time: number) => 1 + EXPOSURE.thicken * intensityAt(time);
/** How strong the stars' bloom is, 0 to 1. */
export const bloomAt = (time: number) => intensityAt(time) ** EXPOSURE.bloomPower;

/**
 * The bloom on the canvas: the star layer is drawn into smaller and smaller copies of itself (so the copies are soft),
 * and those are drawn back up over it, added, each at its `gain` times the bloom. `divisor` is how many times smaller than the
 * canvas, in the page's own (CSS) pixels, so the bloom reaches as far on a sharp screen as on a plain one.
 */
export const BLOOM = [
  { divisor: 4, gain: 0.25 },
  { divisor: 16, gain: 0.5 },
] as const;

// ── The glows behind the blocks ────────────────────────────────────────────────────────────────

/**
 * The glows, in the order they are stacked (the wide bloom behind the tight glow). A block's tight glow is its silhouette (the mark's path, cut at the bridge's
 * edge) blurred once, so the light follows the slanted side and the chamfer, and its bloom is the same silhouette blurred
 * wider and softer. `blur` is the blur's spread in mark units: the tight glow is seen about 1.5 times that far past the
 * block's edge, a tenth of the block's height. `peak` is the opacity it has at its strongest, `rise` how late it builds
 * (the power of I it follows: a small power is early). The right block's `peak` is its flare, as the last stars enter.
 */
export const GLOW_NAMES = ["fromBloom", "from", "toBloom", "to"] as const;
export type GlowName = (typeof GLOW_NAMES)[number];
export type GlowSide = "from" | "to";
export const GLOWS: Record<GlowName, { side: GlowSide; blur: number; peak: number; rise: number }> = {
  from: { side: "from", blur: 6, peak: 0.62, rise: 0.8 },
  fromBloom: { side: "from", blur: 16, peak: 0.45, rise: 1.1 },
  to: { side: "to", blur: 6, peak: 0.72, rise: 1.3 },
  toBloom: { side: "to", blur: 16, peak: 0.55, rise: 1.6 },
};
/** The share of the right block's strength that the arriving stream builds before the last stars enter and it flares. */
export const ARRIVAL = 0.6;
/** How long the stream takes to reach the right block, as the right block's glow sees it. */
export const LAG = 0.5;
/** The left block's glow is out by here: the light has moved on to the right block, which is still flaring. */
export const HANDOVER = TIMES.flare + 0.3;

/** The glows on the stage, cut from the mark at the bridge's edges. */
export const HALO = {
  /** The left block is everything up to the bridge, the right block everything from it on: each is a box to cut the mark with. */
  from: { x: PAINT.x, y: PAINT.y, width: EDGE.left - PAINT.x, height: PAINT.height },
  to: { x: EDGE.right, y: PAINT.y, width: units(PAINT.x + PAINT.width - EDGE.right), height: PAINT.height },
} as const;

/**
 * The box the blur of a glow may spread in: its block's box (the cut that is made of the mark) and three spreads more on every
 * side, so the blur is never cut short and is not made over more of the stage than it can reach.
 */
export function glowRegion(name: GlowName) {
  const { side, blur } = GLOWS[name];
  const box = HALO[side];
  return { x: box.x - 3 * blur, y: box.y - 3 * blur, width: box.width + 6 * blur, height: box.height + 6 * blur };
}

/**
 * A glow's opacity at `time`. The left block's follows I, as the stream leaves it, and fades from the cut to the handover. The right
 * block's follows I as it was a moment ago (the stream takes that long to arrive), then rises the rest of the way to its
 * strongest over the delivery, as the last stars enter, and fades.
 */
export function glowAt(name: GlowName, time: number): number {
  const t = inTurn(time);
  const { side, peak, rise } = GLOWS[name];
  if (side === "from") return peak * intensityAt(t) ** rise * (1 - EASE.smooth.at(along(t, TIMES.cut, HANDOVER)));
  const flare = EASE.smooth.at(along(t, TIMES.cut, TIMES.flare));
  const fall = 1 - EASE.smooth.at(along(t, TIMES.flare, TIMES.dark));
  return peak * (ARRIVAL * intensityAt(t - LAG) ** rise + (1 - ARRIVAL) * flare) * fall;
}

/**
 * How finely a glow's opacity is set. A glow is a layer that was blurred once, and each time its opacity changes it may be
 * painted again: in steps of 1 in 100 (under one grey level of the ink at the brightest edge of a glow) a slow glow is painted a few times a
 * second and not every frame, and no one can see the step.
 */
export const GLOW_STEP = 0.01;
/** A glow's opacity as the stage sets it: glowAt, in steps of GLOW_STEP. */
export const glowOpacity = (name: GlowName, time: number) => Math.round(glowAt(name, time) / GLOW_STEP) * GLOW_STEP;

// ── Light ──────────────────────────────────────────────────────────────────────────────────────

export type LayerName = "far" | "mid" | "near";

export interface LayerSpec {
  name: LayerName;
  /** How many stars of this layer there are in all: at full density, this many are alive. */
  count: number;
  /** Mark units a second at a speed factor of 1. A star's depth picks its place in each range, so a faster star is a thicker one. */
  speed: Range;
  /** The streak's thickness, in mark units, before it is thickened with the intensity. */
  width: Range;
  /** How bright the head is, 0 to 1, before it is lifted with the intensity. */
  alpha: Range;
  /** Whether the streak has a faint wider glow behind it. */
  glow: boolean;
}

export const LAYERS: readonly LayerSpec[] = [
  { name: "far", count: 880, speed: paced(150, 250), width: [0.3, 0.4], alpha: [0.35, 0.55], glow: false },
  { name: "mid", count: 560, speed: paced(250, 430), width: [0.4, 0.55], alpha: [0.55, 0.8], glow: false },
  { name: "near", count: 160, speed: paced(430, 700), width: [0.55, 0.7], alpha: [0.85, 1], glow: true },
];

export const STAR_COUNT = LAYERS.reduce((sum, layer) => sum + layer.count, 0);

/** The exposure: a streak is as long as the star travels in this many seconds, at a speed factor of 1. */
export const SHUTTER = 1 / 30;
/** The longest a streak gets at a speed factor of 1, in mark units (20 on the bridge the speeds were tuned on): it is stretched with the speed on top of this. */
export const STREAK = { max: 20 * PACE } as const;
export const streakLength = (speed: number) => clamp(speed * SHUTTER, 0, STREAK.max);
/** What a star is when it is slow: a point this long, in mark units. A slow star is a streak and a point at once, and as it speeds up the streak is more and the point less. */
export const POINT = 1.2;
/** A point is as thick as this share of its length, if the star's own thickness is less. */
export const POINT_THICKNESS = 0.8;
/** Below this speed factor a star begins to be a point: the point is in full at a standstill. */
export const REST_SPEED = 0.4;

/** The streak's fade from tail to head, as [position along it, opacity]: nothing at the tail, full at the head. */
export const TAIL_STOPS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.3, 0.18],
  [0.65, 0.55],
  [1, 1],
];

/** The glow behind a near streak: how much thicker, and how much of its brightness. */
export const GLOW = { scale: 3.5, alpha: 0.16 } as const;

/** One star at one moment. `x` is the head, `tail` is `length` behind it. */
export interface Star {
  /** The slot this star belongs to, and which trip of it this is: a new `trip` is a new star. */
  id: number;
  trip: number;
  layer: LayerName;
  /** Whether this trip exists: it began after the warp clock left 0, and it was let out when it began. Until then the slot is empty. */
  live: boolean;
  x: number;
  tail: number;
  /** The streak's middle line. */
  y: number;
  /** The streak's length now: what its speed says times s, so longer when the field is fast and shorter as it slows. */
  length: number;
  /** The length of the solid point at the head: 0 once the field is fast, growing as it slows, and the full POINT at a standstill. */
  point: number;
  width: number;
  alpha: number;
  /** Its speed at a speed factor of 1, in mark units a second. How fast it is moving now is this times s. */
  speed: number;
  glow: boolean;
}

interface Slot {
  id: number;
  layer: LayerSpec;
  speed: number;
  width: number;
  /** The streak's length at a speed factor of 1. */
  length: number;
  /** Warp seconds for one trip: the head from the left edge until the tail is past the right one, at the longest the streak gets. */
  period: number;
  /** Where in its trip the slot stands when the warp clock is 0, in warp seconds. */
  phase: number;
}

export interface StarField {
  readonly seed: number;
  /**
   * The field on its own, with no story: the stars when the warp clock reads `tau` (seconds at the stars' own speed) and
   * the speed is `speed` times that. One for each slot; a slot is not `live` before its first trip, or when `density`
   * (the share of trips let out, by the warp clock where the trip begins) leaves its trip out. With no `density` every trip is let out.
   */
  warp(tau: number, speed?: number, density?: (tau: number) => number): Star[];
  /** The stars at `time` seconds into the turn, one for each slot, on the loop. It depends on nothing but the seed and the time. */
  frame(time: number): Star[];
}

export function createStarField(seed: number = STAR_SEED, layers: readonly LayerSpec[] = LAYERS): StarField {
  const rand = seeded(seed);
  const slots: Slot[] = [];
  for (const layer of layers) {
    for (let index = 0; index < layer.count; index++) {
      const depth = rand();
      const speed = mix(layer.speed, depth);
      const length = streakLength(speed);
      // A trip lasts until the tail is past the right edge even at the fastest the field goes, when the streak is longest.
      const period = (TRAVEL + length * SPEED.max) / speed;
      slots.push({ id: slots.length, layer, speed, width: mix(layer.width, depth), length, period, phase: rand() * period });
    }
  }

  function warp(tau: number, speed = 1, density?: (tau: number) => number): Star[] {
    const run = Number.isFinite(tau) ? Math.max(0, tau) : 0;
    const factor = Number.isFinite(speed) ? Math.max(0, speed) : 0;
    const point = POINT * (1 - EASE.smooth.at(clamp(factor / REST_SPEED, 0, 1)));
    return slots.map((slot) => {
      const age = run + slot.phase;
      const trip = Math.floor(age / slot.period);
      // The first trip, the one already under way at tau = 0, is nobody's: a slot starts with its next one. A trip that
      // is let out is let out for good: it is judged once, where it began, and never again.
      const live = trip >= 1 && (density === undefined || hash01(seed, slot.id, trip, 3) < density(trip * slot.period - slot.phase));
      const x = live ? EDGE.left + slot.speed * (age - trip * slot.period) : EDGE.left;
      // Room for the star at its thickest, so lifting the thickness never pushes a streak past the bridge's edge.
      const half = (slot.width * (1 + EXPOSURE.thicken)) / 2;
      const y = mix([BRIDGE.y + half, BRIDGE.y + BRIDGE.height - half], hash01(seed, slot.id, trip, 1));
      const length = slot.length * factor;
      return {
        id: slot.id,
        trip,
        layer: slot.layer.name,
        live,
        x,
        tail: x - length,
        y,
        length,
        point,
        width: slot.width,
        alpha: mix(slot.layer.alpha, hash01(seed, slot.id, trip, 2)),
        speed: slot.speed,
        glow: slot.layer.glow,
      };
    });
  }

  return {
    seed,
    warp,
    frame(time: number): Star[] {
      const t = turnTime(time);
      const stars = warp(warpClock(t), speedAt(t), densityAtTau);
      const lift = liftAt(t);
      const thick = thickAt(t);
      for (const star of stars) {
        star.alpha = mix([star.alpha, 1], lift);
        star.width *= thick;
      }
      return stars;
    },
  };
}

/** How far back from its head a star is drawn: its streak, or its point if that is longer. */
export const reach = (star: Star) => Math.max(star.length, star.point);
/** How thick a star's point is: the star's own thickness, or a share of the point's length if that is more. */
export const pointThickness = (star: Star) => Math.max(star.width, star.point * POINT_THICKNESS);

/** A star with something to show: it has been let out, its head is out from under the left block and what it draws is not yet past the right. */
export const isShown = (star: Star) => star.live && star.x > EDGE.left && star.x - reach(star) < EDGE.right;
