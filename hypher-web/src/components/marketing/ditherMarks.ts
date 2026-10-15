// The mark vocabulary of the dither burst, baked into a threshold map.
//
// The hero we built earlier drew a burst of 1-bit ink: horizontal bars, notched blocks,
// bold x-crosses, dots and thin streaks, each on its own grid, with bled edges, a solid core
// and paper scratches carved out of it. Its table of layers (`DITHER_LAYERS`) is ported here
// to a grid of cells about 3-4 CSS px wide.
//
// Instead of testing a density against a random number per cell, the map is baked once per
// layout: every mark is stamped into `thr` with the density at which it is born. At run time a
// cell is ink when the density there is above its `thr` (ordered thresholding: the same idea as a
// Bayer matrix, but the matrix is made of marks). Cells no mark covers fall back to a real 8x8
// Bayer matrix, which only fires in dense areas, so a dense region fills in and goes solid.
// `thr` is rank-normalised, so a density of 0.3 inks about 30% of the cells: a density field
// reads as the tone it says it is, whatever the marks do.
//
// `hole` is the paper layers: the density above which a cell is carved back to paper.
//
// Pure and deterministic for a given seed. Nothing here touches the DOM.

/** Integer hash of two coordinates and a seed, in [0, 1). */
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Smooth value noise in [0, 1]. */
export function vnoise(x: number, y: number, seed: number): number {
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

/** Three octaves of value noise, in [0, 1]. */
export function fbm(x: number, y: number, seed: number): number {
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
/** 4x4 Bayer ranks, 0..15, each used once. */
export const BAYER_4: readonly number[] = bayerMatrix(4);

/** The 8x8 Bayer matrix as thresholds in bytes (1..255), for the painter's inner loop. */
export const BAYER_8_BYTES: Uint8Array = Uint8Array.from(BAYER_8, (v) => Math.round(((v + 0.5) / 64) * 255));

/** Bayer threshold in (0, 1) at a cell. */
export function bayerThreshold(x: number, y: number): number {
  return (BAYER_8[(y & 7) * 8 + (x & 7)] + 0.5) / 64;
}

// ─── Layers ──────────────────────────────────────────────────────────────────

export type MarkKind = "bar" | "block" | "cross" | "dot" | "streak";

export interface LayerSpec {
  kind: MarkKind;
  /** Paper layers carve holes out of ink instead of adding ink. */
  paper?: boolean;
  /**
   * Row height in cells. Four values: each horizontal band (`band` cells tall) of the map picks one
   * of them, so row heights change from band to band instead of sitting on one lattice.
   */
  pitch: [number, number, number, number];
  /** Band height, cells. */
  band: number;
  /** Vertical offset of the grid, cells. */
  offY: number;
  /** Segment length range, cells. Each segment holds at most one mark. */
  seg: [number, number];
  /** The density at which a mark is born (ink layers) or carved away (paper layers). */
  birth: [number, number];
  /** Chance that a segment holds a mark. */
  p: number;
}

// Ported from the hero's DITHER_LAYERS (px at 1440 wide) to cells of about 3.5 px. Ink layers first,
// coarse to fine, then the paper layers.
export const MARK_LAYERS: readonly LayerSpec[] = [
  { kind: "bar", pitch: [2, 3, 3, 4], band: 20, offY: 0, seg: [5, 26], birth: [0.06, 0.6], p: 0.75 },
  { kind: "bar", pitch: [1, 1, 2, 2], band: 14, offY: 5, seg: [6, 34], birth: [0.3, 0.88], p: 0.42 },
  { kind: "block", pitch: [5, 6, 7, 8], band: 28, offY: 2, seg: [7, 15], birth: [0.05, 0.5], p: 0.5 },
  { kind: "block", pitch: [2, 3, 3, 4], band: 20, offY: 1, seg: [3, 8], birth: [0.04, 0.42], p: 0.5 },
  { kind: "cross", pitch: [5, 5, 5, 6], band: 28, offY: 1, seg: [6, 12], birth: [0.03, 0.3], p: 0.13 },
  { kind: "dot", pitch: [2, 2, 3, 3], band: 26, offY: 0, seg: [3, 9], birth: [0.02, 0.16], p: 0.3 },
  { kind: "streak", pitch: [2, 2, 2, 2], band: 26, offY: 1, seg: [14, 60], birth: [0.05, 0.32], p: 0.34 },
  { kind: "bar", paper: true, pitch: [1, 2, 2, 3], band: 16, offY: 0, seg: [8, 40], birth: [0.55, 0.96], p: 0.28 },
  { kind: "cross", paper: true, pitch: [6, 6, 6, 7], band: 28, offY: 2, seg: [6, 12], birth: [0.58, 0.96], p: 0.06 },
  { kind: "bar", paper: true, pitch: [4, 5, 6, 7], band: 20, offY: 1, seg: [8, 24], birth: [0.62, 0.98], p: 0.1 },
  { kind: "dot", paper: true, pitch: [2, 3, 3, 3], band: 18, offY: 1, seg: [3, 8], birth: [0.52, 0.96], p: 0.14 },
];

/** Where the Bayer filler starts: below this density only marks show. */
export const FILLER_FROM = 0.55;

export interface MarkMap {
  cols: number;
  rows: number;
  /** Ink where density (0..255) is above this. Rank-normalised: coverage at density d is about d. */
  thr: Uint8Array;
  /** Paper where density (0..255) is above this. 255 = never. */
  hole: Uint8Array;
}

const fract = (v: number): number => v - Math.floor(v);

interface Stamp {
  /** Smallest birth so far wins. */
  target: Float32Array;
  cols: number;
  rows: number;
  birth: number;
}

function put(s: Stamp, x: number, y: number): void {
  if (x < 0 || y < 0 || x >= s.cols || y >= s.rows) return;
  const i = y * s.cols + x;
  if (s.birth < s.target[i]) s.target[i] = s.birth;
}

function rect(s: Stamp, x: number, y: number, w: number, h: number): void {
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) put(s, xx, yy);
}

/** Everything one segment needs to draw its mark. Random numbers are in [0, 1). */
interface Cell {
  x: number;
  y: number;
  /** Segment length and row pitch, cells. */
  len: number;
  pitch: number;
  rowRand: number;
  a: number;
  b: number;
  c: number;
  d: number;
  seg: number;
  rowId: number;
  seed: number;
}

/** A bar: a few cells tall, ends chamfered when big enough, one end sometimes ragged (the bleed). */
function stampBar(s: Stamp, m: Cell): void {
  const h = Math.max(1, Math.round(m.pitch * mix(0.4, 0.95, m.rowRand)));
  const len = clamp(Math.round(m.len * mix(0.3, 1, m.a)), Math.min(3, m.len), m.len);
  const x0 = m.x + Math.round(m.b * (m.len - len));
  const y0 = m.y + Math.round((m.pitch - h) * m.c);
  const chamfer = h >= 2 && len >= 4;
  // Bleed: now and then one end loses a cell on its top or bottom row, like a re-thresholded scan.
  const ragged = m.d > 0.55 && len >= 5;
  const raggedX = m.b > 0.5 ? x0 + len - 1 : x0;
  const raggedY = m.a > 0.5 ? y0 : y0 + h - 1;
  for (let yy = y0; yy < y0 + h; yy++) {
    for (let xx = x0; xx < x0 + len; xx++) {
      const edgeX = xx === x0 || xx === x0 + len - 1;
      const edgeY = yy === y0 || yy === y0 + h - 1;
      if (chamfer && edgeX && edgeY) continue;
      if (ragged && xx === raggedX && yy === raggedY) continue;
      put(s, xx, yy);
    }
  }
}

function stampBlock(s: Stamp, m: Cell): void {
  const bw = Math.max(2, Math.round(m.len * mix(0.55, 0.95, m.a)));
  const bh = Math.max(2, Math.round(m.pitch * mix(0.7, 0.96, m.d)));
  const bx = m.x + Math.round(m.b * (m.len - bw));
  const by = m.y + Math.round((m.pitch - bh) / 2);
  // Notched at a corner: stamp the block as the L-shape that is left.
  const nw = Math.max(1, Math.round(bw * 0.22));
  const nh = Math.max(1, Math.round(bh * 0.3));
  const right = fract(m.a * 91.7) >= 0.5;
  const bottom = fract(m.d * 57.3) >= 0.5;
  const nx0 = right ? bx + bw - nw : bx;
  const ny0 = bottom ? by + bh - nh : by;
  for (let yy = by; yy < by + bh; yy++) {
    for (let xx = bx; xx < bx + bw; xx++) {
      if (xx >= nx0 && xx < nx0 + nw && yy >= ny0 && yy < ny0 + nh) continue;
      put(s, xx, yy);
    }
  }
}

function stampCross(s: Stamp, m: Cell): void {
  const size = m.pitch >= 5 ? 5 : 3;
  const cx = m.x + Math.round(m.len * 0.5 + (m.c - 0.5) * Math.max(m.len - size, 0) * 0.7);
  const cy = m.y + Math.floor(m.pitch / 2);
  const half = (size - 1) / 2;
  const plus = m.d >= 0.8;
  for (let k = -half; k <= half; k++) {
    if (plus) {
      put(s, cx + k, cy);
      put(s, cx, cy + k);
    } else {
      put(s, cx + k, cy + k);
      put(s, cx + k, cy - k);
    }
  }
}

function stampDot(s: Stamp, m: Cell): void {
  const big = m.b > 0.82;
  const dx = m.x + 1 + Math.round(m.c * Math.max(m.len - 3, 0));
  const dy = m.y + Math.round((m.pitch - 1) * m.d);
  if (!big) {
    put(s, dx, dy);
    return;
  }
  // 2x2 with a corner off.
  put(s, dx, dy);
  put(s, dx + 1, dy);
  put(s, dx, dy + 1);
}

function stampStreak(s: Stamp, m: Cell): void {
  const th = m.d > 0.9 ? 2 : 1;
  const len = Math.max(4, Math.round(m.len * mix(0.4, 1, m.a)));
  const x0 = m.x + Math.round(m.c * (m.len - len));
  const y0 = m.y + Math.round(fract(m.a * 13.7) * Math.max(m.pitch - th, 0));
  const broken = fract(m.d * 57.1) >= 0.55;
  const bead = 3 + Math.floor(m.b * 3);
  for (let off = 0; off < len; off += bead) {
    if (broken && hash2(Math.floor(off / bead), m.seg + m.rowId * 7, m.seed) < 0.3) continue;
    rect(s, x0 + off, y0, Math.min(bead, len - off), th);
  }
}

function stampMark(s: Stamp, kind: MarkKind, m: Cell): void {
  switch (kind) {
    case "bar":
      return stampBar(s, m);
    case "block":
      return stampBlock(s, m);
    case "cross":
      return stampCross(s, m);
    case "dot":
      return stampDot(s, m);
    case "streak":
      return stampStreak(s, m);
  }
}

/**
 * Lay one layer over the map: rows grouped into bands, each band with its own row height; each row cut
 * into segments of random length that hold a mark with some chance, born at a random density.
 */
function layLayer(target: Float32Array, cols: number, rows: number, layer: LayerSpec, index: number, seed: number): void {
  const layerSeed = Math.round(index * 17.3 + 1.7);
  const first = Math.floor(-layer.offY / layer.band) - 1;
  const last = Math.floor((rows + layer.offY) / layer.band) + 1;
  const stamp: Stamp = { target, cols, rows, birth: 1 };

  for (let band = first; band <= last; band++) {
    const hb = hash2(band, layerSeed + 91, seed);
    const pitch = layer.pitch[hb < 0.25 ? 0 : hb < 0.5 ? 1 : hb < 0.75 ? 2 : 3];
    const bandTop = band * layer.band - layer.offY;
    for (let rowIdx = 0; rowIdx * pitch < layer.band; rowIdx++) {
      const cellTop = bandTop + rowIdx * pitch;
      if (cellTop >= rows) break;
      if (cellTop + pitch <= 0) continue;
      const row = band * 64 + rowIdx;
      const h0 = hash2(row, layerSeed, seed);
      const h1 = hash2(row + 41, layerSeed + 13, seed);
      const rowRand = hash2(row + 7, layerSeed + 3, seed);
      const len = Math.max(Math.round(mix(layer.seg[0], layer.seg[1], h0 * h0)), 2);
      const xoff = Math.floor(h1 * len * 4);
      for (let seg = Math.floor(-xoff / len); seg * len - xoff < cols; seg++) {
        const cx0 = seg * len - xoff;
        if (cx0 + len <= 0) continue;
        const r = (k: number) => hash2(seg, row + k * 101, seed + layerSeed * 3);
        if (r(1) > layer.p) continue;
        stamp.birth = mix(layer.birth[0], layer.birth[1], Math.pow(r(2), 1.3));
        stampMark(stamp, layer.kind, {
          x: cx0,
          y: cellTop,
          len,
          pitch,
          rowRand,
          a: r(3),
          b: r(4),
          c: r(5),
          d: r(6),
          seg,
          rowId: row,
          seed,
        });
      }
    }
  }
}

/** Replace each value by its rank among all values, so that a share `d` of them lies below `d`. */
export function rankNormalize(values: Float32Array): Uint8Array {
  const bins = 2048;
  const hist = new Uint32Array(bins);
  for (let i = 0; i < values.length; i++) hist[Math.min(bins - 1, Math.floor(values[i] * bins))]++;
  const rank = new Float32Array(bins);
  let seen = 0;
  for (let b = 0; b < bins; b++) {
    rank[b] = (seen + hist[b] / 2) / values.length;
    seen += hist[b];
  }
  const out = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = Math.round(rank[Math.min(bins - 1, Math.floor(values[i] * bins))] * 255);
  return out;
}

/** Bake the vocabulary into a threshold map for a grid of `cols` x `rows` cells. */
export function buildMarkMap(cols: number, rows: number, seed = 1, layers: readonly LayerSpec[] = MARK_LAYERS): MarkMap {
  const n = cols * rows;
  const ink = new Float32Array(n);
  // Cells no mark covers wait for the Bayer filler, which only fires in dense areas.
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) ink[y * cols + x] = mix(FILLER_FROM, 0.999, bayerThreshold(x, y));
  const paper = new Float32Array(n).fill(2);

  layers.forEach((layer, index) => layLayer(layer.paper ? paper : ink, cols, rows, layer, index, seed));

  const hole = new Uint8Array(n);
  for (let i = 0; i < n; i++) hole[i] = paper[i] >= 1.5 ? 255 : Math.round(Math.min(1, paper[i]) * 255);
  return { cols, rows, thr: rankNormalize(ink), hole };
}

/** Share of cells that are ink at density `d` (0..1). For tests and tuning. */
export function coverageAt(map: MarkMap, d: number): number {
  const level = d * 255;
  let ink = 0;
  for (let i = 0; i < map.thr.length; i++) if (level > map.thr[i]) ink++;
  return ink / map.thr.length;
}
