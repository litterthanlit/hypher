// Pure geometry for the long-exposure hero. No DOM, no GL: the renderer and the
// component feed numbers in, so every rule here is unit-tested.

/** Drawing-buffer size for the composite pass: DPR capped, and the pixel count kept under a budget. */
export function canvasSize(
  cssW: number,
  cssH: number,
  devicePixelRatio: number,
  maxDpr: number,
  pixelBudget: number,
): { width: number; height: number; dpr: number } {
  const w = Math.max(1, cssW);
  const h = Math.max(1, cssH);
  const wanted = Math.max(0.75, Math.min(devicePixelRatio || 1, maxDpr));
  const dpr = Math.min(wanted, Math.sqrt(pixelBudget / (w * h)));
  return { width: Math.max(1, Math.round(w * dpr)), height: Math.max(1, Math.round(h * dpr)), dpr };
}

/**
 * Frame pacing for a requestAnimationFrame loop: true once `frameMs` has passed since the last drawn
 * frame. A couple of milliseconds of slack lets a 60 Hz display land on every second tick for a 30 fps
 * cap; faster displays can only ever draw less often than the cap.
 */
export function frameDue(now: number, lastFrame: number, frameMs: number): boolean {
  return lastFrame === 0 || now - lastFrame >= frameMs - 2;
}

/**
 * Where the film grain's noise starts for a frame: a whole-pixel offset into the hash. Frame 0 is
 * (0, 0), so the still and reduced motion get fixed grain; every other frame lands somewhere new
 * (a golden-ratio sequence, so consecutive frames never look alike and none repeats for ages).
 */
export function grainSeed(frame: number): { x: number; y: number } {
  const n = Number.isFinite(frame) ? Math.max(0, Math.floor(frame)) : 0;
  const part = (a: number) => {
    const v = (n * a) % 1;
    return Math.floor(v * 2048);
  };
  return { x: part(0.7548776662466927), y: part(0.5698402909980532) };
}

/** A box inside the card, in CSS pixels, y down from the card's top-left corner. */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface BiasConfig {
  /** Luminance multiplier right behind the copy: 0 = black, 1 = no darkening. */
  readonly floor: number;
  /** Each copy box is grown by this much before it darkens the picture, CSS px. */
  readonly padPx: number;
  /** How far the darkening takes to fade out past a box, as a share of the card's short side. */
  readonly featherFrac: number;
  /** Boxes the shader can take. More are merged into the last slot. */
  readonly slots: number;
  /** Used when no copy was measured: x0, y0, x1, y1 as shares of the card. */
  readonly fallbackBox: readonly [number, number, number, number];
}

/** Where a slot sits when unused: far outside any card. */
export const UNUSED_SLOT = -1e5;

/**
 * The copy boxes as a flat vec4 array for the composite shader: drawing-buffer
 * pixels, y down, grown by `padPx`, exactly `slots` long. Too many boxes are
 * merged into the last slot (their union still keeps the copy dark); no boxes
 * at all falls back to one box where the copy normally sits.
 */
export function biasSlots(
  rects: readonly Rect[],
  cssW: number,
  cssH: number,
  bufferScale: number,
  bias: BiasConfig,
): Float32Array {
  const out = new Float32Array(bias.slots * 4).fill(UNUSED_SLOT);
  const usable = rects.filter((r) => r.x1 > r.x0 && r.y1 > r.y0);
  const boxes: Rect[] = usable.length
    ? usable
    : [
        {
          x0: bias.fallbackBox[0] * cssW,
          y0: bias.fallbackBox[1] * cssH,
          x1: bias.fallbackBox[2] * cssW,
          y1: bias.fallbackBox[3] * cssH,
        },
      ];
  const kept = boxes.slice(0, bias.slots - 1);
  const rest = boxes.slice(bias.slots - 1);
  if (rest.length === 1) kept.push(rest[0]);
  else if (rest.length > 1) {
    kept.push({
      x0: Math.min(...rest.map((r) => r.x0)),
      y0: Math.min(...rest.map((r) => r.y0)),
      x1: Math.max(...rest.map((r) => r.x1)),
      y1: Math.max(...rest.map((r) => r.y1)),
    });
  }
  kept.forEach((r, i) => {
    out[i * 4] = (r.x0 - bias.padPx) * bufferScale;
    out[i * 4 + 1] = (r.y0 - bias.padPx) * bufferScale;
    out[i * 4 + 2] = (r.x1 + bias.padPx) * bufferScale;
    out[i * 4 + 3] = (r.y1 + bias.padPx) * bufferScale;
  });
  return out;
}

/** Fade distance past a copy box, in drawing-buffer pixels. */
export function biasFeatherPx(cssW: number, cssH: number, bufferScale: number, bias: BiasConfig): number {
  return Math.max(1, bias.featherFrac * Math.min(cssW, cssH) * bufferScale);
}
