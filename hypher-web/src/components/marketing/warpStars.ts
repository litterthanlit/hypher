// The hero "Warp stars" as numbers. Pure, so the picture can be tested; the canvas (warpCanvas.ts) only paints what this
// file says, and the still frame (MarketingHeroStage.tsx) paints the same thing at one fixed time, written short (see
// the end of this file). The stage's CSS (globals.css, `.ws`) holds how it looks, and when the blocks pulse.
//
// The Hypher mark is cut into parts: a block on the left (the agent you leave), a block on the right (the agent you
// start in), and between them the bridge. The bridge is a starfield at warp speed: hundreds of tiny stars race left to
// right, come out from under the left block and vanish into the right one, and where they are thick the bridge reads as
// part of the mark. Everything here is in the mark's own units (its viewBox, 397 by 84).
//
//   layers   three depths. Far stars are many, thin, dim and the slowest; near stars are few, thicker, bright and the
//            fastest; mid is between. Inside a layer, one number (a star's depth) sets its speed, thickness and the
//            ends of its range together, so a faster star is also a thicker one
//   streak   each star is drawn as a streak: a bright head and a tail that fades out, like a short exposure. Its length
//            is its speed over 30 (a shutter of 1/30 s), clamped, so slow stars are nearly points and fast ones are
//            long thin lines
//   height   every trip is at a height drawn uniformly across the bridge: no lanes, no gaps, no slant
//   trip     a star's head starts at the bridge's left edge (its tail still under the left block), crosses at its own
//            speed, and the star is gone when its tail is past the right edge. The same instant the next star of that
//            slot starts at the left edge, at a new height and brightness. So the count never changes
//
//   halo     each block also has a soft glow of its own that swells and fades (the pulse): where it is cut from the mark, and
//            how far it reaches, are numbers here; when it happens is the stylesheet's
//
// Nothing here is random at run time and nothing is remembered. A slot's place is a function of the time alone (its
// speed, its phase and the number of trips made), and every trip's height and brightness come from a hash of the
// slot and the trip, so the same seed and the same time give the same frame at any frame rate, in any order, and a
// long run neither drifts nor piles up.

import { HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";

/** The mark's own box, from its viewBox. */
const [, , MARK_WIDTH, MARK_HEIGHT] = HYPHER_MARK_VIEWBOX.split(" ").map(Number);
export const MARK_BOX = { width: MARK_WIDTH, height: MARK_HEIGHT } as const;

/**
 * Where the mark's blocks are painted: its box, and a unit more on every side. The mask cuts the mark's outline out of
 * it, so the outline's own edge is the only one: a box that ended where the outline does would soften it twice.
 */
export const PAINT = { x: -1, y: -1, width: MARK_BOX.width + 2, height: MARK_BOX.height + 2 } as const;

/** The inside of the bridge, where the mark is open and the stars run. */
export const BRIDGE = { x: 122, y: 24, width: 125, height: 40 } as const;
/** The bridge's four concave corner fillets are 2 units: part of the mark, and part of the field the stars are cut to. */
export const FILLET = 2;
/** The box the field fills: the bridge and its fillets. The canvas is exactly this box, and the mark is cut open exactly here. */
export const FIELD = { x: BRIDGE.x, y: BRIDGE.y - FILLET, width: BRIDGE.width, height: BRIDGE.height + 2 * FILLET } as const;
/** Where the bridge meets the left block and the right block. */
export const EDGE = { left: BRIDGE.x, right: BRIDGE.x + BRIDGE.width } as const;

/** A number written as short as it can be in the markup: rounded, with no trailing zeros and no leading one (".4", "-.5"). */
export function compact(n: number, digits = 1): string {
  const scale = 10 ** digits;
  return String(Math.round(n * scale) / scale).replace(/^(-?)0\./, "$1.");
}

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

/** A number in [0, 1) that depends on nothing but its four arguments: how a trip's height and brightness are drawn. */
export function hash01(seed: number, slot: number, trip: number, salt: number): number {
  let h = scramble((seed ^ 0x9e3779b9) | 0);
  h = scramble(h ^ Math.imul(slot + 1, 0x85ebca6b));
  h = scramble(h ^ Math.imul((trip | 0) + 1, 0xc2b2ae35));
  h = scramble(h ^ Math.imul(salt + 1, 0x27d4eb2f));
  return h / 4294967296;
}

export const STAR_SEED = 20261017;

// ── Light ──────────────────────────────────────────────────────────────────────────────────────

export type LayerName = "far" | "mid" | "near";

export interface LayerSpec {
  name: LayerName;
  /** How many stars of this layer are alive: the same at every moment. */
  count: number;
  /** Mark units a second. A star's depth picks its place in each range, so a faster star is a thicker one. */
  speed: Range;
  /** The streak's thickness, in mark units. */
  width: Range;
  /** How bright the head is, 0 to 1. */
  alpha: Range;
  /** Whether the streak has a faint wider glow behind it. */
  glow: boolean;
}

export const LAYERS: readonly LayerSpec[] = [
  { name: "far", count: 420, speed: [150, 250], width: [0.3, 0.4], alpha: [0.35, 0.55], glow: false },
  { name: "mid", count: 260, speed: [250, 430], width: [0.4, 0.55], alpha: [0.55, 0.8], glow: false },
  { name: "near", count: 70, speed: [430, 700], width: [0.55, 0.7], alpha: [0.85, 1], glow: true },
];

export const STAR_COUNT = LAYERS.reduce((sum, layer) => sum + layer.count, 0);

/** The exposure: a streak is as long as the star travels in this many seconds. */
export const SHUTTER = 1 / 30;
/** The shortest and the longest a streak gets, in mark units. */
export const STREAK = { min: 4, max: 20 } as const;
export const streakLength = (speed: number) => clamp(speed * SHUTTER, STREAK.min, STREAK.max);

/** The streak's fade from tail to head, as [position along it, opacity]: nothing at the tail, full at the head. */
export const TAIL_STOPS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.3, 0.18],
  [0.65, 0.55],
  [1, 1],
];

/** The glow behind a near streak: how much thicker, and how much of its brightness. */
export const GLOW = { scale: 3.5, alpha: 0.16 } as const;

/** How far a star travels from the left edge to the right one, head to head. */
export const TRAVEL = EDGE.right - EDGE.left;

/**
 * The glow behind each block, the one that pulses. It is the block's own silhouette (the mark's path, cut at the bridge's
 * edge) blurred once, so the light follows the slanted side and the chamfer. `blur` is the blur's spread in mark units:
 * the glow is seen about 1.5 times that far past the block's edge, a tenth of the block's height. `region` is the box the
 * blur may spread in, wide enough that it is never cut short.
 */
export const HALO = {
  blur: 6,
  region: { x: PAINT.x - 24, y: PAINT.y - 24, width: PAINT.width + 48, height: PAINT.height + 48 },
  /** The left block is everything up to the bridge, the right block everything from it on: each is a box to cut the mark with. */
  from: { x: PAINT.x, y: PAINT.y, width: EDGE.left - PAINT.x, height: PAINT.height },
  to: { x: EDGE.right, y: PAINT.y, width: PAINT.x + PAINT.width - EDGE.right, height: PAINT.height },
} as const;

/** One star at one moment. `x` is the head, `tail` is `length` behind it. */
export interface Star {
  /** The slot this star belongs to, and which trip of it this is: a new `trip` is a new star. */
  id: number;
  trip: number;
  layer: LayerName;
  x: number;
  tail: number;
  /** The streak's middle line. */
  y: number;
  length: number;
  width: number;
  alpha: number;
  speed: number;
  glow: boolean;
}

interface Slot {
  id: number;
  layer: LayerSpec;
  speed: number;
  width: number;
  length: number;
  /** Seconds for one trip: the head from the left edge until the tail is past the right one. */
  period: number;
  /** Where in its first trip the slot is at time 0, in seconds. */
  phase: number;
}

export interface StarField {
  readonly seed: number;
  /** The stars at `time` seconds, one for each slot. It depends on nothing but the seed and the time. */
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
      const period = (TRAVEL + length) / speed;
      slots.push({ id: slots.length, layer, speed, width: mix(layer.width, depth), length, period, phase: rand() * period });
    }
  }

  return {
    seed,
    frame(time: number): Star[] {
      const t = Number.isFinite(time) ? Math.max(0, time) : 0;
      return slots.map((slot) => {
        const age = t + slot.phase;
        const trip = Math.floor(age / slot.period);
        const x = EDGE.left + slot.speed * (age - trip * slot.period);
        const half = slot.width / 2;
        const y = mix([BRIDGE.y + half, BRIDGE.y + BRIDGE.height - half], hash01(seed, slot.id, trip, 1));
        return {
          id: slot.id,
          trip,
          layer: slot.layer.name,
          x,
          tail: x - slot.length,
          y,
          length: slot.length,
          width: slot.width,
          alpha: mix(slot.layer.alpha, hash01(seed, slot.id, trip, 2)),
          speed: slot.speed,
          glow: slot.layer.glow,
        };
      });
    },
  };
}

/** A star with something to show: its head is out from under the left block and its tail is not yet past the right. */
export const isShown = (star: Star) => star.x > EDGE.left && star.tail < EDGE.right;

/** The moment the still frame stands at, and the canvas starts from: any time will do, this one is composed. */
export const STILL_TIME = 12.4;

/** What the still frame (and the canvas's first frame) shows. */
export function stillStars(field: StarField = createStarField()): Star[] {
  return field.frame(STILL_TIME).filter(isShown);
}

// ── The still, written short ───────────────────────────────────────────────────────────────────
// The server sends the still as markup, and a visitor with no script or with reduced motion is left with it, so it has the
// same density as the live field. It is kept light: a star is one path (a level box, whose gradient is its own), stars of
// near brightness share one group that holds their `fill-opacity`, numbers are written to a tenth, and only a near star
// has a glow.

/** What a star's brightness is rounded to in the still: stars within a step of each other share a group. */
export const STILL_STEP = { star: 0.05, glow: 0.01 } as const;

/** Stars of one brightness: the `fill-opacity` their group holds, and a path for each. */
export interface StillGroup {
  glow: boolean;
  opacity: number;
  paths: string[];
}

/** A level box from its tail, as path data: right by its length, down by its thickness, back. A fill closes it. */
export function streakPath(left: number, top: number, length: number, thickness: number): string {
  return `M${compact(left)} ${compact(top)}h${compact(length)}v${compact(thickness, 2)}h${compact(-length)}`;
}

/** The stars as groups, glows first (they sit behind), and the dimmest first inside each kind, so the brightest is on top. */
export function stillGroups(stars: readonly Star[]): StillGroup[] {
  const groups = new Map<string, StillGroup>();
  const add = (glow: boolean, alpha: number, path: string) => {
    const step = glow ? STILL_STEP.glow : STILL_STEP.star;
    const opacity = Number((Math.round(alpha / step) * step).toFixed(2));
    const key = `${glow ? "glow" : "star"} ${opacity}`;
    const group = groups.get(key) ?? { glow, opacity, paths: [] };
    group.paths.push(path);
    groups.set(key, group);
  };
  for (const star of stars) {
    if (star.glow) {
      const thick = star.width * GLOW.scale;
      add(true, star.alpha * GLOW.alpha, streakPath(star.tail, star.y - thick / 2, star.length, thick));
    }
    add(false, star.alpha, streakPath(star.tail, star.y - star.width / 2, star.length, star.width));
  }
  return [...groups.values()].sort((a, b) => Number(b.glow) - Number(a.glow) || a.opacity - b.opacity);
}
