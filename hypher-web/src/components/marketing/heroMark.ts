// The Hypher mark in the hero, as numbers. Pure, so it can be tested: the shader (longExposureShader.ts) paints what this file
// says and the renderer uploads it.
//
// Two things live here. The mark's shape is a distance field worked out from the supplied path, so the picture is the brand's own
// outline and nobody redraws it in GLSL. The story is one band of light on the mark's x axis, from `tail` to `head`: it fills the
// block you leave, crosses the bridge, fills the block you start in, and drains out behind itself. The mark is glass the whole time,
// so it reads as the mark whether or not there is light in it.

import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";

const [, , WIDTH, HEIGHT] = HYPHER_MARK_VIEWBOX.split(" ").map(Number);
export const MARK_BOX = { width: WIDTH, height: HEIGHT } as const;

/** The bridge's two ends, read off the path: `…H133.02C… 137.02 8.0598V21.608…` and `…C276.367 25.608 278.158 23.8171 278.158 21.608V4…`. */
export const BRIDGE = { left: 137.02, right: 278.158, top: 25.608, bottom: 73.3887 } as const;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

// ── The shape ──────────────────────────────────────────────────────────────────────────────────

const CURVE_STEPS = 4;

/** The mark's outline as straight edges, `[x0, y0, x1, y1]` each. The path uses absolute M, H, V, L, C and Z only. */
export function markEdges(d: string = HYPHER_MARK_PATH): number[][] {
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
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS;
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

/** The distance field's texture: one texel a unit, `pad` units past the mark all round, distances kept to +-`range`. */
export const SHAPE = { pad: 24, range: 32 } as const;

/**
 * The distance field as RGBA bytes, row 0 at the top. A distance is 16 bits, the high byte in R and the low one in G: 8 would leave
 * steps a third of a pixel wide on the bevel, and float textures are not everywhere. Recombining is linear, so the texture can still
 * be filtered.
 */
export function markShape(): { data: Uint8Array; width: number; height: number } {
  const edges = markEdges();
  const width = MARK_BOX.width + 2 * SHAPE.pad;
  const height = MARK_BOX.height + 2 * SHAPE.pad;
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const distance = distanceTo(edges, col + 0.5 - SHAPE.pad, row + 0.5 - SHAPE.pad);
      const value = Math.round(clamp01(distance / (2 * SHAPE.range) + 0.5) * 65535);
      const at = (row * width + col) * 4;
      data[at] = value >> 8;
      data[at + 1] = value & 255;
      data[at + 3] = 255;
    }
  }
  return { data, width, height };
}

// ── The story ──────────────────────────────────────────────────────────────────────────────────

/** Seconds from the start of a turn to each beat. */
export const BEATS = {
  /** Light begins to fill the block you leave. */
  save: 0.5,
  /** It is full, and the stream sets off across the bridge. */
  send: 2.1,
  /** The stream reaches the block you start in. */
  arrive: 3.3,
  /** That block is full: the whole mark is lit, it flashes and the water ripples. */
  land: 4.1,
  /** The band's tail leaves the first block. */
  release: 5.4,
  /** The last light is out. */
  dark: 8.2,
} as const;
/** One turn, in seconds: the story, then a rest with the glass alone. */
export const CYCLE = 9.2;
/** Where a visit begins, and what reduced motion holds: the whole mark lit, which is also the logo the server sends. */
export const LIT = 4.9;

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

/**
 * The band's two fronts, in mark units. Each is ragged, up to `ragged` either way of where it is. Behind its head the light takes
 * `rise` to come up, and it goes out over `cool`, from before its tail to after it. The shader draws these and the tracks clear them,
 * so the mark is wholly lit when it is lit and wholly dark when it is dark.
 */
export const FRONT = { ragged: 68, rise: 64, cool: [20, 84] } as const;

const HEAD: Track = [
  [BEATS.save, -FRONT.ragged],
  [BEATS.send, BRIDGE.left, smooth],
  [BEATS.arrive, BRIDGE.right, easeIn],
  [BEATS.land, MARK_BOX.width + FRONT.ragged + FRONT.rise, easeOut],
];
const TAIL: Track = [
  [BEATS.release, -FRONT.ragged - FRONT.cool[1]],
  [6.7, BRIDGE.left, easeIn],
  [7.2, BRIDGE.right, (u) => u],
  [BEATS.dark, MARK_BOX.width + FRONT.ragged + FRONT.cool[0], easeOut],
];
/** How full the bridge is of light: a trickle, then a torrent. It drives the streaks' number and their speed. */
const STREAM: Track = [
  [1.2, 0],
  [BEATS.send, 0.16],
  [BEATS.land, 1, easeIn],
  [6.6, 1],
  [7.6, 0],
];

/** The stream's speed in mark units a second, from a trickle to a torrent. */
const SPEED = { min: 60, max: 420 } as const;
const FLOW_STEP = 1 / 120;
/** How far the stream has run by each step of the turn: the running total of its speed, so speeding up never makes a streak jump. */
const FLOW = (() => {
  const table = [0];
  for (let i = 1; i * FLOW_STEP <= CYCLE + FLOW_STEP; i++) {
    table.push(table[i - 1] + (SPEED.min + (SPEED.max - SPEED.min) * follow(STREAM, i * FLOW_STEP)) * FLOW_STEP);
  }
  return table;
})();

export interface MarkFrame {
  /** The band of light, on the mark's x axis: lit from `tail` to `head`. */
  tail: number;
  head: number;
  /** How full of light the bridge is, 0 to 1. */
  stream: number;
  /** How far the stream has run this turn, in mark units. */
  flow: number;
  /** How much of each part is lit, 0 to 1: what the water around it catches. */
  lit: { from: number; bridge: number; to: number };
  /** The flash as the light lands, 0 to 1. */
  flash: number;
  /** Seconds since the light landed, for the ripple; negative before it has. */
  ripple: number;
}

const share = (from: number, to: number, start: number, end: number) =>
  clamp01((Math.min(to, end) - Math.max(from, start)) / (end - start));

/** The picture at `time`, on the loop. A function of the time alone. */
export function markFrame(time: number): MarkFrame {
  const t = Number.isFinite(time) && time > 0 ? time % CYCLE : 0;
  const tail = follow(TAIL, t);
  const head = follow(HEAD, t);
  const stream = follow(STREAM, t);
  const step = t / FLOW_STEP;
  const at = Math.floor(step);
  return {
    tail,
    head,
    stream,
    flow: FLOW[at] + (FLOW[at + 1] - FLOW[at]) * (step - at),
    lit: {
      from: share(tail, head, 0, BRIDGE.left),
      bridge: share(tail, head, BRIDGE.left, BRIDGE.right) * stream,
      to: share(tail, head, BRIDGE.right, MARK_BOX.width),
    },
    flash: t >= BEATS.land ? Math.exp(-(t - BEATS.land) * 2.6) : easeIn(clamp01((t - BEATS.land + 0.3) / 0.3)),
    ripple: t - BEATS.land,
  };
}
