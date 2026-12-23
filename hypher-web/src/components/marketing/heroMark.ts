// The Hypher mark in the hero, as numbers. Pure, so it can be tested: the shader (longExposureShader.ts) paints what this file
// says and the renderer uploads it.
//
// Three things live here: the mark's shape, read off the supplied path; the camera, which opens close on it and draws back; and the
// story, which is what the light does and when. How the water runs is in heroFlow.ts.

import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";

const [, , WIDTH, HEIGHT] = HYPHER_MARK_VIEWBOX.split(" ").map(Number);
export const MARK_BOX = { width: WIDTH, height: HEIGHT } as const;

/** The bridge's two ends, read off the path: `…H133.02C… 137.02 8.0598V21.608…` and `…C276.367 25.608 278.158 23.8171 278.158 21.608V4…`. */
export const BRIDGE = { left: 137.02, right: 278.158, top: 25.608, bottom: 73.3887 } as const;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

// ── The shape ──────────────────────────────────────────────────────────────────────────────────

/** The mark's outline as straight edges, `[x0, y0, x1, y1]` each, and `bends` of them to a curve. The path uses absolute M, H, V, L, C and Z only. */
export function markEdges(d: string = HYPHER_MARK_PATH, bends = 4): number[][] {
  const edges: number[][] = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  const lineTo = (nx: number, ny: number) => {
    if (nx !== x || ny !== y) edges.push([x, y, nx, ny]);
    x = nx;
    y = ny;
  };
  for (const [, command, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    if (command === "M") {
      [x, y] = n;
      [startX, startY] = n;
    } else if (command === "H") lineTo(n[0], y);
    else if (command === "V") lineTo(x, n[0]);
    else if (command === "L") lineTo(n[0], n[1]);
    else if (command === "Z") lineTo(startX, startY);
    else if (command === "C") {
      const [x0, y0] = [x, y];
      for (let i = 1; i <= bends; i++) {
        const t = i / bends;
        const s = 1 - t;
        const at = (p0: number, p1: number, p2: number, p3: number) =>
          s * s * s * p0 + 3 * s * s * t * p1 + 3 * s * t * t * p2 + t * t * t * p3;
        lineTo(at(x0, n[0], n[2], n[4]), at(y0, n[1], n[3], n[5]));
      }
    } else throw new Error(`markEdges: the path uses ${command}, which this does not read`);
  }
  return edges;
}

/** Signed distance from a point to the outline, in mark units: negative inside. */
export function distanceTo(edges: readonly number[][], px: number, py: number): number {
  let nearest = Infinity;
  let inside = false;
  for (const [x0, y0, x1, y1] of edges) {
    const ex = x1 - x0;
    const ey = y1 - y0;
    const t = clamp01(((px - x0) * ex + (py - y0) * ey) / (ex * ex + ey * ey));
    const dx = px - x0 - ex * t;
    const dy = py - y0 - ey * t;
    nearest = Math.min(nearest, dx * dx + dy * dy);
    if (y0 > py !== y1 > py && px < x0 + ((py - y0) / ey) * ex) inside = !inside;
  }
  return (inside ? -1 : 1) * Math.sqrt(nearest);
}

/**
 * The path's own edges and corner radii, in its units, y down. The shader draws the outline from these (markGlsl in
 * longExposureShader.ts), so it is exact however close the camera is.
 */
export const OUTLINE = {
  first: { top: 4.0598, right: BRIDGE.left, bottom: 94, radius: 4, footRadius: 2 },
  bridge: { top: BRIDGE.top, bottom: BRIDGE.bottom, radius: 4 },
  second: { left: BRIDGE.right, top: 0, bottom: 90.565, radius: 4 },
  /** The slanted end: the line it lies on, and the arcs it is rounded into, above it and below it at the tip. */
  slant: { from: [416.695, 5.3203], to: [445.102, 85.2249], shoulder: { at: [409.158, 8], radius: 8 }, tip: { at: [441.333, 86.565], radius: 4 } },
  /** The slope under the bridge's far end, and the arcs that ease it in and out. */
  ramp: { from: [279.817, 75.2719], to: [304.952, 88.6815], start: [272.285, 89.3887], end: [312.483, 74.565], radius: 16 },
} as const;

/** How a number is written into 16 bits: `low` is all zeros and `low + span` is all ones. */
export interface Code {
  readonly low: number;
  readonly span: number;
}

/**
 * Numbers as RGBA bytes, two to a texel: `first` in R and G, `second` in B and A, high byte first. 8 bits would leave steps, and float
 * textures are not everywhere. Recombining is linear, so the texture can still be filtered.
 */
export function packPairs(first: ArrayLike<number>, second: ArrayLike<number>, codeA: Code, codeB: Code): Uint8Array {
  const data = new Uint8Array(first.length * 4);
  const put = (at: number, value: number, code: Code) => {
    const n = Math.round(clamp01((value - code.low) / code.span) * 65535);
    data[at] = n >> 8;
    data[at + 1] = n & 255;
  };
  for (let i = 0; i < first.length; i++) {
    put(i * 4, first[i], codeA);
    put(i * 4 + 2, second[i], codeB);
  }
  return data;
}

// ── The camera ─────────────────────────────────────────────────────────────────────────────────

/** Where the mark rests: its top-left corner and its width over its own units, in CSS px inside the card. */
export interface MarkPlace {
  x: number;
  y: number;
  scale: number;
}

/**
 * The opening is one move. It starts close on the corner where the first block drops to the bridge, with the water already bent round
 * it, and draws straight back until the mark stands in its place in the page.
 */
export const CAMERA = {
  /** What it opens on, in mark units, and where in the card it puts it, as a share of its width and height. */
  corner: [BRIDGE.left, BRIDGE.top],
  at: [0.36, 0.33],
  /** How many times nearer than at rest it starts: on a card this wide (CSS px), this much. In between, in between. */
  near: { phone: [390, 2.6], desktop: [1440, 1.9] },
  /** Seconds. It is fastest at about twice `pace`, seems to have landed at about seven times it, and is still from `still` on. */
  pace: 0.17,
  still: 2,
} as const;

export interface View {
  /** How many times bigger than at rest everything is. */
  zoom: number;
  /** The point of the card that stays where it is while the rest draws in around it, CSS px. */
  x: number;
  y: number;
}

/** How much of the move is done, 0 to 1. The running total of t²e⁻ᵗ: it gathers, goes, and spends most of its time slowing down. */
function landed(time: number): number {
  const total = (t: number) => 1 - Math.exp(-t) * (1 + t + (t * t) / 2);
  return time >= CAMERA.still ? 1 : total(Math.max(0, time) / CAMERA.pace) / total(CAMERA.still / CAMERA.pace);
}

/** The camera at `time`, for a mark that rests at `mark` in a card of this size. */
export function viewAt(time: number, mark: MarkPlace, width: number, height: number): View {
  const { corner, at, near } = CAMERA;
  const wide = clamp01((width - near.phone[0]) / (near.desktop[0] - near.phone[0]));
  const start = near.phone[1] + (near.desktop[1] - near.phone[1]) * wide;
  // The one point that has the corner at `at` when everything is `start` times bigger. Kept on the card, so the view never leaves it.
  const still = (origin: number, unit: number, share: number, size: number) =>
    Math.min(size, Math.max(0, ((origin + unit * mark.scale) * start - share * size) / (start - 1)));
  return {
    // Even in the logarithm, as a zoom is seen, or the end of it would crawl.
    zoom: start ** (1 - landed(time)),
    x: still(mark.x, corner[0], at[0], width),
    y: still(mark.y, corner[1], at[1], height),
  };
}

// ── The room ───────────────────────────────────────────────────────────────────────────────────

/**
 * The mark is an opening in the wall of a dark room with a wet floor. In mark units. After the light rooms in the owner's shader
 * editor, Wavr: what makes them deep is a thick wall, light that falls on the room, a floor that mirrors it, and an eye that moves.
 */
export const ROOM = {
  /** Where the wall meets the floor: the mark stands on it. */
  floor: 92,
  /** How thick the wall is, as a share of how far away the visitor stands. */
  depth: 0.07,
  /** The part of the room the mark's light is worked out for. */
  light: { x: -161, y: -145, width: 768, height: 384 },
  /** Where the visitor stands, and how far they sway from there, and how fast (radians a second). */
  eye: { at: [223, 14], sway: [120, 16], pace: [0.31, 0.23] },
  /** How far a pointer at the edge of the card moves them. */
  reach: [260, 70],
} as const;

/** Where the visitor stands at `time`, with the pointer at `lean` (each way -1 to 1, 0 for none). Never still, and never sudden. */
export function eyeAt(time: number, lean: readonly [number, number] = [0, 0]): [number, number] {
  const { at, sway, pace } = ROOM.eye;
  const of = (i: 0 | 1) => at[i] + sway[i] * Math.sin(time * pace[i]) * (1 - 0.7 * Math.abs(lean[i])) + ROOM.reach[i] * lean[i];
  return [of(0), of(1)];
}

// ── The story ──────────────────────────────────────────────────────────────────────────────────
//
// One photograph, exposed in front of you. At the first visible frame the water has already found the first block and is running on past
// it. It draws the second block's outline while that is still black, then the light inside comes through the bridge and fills it. From
// then on the mark is lit, always. On a calm loop one warm body of light is where the work is. It gathers in the first block, where one
// agent builds; crosses to the second, where another finds the problems; goes back for the fix; crosses again to be checked; and comes
// to rest in the bridge between them, where the visitor decides, and cools to silver.

/** Seconds from the first visible frame. Places along the way are in mark units, and in travel time inside the mark (heroFlow.ts). */
export const OPENING = {
  /** Where the river's first thread has got to at the first visible frame, how fast they all run, and how long after it the last starts. */
  river: { reached: 350, rush: 430, late: 0.42 },
  /** The same for the light inside the mark, which runs faster once it is through the bridge and into the second block. */
  light: { reached: 150, rush: 75, beyond: 320, late: 0.5 },
  /** The picture is dark behind the copy by this long after the copy began to come up. */
  hush: 0.4,
  /** How long a point takes to come up to its full exposure once light has reached it. */
  build: 0.55,
  /** The exposure is over: the river falls quiet and the mark stands. */
  settle: 2.6,
} as const;

/** Seconds into a turn of the loop. The first turn starts at `TURN_START`. A crossing, either way, takes `CROSSING`. */
export const BEATS = {
  /** The warm light gathers in the first block: one agent builds. */
  build: 0,
  /** It is drawn through the bridge: another finds the problems. */
  find: 2.2,
  /** It goes back: the first one fixes them. */
  fix: 5.6,
  /** It crosses again: the fix is checked. */
  check: 9.2,
  /** It comes to rest in the bridge: the visitor decides. */
  decide: 12.8,
  /** It starts to cool. */
  cool: 15.4,
  /** The mark is silver again, until the next turn. */
  calm: 17,
} as const;
export const CROSSING = 2.3;
export const TURN_START = 2.8;
export const CYCLE = 18.5;
/** The frame that reduced motion holds: the warm light on its way, its front in the second block. */
export const POSTER = TURN_START + BEATS.find + 1.6;

/** When a drop passes each part of the mark, in travel time (heroFlow.ts): the bridge's two ends and the far edge. */
export const PASSES = { bridge: 128, block: 204, end: 348 } as const;

type Ease = (u: number) => number;
const smooth: Ease = (u) => u * u * (3 - 2 * u);
const easeIn: Ease = (u) => u * u;
const easeOut: Ease = (u) => 1 - (1 - u) * (1 - u);

/** A track of `[time, value, ease in to it]` keys. */
type Track = readonly (readonly [number, number, Ease?])[];
function follow(track: Track, t: number): number {
  let [t0, v0] = track[0];
  for (const [t1, v1, ease = smooth] of track) {
    if (t < t1) return v0 + (v1 - v0) * ease(clamp01((t - t0) / (t1 - t0)));
    t0 = t1;
    v0 = v1;
  }
  return v0;
}

/** Where its front rests when it fills the first block. The front is ragged, so only a few threads of it are in the bridge. */
const FILLED = 170;

/** The front and the back of the warm body in travel time as it crosses to the second block, starting at `at`. */
const headAcross = (at: number): Track => [
  [at, FILLED],
  [at + 1.2, PASSES.block, (u) => u * (0.45 + 0.55 * u)],
  [at + CROSSING, 440, easeOut],
];
const tailAcross = (at: number): Track => [
  [at - 0.3, -120],
  [at + 1.2, 60, easeIn],
  [at + CROSSING, PASSES.block - 8, easeOut],
];

/** The warm body's front and back in travel time, and how strong it is. On the way back the back goes first. */
const HEAD: Track = [
  [BEATS.build, -40],
  [BEATS.build + 1.6, FILLED, easeOut],
  ...headAcross(BEATS.find),
  [BEATS.fix + 0.4, 440],
  [BEATS.fix + 1.3, 300, easeIn],
  [BEATS.fix + CROSSING, FILLED, easeOut],
  ...headAcross(BEATS.check),
  [BEATS.decide, 440],
  [BEATS.decide + 1.6, 285],
];
const TAIL: Track = [
  ...tailAcross(BEATS.find),
  [BEATS.fix, PASSES.block - 8],
  [BEATS.fix + 1.1, 60, easeIn],
  [BEATS.fix + CROSSING, -120, easeOut],
  ...tailAcross(BEATS.check),
  [BEATS.decide, PASSES.block - 8],
  [BEATS.decide + 1.6, 95],
];
const GLOW: Track = [
  [BEATS.build, 0],
  [BEATS.build + 1.4, 0.86],
  [BEATS.find + 1.2, 1],
  [BEATS.cool, 0.92],
  [BEATS.calm, 0],
];

/** The five steps, in the order they happen. */
export const STEPS = ["build", "find", "fix", "check", "decide"] as const;
export type Step = (typeof STEPS)[number];

/** Each step's phrase: it comes as the light settles, `after` its beat, and has gone before the next one comes. */
const phrase = (after: number, start: number, next: number, away = 0.6): Track => [
  [start + after, 0],
  [start + after + 0.8, 1],
  [next - 0.1, 1],
  [next - 0.1 + away, 0],
];
const WORDS: Record<Step, Track> = {
  build: phrase(0.4, BEATS.build, BEATS.find),
  find: phrase(1.3, BEATS.find, BEATS.fix),
  fix: phrase(1.3, BEATS.fix, BEATS.check),
  check: phrase(1.3, BEATS.check, BEATS.decide),
  decide: phrase(0.8, BEATS.decide, BEATS.cool, 1.4),
};

export interface MarkFrame {
  /** Exposure of the silver in the mark: it runs a little over as the opening ends, settles at 1, and gives way to the warm body. */
  shutter: number;
  /** How much the river around the mark shows: most while it is all that draws the second block. */
  river: number;
  /** The warm body, in travel time: lit from `tail` to `head`, as strong as `glow`. */
  tail: number;
  head: number;
  glow: number;
  /** How much each step's phrase shows, 0 to 1. */
  steps: Record<Step, number>;
}

const SHUTTER: Track = [[0, 1.9], [1, 1.2], [1.7, 1.25], [OPENING.settle, 1]];
const RIVER_LEVEL: Track = [[0, 1.9], [0.6, 1.9], [1.1, 1.9], [OPENING.settle + 0.6, 0.07]];

/**
 * The story a visitor sends on by pointing at the mark or tapping it: the start of the next turn, if the last one is over. During the
 * opening or a turn, no change. From one to the other the light is the same, so nothing jumps.
 */
export function sendNext(time: number): number {
  if (time < TURN_START) return time;
  const into = (time - TURN_START) % CYCLE;
  return into < BEATS.calm ? time : time - into + CYCLE;
}

/** The picture at `time` seconds after the first visible frame. A function of the time alone. */
export function markFrame(time: number): MarkFrame {
  const t = Number.isFinite(time) && time > 0 ? time : 0;
  const turn = t < TURN_START ? 0 : (t - TURN_START) % CYCLE;
  const tail = follow(TAIL, turn);
  const head = follow(HEAD, turn);
  const glow = follow(GLOW, turn);
  return {
    shutter: follow(SHUTTER, t) * (1 - 0.22 * glow),
    river: follow(RIVER_LEVEL, t),
    tail,
    head,
    glow,
    steps: Object.fromEntries(STEPS.map((step) => [step, follow(WORDS[step], turn)])) as Record<Step, number>,
  };
}
