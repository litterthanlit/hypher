// The hero "Warp stars" as numbers. Pure, so the picture can be tested; the canvas (warpCanvas.ts) only paints what this
// file says, and owns the one frame loop. The stage's CSS (globals.css, `.ws`) holds how it looks.
//
// The Hypher mark is cut into parts: a block on the left (the agent you leave), a block on the right (the agent you
// start in), and between them the bridge. The picture is a story, told on a loop, and each telling ends on the whole mark: the context
// travelling from one agent to the other builds the bridge. Starting empty (the two halves, not connected), stars come
// out from under the left block, jump to lightspeed and race across as a river of warp light, slow to a stop spread
// evenly over the bridge, and lock: they brighten and dissolve into a solid bridge, and the mark is the supplied mark,
// whole. Everything here is in the mark's own units (its viewBox, 397 by 84), and times are seconds from the start.
//
//   story    one clock for everything: time t sets a speed factor s(t) (0, then a slow trickle, a hard ease-in to an
//            overshoot of 1.5 times cruise, a settle to cruise, a long ease-out to a stop) and the warp clock tau(t), which
//            is the integral of s. Stars are placed, emitted and recycled on tau and not on t, so the density holds while
//            everything slows, and when s reaches 0 they freeze where they are. Both are piecewise polynomials with a
//            closed form, and s is smooth everywhere: no speed ever jumps
//   layers   three depths. Far stars are many, thin, dim and the slowest; near stars are few, thicker, bright and the
//            fastest; mid is between. Inside a layer, one number (a star's depth) sets its speed, thickness and the
//            ends of its range together, so a faster star is also a thicker one
//   streak   each star is drawn as a streak: a bright head and a tail that fades out, like a short exposure. Its length
//            is its speed over 30 (a shutter of 1/30 s), clamped, times s: long and thin at lightspeed, and a point when
//            it is slow or still
//   height   every trip is at a height drawn uniformly across the bridge: no lanes, no gaps, no slant
//   trip     a star's head starts at the bridge's left edge (its tail still under the left block), crosses at its own
//            speed, and the star is gone when its tail is past the right edge. The same instant the next star of that
//            slot starts at the left edge, at a new height and brightness. So once the field is full the count never
//            changes. A slot's first star is the first trip that begins after tau = 0: the bridge starts empty and fills
//            from the left as the first stars race across
//   lock     the bridge fills with ink (an ease-out, 0 to 1) while the resting points brighten, bloom into soft glows
//            that run together, and then fade out, so the bridge becomes solid; the fill itself is the stage's (the
//            mark's mask), the points' light is here
//   halo     each block also has a soft glow of its own that swells and fades once (the pulse), and a softer one behind
//            the whole mark carries the light across it at the end: where each is cut from the mark and how far it
//            reaches are numbers here, and so is when it happens
//
// Nothing here is random at run time and nothing is remembered. A slot's place is a function of the time alone (its
// speed, its phase and the number of trips made), and every trip's height and brightness come from a hash of the
// slot and the trip, so the same seed and the same time give the same frame at any frame rate, in any order.

import { HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";

/** The mark's own box, from its viewBox. */
const [, , MARK_WIDTH, MARK_HEIGHT] = HYPHER_MARK_VIEWBOX.split(" ").map(Number);
export const MARK_BOX = { width: MARK_WIDTH, height: MARK_HEIGHT } as const;

/**
 * Where the mark's mask is painted: its box, and a unit more on every side. The mark itself is cut by the mask, so the
 * mask must reach past the mark's outline: a box that ended where the outline does would soften its edge twice.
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

// ── The story ──────────────────────────────────────────────────────────────────────────────────

/** Seconds from the start of play to each beat of the story. */
export const TIMES = {
  /** Apart ends: Claude Code's block pulses and the first stars come out from under it. */
  save: 0.5,
  /** The jump to lightspeed begins. */
  jump: 1.1,
  /** The jump's peak, past cruise; the field settles from here. */
  warp: 1.6,
  /** Back at cruise. */
  settled: 2.3,
  /** The field begins to slow. */
  arrive: 3.4,
  /** The bridge begins to fill. */
  lock: 4.4,
  /** The stars are at rest. */
  stopped: 4.6,
  /** The bridge is solid: Codex's block answers. */
  received: 5.0,
  /** The pulse is over and the mark is whole. Nothing moves until the loop lets the bridge go. */
  end: 6.2,
} as const;
/** The story's length, in seconds. */
export const DURATION = TIMES.end;
/** Then the loop: the whole mark holds for `hold`, its bridge lets go over `release`, and the story starts again from Apart. */
export const LOOP = { hold: 2.6, release: 0.7 } as const;
/** One turn of the loop, in seconds: the story, the hold and the release. */
export const CYCLE = DURATION + LOOP.hold + LOOP.release;

/** The seven phases, in the order they are told. Arrive and Lock overlap: the bridge fills as the last of the speed dies away. */
export const PHASES = [
  { name: "apart", from: 0, to: TIMES.save },
  { name: "save", from: TIMES.save, to: TIMES.jump },
  { name: "jump", from: TIMES.jump, to: TIMES.warp },
  { name: "warp", from: TIMES.warp, to: TIMES.arrive },
  { name: "arrive", from: TIMES.arrive, to: TIMES.stopped },
  { name: "lock", from: TIMES.lock, to: TIMES.received },
  { name: "received", from: TIMES.received, to: TIMES.end },
] as const;
export type PhaseName = (typeof PHASES)[number]["name"];

/** The phase the story is in at `time`: the last that has begun (so in the overlap it is Lock), and the last one after the end. */
export function phaseAt(time: number): PhaseName {
  const t = Number.isNaN(time) ? 0 : time;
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
 * Three ways to ease from 0 to 1, each with its integral (for the warp clock). All three start and finish with no speed
 * of their own, so a curve made of them is smooth where they meet: nothing in the story ever jumps.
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
  /** 6u^2 - 8u^3 + 3u^4: quick off the mark, then a long and ever softer finish: an ease-out, and no bounce. */
  out: { at: (u) => u * u * (6 - 8 * u + 3 * u * u), area: (u) => u * u * u * (2 - 2 * u + 0.6 * u * u) },
} satisfies Record<string, Ease>;

/** The speed factor s: 1 is cruise, today's look. */
export const SPEED = { trickle: 0.16, overshoot: 1.5, cruise: 1 } as const;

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
 * s(t) in pieces, each `a + (b - a) * ease(u)` over its window: before the first and after the last it is 0.
 *   save    from rest to a slow trickle, so the first stars come out as points
 *   jump    a hard ease-in to the peak, 1.5 times cruise: streaks stretch long
 *   settle  the overshoot relaxes to cruise
 *   cruise  today's look
 *   arrive  a long ease-out to a stop
 */
const SEGMENTS: readonly Segment[] = (() => {
  const pieces = [
    { from: TIMES.save, to: TIMES.jump, a: 0, b: SPEED.trickle, ease: EASE.smooth },
    { from: TIMES.jump, to: TIMES.warp, a: SPEED.trickle, b: SPEED.overshoot, ease: EASE.in },
    { from: TIMES.warp, to: TIMES.settled, a: SPEED.overshoot, b: SPEED.cruise, ease: EASE.out },
    { from: TIMES.settled, to: TIMES.arrive, a: SPEED.cruise, b: SPEED.cruise, ease: EASE.smooth },
    { from: TIMES.arrive, to: TIMES.stopped, a: SPEED.cruise, b: 0, ease: EASE.out },
  ];
  let tau = 0;
  return pieces.map((piece) => {
    const segment = { ...piece, tau };
    tau += (piece.to - piece.from) * (piece.a + (piece.b - piece.a) * piece.ease.area(1));
    return segment;
  });
})();
const FIRST = SEGMENTS[0];
const LAST = SEGMENTS[SEGMENTS.length - 1];

const segmentAt = (t: number) => SEGMENTS.find((segment) => t < segment.to)!;
const within = (segment: Segment, t: number) => (t - segment.from) / (segment.to - segment.from);

/** The speed factor s at `time`: 0 before the story moves and after it stops. */
export function speedAt(time: number): number {
  if (!(time > FIRST.from) || time >= LAST.to) return 0;
  const segment = segmentAt(time);
  return segment.a + (segment.b - segment.a) * segment.ease.at(within(segment, time));
}

/** The warp clock at the end: how far the field has run in all, in seconds of cruise. */
export const TAU_END = LAST.tau + (LAST.to - LAST.from) * (LAST.a + (LAST.b - LAST.a) * LAST.ease.area(1));

/** The warp clock tau(t): the integral of s from 0 to `time`, in closed form. It never decreases, and it stops where s does. */
export function warpClock(time: number): number {
  if (!(time > FIRST.from)) return 0;
  if (time >= LAST.to) return TAU_END;
  const segment = segmentAt(time);
  const u = within(segment, time);
  return segment.tau + (segment.to - segment.from) * (segment.a * u + (segment.b - segment.a) * segment.ease.area(u));
}

/** The lock: the bridge fills, and the points that are left on it brighten and are gone. */
export const LOCK = {
  from: TIMES.lock,
  to: TIMES.received,
  /** The resting points reach their full light in this window... */
  brighten: [TIMES.lock, 4.65],
  /** ...and fade out in this one, as the fill closes over them. */
  fade: [4.6, TIMES.received],
} as const;

/**
 * How much of the bridge is ink: 0 until the lock, then the stop's own ease-out to 1 (it starts softly), 1 through the
 * hold, and a smooth fade back to 0 as the loop lets go, so the next turn starts from Apart with nothing jumping.
 */
export function fillAt(time: number): number {
  return EASE.out.at(along(time, LOCK.from, LOCK.to)) * (1 - EASE.smooth.at(along(time, DURATION + LOOP.hold, CYCLE)));
}

/**
 * What the lock does to the stars: how far each star's brightness is lifted to full, how lit the soft bloom around its
 * point is (0 to 1), and the share of its light that is left.
 */
export function starLightAt(time: number): { brighten: number; bloom: number; opacity: number } {
  const brighten = EASE.smooth.at(along(time, LOCK.brighten[0], LOCK.brighten[1]));
  return { brighten, bloom: brighten, opacity: 1 - EASE.smooth.at(along(time, LOCK.fade[0], LOCK.fade[1])) };
}

/**
 * The pulses, one each, and nothing else glows. The sender's (left) swells while it saves and fades as the jump lets go;
 * the receiver's (right) is the arrival; and a softer one behind the whole mark, a beat behind it, carries the light across
 * the mark that is now whole. Each rises smoothly to its peak (an opacity) and fades smoothly back, and the last is over
 * as the story ends.
 */
export const PULSE = {
  from: { start: TIMES.save, rise: 0.6, fade: 1.2, peak: 0.45 },
  to: { start: TIMES.received, rise: 0.4, fade: 0.8, peak: 0.45 },
  whole: { start: TIMES.received + 0.15, rise: 0.55, fade: 0.5, peak: 0.2 },
} as const;
export type PulseName = keyof typeof PULSE;

/** A halo's opacity at `time`: 0, a smooth rise to its peak, a smooth fade back to 0, and 0 for good. */
export function pulseAt(side: PulseName, time: number): number {
  const pulse = PULSE[side];
  const peakAt = pulse.start + pulse.rise;
  return pulse.peak * EASE.smooth.at(along(time, pulse.start, peakAt)) * (1 - EASE.smooth.at(along(time, peakAt, peakAt + pulse.fade)));
}

// ── Light ──────────────────────────────────────────────────────────────────────────────────────

export type LayerName = "far" | "mid" | "near";

export interface LayerSpec {
  name: LayerName;
  /** How many stars of this layer there are in all: once the field is full, this many are alive. */
  count: number;
  /** Mark units a second at cruise. A star's depth picks its place in each range, so a faster star is a thicker one. */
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

/** The exposure: at cruise a streak is as long as the star travels in this many seconds. */
export const SHUTTER = 1 / 30;
/** The longest a streak gets at cruise, in mark units: it is stretched with the speed on top of this. */
export const STREAK = { max: 20 } as const;
export const streakLength = (speed: number) => clamp(speed * SHUTTER, 0, STREAK.max);
/** What a star is when it is still: a point this long, in mark units. A slow star is a streak and a point at once, and as it slows the streak is less and the point more. */
export const POINT = 1.2;
/** A point is as thick as this share of its length, if the star's own thickness is less. */
export const POINT_THICKNESS = 0.8;
/** Below this speed factor a star begins to be a point: the point is in full at rest. */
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
/** The bloom the lock lights around each point, as the points dissolve into the bridge: its width in mark units, and its strongest share of the star's brightness. */
export const BLOOM = { size: 5, alpha: 0.5 } as const;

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
  /** The whole mark, for the glow that carries the light across it once it is whole. */
  whole: { x: PAINT.x, y: PAINT.y, width: PAINT.width, height: PAINT.height },
} as const;

/** One star at one moment. `x` is the head, `tail` is `length` behind it. */
export interface Star {
  /** The slot this star belongs to, and which trip of it this is: a new `trip` is a new star. */
  id: number;
  trip: number;
  layer: LayerName;
  /** Whether this star has been emitted: its trip began after the warp clock left 0. Until then the slot is empty. */
  live: boolean;
  x: number;
  tail: number;
  /** The streak's middle line. */
  y: number;
  /** The streak's length now: at cruise what its speed says, longer in the jump, shorter as it slows, and 0 at rest. */
  length: number;
  /** The length of the solid point at the head: 0 at cruise and above, growing as the star slows, and the full POINT at rest. */
  point: number;
  /** How lit the soft bloom around the star is, 0 to 1: nothing until the lock. */
  bloom: number;
  width: number;
  alpha: number;
  /** Its speed at cruise, in mark units a second. How fast it is moving now is this times s. */
  speed: number;
  glow: boolean;
}

interface Slot {
  id: number;
  layer: LayerSpec;
  speed: number;
  width: number;
  /** The streak's length at cruise. */
  length: number;
  /** Warp seconds for one trip: the head from the left edge until the tail is past the right one. */
  period: number;
  /** Where in its trip the slot stands when the warp clock is 0, in warp seconds. */
  phase: number;
}

export interface StarField {
  readonly seed: number;
  /**
   * The field on its own, with no story: the stars when the warp clock reads `tau` (seconds of cruise) and the speed
   * is `speed` times cruise. One for each slot; the slots whose first trip has not begun are not `live`.
   */
  warp(tau: number, speed?: number): Star[];
  /** The stars at `time` seconds into the story, one for each slot. It depends on nothing but the seed and the time. */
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

  function warp(tau: number, speed = 1): Star[] {
    const run = Number.isFinite(tau) ? Math.max(0, tau) : 0;
    const factor = Number.isFinite(speed) ? Math.max(0, speed) : 0;
    const point = POINT * (1 - EASE.smooth.at(clamp(factor / REST_SPEED, 0, 1)));
    return slots.map((slot) => {
      const age = run + slot.phase;
      const trip = Math.floor(age / slot.period);
      // The first trip, the one already under way at tau = 0, is nobody's: a slot starts with its next one.
      const live = trip >= 1;
      const x = live ? EDGE.left + slot.speed * (age - trip * slot.period) : EDGE.left;
      const half = slot.width / 2;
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
        bloom: 0,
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
      const t = Number.isNaN(time) ? 0 : clamp(time, 0, DURATION);
      const stars = warp(warpClock(t), speedAt(t));
      const { brighten, bloom, opacity } = starLightAt(t);
      if (brighten > 0 || opacity < 1) {
        for (const star of stars) {
          star.alpha = mix([star.alpha, 1], brighten) * opacity;
          star.bloom = bloom;
        }
      }
      return stars;
    },
  };
}

/** How far back from its head a star is drawn: its streak, or its point if that is longer. */
export const reach = (star: Star) => Math.max(star.length, star.point);
/** How thick a star's point is: the star's own thickness, or a share of the point's length if that is more. */
export const pointThickness = (star: Star) => Math.max(star.width, star.point * POINT_THICKNESS);

/** A star with something to show: it has been emitted, its head is out from under the left block and what it draws is not yet past the right. */
export const isShown = (star: Star) => star.live && star.x > EDGE.left && star.x - reach(star) < EDGE.right;
