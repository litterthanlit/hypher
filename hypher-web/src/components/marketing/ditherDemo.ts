// The hero demo's dither, as pure code: a scene built once for a stage size, and a painter that turns
// a `DemoFrame` (see ditherTimeline.ts) into 1-bit ink on a grid of cells. The browser side
// (ditherDemoCanvas.ts) only measures the stage, calls these, and puts the ink on a canvas.
//
// What is drawn, all of it ink on paper, nothing grey:
//  - the BODY: a signed distance field. The sphere's (a distance to its centre) is interpolated cell
//    by cell into the Hypher mark's, and the shading goes from a globe's Lambert light to solid ink,
//    so the shape morphs; no image is crossfaded. Edges fray: a little noise is added to the
//    distance, and the edge's softness grows with the morph.
//  - the CLOUD: a faint halo around the sphere that becomes the burst around the mark, with a moat of
//    paper left between them so the mark's notches stay legible. The mark is the burst's void,
//    reversed: solid ink on paper, with the burst around it.
//  - STREAMS: pre-rendered strips of bars and speed-line streaks that run along the rail, accelerating,
//    from a chip (or the agent) into the centre on a save, and from the centre out to the other chips
//    (and agent) on a resume.
// Ink is a threshold test against the mark map (ditherMarks.ts), so every pixel is either ink or
// paper. The paint loop allocates nothing: every array is made in `createDemoScene`.

import { BAYER_8_BYTES, buildMarkMap, clamp, fbm, hash2, mix, smoothstep, vnoise, type MarkMap } from "./ditherMarks";
import { convexHull, fillSignedDistance, markOutline, MARK_ASPECT, placeOutline, type Point } from "./hypherMarkShape";
import {
  AGENT_STREAM,
  STREAM_GROUPS,
  STREAM_IN,
  STREAM_NONE,
  STREAM_OUT,
  STREAM_TRAVEL_MS,
  type DemoFrame,
} from "./ditherTimeline";

/** The numbers you would want to turn. Lengths are in units of the mark's width unless it says px or cells. */
export const DEMO_TUNING = {
  /** The sphere's radius. */
  sphereRadius: 0.31,
  /** Reach of the faint halo around the sphere, and of the burst around the mark (along x, along y). */
  haloReach: 0.2,
  burstReachX: 0.46,
  burstReachY: 0.3,
  /** The paper left between the shape and its cloud, px: the notches of the mark stay open. */
  moatSphere: 5,
  moatMark: 9,
  /** Half-width of the edge's soft ramp, px: crisp on the sphere, frayed on the mark. */
  edgeSphere: 1.2,
  edgeMark: 4.2,
  /** Noise added to the distance, in cells: ragged edges. */
  bleed: 0.55,
  /** The sphere's dotted rim, density. */
  rim: 0.62,
  /** The sphere breathes by this much of its radius, and turns once in `turnSeconds`. */
  breathe: 0.014,
  turnSeconds: 16,
  /** The cloud's noise: seconds for one slow cycle of the drift. */
  driftSeconds: 7,
  /** How far streams are: sprite length as a share of the mark's width, and its height in cells. */
  streamLength: 0.75,
  streamHeight: 11,
  /** Lanes (strips) per stream. */
  lanes: 2,
} as const;

export interface DemoGeometry {
  /** The field's size, CSS px. */
  width: number;
  height: number;
  /** CSS px per cell. */
  cell: number;
  /** Where the sphere and the mark sit, px. */
  centre: Point;
  markWidth: number;
  /** The rail's height, px. */
  railY: number;
  /** The agent dots, px: centre x of the left and the right one, their radius, and how far from a dot's centre the
   *  burst must stay (the agent's name and state sit under the dot, wider than it). */
  agents: { left: number; right: number; radius: number; clear: number };
  /**
   * The chips' sizes (px) and where they sit when they are on the rail: the centre x of each chip when
   * the source is the left agent / the right agent, and the vertical pitch. Null when the chips do not
   * sit on the rail (narrow layouts): then only the agent's stream runs.
   */
  chips: { sizes: { width: number; height: number }[]; sourceLeftX: number; sourceRightX: number; pitch: number } | null;
}

interface Region {
  x0: number;
  y0: number;
  cols: number;
  rows: number;
}

export interface DemoScene {
  geo: DemoGeometry;
  cols: number;
  rows: number;
  map: MarkMap;
  region: Region;
  /** The sphere's radius, px. */
  radius: number;
  /** Per region cell: signed distance to the mark and to its convex hull (px; the cloud is measured from the hull, so the
   *  mark's notches stay paper), distance to the centre (px), the cloud's inverse reach (1/px), a
   *  left-to-right coordinate (0..1), two noise fields (0..1), the bleed (-1..1), the fade toward the rail's ends (0..1). */
  sdMark: Float32Array;
  sdHull: Float32Array;
  dist: Float32Array;
  invReach: Float32Array;
  across: Float32Array;
  noiseA: Float32Array;
  noiseB: Float32Array;
  bleed: Float32Array;
  ends: Float32Array;
  /** Per region row: how far the row slides this frame, in cells. */
  rowShift: Int16Array;
  sprites: Uint8Array[];
  spriteLen: number;
  spriteH: number;
  lanes: Lane[];
  /** Stream paths: [mode 1|2][flip 0|1][group] -> x0, y0, x1, y1 (px). */
  paths: Float32Array;
}

export interface Lane {
  group: number;
  /** Offset from the stream's line, px. */
  yOff: number;
  /** Ms after the group starts. */
  delay: number;
  sprite: number;
  /** Travel time scale: above 1 is quicker. */
  speed: number;
  /** Tail length scale, 0..1. */
  tail: number;
}

const SPRITES = 8;

// ─── Scene ───────────────────────────────────────────────────────────────────

/** Where each stream runs, for each mode and direction. Written into `out`. */
export function buildPaths(geo: DemoGeometry, radius: number, out: Float32Array): void {
  const { centre, markWidth, railY, agents, chips } = geo;
  // The marks end where they meet the shape: the sphere's edge, or a little inside the mark's.
  const meet = Math.max(radius * 0.9, markWidth * 0.3);
  for (let mode = STREAM_IN; mode <= STREAM_OUT; mode++) {
    for (let flip = 0; flip < 2; flip++) {
      const sgn = flip ? -1 : 1;
      for (let g = 0; g < STREAM_GROUPS; g++) {
        const o = ((mode - 1) * 2 + flip) * STREAM_GROUPS * 4 + g * 4;
        let x0: number;
        let y0 = railY;
        let x1: number;
        let y1 = railY;
        const srcAgentX = flip ? agents.right : agents.left;
        const dstAgentX = flip ? agents.left : agents.right;
        if (g === AGENT_STREAM || !chips) {
          if (mode === STREAM_IN) {
            x0 = srcAgentX + sgn * (agents.radius + 6);
            x1 = centre.x - sgn * meet;
          } else {
            x0 = centre.x + sgn * meet;
            x1 = dstAgentX - sgn * (agents.radius + 8);
          }
        } else {
          const size = chips.sizes[g] ?? chips.sizes[0];
          const sourceX = flip ? chips.sourceRightX : chips.sourceLeftX;
          const destX = flip ? chips.sourceLeftX : chips.sourceRightX;
          const chipY = railY + (g - (STREAM_GROUPS - 2) / 2) * chips.pitch;
          if (mode === STREAM_IN) {
            x0 = sourceX - sgn * size.width * 0.3;
            y0 = chipY;
            x1 = centre.x - sgn * meet;
          } else {
            x0 = centre.x + sgn * meet;
            x1 = destX - sgn * size.width * 0.25;
            y1 = chipY;
          }
        }
        out[o] = x0;
        out[o + 1] = y0;
        out[o + 2] = x1;
        out[o + 3] = y1;
      }
    }
  }
}

/**
 * One strip of marks, head first: `len` columns by `h` rows. It is built from the vocabulary, not from a
 * density: a short solid head, then thin lines of bars whose gaps open toward the tail (speed lines),
 * and specks left behind. Lines are one cell thick, with the odd two; thick bars are chamfered.
 */
function buildSprite(len: number, h: number, seed: number): Uint8Array {
  const out = new Uint8Array(len * h);
  const mid = (h - 1) / 2;
  const set = (x: number, y: number) => {
    if (x >= 0 && x < len && y >= 0 && y < h) out[y * len + x] = 1;
  };
  let r = 0;
  while (r < h) {
    const w = Math.exp(-Math.pow((r - mid) / (h * 0.34), 2));
    const head = w > 0.72;
    const th = (head || hash2(r, seed, 1) > 0.86) && r + 2 <= h ? 2 : 1;
    if (hash2(r, seed, 2) < 0.4 + 0.6 * w) {
      const lineLen = Math.round(len * (0.3 + 0.7 * w * (0.5 + 0.5 * hash2(r, seed, 3))));
      let x = 0;
      // The head: a short solid run on the middle lines.
      if (head) {
        const run = 2 + Math.floor(hash2(r, seed, 4) * 3);
        for (let c = 0; c < run; c++) for (let t = 0; t < th; t++) set(c, r + t);
        x = run + 1;
      }
      let n = 0;
      while (x < lineLen) {
        const bar = clamp(Math.round(mix(2, 12, hash2(r, n, seed)) * (1 - 0.5 * (x / len))), 2, 12);
        for (let c = 0; c < bar; c++) {
          for (let t = 0; t < th; t++) {
            const corner = th >= 2 && bar >= 4 && (c === 0 || c === bar - 1) && (t === 0 || t === th - 1);
            if (!corner) set(x + c, r + t);
          }
        }
        x += bar + 1 + Math.floor(hash2(n, r, seed + 5) * (2 + 9 * (x / len)));
        n++;
      }
    }
    r += th + 1 + (hash2(r, seed, 6) > 0.5 ? 1 : 0);
  }
  // Specks in the tail.
  for (let c = Math.round(len * 0.35); c < len; c++) {
    for (let y = 0; y < h; y++) {
      if (hash2(c, y, seed + 9) > 0.99) set(c, y);
    }
  }
  return out;
}

/** The streams' lanes: a few strips for each group, each a little different, so a stream reads as a bundle. */
function buildLanes(seed: number, geo: DemoGeometry): Lane[] {
  const lanes: Lane[] = [];
  const spread = geo.cell * DEMO_TUNING.streamHeight * 0.5;
  for (let g = 0; g < STREAM_GROUPS; g++) {
    const n = g === AGENT_STREAM ? DEMO_TUNING.lanes + (geo.chips ? 1 : 3) : DEMO_TUNING.lanes;
    for (let k = 0; k < n; k++) {
      const u = (k + 0.5) / n - 0.5;
      lanes.push({
        group: g,
        yOff: u * spread * 2 + (hash2(g, k, seed) - 0.5) * geo.cell * 2,
        delay: k * 55 + hash2(g, k, seed + 1) * 60,
        sprite: Math.floor(hash2(g * 7 + k, 3, seed) * SPRITES),
        speed: 0.9 + 0.3 * hash2(g, k, seed + 2),
        tail: 0.7 + 0.3 * hash2(g, k, seed + 3),
      });
    }
  }
  return lanes;
}

/** Build everything the painter needs for a stage of this geometry. Allocates; call it on layout, not per frame. */
export function createDemoScene(geo: DemoGeometry, seed = 7): DemoScene {
  const T = DEMO_TUNING;
  const cols = Math.max(8, Math.ceil(geo.width / geo.cell));
  const rows = Math.max(8, Math.ceil(geo.height / geo.cell));
  const map = buildMarkMap(cols, rows, seed);
  const radius = geo.markWidth * T.sphereRadius;
  const markH = geo.markWidth * MARK_ASPECT;

  // The region the body and the cloud can reach: the mark, and its burst around it.
  const hx = geo.markWidth * 0.5 + geo.markWidth * T.burstReachX * 1.1;
  const hy = Math.max(radius * (1 + T.haloReach * 3), markH * 0.5 + geo.markWidth * T.burstReachY * 1.1);
  const rx0 = clamp(Math.floor((geo.centre.x - hx) / geo.cell), 0, cols - 1);
  const ry0 = clamp(Math.floor((geo.centre.y - hy) / geo.cell), 0, rows - 1);
  const rx1 = clamp(Math.ceil((geo.centre.x + hx) / geo.cell), rx0 + 1, cols);
  const ry1 = clamp(Math.ceil((geo.centre.y + hy) / geo.cell), ry0 + 1, rows);
  const region: Region = { x0: rx0, y0: ry0, cols: rx1 - rx0, rows: ry1 - ry0 };
  const n = region.cols * region.rows;

  const outline: Point[] = placeOutline(markOutline(), geo.centre, geo.markWidth);
  const grid = { x0: rx0 * geo.cell, y0: ry0 * geo.cell, cols: region.cols, rows: region.rows, cell: geo.cell };
  const sdMark = new Float32Array(n);
  fillSignedDistance(sdMark, outline, grid);
  const sdHull = new Float32Array(n);
  fillSignedDistance(sdHull, convexHull(outline), grid);

  const dist = new Float32Array(n);
  const invReach = new Float32Array(n);
  const across = new Float32Array(n);
  const noiseA = new Float32Array(n);
  const noiseB = new Float32Array(n);
  const bleed = new Float32Array(n);
  const ends = new Float32Array(n);
  const reachX = geo.markWidth * T.burstReachX;
  const reachY = geo.markWidth * T.burstReachY;
  const railStart = geo.agents.left + geo.agents.clear;
  const railEnd = geo.agents.right - geo.agents.clear;
  const fadeLen = Math.min(60, geo.markWidth * 0.3);
  for (let j = 0; j < region.rows; j++) {
    const y = (ry0 + j + 0.5) * geo.cell;
    for (let i = 0; i < region.cols; i++) {
      const k = j * region.cols + i;
      const x = (rx0 + i + 0.5) * geo.cell;
      const dx = x - geo.centre.x;
      const dy = y - geo.centre.y;
      const r = Math.hypot(dx, dy);
      dist[k] = r;
      // The reach is an ellipse: longer along the rail, shorter across it.
      const cos = r > 0 ? dx / r : 1;
      const sin = r > 0 ? dy / r : 0;
      invReach[k] = Math.hypot(cos / reachX, sin / reachY);
      across[k] = clamp((x - (geo.centre.x - hx)) / (2 * hx), 0, 1);
      noiseA[k] = fbm(x / 34 + 3.1, y / 22 + 7.7, seed);
      noiseB[k] = fbm(x / 34 + 91.3, y / 22 + 41.9, seed + 13);
      bleed[k] = vnoise(x / (geo.cell * 1.6), y / (geo.cell * 1.6), seed + 29) * 2 - 1;
      // The cloud thins out toward the rail's ends, so it never reaches the agents.
      ends[k] = smoothstep(railStart, railStart + fadeLen, x) * (1 - smoothstep(railEnd - fadeLen, railEnd, x));
    }
  }

  const spriteLen = Math.max(16, Math.round((geo.markWidth * T.streamLength) / geo.cell));
  const spriteH = Math.max(6, Math.round(T.streamHeight * Math.min(1, geo.markWidth / 260 + 0.35)));
  const sprites: Uint8Array[] = [];
  for (let s = 0; s < SPRITES; s++) sprites.push(buildSprite(spriteLen, spriteH, seed * 31 + s));

  const paths = new Float32Array(2 * 2 * STREAM_GROUPS * 4);
  buildPaths(geo, radius, paths);

  return {
    geo,
    cols,
    rows,
    map,
    region,
    radius,
    sdMark,
    sdHull,
    dist,
    invReach,
    across,
    noiseA,
    noiseB,
    bleed,
    ends,
    rowShift: new Int16Array(region.rows),
    sprites,
    spriteLen,
    spriteH,
    lanes: buildLanes(seed, geo),
    paths,
  };
}

// ─── Paint ───────────────────────────────────────────────────────────────────

/** Stream head progress along its path for a travel fraction `tau`: 0 at the start, 1 at the target, then it runs on. */
export function headProgress(tau: number): number {
  if (tau <= 0) return 0;
  return tau <= 1 ? tau * tau : 1 + 2 * (tau - 1);
}

/** How far the stream's tail trails behind its head, 0..1 of the sprite: short at first, longer as it speeds up. */
export function tailFraction(tau: number): number {
  return mix(0.18, 1, clamp(tau, 0, 1));
}

/** What a cell of the ink buffer holds: nothing (the page shows through), ink, or opaque paper. */
export const CLEAR = 0;
export const INK = 1;
export const PAPER = 2;

const LIGHT_Z = 0.62;

/**
 * Paint `frame` into `ink` (cols x rows, one byte per cell: `INK`, `PAPER` or `CLEAR`). The caller clears `ink` first.
 * Does not allocate.
 */
export function paintDemo(scene: DemoScene, frame: DemoFrame, ink: Uint8Array): void {
  paintBody(scene, frame, ink);
  paintStreams(scene, frame, ink);
}

function paintBody(scene: DemoScene, frame: DemoFrame, ink: Uint8Array): void {
  const T = DEMO_TUNING;
  const { geo, map, region, sdMark, sdHull, dist, invReach, across, noiseA, noiseB, bleed, ends, rowShift } = scene;
  const { thr, hole, cols } = map;
  const cell = geo.cell;
  const t = frame.time;

  const breath = 1 + T.breathe * Math.sin(t * 0.9);
  const R = scene.radius * breath;
  const invR = 1 / R;
  // The light circles slowly, so the globe turns.
  const turn = (t / T.turnSeconds) * Math.PI * 2;
  let lx = -0.5 + 0.34 * Math.cos(turn);
  let ly = -0.5 + 0.34 * Math.sin(turn);
  const lnorm = 1 / Math.hypot(lx, ly, LIGHT_Z);
  lx *= lnorm;
  ly *= lnorm;
  const lz = LIGHT_Z * lnorm;

  const blend = 0.5 + 0.5 * Math.sin((t / T.driftSeconds) * Math.PI * 2);
  const flip = frame.flip;
  const morph = frame.morph;
  const sweep = frame.sweep;
  const solid = frame.solid;
  const cloudAmp = frame.cloud;
  const inverseReachScale = 1 / Math.max(0.2, frame.reach);
  const haloInv = 1 / (geo.markWidth * T.haloReach);

  // A few rows slide sideways now and then, like the hero's glitching rows.
  const slot = Math.floor(t / 2.4);
  for (let j = 0; j < region.rows; j++) {
    rowShift[j] = hash2(j, slot, 5) < 0.06 ? Math.round((hash2(j, slot, 6) - 0.5) * 12) : 0;
  }

  // The glint: a slanted line of paper crossing the mark.
  const glintSpan = (geo.markWidth * 1.04) / cell;
  const glintX = frame.glint >= 0 ? (geo.centre.x - geo.markWidth * 0.52) / cell - region.x0 + frame.glint * glintSpan : -1e9;
  const glintCentreRow = (geo.centre.y / cell) - region.y0;

  const rimWidth = cell * 0.8;

  for (let j = 0; j < region.rows; j++) {
    const rowBase = (region.y0 + j) * cols + region.x0;
    const dyPx = (region.y0 + j + 0.5) * cell - geo.centre.y;
    const shift = rowShift[j];
    for (let i = 0; i < region.cols; i++) {
      const k = j * region.cols + i;
      const gi = rowBase + i;

      // The morph sweeps from the source side across the stage.
      const a = flip ? 1 - across[k] : across[k];
      const m = clamp(morph * (1 + sweep) - sweep * a, 0, 1);
      const sdS = dist[k] - R;
      const sd = sdS + (sdMark[k] - sdS) * m + bleed[k] * cell * T.bleed * (0.4 + 0.6 * m);
      const edge = T.edgeSphere + (T.edgeMark - T.edgeSphere) * m;
      const cov = 1 - smoothstep(-edge, edge, sd);

      let dBody = 0;
      if (cov > 0) {
        // Shading: a globe lit from the upper left. Ink is the shadow, so the lit side thins to paper.
        let shade = 0.96;
        if (dist[k] < R) {
          const nx = ((region.x0 + i + 0.5) * cell - geo.centre.x) * invR;
          const ny = dyPx * invR;
          const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
          const lambert = Math.max(0, nx * lx + ny * ly + nz * lz);
          shade = 0.17 + 0.83 * Math.pow(1 - 0.92 * lambert, 1.1);
        }
        const solidHere = clamp(solid * 1.25 - 0.25 * a, 0, 1);
        dBody = cov * mix(shade, 1, solidHere);
      }
      // The sphere's rim: a dotted ring that keeps the lit side from vanishing into paper.
      if (m < 1) {
        const q = sdS / rimWidth;
        if (q > -2.2 && q < 2.2) dBody = Math.max(dBody, (1 - m) * T.rim * Math.exp(-q * q));
      }

      // The cloud: a halo around the sphere that is the burst around the mark.
      let dCloud = 0;
      const n = noiseA[k] + (noiseB[k] - noiseA[k]) * blend;
      // The moat wobbles with the noise, so the paper around the mark is not a ruled frame.
      const moat = (T.moatSphere + (T.moatMark - T.moatSphere) * m) * (0.55 + 0.9 * noiseB[k]);
      // Measured from the sphere, and then from the mark's hull: the notches inside the hull stay paper.
      const out = sdS + (sdHull[k] - sdS) * m - moat;
      if (out > 0) {
        const inv = haloInv + (invReach[k] - haloInv) * m;
        const q = out * inv * inverseReachScale;
        if (q < 1) {
          const prof = Math.exp(-Math.pow(q * (1.3 - 0.5 * n) * 1.7, 2.2)) * (1 - smoothstep(0.6, 1, q));
          const lump = 0.55 + 0.9 * n;
          const base = cloudAmp * prof;
          dCloud = base * (lump + (1 - lump) * smoothstep(0.7, 1.15, base)) * ends[k] * smoothstep(0, 3, out);
        }
      }

      const gc = gi + (shift === 0 ? 0 : clampShift(i, shift, region.cols));
      // The globe is read against a fine Bayer matrix; the frayed edge of the mark, against the marks.
      const fine = BAYER_8_BYTES[(((region.y0 + j) & 7) << 3) | ((region.x0 + i) & 7)];
      let on = dBody * 255 > fine + (thr[gi] - fine) * (0.15 + 0.75 * m);
      if (!on && dCloud > 0) {
        const level = dCloud * 255;
        on = level > thr[gc] && !(level > hole[gc]);
      }
      // The glint crosses only the body.
      if (on && frame.glint >= 0 && cov > 0.6) {
        const gx = glintX + (j - glintCentreRow) * 0.35;
        if (Math.abs(i - gx) < 1.6) on = false;
      }
      // Ink, or paper inside the shape: the paper is opaque, so the rail does not run through the globe.
      if (on) ink[gi] = INK;
      else if (cov > 0.5) ink[gi] = PAPER;
    }
  }
}

function clampShift(i: number, shift: number, cols: number): number {
  const target = i + shift;
  return target < 0 ? -i : target >= cols ? cols - 1 - i : shift;
}

function paintStreams(scene: DemoScene, frame: DemoFrame, ink: Uint8Array): void {
  if (frame.streamMode === STREAM_NONE) return;
  const { geo, cols, rows, lanes, sprites, spriteLen, spriteH, paths } = scene;
  const sgn = frame.flip ? -1 : 1;
  const cell = geo.cell;
  const base = ((frame.streamMode - 1) * 2 + (frame.flip ? 1 : 0)) * STREAM_GROUPS * 4;
  const travel = STREAM_TRAVEL_MS;

  for (let l = 0; l < lanes.length; l++) {
    const lane = lanes[l];
    const ms = frame.groupMs[lane.group] - lane.delay;
    if (ms <= 0) continue;
    const tau = (ms / travel) * lane.speed;
    const o = base + lane.group * 4;
    const x0 = paths[o];
    const y0 = paths[o + 1];
    const x1 = paths[o + 2];
    const y1 = paths[o + 3];
    const p = headProgress(tau);
    const hx = Math.round((x0 + (x1 - x0) * p) / cell);
    const hy = Math.round((y0 + (y1 - y0) * smoothstep(0, 0.85, Math.min(tau, 1)) + lane.yOff) / cell - (spriteH - 1) / 2);
    const clipX = x1 / cell;
    const startX = x0 / cell;
    const tail = Math.max(2, Math.round(spriteLen * tailFraction(tau) * lane.tail));
    // Drained: the tail has passed the target.
    if (sgn > 0 ? hx - tail > clipX : hx + tail < clipX) continue;

    const sprite = sprites[lane.sprite];
    for (let r = 0; r < spriteH; r++) {
      const y = hy + r;
      if (y < 0 || y >= rows) continue;
      const row = y * cols;
      const srow = r * spriteLen;
      for (let c = 0; c < tail; c++) {
        if (sprite[srow + c] === 0) continue;
        const x = hx - sgn * c;
        if (x < 0 || x >= cols) continue;
        // Marks are born at the start (the agent, or inside a chip) and absorbed at the target.
        if (sgn > 0 ? x > clipX || x < startX : x < clipX || x > startX) continue;
        ink[row + x] = INK;
      }
    }
  }
}
