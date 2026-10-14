// Pure helpers for the hero dither field: where the void goes, how tall the
// field is, and how to read the page's ink colour. All lengths are CSS px and
// all boxes are in canvas-local coordinates (origin top-left, y down).

import { DITHER_TUNING } from "./ditherFieldShader";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** The "bridge": two rounded lobes joined by a narrower neck, around the copy. */
export interface VoidGeometry {
  center: [number, number];
  /** Half size of each lobe. */
  lobeHalf: [number, number];
  /** Distance from the centre to each lobe's centre, along x. */
  lobeX: number;
  /** Half size of the neck between the lobes. */
  neckHalf: [number, number];
  /** Lobe corner radius. */
  radius: number;
  /** Rectangle around the copy that never receives ink. */
  guardHalf: [number, number];
  guardRadius: number;
}

export interface Band {
  /** Vertical centre of the dense band. */
  y: number;
  /** Gaussian sigma of the band. */
  sigma: number;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Gap between the copy and the nearest ink, at the neck. */
export function guardMargin(copy: Box): number {
  return clamp(copy.width * 0.03, 12, 22);
}

/** How far below the copy the field extends before the CSS mask finishes fading it. */
export function belowCopy(copy: Box): number {
  return clamp(copy.height * 0.4, 110, 170);
}

/** Field height, measured from the top of the hero section. */
export function fieldHeight(copy: Box): number {
  return Math.round(copy.y + copy.height + belowCopy(copy));
}

export function bandFor(copy: Box): Band {
  return {
    y: copy.y + copy.height * 0.6,
    sigma: Math.max(170, copy.height * 0.5 + 30),
  };
}

/**
 * Void sized from the copy's measured box. It is wider than the copy by a
 * share of the free space on each side (so on a phone it can only be as wide
 * as the screen), taller at the lobes than at the neck, and always contains
 * the guard rectangle with room to spare for the frayed edge.
 */
export function computeVoidGeometry(copy: Box, canvas: Size): VoidGeometry {
  const cx = copy.x + copy.width / 2;
  const cy = copy.y + copy.height / 2;
  const margin = guardMargin(copy);

  const free = Math.max(0, (canvas.width - copy.width) / 2);
  const padX = clamp(free * 0.24, margin + 18, 120);
  const neckPadY = margin + DITHER_TUNING.fray * 0.8; // the frayed edge must not reach the guard
  // Keep the lobes' top edge clear of the CSS mask that fades the field in under the header.
  const lobePadY = clamp(copy.height * 0.2, neckPadY + 8, Math.max(neckPadY + 8, Math.min(96, copy.y - 40)));

  const outerHalfW = copy.width / 2 + padX;
  const lobeHalfW = outerHalfW * 0.36;
  const lobeHalf: [number, number] = [lobeHalfW, copy.height / 2 + lobePadY];
  const neckHalf: [number, number] = [outerHalfW - lobeHalfW, copy.height / 2 + neckPadY];

  // Where the guard would stop just short of the canvas edge, run it past the
  // edge instead: a few px of ink beside the copy would only be slivers.
  let guardHalfW = copy.width / 2 + margin;
  if (Math.min(cx - guardHalfW, canvas.width - (cx + guardHalfW)) < 16) {
    guardHalfW = Math.max(guardHalfW, cx + 24, canvas.width - cx + 24);
  }

  return {
    center: [cx, cy],
    lobeHalf,
    lobeX: outerHalfW - lobeHalfW,
    neckHalf,
    radius: Math.min(lobeHalf[0] * 0.85, lobeHalf[1] * 0.5, 120),
    guardHalf: [guardHalfW, copy.height / 2 + margin],
    guardRadius: margin * 0.8,
  };
}

/** Premultiplied rgba (0..1) from a CSS colour string, or the fallback. */
export function parseCssColor(
  value: string,
  alpha: number,
  fallback: [number, number, number] = [0.067, 0.067, 0.067],
): [number, number, number, number] {
  const rgb = readRgb(value.trim()) ?? fallback;
  return [rgb[0] * alpha, rgb[1] * alpha, rgb[2] * alpha, alpha];
}

function readRgb(value: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
  }
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(value);
  if (fn) {
    return [Number(fn[1]) / 255, Number(fn[2]) / 255, Number(fn[3]) / 255];
  }
  return null;
}
