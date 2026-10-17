// The hero "Warp" as a simulation. Pure, so the picture can be tested; the canvas (warpCanvas.ts) only paints what
// this file says, and the still frame (WarpStill.tsx) paints the same thing at time 0.
//
// The Hypher mark is cut into parts: a block on the left (Claude Code's field), a block on the right (Codex's), and
// between them a dark bridge that is a channel of warp light. Context leaves the left field, jumps through the bridge
// and lands in the right one. The mark's outline is the supplied mark, exactly (hypherMarkPath.ts); only what is
// inside it is drawn here. Everything is in the mark's own units (its viewBox, 397 by 84).
//
//   ambient   three depth layers of calm light fly through the bridge all the time: far ones are thin, dim and slow,
//             near ones thicker, brighter and faster, so the channel is never empty
//   streak    a streak is born as a point at the left mouth, accelerates, stretches into a long streak mid-bridge
//             (its length is proportional to its speed: that is the warp), then slows and shrinks back to a point at
//             the right mouth. It follows a gentle lens, wider in the middle than at the mouths, so it seems to bend
//   carried   a speck in the left field drifts to the left mouth and jumps: it becomes a bright streak (with a faint
//             flash), exits the right mouth and lands in the right field as a sharp dark speck. The speck pulses once
//             (a soft ring), holds for a few seconds and fades, so specks never pile up
//   ember     about every 8 to 10 seconds one carried streak is ember: the decision that changed. It lands as an ember
//             speck. There is only one ember at a time (its whole life is shorter than the gap between two)
//   drift     each photo drifts on a slow closed loop (a pan and a breath of scale), so it never bounces
//
// Nothing here is random at run time. Every source of chance (a layer, the carried specks) draws from its own seeded
// stream, and every event is stamped with its own time rather than the time of the frame that found it, so the same
// seed gives the same picture whatever the frame rate. Positions are functions of an item's age, not integrated, so
// the state is exact at any time and a long run neither drifts nor piles up.

import { HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";

/** The mark's own box, from its viewBox. */
const [, , MARK_WIDTH, MARK_HEIGHT] = HYPHER_MARK_VIEWBOX.split(" ").map(Number);
export const MARK_BOX = { width: MARK_WIDTH, height: MARK_HEIGHT } as const;

/** The inside of the bridge, where the mark is open and the light runs. Its four fillets belong to the mark. */
export const BRIDGE = { x: 122, y: 24, width: 125, height: 40 } as const;
/** Where the bridge meets the left block and the right block. */
export const MOUTH = { left: BRIDGE.x, right: BRIDGE.x + BRIDGE.width } as const;
/** The bridge's middle line, which every streak bows around. */
export const AXIS = BRIDGE.y + BRIDGE.height / 2;

/** The bridge's tunnel, from its edges to its middle: deep ink with a hint of night blue. */
export const PALETTE = {
  tunnelEdge: "#0b1018",
  tunnelMiddle: "#141a24",
  halo: "#9abde1",
  ember: "#d46a3e",
  /** A speck of ink, and the soft ring it gives when it lands (a darker blue than the smoke). */
  ink: "#0b1018",
  ring: "#1b2f55",
} as const;

/** What the colours are made of, as channels, for the gradients. */
export const RGB = {
  white: [255, 255, 255],
  halo: [154, 189, 225],
  ember: [212, 106, 62],
  /** An ember streak's core is white with a warm cast. */
  emberCore: [255, 236, 222],
  ink: [11, 16, 24],
} as const;

export const WARP_SEED = 20261017;

// ── Light ──────────────────────────────────────────────────────────────────────────────────────

export type Tone = "ink" | "ember";
export type LayerName = "far" | "mid" | "near";

export interface LayerSpec {
  name: LayerName;
  /** The core's width, in mark units (the canvas never draws it thinner than `minPx` on screen). */
  width: number;
  minPx: number;
  /** How bright, 0 to 1. */
  alpha: number;
  /** The longest the streak gets, mid-bridge, in mark units. */
  maxLength: number;
  /** Seconds to cross the bridge. */
  duration: number;
  /** Seconds between births, on average. */
  interval: number;
  /** How far from the middle line it may run, as a share of the lens's half height. */
  spread: number;
}

/** Far, mid, near: thin, dim and slow to thick, bright and fast. */
export const LAYERS: readonly LayerSpec[] = [
  { name: "far", width: 0.42, minPx: 0.8, alpha: 0.46, maxLength: 22, duration: 3.2, interval: 0.55, spread: 0.6 },
  { name: "mid", width: 0.8, minPx: 1.1, alpha: 0.72, maxLength: 50, duration: 2.2, interval: 0.88, spread: 0.85 },
  { name: "near", width: 1.3, minPx: 1.5, alpha: 1, maxLength: 88, duration: 1.6, interval: 1.1, spread: 1 },
];

/** A carried streak: the brightest and the longest, flying a little slower than the nearest ambient one. */
export const CARRIED_SPEC: LayerSpec = {
  name: "near",
  width: 1.55,
  minPx: 1.8,
  alpha: 1,
  maxLength: 100,
  duration: 1.9,
  interval: 0,
  spread: 0.75,
};

/** The lens: the half height of the bundle at a mouth, and at the middle of the bridge. */
export const LENS = { mouth: 7, belly: 13.5 } as const;

/**
 * What a streak is made of, widest and faintest first: wide, low-alpha passes that add up to a soft glow (a single wide
 * one would have a hard edge), each a multiple of the core's width, and then the core itself, white. The halo passes
 * are the layer's pale cerulean (warm for the ember), and every one is dimmed by the streak's own brightness.
 */
export const GLOW_PASSES = [
  { scale: 9, alpha: 0.032 },
  { scale: 6, alpha: 0.05 },
  { scale: 3.8, alpha: 0.085 },
  { scale: 2.2, alpha: 0.17 },
] as const;

/**
 * The tunnel's own light, faint: a glow along its middle line (its reach along the bridge, across it, how strong),
 * and the light at each mouth, where the bridge opens into a field (how strong at the left and at the right, and how
 * far in it reaches, in mark units).
 */
export const TUNNEL = {
  axis: { reachX: 72, reachY: 15, alpha: 0.065 },
  mouth: { left: 0.09, right: 0.05, reach: 22 },
} as const;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};
const easeOut = (t: number) => 1 - (1 - clamp01(t)) ** 3;

/** A streak's place along the bridge, 0 to 1, at progress `u`: slow out of the left mouth, fastest in the middle. */
export const warpEase = smooth;

/** How fast that is, against a steady crossing: 0 at both mouths, 1.5 in the middle. */
export function warpSlope(u: number): number {
  const c = clamp01(u);
  return 6 * c * (1 - c);
}

const PEAK_SLOPE = 1.5;

/** Mark units a second. */
export function streakSpeed(duration: number, u: number): number {
  return (BRIDGE.width * warpSlope(u)) / duration;
}

/**
 * The streak's length: proportional to its speed. It is a point where it stands still (at both mouths) and
 * `spec.maxLength` at the peak, so the nearer, faster layers are the longer ones.
 */
export function streakLength(spec: LayerSpec, duration: number, u: number): number {
  const peak = (BRIDGE.width * PEAK_SLOPE) / duration;
  return (spec.maxLength * streakSpeed(duration, u)) / peak;
}

/** How far the head leads the centre of the streak, as a share of its length: over half at first, none at the end. */
export function headLead(u: number): number {
  return 0.55 * (1 - smooth((u - 0.35) / 0.65));
}

/** The lens's half height at an x in the bridge: narrow at the mouths, widest in the middle. */
export function lensHeight(x: number): number {
  const s = clamp01((x - MOUTH.left) / BRIDGE.width);
  return lerp(LENS.mouth, LENS.belly, Math.sin(Math.PI * s));
}

/** The y of a path at `x`: `offset` (-1 to 1) is where it sits in the bundle, so offset 0 is dead straight. */
export function lensY(x: number, offset: number): number {
  return AXIS + offset * lensHeight(x);
}

export interface Point {
  x: number;
  y: number;
}

export interface Streak {
  /** Unique: ambient ones count up per layer, carried ones from their own range. */
  id: number;
  /** Index into LAYERS. */
  layer: number;
  offset: number;
  born: number;
  duration: number;
  carried: boolean;
  tone: Tone;
}

export interface StreakFrame {
  id: number;
  layer: LayerName;
  tone: Tone;
  carried: boolean;
  /** 0 at the left mouth, 1 at the right. */
  progress: number;
  /** Mark units a second. */
  speed: number;
  length: number;
  head: Point;
  tail: Point;
  /** The control point of the quadratic that runs tail to head along the lens. */
  control: Point;
  width: number;
  minPx: number;
  /** Brightness, 0 to 1: dim at the mouths, brightest at speed. */
  intensity: number;
}

const specOf = (streak: Streak): LayerSpec => (streak.carried ? CARRIED_SPEC : LAYERS[streak.layer]);

/** Where a streak is at time `t`, or null before it is born and after it has landed. */
export function streakFrame(streak: Streak, t: number): StreakFrame | null {
  const u = (t - streak.born) / streak.duration;
  if (u < 0 || u >= 1) return null;
  const spec = specOf(streak);
  const speed = streakSpeed(streak.duration, u);
  const length = streakLength(spec, streak.duration, u);
  const centre = MOUTH.left + BRIDGE.width * warpEase(u);
  // The head leads the centre of the streak, so it is the sharp end that flies in; towards the right mouth it gives
  // way, until at the mouth the head is the centre, so the streak shrinks into the mouth with its head in view.
  const hx = centre + headLead(u) * length;
  const tx = hx - length;
  const mx = (hx + tx) / 2;
  const head = { x: hx, y: lensY(hx, streak.offset) };
  const tail = { x: tx, y: lensY(tx, streak.offset) };
  // A control point that makes the curve pass through the lens at its own middle.
  const control = { x: mx, y: 2 * lensY(mx, streak.offset) - (head.y + tail.y) / 2 };
  // It fades in and out over the first and last twentieth, so a point does not pop at a mouth.
  const edge = smooth(u / 0.05) * smooth((1 - u) / 0.05);
  const burst = speed / ((BRIDGE.width * PEAK_SLOPE) / streak.duration);
  return {
    id: streak.id,
    layer: spec.name,
    tone: streak.tone,
    carried: streak.carried,
    progress: u,
    speed,
    length,
    head,
    tail,
    control,
    width: spec.width,
    minPx: spec.minPx,
    intensity: spec.alpha * (0.3 + 0.7 * burst) * edge,
  };
}

// ── Specks ─────────────────────────────────────────────────────────────────────────────────────

/** Seconds, for everything a carried speck does. */
export const TIMING = {
  /** A speck fades in over this long when it first shows in the left field. */
  fadeIn: 1,
  /** From showing to jumping: how long it drifts towards the mouth. */
  drift: [7.4, 8.6],
  /** The gap between one jump and the next. */
  gap: [3, 3.8],
  /** No two jumps are closer than this, so an ember can be on time without crowding the one before. */
  minGap: 2.4,
  /** From the right mouth to the speck's resting place. */
  settle: 0.8,
  /** The soft ring a landed speck gives once. */
  ring: 1.5,
  /** How long a landed speck holds, and then takes to fade out. */
  hold: 4.2,
  fadeOut: 1.5,
  holdEmber: 3,
  fadeOutEmber: 1.2,
  /** The faint flash at a mouth. */
  flash: 0.6,
  /** The time between two embers. */
  emberEvery: [8, 10],
} as const;

/** Where a landed speck rests, how far past the right mouth. */
const LANDING_X: readonly [number, number] = [MOUTH.right + 9, MOUTH.right + 52];
/** A speck stops this far short of the left mouth: it is the streak that crosses it. */
const MOUTH_INSET = 2;
/** The soft ring's reach, in mark units, and how strong it starts. */
const RING = { radius: 7, alpha: 0.34 } as const;
const FLASH = { radius: 10, alpha: 0.5 } as const;

export interface Carried {
  id: number;
  tone: Tone;
  /** It shows in the left field at `spawn`, jumps at `jump`, leaves the right mouth at `land` and rests at `rest`. */
  spawn: number;
  jump: number;
  land: number;
  rest: number;
  /** When it starts to fade, and when it is gone. */
  fadeAt: number;
  end: number;
  from: Point;
  /** Where it leaves the left mouth, where it exits the right one, and where its speck comes to rest. */
  mouth: Point;
  exit: Point;
  to: Point;
  streak: Streak;
}

export interface SpeckFrame {
  id: number;
  side: "left" | "right";
  tone: Tone;
  x: number;
  y: number;
  alpha: number;
  /** The ring a landed speck gives once: how far it has spread, and how strong it still is. */
  ring: { radius: number; alpha: number } | null;
}

export interface FlashFrame {
  id: number;
  tone: Tone;
  x: number;
  y: number;
  radius: number;
  alpha: number;
}

function carriedFrames(c: Carried, t: number, specks: SpeckFrame[], flashes: FlashFrame[]): void {
  if (t >= c.spawn && t < c.jump) {
    // Drifting towards the mouth: slowly out of where it was, and slowly into the mouth, where it jumps.
    const u = warpEase((t - c.spawn) / (c.jump - c.spawn));
    const arriving = 1 - smooth((t - (c.jump - 0.25)) / 0.25);
    specks.push({
      id: c.id,
      side: "left",
      tone: "ink",
      x: lerp(c.from.x, c.mouth.x - MOUTH_INSET, u),
      y: lerp(c.from.y, c.mouth.y, u),
      alpha: smooth((t - c.spawn) / TIMING.fadeIn) * arriving,
      ring: null,
    });
  } else if (t >= c.land && t < c.end) {
    const age = t - c.land;
    const slide = easeOut(age / TIMING.settle);
    const fade = c.tone === "ember" ? TIMING.fadeOutEmber : TIMING.fadeOut;
    let ring: SpeckFrame["ring"] = null;
    if (t >= c.rest && t < c.rest + TIMING.ring) {
      const p = (t - c.rest) / TIMING.ring;
      ring = { radius: RING.radius * easeOut(p), alpha: RING.alpha * (1 - p) ** 1.5 };
    }
    specks.push({
      id: c.id,
      side: "right",
      tone: c.tone,
      x: lerp(MOUTH.right, c.to.x, slide),
      y: lerp(c.exit.y, c.to.y, slide),
      alpha: smooth(age / 0.15) * (1 - smooth((t - c.fadeAt) / fade)),
      ring,
    });
  }
  const sinceJump = t - c.jump;
  if (sinceJump >= 0 && sinceJump < TIMING.flash) {
    const p = sinceJump / TIMING.flash;
    flashes.push({
      id: c.id,
      tone: c.tone,
      x: MOUTH.left,
      y: c.mouth.y,
      radius: lerp(4, FLASH.radius, easeOut(p)),
      alpha: FLASH.alpha * (1 - p) ** 2,
    });
  }
  const sinceLand = t - c.land;
  if (sinceLand >= 0 && sinceLand < TIMING.flash) {
    const p = sinceLand / TIMING.flash;
    flashes.push({
      id: c.id,
      tone: c.tone,
      x: MOUTH.right,
      y: c.exit.y,
      radius: lerp(3, FLASH.radius * 0.7, easeOut(p)),
      alpha: FLASH.alpha * 0.6 * (1 - p) ** 2,
    });
  }
}

// ── Photos ─────────────────────────────────────────────────────────────────────────────────────

export type Side = "left" | "right";

export interface PhotoSpec {
  /** Public paths: the full photo, and the small one for a small stage. */
  src: string;
  small: string;
  /** The block's centre, in mark units: the photo's focus sits there. */
  centre: Point;
  /** Which point of the photo (0 to 1 each way) sits at that centre. */
  focus: Point;
  /** The square photo's side, in mark units. It is much larger than the block, so there is room to drift. */
  size: number;
  /** Seconds for one loop of the drift, where it starts on the loop (radians), the pan in mark units, the breath of scale. */
  period: number;
  phase: number;
  pan: number;
  zoom: number;
}

export const PHOTOS: Record<Side, PhotoSpec> = {
  left: {
    src: "/marketing/visuals/field-left.webp",
    small: "/marketing/visuals/field-left-640.webp",
    centre: { x: 61, y: 42 },
    focus: { x: 0.36, y: 0.52 },
    size: 215,
    period: 38,
    phase: 0.6,
    pan: 9,
    zoom: 0.03,
  },
  right: {
    src: "/marketing/visuals/field-right.webp",
    small: "/marketing/visuals/field-right-640.webp",
    centre: { x: 322, y: 42 },
    focus: { x: 0.5, y: 0.42 },
    size: 215,
    period: 34,
    phase: 2.4,
    pan: 9,
    zoom: 0.03,
  },
};

export interface PhotoRect {
  x: number;
  y: number;
  size: number;
}

/**
 * Where a photo is drawn at time `t`, in mark units. The drift is a closed loop (a circle for the pan, and a breath of
 * scale that comes back to where it began), so it is smooth, never bounces, and repeats exactly every `period`.
 */
export function photoRect(side: Side, t: number): PhotoRect {
  const photo = PHOTOS[side];
  const angle = (2 * Math.PI * t) / photo.period + photo.phase;
  const size = photo.size * (1 + photo.zoom * Math.sin(angle + 1));
  return {
    x: photo.centre.x - photo.focus.x * size + photo.pan * Math.cos(angle),
    y: photo.centre.y - photo.focus.y * size + photo.pan * 0.6 * Math.sin(angle),
    size,
  };
}

// ── The field ──────────────────────────────────────────────────────────────────────────────────

/** mulberry32: a small seeded generator. */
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

/**
 * The jumps already planned when the picture starts, so it opens full: two landed specks (one still fading), the ember
 * halfway across the bridge, and two specks in the left field on their way. Seconds, before and after time 0.
 */
const OPENING_JUMPS: readonly { jump: number; ember?: boolean }[] = [
  { jump: -7.7 },
  { jump: -4.4 },
  { jump: -1.1, ember: true },
  { jump: 2.3 },
  { jump: 5.6 },
];

export interface Frame {
  time: number;
  streaks: StreakFrame[];
  specks: SpeckFrame[];
  flashes: FlashFrame[];
}

export interface WarpField {
  /** Seconds of simulated time. */
  readonly time: number;
  /** Moves the clock on, and plans what the new time needs. */
  step(dt: number): void;
  /** Every streak that is born and has not landed yet, or is about to be: ambient and carried. */
  readonly streaks: readonly Streak[];
  readonly carried: readonly Carried[];
  /** Everything to draw now. */
  frame(): Frame;
}

export function createWarpField(seed: number = WARP_SEED): WarpField {
  // One stream of chance for every source, so what one source draws never depends on when another was asked.
  const layerRand = LAYERS.map((_, index) => seeded(seed + 101 * (index + 1)));
  const carriedRand = seeded(seed + 7919);
  const range = (rand: () => number, [min, max]: readonly [number, number]) => min + (max - min) * rand();

  let time = 0;
  let streaks: Streak[] = [];
  let carried: Carried[] = [];

  // Ambient light: each layer was already flying one crossing ago, so the channel is full at time 0.
  const counters = LAYERS.map(() => 0);
  const nextBorn = LAYERS.map((layer) => -layer.duration);

  // Carried specks. A jump is planned a whole drift ahead of itself, which is when its speck shows.
  let carriedCount = 0;
  let lastJump = Number.NaN;
  let nextEmber = Number.NaN;
  const opening = [...OPENING_JUMPS];

  function plan(): Carried {
    let jump: number;
    let ember = false;
    if (opening.length > 0) {
      const next = opening.shift()!;
      jump = next.jump;
      ember = next.ember === true;
    } else {
      jump = lastJump + range(carriedRand, TIMING.gap);
      if (nextEmber < jump + TIMING.minGap) {
        // The ember is due before another jump could follow this one: it takes this jump's place, on time (a pause a
        // little longer than usual, at most). It is never earlier than a calm gap after the last jump.
        jump = Math.max(nextEmber, lastJump + TIMING.minGap);
        ember = true;
      }
    }
    lastJump = jump;
    if (ember) nextEmber = jump + range(carriedRand, TIMING.emberEvery);

    const id = ++carriedCount;
    const toneNow: Tone = ember ? "ember" : "ink";
    const drift = range(carriedRand, TIMING.drift);
    const offset = (carriedRand() * 2 - 1) * CARRIED_SPEC.spread;
    const mouth = { x: MOUTH.left, y: lensY(MOUTH.left, offset) };
    const exit = { x: MOUTH.right, y: lensY(MOUTH.right, offset) };
    // Where it shows in the left field: in the upper half or the lower, by turns, so two never drift side by side.
    const from = { x: 14 + carriedRand() * 78, y: (id % 2 === 0 ? 8 : 48) + carriedRand() * 28 };
    const to = {
      x: range(carriedRand, LANDING_X),
      y: Math.min(60, Math.max(12, exit.y + (carriedRand() - 0.5) * 16)),
    };
    const land = jump + CARRIED_SPEC.duration;
    const rest = land + TIMING.settle;
    const hold = ember ? TIMING.holdEmber : TIMING.hold;
    const fadeOut = ember ? TIMING.fadeOutEmber : TIMING.fadeOut;
    return {
      id,
      tone: toneNow,
      spawn: jump - drift,
      jump,
      land,
      rest,
      fadeAt: rest + hold,
      end: rest + hold + fadeOut,
      from,
      mouth,
      exit,
      to,
      streak: { id: 4_000_000 + id, layer: 2, offset, born: jump, duration: CARRIED_SPEC.duration, carried: true, tone: toneNow },
    };
  }

  let pending = plan();

  function advance() {
    LAYERS.forEach((layer, index) => {
      const rand = layerRand[index];
      while (nextBorn[index] <= time) {
        streaks.push({
          id: (index + 1) * 1_000_000 + ++counters[index],
          layer: index,
          offset: (rand() * 2 - 1) * layer.spread,
          born: nextBorn[index],
          duration: layer.duration,
          carried: false,
          tone: "ink",
        });
        nextBorn[index] += layer.interval * (0.65 + 0.7 * rand());
      }
    });
    while (pending.spawn <= time) {
      carried.push(pending);
      streaks.push(pending.streak);
      pending = plan();
    }
    // What has run its course goes: nothing accumulates.
    streaks = streaks.filter((streak) => streak.born + streak.duration > time);
    carried = carried.filter((c) => c.end > time);
  }

  advance();

  return {
    get time() {
      return time;
    },
    step(dt: number) {
      if (!Number.isFinite(dt) || dt <= 0) return;
      time += dt;
      advance();
    },
    get streaks() {
      return streaks;
    },
    get carried() {
      return carried;
    },
    frame() {
      const frames: StreakFrame[] = [];
      for (const streak of streaks) {
        const frame = streakFrame(streak, time);
        if (frame) frames.push(frame);
      }
      const specks: SpeckFrame[] = [];
      const flashes: FlashFrame[] = [];
      for (const c of carried) carriedFrames(c, time, specks, flashes);
      return { time, streaks: frames, specks, flashes };
    },
  };
}

/** The frame the stage stands at with no script, or with reduced motion: the field at time 0. */
export function stillFrame(seed: number = WARP_SEED): Frame {
  return createWarpField(seed).frame();
}
