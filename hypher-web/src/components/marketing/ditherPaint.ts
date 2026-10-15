// Small static dither textures for the cards and sections below the hero.
//
// The hero is a live WebGL field (DitherField). Everything else on the landing
// page is painted once, on the CPU, into a 1-bit bitmap that a 2D canvas then
// shows at an integer scale (see DitherCanvas). Nothing here runs per frame.
//
// The marks are the hero's: the same layer table (DITHER_LAYERS: bars, blocks,
// x-crosses, dots and thin streaks, each on its own row grid) read against a
// density field, so a corner burst on a card looks like a piece of the hero.
// Output is strictly 1-bit: a pixel is ink or it is not. All functions are pure
// and deterministic for a given seed.

import { densityAt, FIELD_MAX, type FieldInput } from "./ditherDensity";
import { DITHER_LAYERS, type LayerSpec } from "./ditherFieldShader";
import { MARK_ASPECT, type Rect } from "./ditherGeometry";
import { signedDistance } from "./ditherVoid";

export interface Bitmap {
  width: number;
  height: number;
  /** One byte per pixel, row 0 on top: 1 = ink, 0 = nothing. */
  data: Uint8Array;
}

export function createBitmap(width: number, height: number): Bitmap {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  return { width: w, height: h, data: new Uint8Array(w * h) };
}

/** Share of pixels that are ink. */
export function inkCoverage(bm: Bitmap, rect?: Rect): number {
  const x0 = Math.max(0, Math.floor(rect?.x0 ?? 0));
  const y0 = Math.max(0, Math.floor(rect?.y0 ?? 0));
  const x1 = Math.min(bm.width, Math.ceil(rect?.x1 ?? bm.width));
  const y1 = Math.min(bm.height, Math.ceil(rect?.y1 ?? bm.height));
  let ink = 0;
  let total = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      ink += bm.data[y * bm.width + x];
      total++;
    }
  }
  return total === 0 ? 0 : ink / total;
}

/** Density at which the core goes solid (the hero's `solidAt`). */
const SOLID_AT = 0.9;
/** The moment of the hero's loop the echo borrows its cloud from (the hero's still frame). */
const FIELD_TIME = 13.7;

// ─── Hashing and noise ───────────────────────────────────────────────────────

/** Integer hash of two coordinates and a seed, in [0, 1). */
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hash3(x: number, y: number, z: number, seed: number): number {
  return hash2(x + Math.imul(z | 0, 0x68e31da4), y, seed);
}

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function vnoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, seed: number): number {
  let s = 0;
  let a = 0.5;
  for (let i = 0; i < 3; i++) {
    s += a * vnoise(x, y, seed + i * 7);
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.2;
    a *= 0.5;
  }
  return s / 0.875;
}

// ─── Ordered dither ──────────────────────────────────────────────────────────

function bayerMatrix(order: number): number[] {
  let m = [0];
  let size = 1;
  while (size < order) {
    const stride = size * 2;
    const next: number[] = new Array(stride * stride);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = m[y * size + x] * 4;
        next[y * stride + x] = v;
        next[y * stride + x + size] = v + 2;
        next[(y + size) * stride + x] = v + 3;
        next[(y + size) * stride + x + size] = v + 1;
      }
    }
    m = next;
    size *= 2;
  }
  return m;
}

/** 8x8 Bayer ranks, 0..63, each used once. */
export const BAYER_8: readonly number[] = bayerMatrix(8);

/** Bayer threshold in (0, 1) at a pixel. */
export function bayerThreshold(x: number, y: number): number {
  return (BAYER_8[(y & 7) * 8 + (x & 7)] + 0.5) / 64;
}

/** Ordered-dither a scalar field (0..1) into ink. */
export function orderedDither(bm: Bitmap, field: (x: number, y: number) => number): void {
  for (let y = 0; y < bm.height; y++) {
    for (let x = 0; x < bm.width; x++) {
      if (field(x, y) > bayerThreshold(x, y)) bm.data[y * bm.width + x] = 1;
    }
  }
}

// ─── Density fields ──────────────────────────────────────────────────────────

/** Ink density at a pixel: 0 = nothing, about 1 = solid. Same scale as the hero's field. */
export type Density = (x: number, y: number) => number;

export type Corner = "tl" | "tr" | "bl" | "br";
export type Edge = "top" | "bottom" | "left" | "right";

/** A lumpy burst anchored at a corner, in the hero's cloudy fashion. `level` scales how much ink. */
export function cornerDensity(width: number, height: number, corner: Corner, level: number, seed: number): Density {
  const ax = corner === "tl" || corner === "bl" ? 0 : width;
  const ay = corner === "tl" || corner === "tr" ? 0 : height;
  return (x, y) => {
    const dx = Math.abs(x - ax) / width;
    const dy = Math.abs(y - ay) / height;
    const n = fbm(x / (width * 0.5) + 3.1, y / (height * 0.2) + 7.7, seed);
    const warp = 0.65 + 0.7 * n;
    const r = Math.hypot(dx / 0.55, dy / 0.62) * warp;
    const base = FIELD_MAX * level * Math.exp(-Math.pow(r, 2.4));
    const lump = 0.55 + 0.9 * fbm(x / (width * 0.24) + 40, y / (height * 0.09) + 12, seed + 5);
    return base * (lump + (1 - lump) * smoothstep(0.7, 1.15, base));
  };
}

/** A band of ink hanging off one edge: solid at the edge, breaking up and thinning to `depth` px. `fadeEnds` thins it toward both ends. */
export function edgeDensity(
  width: number,
  height: number,
  edge: Edge,
  depth: number,
  level: number,
  seed: number,
  fadeEnds = false,
): Density {
  const vertical = edge === "top" || edge === "bottom";
  const along = vertical ? width : height;
  return (x, y) => {
    const dist = edge === "top" ? y : edge === "bottom" ? height - y : edge === "left" ? x : width - x;
    const t = dist / depth;
    const p = vertical ? x : y;
    const q = vertical ? y : x;
    // The reach of the band wanders along the edge, so it reads as a cloud and not as a ruler.
    const n = fbm(p / (along * 0.2) + 3.1, q / (depth * 0.5) + 7.7, seed);
    const reach = 0.55 + 0.9 * n;
    const base = FIELD_MAX * level * Math.exp(-Math.pow(t * (1.6 - reach * 0.6) * 2.2, 2.2)) * (1 - smoothstep(0.55, 1, t));
    const lump = 0.55 + 0.9 * fbm(p / (along * 0.07) + 40, q / (depth * 0.22) + 12, seed + 5);
    const ends = fadeEnds ? smoothstep(0, along * 0.14, p) * (1 - smoothstep(along * 0.86, along, p)) : 1;
    return base * (lump + (1 - lump) * smoothstep(0.7, 1.15, base)) * ends;
  };
}

/** Ring of ink around a sphere of radius `inner` centred in the box, thinning out to the box's edge. */
export function haloDensity(width: number, height: number, inner: number, level: number, seed: number): Density {
  const cx = width / 2;
  const cy = height / 2;
  const reach = Math.max(1, Math.min(cx, cy) - inner);
  return (x, y) => {
    const r = Math.hypot(x - cx, y - cy);
    const t = Math.max(0, r - inner) / reach;
    const n = fbm(x / 36 + 3.1, y / 24 + 7.7, seed);
    const base = FIELD_MAX * level * Math.exp(-Math.pow(t * (1.6 - (0.55 + 0.9 * n) * 0.6) * 2.0, 2.2)) * (1 - smoothstep(0.6, 1, t));
    const lump = 0.55 + 0.9 * fbm(x / 18 + 40, y / 8 + 12, seed + 5);
    return base * (lump + (1 - lump) * smoothstep(0.7, 1.15, base));
  };
}

// ─── Marks ───────────────────────────────────────────────────────────────────

function fill(bm: Bitmap, x: number, y: number, w: number, h: number): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(bm.width, Math.round(x + w));
  const y1 = Math.min(bm.height, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) {
    const row = yy * bm.width;
    for (let xx = x0; xx < x1; xx++) bm.data[row + xx] = 1;
  }
}

function clearRect(bm: Bitmap, x: number, y: number, w: number, h: number): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(bm.width, Math.round(x + w));
  const y1 = Math.min(bm.height, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) {
    const row = yy * bm.width;
    for (let xx = x0; xx < x1; xx++) bm.data[row + xx] = 0;
  }
}

/** A rectangle with its four corner pixels taken off, when it is big enough to notice. */
function roundedBar(bm: Bitmap, x: number, y: number, w: number, h: number): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.round(w);
  const rh = Math.round(h);
  fill(bm, rx, ry, rw, rh);
  if (rh >= 4 && rw >= 8) {
    clearRect(bm, rx, ry, 1, 1);
    clearRect(bm, rx + rw - 1, ry, 1, 1);
    clearRect(bm, rx, ry + rh - 1, 1, 1);
    clearRect(bm, rx + rw - 1, ry + rh - 1, 1, 1);
  }
}

interface CellDraw {
  bm: Bitmap;
  kind: LayerSpec["kind"];
  /** Cell corner, px. */
  x: number;
  y: number;
  /** Segment length and row pitch, px. */
  segLen: number;
  pitch: number;
  scale: number;
  paper: boolean;
  dense: number;
  /** Row, and per-segment, random numbers in [0, 1). */
  rh: number;
  b: number;
  c: number;
  d: number;
  seg: number;
  rowId: number;
  seed: number;
}

function drawMark(m: CellDraw): void {
  const { bm, x, y, segLen: L, pitch: P, scale: S, paper, dense, rh, b, c, d } = m;
  switch (m.kind) {
    case "bar": {
      const hf = paper ? mix(0.3, 0.75, rh) : mix(0.5, 0.97, rh);
      const mh = Math.max(Math.round(P * hf), Math.round(1.5 * S), 2);
      const lenFrac = paper ? mix(0.25, 1, b) : mix(0.2, 1, dense * (0.65 + 0.35 * b));
      const len = clamp(Math.round(L * lenFrac), Math.round(9 * S), Math.max(Math.round(9 * S), L - Math.round(1.3 * S)));
      const x0 = c * (L - len);
      const yc = P * 0.5 + (d - 0.5) * (P - mh) * 0.5;
      roundedBar(bm, x + x0, y + yc - mh / 2, len, mh);
      return;
    }
    case "block": {
      const bw = Math.max(3, Math.round(L * mix(0.55, 0.95, b)));
      const bh = Math.max(3, Math.round(P * mix(0.7, 0.94, d)));
      const bx = Math.round(x + c * (L - bw));
      const by = Math.round(y + (P - bh) / 2);
      fill(bm, bx, by, bw, bh);
      // Notched at a corner, most of the time.
      const nw = Math.max(1, Math.round(bw * 0.2));
      const nh = Math.max(1, Math.round(bh * 0.26));
      const right = fract(b * 91.7) >= 0.5;
      const bottom = fract(d * 57.3) >= 0.5;
      clearRect(bm, right ? bx + bw - nw : bx, bottom ? by + bh - nh : by, nw, nh);
      return;
    }
    case "cross": {
      const sz = Math.max(5, Math.min(Math.round(mix(14, 24, b) * S), Math.floor(P - 1)));
      const t = Math.max(2, Math.round(sz * 0.26));
      const cx = x + L * 0.5 + (c - 0.5) * Math.max(L - sz, 0) * 0.7;
      const cy = y + P * 0.5;
      const x0 = Math.round(cx - sz / 2);
      const y0 = Math.round(cy - sz / 2);
      const plus = paper ? d >= 0.5 : d >= 0.88;
      if (plus) {
        fill(bm, x0, Math.round(cy - t / 2), sz, t);
        fill(bm, Math.round(cx - t / 2), y0, t, sz);
      } else {
        for (let i = 0; i <= sz - t; i++) {
          fill(bm, x0 + i, y0 + i, t, t);
          fill(bm, x0 + i, y0 + sz - t - i, t, t);
        }
      }
      return;
    }
    case "dot": {
      const rad = mix(1, 2.9, b * b) * S;
      const size = Math.max(1, Math.round(rad * 2));
      const dx = x + 1 + c * Math.max(L - size - 2, 0);
      const dy = y + P * 0.5 + (d - 0.5) * Math.max(P - size, 0) * 0.6 - size / 2;
      fill(bm, dx, dy, size, size);
      if (size >= 4) {
        clearRect(bm, dx, dy, 1, 1);
        clearRect(bm, dx + size - 1, dy, 1, 1);
        clearRect(bm, dx, dy + size - 1, 1, 1);
        clearRect(bm, dx + size - 1, dy + size - 1, 1, 1);
      }
      return;
    }
    case "streak": {
      const th = Math.max(1, Math.round((1 + Math.floor(d * 2.99)) * mix(1, S, 0.5)));
      const len = Math.max(4, Math.round(L * mix(0.4, 1, b)));
      const x0 = c * (L - len);
      const yc = 1 + fract(b * 13.7) * Math.max(P - th - 2, 0);
      const broken = fract(d * 57.1) >= 0.55;
      const bead = Math.max(2, Math.round(7 * S));
      for (let off = 0; off < len; off += bead) {
        if (broken && hash2(Math.floor(off / bead), m.seg + m.rowId * 7, m.seed) < 0.28) continue;
        fill(bm, x + x0 + off, y + yc, Math.min(bead, len - off), th);
      }
    }
  }
}

const fract = (v: number): number => v - Math.floor(v);

export interface MarkOptions {
  seed: number;
  /** Mark size relative to the hero's at 1440 px wide. */
  scale?: number;
  /** Density of the streak layer; defaults to the periphery of `density`. */
  streak?: Density;
}

function drawLayer(
  target: Bitmap,
  layer: LayerSpec,
  index: number,
  density: Density,
  opts: Required<Pick<MarkOptions, "seed" | "scale">> & { streak?: Density },
): void {
  const { seed, scale: S } = opts;
  const layerSeed = Math.round(index * 17.3 + 1.7);
  const oy = layer.offY * S;
  const bandSize = Math.max(8, layer.band * S);
  const fall = layer.fall ?? [9, 10];
  const isStreak = layer.kind === "streak";
  const first = Math.floor(oy / bandSize) - 1;
  const last = Math.floor((target.height + oy) / bandSize) + 1;

  for (let band = first; band <= last; band++) {
    const hb = hash2(band, layerSeed + 91, seed);
    const pitch = layer.pitch[hb < 0.25 ? 0 : hb < 0.5 ? 1 : hb < 0.75 ? 2 : 3];
    const P = Math.max(pitch * S, 2.5);
    const bandTop = band * bandSize - oy;
    for (let rowIdx = 0; rowIdx * P < bandSize; rowIdx++) {
      const cellTop = bandTop + rowIdx * P;
      if (cellTop >= target.height) break;
      if (cellTop + P <= 0) continue;
      const row = band * 64 + rowIdx;
      const h0 = hash2(row, layerSeed, seed);
      const h1 = hash2(row + 41, layerSeed + 13, seed);
      const h2 = hash2(row + 83, layerSeed + 29, seed);
      const rh = hash2(row + 7, layerSeed + 3, seed);
      const segLen = Math.max(Math.floor(mix(layer.seg[0], layer.seg[1], h0 * h0) * S + 0.5), 6);
      const xoff = Math.floor(h1 * segLen * 4);
      // Streak rows sit slightly off their grid, as if they had been gliding.
      const slide = isStreak && h2 > 0.45 ? Math.round((h2 - 0.45) * 60 * S) : 0;

      for (let seg = Math.floor((xoff - slide) / segLen); seg * segLen - xoff + slide < target.width; seg++) {
        const cx0 = seg * segLen - xoff + slide;
        if (cx0 + segLen <= 0) continue;
        const sx = cx0 + segLen / 2;
        const sy = cellTop + P / 2;
        const d = density(sx, sy);
        let w = d;
        if (isStreak) {
          w = opts.streak ? opts.streak(sx, sy) : smoothstep(0.02, 0.22, d) * (1 - smoothstep(0.4, 0.85, d)) * 0.9;
        }
        const pr = layer.p * smoothstep(layer.rise[0], layer.rise[1], w) * (1 - smoothstep(fall[0], fall[1], w));
        if (pr <= 0.002) continue;
        if (hash3(seg, row, 1, seed + layerSeed) > pr) continue;
        drawMark({
          bm: target,
          kind: layer.kind,
          x: cx0,
          y: cellTop,
          segLen,
          pitch: P,
          scale: S,
          paper: !!layer.paper,
          dense: smoothstep(0.2, 0.9, w),
          rh,
          b: hash3(seg, row, 2, seed + layerSeed),
          c: hash3(seg, row, 3, seed + layerSeed),
          d: hash3(seg, row, 4, seed + layerSeed),
          seg,
          rowId: row,
          seed,
        });
      }
    }
  }
}

/**
 * Paint a burst of marks into `bm`: ink layers first, then the lumpy solid core
 * wherever density is high, then paper layers carving holes out of it, and
 * finally `clear` rectangles (text boxes) kept free of ink.
 */
export function paintMarks(
  bm: Bitmap,
  density: Density,
  opts: MarkOptions & { clear?: Rect[]; layers?: LayerSpec[] },
): void {
  const seed = opts.seed;
  const scale = opts.scale ?? 1;
  const layers = opts.layers ?? DITHER_LAYERS;
  const resolved = { seed, scale, streak: opts.streak };

  // The density is sampled once per pixel for the solid core; cache it on a coarse grid.
  const cell = 4;
  const gw = Math.ceil(bm.width / cell) + 2;
  const gh = Math.ceil(bm.height / cell) + 2;
  const grid = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) grid[gy * gw + gx] = density((gx - 0.5) * cell, (gy - 0.5) * cell);
  }
  const sample: Density = (x, y) => {
    const fx = x / cell + 0.5;
    const fy = y / cell + 0.5;
    const ix = clamp(Math.floor(fx), 0, gw - 2);
    const iy = clamp(Math.floor(fy), 0, gh - 2);
    const tx = fx - ix;
    const ty = fy - iy;
    const a = grid[iy * gw + ix];
    const b = grid[iy * gw + ix + 1];
    const c = grid[(iy + 1) * gw + ix];
    const d = grid[(iy + 1) * gw + ix + 1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };

  const paper = createBitmap(bm.width, bm.height);
  layers.forEach((layer, i) => drawLayer(layer.paper ? paper : bm, layer, i, sample, resolved));

  // The core: a lumpy, horizontally smeared mass of solid ink wherever density is high.
  const solidAt = SOLID_AT;
  for (let y = 0; y < bm.height; y++) {
    for (let x = 0; x < bm.width; x++) {
      const dv = sample(x, y);
      if (dv < solidAt - 0.2) continue;
      const lump = vnoise(x / (70 * (opts.scale ?? 1)) + seed, y / (9 * (opts.scale ?? 1)), seed);
      if (dv > solidAt + (lump - 0.5) * 0.3) bm.data[y * bm.width + x] = 1;
    }
  }
  for (let i = 0; i < bm.data.length; i++) if (paper.data[i]) bm.data[i] = 0;

  for (const r of opts.clear ?? []) clearRect(bm, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
}

// ─── Variants ────────────────────────────────────────────────────────────────

export interface PaintSpec {
  seed: number;
  /** edge, echo: thin toward both ends (edge) or both sides (echo) instead of running to the box's edge. */
  fadeEnds?: boolean;
  /** How much ink, 0..1.2. */
  level?: number;
  /** Mark size, 1 = the hero's. */
  scale?: number;
  clear?: Rect[];
}

export function paintCorner(width: number, height: number, corner: Corner, spec: PaintSpec): Bitmap {
  const bm = createBitmap(width, height);
  const level = spec.level ?? 1;
  paintMarks(bm, cornerDensity(bm.width, bm.height, corner, level, spec.seed), { ...spec, scale: spec.scale ?? 0.8 });
  return bm;
}

export function paintEdge(width: number, height: number, edge: Edge, spec: PaintSpec): Bitmap {
  const bm = createBitmap(width, height);
  const depth = edge === "top" || edge === "bottom" ? bm.height : bm.width;
  paintMarks(bm, edgeDensity(bm.width, bm.height, edge, depth, spec.level ?? 1, spec.seed, spec.fadeEnds), {
    ...spec,
    scale: spec.scale ?? 0.8,
  });
  return bm;
}

/** A sphere lit from the upper left, ordered-dithered to 1 bit, with a dotted rim. */
export function paintSphere(width: number, height: number, spec: Pick<PaintSpec, "seed" | "level">): Bitmap {
  const bm = createBitmap(width, height);
  const cx = bm.width / 2;
  const cy = bm.height / 2;
  const R = Math.max(1, Math.min(cx, cy) - 0.5);
  const lx = -0.46;
  const ly = -0.56;
  const lz = Math.sqrt(1 - lx * lx - ly * ly);
  const gain = spec.level ?? 1;
  for (let y = 0; y < bm.height; y++) {
    for (let x = 0; x < bm.width; x++) {
      const dx = (x + 0.5 - cx) / R;
      const dy = (y + 0.5 - cy) / R;
      const r2 = dx * dx + dy * dy;
      if (r2 > 1) continue;
      const nz = Math.sqrt(1 - r2);
      const lambert = Math.max(0, dx * lx + dy * ly + nz * lz);
      const rim = Math.pow(1 - nz, 4) * 0.35;
      let v = (0.04 + 1.02 * Math.pow(lambert, 0.85) + rim) * gain;
      // A dotted rim keeps the dark side from vanishing.
      if (r2 > 0.9) v = Math.max(v, 0.42 * smoothstep(0.9, 0.97, r2));
      if (v > bayerThreshold(x, y)) bm.data[y * bm.width + x] = 1;
    }
  }
  return bm;
}

/** Marks scattered around, and never inside, a sphere of radius `inner` centred in the box. */
export function paintHalo(width: number, height: number, inner: number, spec: PaintSpec): Bitmap {
  const bm = createBitmap(width, height);
  const gap = 3;
  const cx = bm.width / 2;
  const cy = bm.height / 2;
  paintMarks(bm, haloDensity(bm.width, bm.height, inner, spec.level ?? 1, spec.seed), {
    ...spec,
    scale: spec.scale ?? 0.6,
  });
  for (let y = 0; y < bm.height; y++) {
    for (let x = 0; x < bm.width; x++) {
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) < inner + gap) bm.data[y * bm.width + x] = 0;
    }
  }
  return bm;
}

export interface EchoSpec extends PaintSpec {
  /** 1 where the Hypher mark is, same size as the bitmap; the void, left clear. Omit for no void. */
  voidMask?: Uint8Array | null;
  /** The mark's width in px: sizes the burst around it. */
  voidWidth: number;
}

/** Where the echo's burst sits, in a box of this size: centred, a bit below the middle. */
export function echoBurst(width: number, height: number, voidWidth: number) {
  const voidH = voidWidth * MARK_ASPECT;
  return { cx: width / 2, cy: height * 0.6, voidW: voidWidth, voidH, unit: voidWidth };
}

/**
 * A smaller echo of the hero: the same cloud around a void in the shape of the
 * Hypher mark, solid ink hugging the void, fading out toward the top and the
 * sides. Uses the hero's own density field.
 */
export function paintEcho(width: number, height: number, spec: EchoSpec): Bitmap {
  const bm = createBitmap(width, height);
  const burst = echoBurst(bm.width, bm.height, spec.voidWidth);
  const input: FieldInput = { width: bm.width, height: bm.height, burst, guards: [], scale: spec.scale ?? 1 };
  const level = spec.level ?? 1;
  const out: [number, number] = [0, 0];
  // Fade toward the top edge of the box so the burst has no hard lid, and toward the sides if asked.
  const frame = (x: number, y: number): number =>
    smoothstep(0, bm.height * 0.38, y) *
    (spec.fadeEnds ? smoothstep(0, bm.width * 0.14, x) * (1 - smoothstep(bm.width * 0.86, bm.width, x)) : 1);
  const density: Density = (x, y) => {
    densityAt(x, y, input, FIELD_TIME, 1, out);
    return out[0] * level * frame(x, y);
  };
  const streak: Density = (x, y) => {
    densityAt(x, y, input, FIELD_TIME, 1, out);
    return out[1] * frame(x, y);
  };
  paintMarks(bm, density, { ...spec, scale: spec.scale ?? 0.9, streak });

  const mask = spec.voidMask;
  if (mask && mask.length === bm.data.length) {
    // The void is clear; a rim of solid ink hugs it wherever the cloud is thick.
    const sd = signedDistance(mask, bm.width, bm.height);
    const rimW = Math.max(6, spec.voidWidth * 0.045);
    for (let y = 0; y < bm.height; y++) {
      for (let x = 0; x < bm.width; x++) {
        const i = y * bm.width + x;
        if (mask[i]) {
          bm.data[i] = 0;
          continue;
        }
        const wob = rimW * (1 + (vnoise(x / 9, y / 9, spec.seed + 3) - 0.5) * 0.9);
        if (sd[i] < wob && density(x, y) > 0.45) bm.data[i] = 1;
      }
    }
  }
  return bm;
}
