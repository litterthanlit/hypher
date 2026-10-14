// The void is the Hypher mark: the real brand path, drawn once into a 2D canvas
// and turned into a signed distance texture. The shader samples it for a crisp
// edge that can be bitten and frayed per pixel, and for distances.

import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import type { Burst } from "./ditherGeometry";

/** Distance range encoded in the texture, px each side of the edge. */
export const VOID_RANGE = 48;
/** Margin of empty space around the mark inside the texture, px. */
export const VOID_MARGIN = 56;
/** Texels per CSS px. */
export const VOID_TEXELS = 2;

const MARK_VIEWBOX_W = 397;

export interface VoidTexture {
  data: Uint8Array;
  width: number;
  height: number;
  /** Texture rectangle in canvas CSS px. */
  origin: [number, number];
  size: [number, number];
}

function chamfer(d: Float32Array, w: number, h: number): void {
  const diag = Math.SQRT2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) {
        v = Math.min(v, d[i - w] + 1);
        if (x > 0) v = Math.min(v, d[i - w - 1] + diag);
        if (x < w - 1) v = Math.min(v, d[i - w + 1] + diag);
      }
      d[i] = v;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < h - 1) {
        v = Math.min(v, d[i + w] + 1);
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + diag);
        if (x > 0) v = Math.min(v, d[i + w - 1] + diag);
      }
      d[i] = v;
    }
  }
}

/**
 * Signed distance, in texels, from a 0/1 mask: negative inside, positive
 * outside, about 0 at the edge. Two-pass chamfer, so within a few percent.
 */
export function signedDistance(inside: Uint8Array, w: number, h: number): Float32Array {
  const far = 1e6;
  const dOut = new Float32Array(w * h);
  const dIn = new Float32Array(w * h);
  for (let i = 0; i < inside.length; i++) {
    dOut[i] = inside[i] ? 0 : far;
    dIn[i] = inside[i] ? far : 0;
  }
  chamfer(dOut, w, h);
  chamfer(dIn, w, h);
  const sd = new Float32Array(w * h);
  for (let i = 0; i < sd.length; i++) {
    sd[i] = inside[i] ? -(dIn[i] - 0.5) : dOut[i] - 0.5;
  }
  return sd;
}

/** Pack distances (texels) into bytes: 0.5 is the edge, 0 and 1 are ∓range. */
export function encodeSdf(sd: Float32Array, texelsPerPx = VOID_TEXELS, range = VOID_RANGE): Uint8Array {
  const out = new Uint8Array(sd.length);
  for (let i = 0; i < sd.length; i++) {
    const v = 0.5 + sd[i] / texelsPerPx / (2 * range);
    out[i] = Math.round(Math.min(1, Math.max(0, v)) * 255);
  }
  return out;
}

/** Texture rectangle (canvas CSS px) and texel size for a burst's void. */
export function voidTextureRect(burst: Burst): { origin: [number, number]; width: number; height: number; size: [number, number] } {
  const width = Math.ceil((burst.voidW + 2 * VOID_MARGIN) * VOID_TEXELS);
  const height = Math.ceil((burst.voidH + 2 * VOID_MARGIN) * VOID_TEXELS);
  return {
    origin: [burst.cx - burst.voidW / 2 - VOID_MARGIN, burst.cy - burst.voidH / 2 - VOID_MARGIN],
    width,
    height,
    size: [width / VOID_TEXELS, height / VOID_TEXELS],
  };
}

/** Browser only: draw the mark and build its distance texture. Null if the browser can't. */
export function renderVoidTexture(burst: Burst): VoidTexture | null {
  if (typeof document === "undefined" || typeof Path2D === "undefined") return null;
  const rect = voidTextureRect(burst);
  const canvas = document.createElement("canvas");
  canvas.width = rect.width;
  canvas.height = rect.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  const k = (burst.voidW / MARK_VIEWBOX_W) * VOID_TEXELS;
  ctx.setTransform(k, 0, 0, k, VOID_MARGIN * VOID_TEXELS, VOID_MARGIN * VOID_TEXELS);
  ctx.fillStyle = "#000";
  ctx.fill(new Path2D(HYPHER_MARK_PATH));

  let rgba: Uint8ClampedArray;
  try {
    rgba = ctx.getImageData(0, 0, rect.width, rect.height).data;
  } catch {
    return null;
  }
  const inside = new Uint8Array(rect.width * rect.height);
  for (let i = 0; i < inside.length; i++) inside[i] = rgba[i * 4 + 3] > 127 ? 1 : 0;

  return {
    data: encodeSdf(signedDistance(inside, rect.width, rect.height)),
    width: rect.width,
    height: rect.height,
    origin: rect.origin,
    size: rect.size,
  };
}
