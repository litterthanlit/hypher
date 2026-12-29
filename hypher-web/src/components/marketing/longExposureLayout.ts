// Pure geometry for the long-exposure hero. No DOM, no GL: the renderer and the
// component feed numbers in, so every rule here is unit-tested.

/** The artwork is a fixed 16:9 frame (the brand tool's "landscape" format); a card of any shape crops it like `background-size: cover`. */
export const REFERENCE_ASPECT = 16 / 9;

export interface CoverWindow {
  /** Where the card's top-left corner sits in the frame, 0..1. */
  offX: number;
  offY: number;
  /** How much of the frame the card shows, 0..1. */
  sizeX: number;
  sizeY: number;
}

/**
 * The part of the 16:9 frame a card of `aspect` (width / height) shows. This is
 * exactly `background-size: cover` with the image anchored at `anchorX` (0 = left,
 * 1 = right) horizontally and centred vertically, so the canvas and the static
 * fallback image line up at every card shape.
 */
export function coverWindow(aspect: number, anchorX = 0, reference = REFERENCE_ASPECT): CoverWindow {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : reference;
  if (a >= reference) {
    const sizeY = reference / a;
    return { offX: 0, offY: (1 - sizeY) / 2, sizeX: 1, sizeY };
  }
  const sizeX = a / reference;
  return { offX: Math.min(1, Math.max(0, anchorX)) * (1 - sizeX), offY: 0, sizeX, sizeY: 1 };
}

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
 * Working resolution for the field and smear passes: half the drawing buffer,
 * capped so the long side never passes `maxSide`. The smear hides the upscale,
 * which is why this can be so small.
 */
export function workingSize(width: number, height: number, maxSide: number, minSide = 32): { w: number; h: number } {
  const q = Math.min(0.5, maxSide / Math.max(width, height, 1));
  return { w: Math.max(minSide, Math.round(width * q)), h: Math.max(minSide, Math.round(height * q)) };
}

/** Size of the coarse field pass: a share of the working size, never below 16 px a side. */
export function fieldSize(work: { w: number; h: number }, scale: number): { w: number; h: number } {
  return { w: Math.max(16, Math.round(work.w * scale)), h: Math.max(16, Math.round(work.h * scale)) };
}

/**
 * Longest shutter streak in working pixels. The brand tool measures it against
 * the width of the whole 16:9 frame (`lw * reach * streak`); a cropped card
 * sees only part of that frame, so scale back up to the full frame.
 */
export function maxStreakPx(workH: number, win: CoverWindow, streak: number, reach: number, reference = REFERENCE_ASPECT): number {
  const frameW = (reference * workH) / win.sizeY;
  return frameW * reach * streak;
}

/** Loop position, 0..1, for a clock in seconds. Seamless because every noise lookup is a circle in noise space. */
export function loopPhase(clockSeconds: number, loopSeconds: number): number {
  const p = (clockSeconds / loopSeconds) % 1;
  return p < 0 ? p + 1 : p;
}

const ease = (n: number) => {
  const x = Math.min(1, Math.max(0, n));
  return x * x * x * (x * (6 * x - 15) + 10);
};

/** Shares of a loop, counted from the still frame: when the water starts to turn into a screen and is one, and when it starts back and is water. */
export type MeltTimes = readonly [number, number, number, number];

/**
 * How far the water has turned into an old screen, 0 to 1. It is on the water's own loop, so it is as seamless, and it is 0 at the
 * still frame: the first picture and reduced motion are clean water.
 */
export function meltAt(clockSeconds: number, loopSeconds: number, stillPhase: number, [from, on, off, back]: MeltTimes): number {
  const at = loopPhase(clockSeconds - stillPhase * loopSeconds, loopSeconds);
  return ease((at - from) / (on - from)) * (1 - ease((at - off) / (back - off)));
}

/** A screen cell in drawing-buffer pixels: whole, so that every cell and gap is the same size and none shimmer. */
export function cellPx(cssPx: number, bufferScale: number): number {
  return Math.max(3, Math.round(cssPx * bufferScale));
}

/** How many gaps between frames are timed before judging a device, or fewer once they have taken this long: a very slow one should not wait. */
const JUDGED = { gaps: 60, atLeast: 12, ms: 3000 } as const;

/**
 * Whether a device keeps up, from the gaps between its frames, or null while it is too soon to say. The two longest are left out, so that a pause while
 * the page loads does not count.
 */
export function keepsUp(gaps: readonly number[], frameMs: number): boolean | null {
  const total = gaps.reduce((sum, gap) => sum + gap, 0);
  if (gaps.length < JUDGED.gaps && !(gaps.length >= JUDGED.atLeast && total > JUDGED.ms)) return null;
  const counted = [...gaps].sort((a, b) => a - b).slice(0, -2);
  return counted.reduce((sum, gap) => sum + gap, 0) / counted.length <= frameMs * 1.25;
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
  /** Each copy box is grown by this much before it darkens the water, CSS px. */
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
