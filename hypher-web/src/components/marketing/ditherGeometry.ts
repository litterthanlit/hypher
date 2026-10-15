// Pure helpers for the hero dither poster: where the burst and its void go,
// how big the marks are, and how to read the page's ink colour. All lengths are
// CSS px and all boxes are in canvas-local coordinates (origin top-left, y down).

/**
 * At this width and above the hero is a poster (copy top-left, burst right and
 * below). Under it the burst sits in its own block below the copy. Keep in
 * sync with the `min-width` media query on `.marketing-hero__poster`.
 */
export const POSTER_MIN_WIDTH = 1024;

/** Native size of the Hypher mark path (HYPHER_MARK_VIEWBOX "0 0 397 84"). */
export const MARK_ASPECT = 84 / 397;

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Burst {
  /** Centre of the void (the Hypher mark). */
  cx: number;
  cy: number;
  /** Void width and height (the mark's viewBox box). */
  voidW: number;
  voidH: number;
  /** Length the cloud's radii are measured in: the void's width, less on a phone where the void fills the screen. */
  unit: number;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** How big the marks are, relative to the 1440 px design width. */
export function markScale(width: number): number {
  return clamp(width / 1440, 0.78, 1.3);
}

/** The void is about 31% of the field width on the poster, 62% when stacked on a phone (capped on a tablet). */
export function voidWidth(width: number, poster: boolean): number {
  return poster ? width * 0.31 : Math.min(width * 0.62, 380);
}

/** Ink keeps this far from the text boxes, hard; the density field feathers well before it. */
export const GUARD_MARGIN = 10;

/** No marks inside `zero`, ramping up to full density over `feather` more px. */
export function guardFeather(scale: number): { zero: number; feather: number } {
  return { zero: clamp(30 * scale, 20, 32), feather: clamp(70 * scale, 44, 76) };
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

export function growRect(r: Rect, by: number): Rect {
  return { x0: r.x0 - by, y0: r.y0 - by, x1: r.x1 + by, y1: r.y1 + by };
}

/** Distance from a point to a rectangle (0 inside). */
export function distToRect(x: number, y: number, r: Rect): number {
  const dx = Math.max(r.x0 - x, 0, x - r.x1);
  const dy = Math.max(r.y0 - y, 0, y - r.y1);
  return Math.hypot(dx, dy);
}

/**
 * Where the burst goes. On the poster it is centred near (0.62W, 0.62H); if
 * its void would crowd the copy it slides down, then right, to clear it. When
 * stacked it is centred in the block under the copy.
 */
export function placeBurst(args: { width: number; height: number; guards: Rect[]; poster: boolean }): Burst {
  const { width, height, guards, poster } = args;
  const voidW = voidWidth(width, poster);
  const voidH = voidW * MARK_ASPECT;

  if (!poster) {
    const copyBottom = guards.reduce((m, g) => Math.max(m, g.y1), 0);
    const room = Math.max(height - copyBottom, voidH * 2);
    return { cx: width * 0.62, cy: copyBottom + room * 0.52, voidW, voidH, unit: voidW * 0.72 };
  }

  const clearance = 44;
  let cx = width * 0.62;
  let cy = height * 0.62;
  const maxCy = height - voidH / 2 - 16;
  const maxCx = width - voidW / 2 - 16;
  const voidRect = (): Rect => growRect({ x0: cx - voidW / 2, y0: cy - voidH / 2, x1: cx + voidW / 2, y1: cy + voidH / 2 }, clearance);

  for (let i = 0; i < 12; i++) {
    const hit = guards.find((g) => rectsOverlap(voidRect(), g));
    if (!hit) break;
    const down = hit.y1 + clearance + voidH / 2;
    if (down <= maxCy) {
      cy = down;
    } else {
      cx = Math.min(hit.x1 + clearance + voidW / 2, maxCx);
      if (cx >= maxCx) break;
    }
  }
  return { cx, cy, voidW, voidH, unit: voidW };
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
