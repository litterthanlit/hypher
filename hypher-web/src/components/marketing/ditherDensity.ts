// The slow, large-scale half of the dither poster: how much ink there should be
// at each point. It is computed on the CPU into a small RGBA texture (one texel
// per FIELD_CELL px) and sampled by the fragment shader, which decides where
// the individual marks go. Pure, deterministic, and cheap enough to refresh
// ten times a second.
//
// Shape, from the reference poster, in units of the void's width `u`:
//   * a dense core: a wide ellipse (about 2.3 : 1) centred just below the void,
//   * a plume reaching up and to the right,
//   * a faint wide halo, and a thin tail of streaks out to the left along the
//     void's centre line,
//   * a cloudy, lumpy boundary (fbm, stretched along x), never a smooth ramp,
//   * zero density near the copy, feathered back in over a few tens of px.
//
// Channels written: R = ink density / FIELD_MAX, G = streak weight.

import { type Burst, type Rect, distToRect, guardFeather } from "./ditherGeometry";

export const FIELD_CELL = 8;
export const FIELD_MAX = 1.25;

export const DENSITY = {
  // Core ellipse (units of u).
  coreDx: 0, // centre sits a little left of, and below, the void centre
  coreDy: 0.05,
  coreAxLeft: 0.76,
  coreAxRight: 0.98,
  coreAyUp: 0.62, // reaches further above the void than below it
  coreAyDown: 0.4,
  coreExp: 2.5, // >2 = flatter top, steeper shoulders
  coreAmp: 1.25,
  // Wide halo.
  wideAx: 2.6,
  wideAy: 0.8,
  wideAmp: 0.11,
  // Plume to the upper right.
  plumeX: 0.6,
  plumeY: -0.72,
  plumeAx: 0.25,
  plumeAy: 0.38,
  plumeAmp: 0.45,
  // Lumps: noise features (units of u) and strength.
  lumpX: 0.5,
  lumpY: 0.2,
  warp: 0.42, // how far the noise pushes the boundary in or out
  drift: 0.04, // noise units per second
  // Bottom edge: density at the very bottom, as a share of what it would be.
  bottomKeep: 0.7,
  bottomFade: 150,
} as const;

export interface FieldInput {
  width: number;
  height: number;
  burst: Burst;
  /** Text boxes, canvas-local, unexpanded. */
  guards: Rect[];
  /** Mark scale (see markScale). */
  scale: number;
}

export function fieldDims(width: number, height: number): { fw: number; fh: number } {
  return { fw: Math.max(2, Math.ceil(width / FIELD_CELL)), fh: Math.max(2, Math.ceil(height / FIELD_CELL)) };
}

function hash2(ix: number, iy: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number): number {
  let s = 0;
  let a = 0.5;
  for (let i = 0; i < 3; i++) {
    s += a * vnoise(x, y);
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.2;
    a *= 0.5;
  }
  return s / 0.875;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Ink density and streak weight at a canvas point. `reveal` is the intro
 * (0 = nothing, 1 = fully burst), growing outward from the void.
 */
export function densityAt(
  x: number,
  y: number,
  input: FieldInput,
  time: number,
  reveal: number,
  out: [number, number] = [0, 0],
): [number, number] {
  const { burst, guards, scale, height } = input;
  const u = burst.unit;
  const C = DENSITY;
  const dx = (x - burst.cx) / u;
  const dy = (y - burst.cy) / u;

  // Cloudy boundary: stretch the noise along x, drift it slowly, push the radius in and out.
  const nx = dx / C.lumpX + time * C.drift;
  const ny = dy / C.lumpY - time * C.drift * 0.4;
  const n = fbm(nx + 3.1, ny + 7.7);
  const warp = 1 - C.warp + C.warp * 2 * n; // 0.65 .. 1.35

  const cdy = dy - C.coreDy;
  const rc = Math.hypot((dx - C.coreDx) / (dx < C.coreDx ? C.coreAxLeft : C.coreAxRight), cdy / (cdy < 0 ? C.coreAyUp : C.coreAyDown)) * warp;
  let base = C.coreAmp * Math.exp(-Math.pow(rc, C.coreExp));

  const rw = Math.hypot(dx / C.wideAx, dy / C.wideAy) * (0.8 + 0.4 * (1 - n));
  base += C.wideAmp * Math.exp(-rw * rw);

  const rp = Math.hypot((dx - C.plumeX + dy * 0.25) / C.plumeAx, (dy - C.plumeY) / C.plumeAy) * warp;
  base += C.plumeAmp * Math.exp(-rp * rp);

  // A thin tail of ink running left along the void's centre line.
  const ty = dy / 0.28;
  base += 0.3 * Math.exp(-ty * ty) * smoothstep(-2.6, -0.9, dx) * (1 - smoothstep(-0.9, -0.5, dx));

  // Finer lumps inside the mass: heavy at the fringe, almost none in the core.
  const lump = 0.55 + 0.9 * fbm(nx * 2.1 + 40, ny * 2.1 + 12);
  let d = base * (lump + (1 - lump) * smoothstep(0.7, 1.15, base));

  // Bottom edge: still inked, just thinner.
  d *= 1 - (1 - C.bottomKeep) * smoothstep(height - C.bottomFade, height, y);

  // Streaks: the periphery of the burst, and a thin tail running left along the void's centre line.
  const periphery = smoothstep(0.02, 0.22, d) * (1 - smoothstep(0.4, 0.85, d)) * 0.9;
  const tailY = dy / 0.42;
  const tail = Math.exp(-tailY * tailY) * smoothstep(-3.2, -0.5, dx) * 0.95;
  let g = Math.max(periphery, tail);

  // Keep off the copy: zero near it, feathered back in.
  const { zero, feather } = guardFeather(scale);
  let f = 1;
  for (const r of guards) {
    f = Math.min(f, smoothstep(zero, zero + feather, distToRect(x, y, r)));
  }
  d *= f;
  g *= f;

  // Intro: the burst grows outward from the void.
  const rr = Math.hypot(dx / 1.25, dy / 0.7);
  const rv = Math.min(1, Math.max(0, (reveal * 2.3 - rr) / 0.55));
  out[0] = Math.min(d * rv, FIELD_MAX);
  out[1] = g * rv;
  return out;
}

/** Fill an RGBA texel array (row 0 = top of the canvas). */
export function fillDensityField(out: Uint8Array, input: FieldInput, time: number, reveal: number): void {
  const { fw, fh } = fieldDims(input.width, input.height);
  const tmp: [number, number] = [0, 0];
  let i = 0;
  for (let ty = 0; ty < fh; ty++) {
    const y = (ty + 0.5) * FIELD_CELL;
    for (let tx = 0; tx < fw; tx++) {
      const x = (tx + 0.5) * FIELD_CELL;
      densityAt(x, y, input, time, reveal, tmp);
      out[i++] = Math.round((tmp[0] / FIELD_MAX) * 255);
      out[i++] = Math.round(Math.min(1, tmp[1]) * 255);
      out[i++] = 0;
      out[i++] = 255;
    }
  }
}

/** Easing for the intro: fast out of the void, settling gently. */
export function introProgress(elapsed: number, duration = 1.6): number {
  const t = Math.min(1, Math.max(0, elapsed / duration));
  return 1 - Math.pow(1 - t, 2.2);
}
